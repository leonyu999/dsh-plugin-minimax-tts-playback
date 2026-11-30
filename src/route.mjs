/**
 * The `POST /plugins/minimax-tts/speak` route handler factory (design D2/D4/D6;
 * single-flight and quota semantics per fix-tts-concurrent-replay-billing
 * design D1/D2). Branch order: connection rejection → 405 on non-POST →
 * bounded body read → wire validation → session lookup → message text →
 * cleaning → live check (auto only) → single-flight join (same-key waiters
 * answer here, without touching the limiter) → rate limit → cache (`fresh`
 * skips) → synthesis (leader only). Every response carries
 * `cache-control: no-store`; the API key never reaches a response body, log
 * line, or error message.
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

/** Marker thrown when credential resolution finds no usable key (responds 409). */
class MissingApiKeyError extends Error {
  constructor() {
    super('no MiniMax API key is configured on the host')
    this.name = 'MissingApiKeyError'
  }
}

/** Map a synthesis failure — leader and joiners share one error instance — to its wire response. */
function sendSpeakFailure(res, error) {
  if (error instanceof MissingApiKeyError) {
    sendJson(res, 409, { ok: false, code: 'no-api-key', message: 'no MiniMax API key is configured on the host' })
  } else if (error instanceof ProviderError) {
    sendJson(res, 502, { ok: false, code: 'provider-error', providerCode: error.providerCode, message: 'speech provider reported an error' })
  } else {
    sendJson(res, 502, { ok: false, code: 'provider-error', message: 'speech synthesis request failed' })
  }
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
 * One plain snapshot of the five volatile voice parameters (design D2 of
 * add-voice-settings-form): taken once per request before the cache key is
 * built, then shared by the key and the provider call, so a form save landing
 * between the two reads cannot poison the cache with a key from the old
 * voice and audio from the new one.
 * @param {{ voiceId: { get: () => string }, speed: { get: () => number }, vol: { get: () => number }, pitch: { get: () => number }, languageBoost: { get: () => string } }} config - plugin config with volatile voice params.
 * @returns {{ voiceId: string, speed: number, vol: number, pitch: number, languageBoost: string }}
 */
export function voiceParams(config) {
  return {
    voiceId: config.voiceId.get(),
    speed: config.speed.get(),
    vol: config.vol.get(),
    pitch: config.pitch.get(),
    languageBoost: config.languageBoost.get(),
  }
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
 * @param {{ model: string, voiceId: { get: () => string }, speed: { get: () => number }, vol: { get: () => number }, pitch: { get: () => number }, languageBoost: { get: () => string }, maxChars: number, requestTimeoutMs: number }} deps.config - resolved plugin config; the five voice params are volatile and read per request through `voiceParams`.
 * @param {{ info?: (...args: unknown[]) => void, warn?: (...args: unknown[]) => void, debug?: (...args: unknown[]) => void }} deps.logger - host logger.
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} the route handler.
 */
export function createSpeakHandler(deps) {
  const { connection, sessions, live, limiter, cache, synthesize, resolveApiKey, resolveBaseUrl, config, logger } = deps
  let warnedNoApiKey = false
  // Single-flight table (design D1): cache key → the leader's `runSynthesis`
  // promise, cleared on settle so a failure never wedges later requests.
  const inFlight = new Map()

  // The unit a single-flight group shares: resolve the credential, call the
  // provider once, write the cache. It never answers the wire — the handler
  // maps the shared result (or the shared error instance) for leader and
  // joiners alike. `params` is the request's voice snapshot (design D2 of
  // add-voice-settings-form); it is not re-read here.
  async function runSynthesis(key, bounded, params) {
    // Credentials are resolved per operation; an absent key is a request-time failure.
    const apiKey = await resolveApiKey()
    if (typeof apiKey !== 'string' || apiKey === '') {
      if (!warnedNoApiKey) {
        warnedNoApiKey = true
        logger?.warn?.('minimax-tts: no MiniMax API key resolved; speech playback stays unavailable until one is configured')
      }
      throw new MissingApiKeyError()
    }
    const result = await synthesize(
      { model: config.model, text: bounded, voiceId: params.voiceId, speed: params.speed, vol: params.vol, pitch: params.pitch, languageBoost: params.languageBoost },
      apiKey,
      resolveBaseUrl(),
      config.requestTimeoutMs,
    )
    cache.set(key, result.url)
    return result
  }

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
    // 9. Single-flight join (design D1): while one synthesis per cache key is
    // in flight, later same-key requests await that promise instead of
    // billing a second provider call. The join runs ahead of the rate limiter
    // on purpose: a joiner triggers no provider call, so it must get through
    // even when the window is full, and the merged group occupies exactly one
    // slot — the leader's (design D2).
    const bounded = truncateAtSentence(cleaned, config.maxChars)
    // One snapshot per request (design D2 of add-voice-settings-form): the
    // key below and `runSynthesis`'s provider call share these exact values.
    const params = voiceParams(config)
    const key = cacheKey({ model: config.model, ...params, text: bounded })
    const flight = inFlight.get(key)
    if (flight !== undefined) {
      try {
        const shared = await flight
        sendJson(res, 200, { ok: true, url: shared.url, cached: false })
      } catch (error) {
        sendSpeakFailure(res, error)
      }
      return
    }
    // 10. Rate limit ahead of any provider work; skip branches and joiners
    // never reach here, so only synthesis leaders count.
    if (!limiter.tryAcquire()) {
      sendJson(res, 429, { ok: false, code: 'rate-limited', message: 'too many synthesis requests; retry later' })
      return
    }
    // 11. Cache (a `fresh` request skips the read and replaces the entry).
    if (!fresh) {
      const hit = cache.get(key)
      if (hit.cached) {
        limiter.release() // cache hits do not consume the synthesis quota
        sendJson(res, 200, { ok: true, url: hit.url, cached: true })
        return
      }
    }
    // 12. Leader: one provider call per key, registered before the first await
    // so concurrent same-key requests share it. Cleanup runs on settle, success
    // or failure alike; `.then(clear, clear)` rather than `.finally(...)` — the
    // latter returns a promise that re-throws the rejection with no handler.
    const leader = runSynthesis(key, bounded, params)
    inFlight.set(key, leader)
    leader.then(() => inFlight.delete(key), () => inFlight.delete(key))
    let result
    try {
      result = await leader
    } catch (error) {
      limiter.release() // a failed synthesis returns its slot (design D2)
      if (!(error instanceof ProviderError) && !(error instanceof MissingApiKeyError)) {
        logger?.debug?.(`minimax-tts: synthesis attempt failed: ${error?.name ?? 'Error'}`)
      }
      sendSpeakFailure(res, error)
      return
    }
    logger?.info?.(`minimax-tts: synthesized ${sessionId}:${messageId} (${bounded.length} chars, usage_characters ${result.usageCharacters ?? 'unknown'})`)
    sendJson(res, 200, { ok: true, url: result.url, cached: false })
  }
}
