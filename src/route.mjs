/**
 * The `POST /plugins/minimax-tts/speak` route handler factory (design D2/D4/D6).
 * Branch order is fixed by the tasks: connection rejection → 405 on non-POST →
 * bounded body read → wire validation → session lookup → message text →
 * cleaning → live check (auto only) → rate limit → cache (fresh skips) →
 * synthesis. Every response carries `cache-control: no-store`; the API key
 * never reaches a response body, log line, or error message.
 * @module minimax-tts-playback/route
 */

import { preprocessMarkdown, truncateAtSentence, extractAssistantText } from './text.mjs'
import { cacheKey } from './cache.mjs'
import { ProviderError } from './provider.mjs'

/** Speak bodies are tiny JSON objects; anything larger is hostile. */
export const MAX_BODY_BYTES = 4 * 1024

/** JSON response; no-store: availability and synthesis outcomes are live facts. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** 405 with the route's one supported method. */
function sendMethodNotAllowed(res) {
  res.statusCode = 405
  res.setHeader('allow', 'POST')
  res.end()
}

/** Collect a bounded request body; null past the ceiling (stream drained). */
async function readBoundedBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) {
      // Drain the remainder so the refusal is a readable response, not a socket cut.
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** Wire validation: `{ sessionId, messageId, auto, fresh? }` with exact types. */
export function parseSpeakBody(text) {
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null) return null
  const { sessionId, messageId, auto, fresh } = body
  if (typeof sessionId !== 'string' || sessionId === '') return null
  if (typeof messageId !== 'string' || messageId === '') return null
  if (typeof auto !== 'boolean') return null
  if (fresh !== undefined && typeof fresh !== 'boolean') return null
  return { sessionId, messageId, auto, fresh: fresh === true }
}

/**
 * Build the route handler.
 * @param {object} deps - injected host services and pure collaborators.
 * @param {{ requestRejection: (req: unknown) => 401 | 403 | undefined }} deps.connection - GUI trust fence.
 * @param {{ get: (id: string) => { snapshotEvents: () => readonly unknown[] } | undefined }} deps.sessions - session store.
 * @param {{ isLive: (sessionId: string, messageId: string) => boolean }} deps.live - committed-message set.
 * @param {{ tryAcquire: () => boolean, release: () => void }} deps.limiter - synthesis rate limit.
 * @param {{ get: (key: string) => { cached: boolean, url?: string }, set: (key: string, url: string) => void }} deps.cache - synthesis cache.
 * @param {(params: object, apiKey: string, baseUrl: string, timeoutMs: number) => Promise<{ url: string, usageCharacters?: number }>} deps.synthesize - provider call.
 * @param {() => Promise<string | undefined>} deps.resolveApiKey - credential resolution (Config `apiKeyRef`).
 * @param {() => string} deps.resolveBaseUrl - Config → env → default origin.
 * @param {{ model: string, voiceId: string, speed: number, vol: number, pitch: number, languageBoost: string, maxChars: number, requestTimeoutMs: number }} deps.config - resolved plugin config.
 * @param {{ info?: (...args: unknown[]) => void, warn?: (...args: unknown[]) => void, debug?: (...args: unknown[]) => void }} deps.logger - host logger.
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} the route handler.
 */
export function createSpeakHandler(deps) {
  const { connection, sessions, live, limiter, cache, synthesize, resolveApiKey, resolveBaseUrl, config, logger } = deps
  let warnedNoApiKey = false
  return async function speakHandler(req, res) {
    // 1. The GUI trust fence answers every unauthenticated caller first.
    const rejection = connection.requestRejection(req)
    if (rejection !== undefined) {
      res.statusCode = rejection
      res.end()
      return
    }
    // 2. Only POST speaks.
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res)
      return
    }
    // 3. Bounded body read.
    let text
    try {
      text = await readBoundedBody(req)
    } catch {
      sendJson(res, 400, { ok: false, code: 'bad-request', message: 'request body unreadable' })
      return
    }
    if (text === null) {
      sendJson(res, 413, { ok: false, code: 'payload-too-large', message: 'request body is too large' })
      return
    }
    // 4. Wire validation.
    const body = parseSpeakBody(text)
    if (body === null) {
      sendJson(res, 400, { ok: false, code: 'bad-request', message: 'body must be JSON with string sessionId, string messageId, boolean auto, optional boolean fresh' })
      return
    }
    const { sessionId, messageId, auto, fresh } = body
    // 5. The session must exist in this process (a cold session cannot speak).
    const session = sessions.get(sessionId)
    if (session === undefined) {
      sendJson(res, 200, { ok: false, code: 'session-not-live', message: `session is not live in this process: ${sessionId}` })
      return
    }
    // 6. The message must exist in the session log.
    const raw = extractAssistantText(session.snapshotEvents(), messageId)
    if (raw === null) {
      sendJson(res, 404, { ok: false, code: 'message-not-found', message: `assistant message not found: ${messageId}` })
      return
    }
    // 7. Cleaning; nothing speakable means no synthesis and no billing.
    const cleaned = preprocessMarkdown(raw)
    if (cleaned === '') {
      logger?.debug?.(`minimax-tts: skipped synthesis for ${sessionId}:${messageId} — 跳过：空文本`)
      sendJson(res, 200, { ok: false, code: 'skipped-empty', message: 'nothing speakable after cleaning' })
      return
    }
    // 8. Auto requests must name a message this process saw commit.
    if (auto && !live.isLive(sessionId, messageId)) {
      sendJson(res, 200, { ok: false, code: 'skipped-not-live', message: 'message did not commit in this process; history is not auto-spoken' })
      return
    }
    // 9. Rate limit ahead of any provider work.
    if (!limiter.tryAcquire()) {
      sendJson(res, 429, { ok: false, code: 'rate-limited', message: 'too many synthesis requests; retry later' })
      return
    }
    // 10. Cache (a `fresh` request skips the read and replaces the entry).
    const bounded = truncateAtSentence(cleaned, config.maxChars)
    const key = cacheKey({ model: config.model, voiceId: config.voiceId, speed: config.speed, vol: config.vol, pitch: config.pitch, languageBoost: config.languageBoost, text: bounded })
    if (!fresh) {
      const hit = cache.get(key)
      if (hit.cached) {
        limiter.release() // cache hits do not consume the synthesis quota
        sendJson(res, 200, { ok: true, url: hit.url, cached: true })
        return
      }
    }
    // 11. Credentials are resolved per operation; an absent key is a request-time failure.
    const apiKey = await resolveApiKey()
    if (typeof apiKey !== 'string' || apiKey === '') {
      if (!warnedNoApiKey) {
        warnedNoApiKey = true
        logger?.warn?.('minimax-tts: no MiniMax API key resolved; speech playback stays unavailable until one is configured')
      }
      sendJson(res, 409, { ok: false, code: 'no-api-key', message: 'no MiniMax API key is configured on the host' })
      return
    }
    // 12. Synthesize; provider and transport failures surface as provider-error.
    let result
    try {
      result = await synthesize(
        { model: config.model, text: bounded, voiceId: config.voiceId, speed: config.speed, vol: config.vol, pitch: config.pitch, languageBoost: config.languageBoost },
        apiKey,
        resolveBaseUrl(),
        config.requestTimeoutMs,
      )
    } catch (error) {
      if (error instanceof ProviderError) {
        sendJson(res, 502, { ok: false, code: 'provider-error', providerCode: error.providerCode, message: 'speech provider reported an error' })
      } else {
        logger?.debug?.(`minimax-tts: synthesis attempt failed: ${error?.name ?? 'Error'}`)
        sendJson(res, 502, { ok: false, code: 'provider-error', message: 'speech synthesis request failed' })
      }
      return
    }
    cache.set(key, result.url)
    logger?.info?.(`minimax-tts: synthesized ${sessionId}:${messageId} (${bounded.length} chars, usage_characters ${result.usageCharacters ?? 'unknown'})`)
    sendJson(res, 200, { ok: true, url: result.url, cached: false })
  }
}
