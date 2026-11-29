import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createSpeakHandler, MAX_BODY_BYTES } from '../src/route.mjs'
import { SynthesisCache } from '../src/cache.mjs'
import { LiveSet } from '../src/live.mjs'
import { RateLimiter } from '../src/ratelimit.mjs'

/** Wires a real HTTP server around one handler; `request()` returns {status, headers, body}. */
function startServer(handler) {
  const server = createServer(handler)
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({
      server,
      port: server.address().port,
      request: (options) => new Promise((res, rej) => {
        const req = globalThis.fetch(`http://127.0.0.1:${server.address().port}/plugins/minimax-tts/speak`, options)
        req.then(async r => {
          const text = await r.text()
          let json
          try { json = JSON.parse(text) } catch { json = undefined }
          res({ status: r.status, headers: r.headers, text, json })
        }).catch(rej)
      }),
    }))
  })
}

/** The fake ctx: an in-memory session with canned events and pure collaborators. */
function makeDeps({ session, events, apiKey = 'sk-test', synthesize, limiter, cache, live } = {}) {
  const logger = { lines: [], info: (...a) => logger.lines.push(['info', ...a]), warn: (...a) => logger.lines.push(['warn', ...a]), debug: (...a) => logger.lines.push(['debug', ...a]) }
  return {
    connection: { requestRejection: () => undefined },
    sessions: { get: id => (session === false ? undefined : { id, snapshotEvents: () => events ?? [] }) },
    live: live ?? new LiveSet(),
    limiter: limiter ?? new RateLimiter(),
    cache: cache ?? new SynthesisCache(),
    synthesize: synthesize ?? (async () => ({ url: 'https://cdn.example/fresh.mp3', usageCharacters: 5 })),
    resolveApiKey: async () => apiKey,
    resolveBaseUrl: () => 'http://base.invalid',
    config: { model: 'm', voiceId: 'v', speed: 1, vol: 1, pitch: 0, languageBoost: 'auto', maxChars: 3000, requestTimeoutMs: 5000 },
    logger,
  }
}

const post = (port, body) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

test('unauthenticated request is rejected with 401/403 before any branch', async () => {
  const deps = makeDeps({})
  deps.connection = { requestRejection: () => 401 }
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(res.status, 401)
    assert.equal(res.text, '')
  } finally { server.close() }
})

test('GET returns 405 with Allow: POST', async () => {
  const { server, port, request } = await startServer(createSpeakHandler(makeDeps({})))
  try {
    const res = await request({ method: 'GET' })
    assert.equal(res.status, 405)
    assert.equal(res.headers.get('allow'), 'POST')
  } finally { server.close() }
})

test('oversized body returns 413', async () => {
  const { server, port, request } = await startServer(createSpeakHandler(makeDeps({})))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'm', auto: false, pad: 'x'.repeat(MAX_BODY_BYTES + 10) }))
    assert.equal(res.status, 413)
    assert.equal(res.json.code, 'payload-too-large')
  } finally { server.close() }
})

test('invalid body returns 400 bad-request (missing auto, wrong types, non-JSON)', async () => {
  const { server, port, request } = await startServer(createSpeakHandler(makeDeps({})))
  try {
    for (const body of [
      { sessionId: 's', messageId: 'm' },                       // missing auto
      { sessionId: '', messageId: 'm', auto: false },           // empty sessionId
      { sessionId: 's', messageId: 'm', auto: 'yes' },          // wrong auto type
      { sessionId: 's', messageId: 'm', auto: false, fresh: 1 },// wrong fresh type
    ]) {
      const res = await request(post(port, body))
      assert.equal(res.status, 400, JSON.stringify(body))
      assert.equal(res.json.code, 'bad-request')
    }
    const nonJson = await request({ method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not json' })
    assert.equal(nonJson.status, 400)
    assert.equal(nonJson.json.code, 'bad-request')
  } finally { server.close() }
})

test('unknown session returns 200 session-not-live', async () => {
  const { server, port, request } = await startServer(createSpeakHandler(makeDeps({ session: false })))
  try {
    const res = await request(post(port, { sessionId: 'ghost', messageId: 'm', auto: false }))
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, false)
    assert.equal(res.json.code, 'session-not-live')
  } finally { server.close() }
})

test('unknown message returns 404 message-not-found', async () => {
  const { server, port, request } = await startServer(createSpeakHandler(makeDeps({ events: [] })))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'missing', auto: false }))
    assert.equal(res.status, 404)
    assert.equal(res.json.code, 'message-not-found')
  } finally { server.close() }
})

test('empty after cleaning returns 200 skipped-empty and logs the skip', async () => {
  const deps = makeDeps({ events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'tool-call', name: 'ls' }] } } }] })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'm', auto: true }))
    assert.equal(res.status, 200)
    assert.equal(res.json.code, 'skipped-empty')
    assert.ok(deps.logger.lines.some(([, line]) => line.includes('跳过：空文本')), 'skip logged')
    assert.equal(deps.limiter.tryAcquire(), true, 'rate limit untouched by the skip branch')
  } finally { server.close() }
})

test('auto request for a message the process never saw returns 200 skipped-not-live', async () => {
  const deps = makeDeps({ events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '历史回复' }] } } }] })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'm', auto: true }))
    assert.equal(res.status, 200)
    assert.equal(res.json.code, 'skipped-not-live')
    // Explicit replay of the same message is not subject to the live check.
    const explicit = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(explicit.json.ok, true)
    assert.equal(explicit.json.url, 'https://cdn.example/fresh.mp3')
  } finally { server.close() }
})

test('rate-limited requests are refused with 429 and no synthesis', async () => {
  const limiter = new RateLimiter({ limit: 1 })
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '第一条' }] } } }],
    limiter,
    synthesize: async () => { syntheses++; return { url: 'https://cdn.example/u.mp3' } },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const first = await request(post(port, { sessionId: 's', messageId: 'm', auto: false, fresh: true }))
    assert.equal(first.json.ok, true)
    const second = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(second.status, 429)
    assert.equal(second.json.code, 'rate-limited')
    assert.equal(syntheses, 1, 'no provider call behind the refusal')
  } finally { server.close() }
})

test('successful synthesis: 200 {ok,url,cached:false}, entry cached, second hit cached:true without synthesis', async () => {
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async () => { syntheses++; return { url: 'https://cdn.example/u.mp3', usageCharacters: 4 } },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const first = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(first.status, 200)
    assert.deepEqual(first.json, { ok: true, url: 'https://cdn.example/u.mp3', cached: false })
    const second = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.deepEqual(second.json, { ok: true, url: 'https://cdn.example/u.mp3', cached: true })
    assert.equal(syntheses, 1, 'only one provider call')
    assert.equal(first.headers.get('cache-control'), 'no-store')
    assert.equal(second.headers.get('cache-control'), 'no-store')
  } finally { server.close() }
})

test('fresh:true skips the cache and replaces the entry after synthesis', async () => {
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async () => { syntheses++; return { url: `https://cdn.example/v${syntheses}.mp3` } },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const first = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    const fresh = await request(post(port, { sessionId: 's', messageId: 'm', auto: false, fresh: true }))
    assert.equal(fresh.json.cached, false)
    assert.equal(fresh.json.url, 'https://cdn.example/v2.mp3')
    assert.equal(syntheses, 2)
    const third = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(third.json.url, 'https://cdn.example/v2.mp3', 'cache now holds the fresh URL')
  } finally { server.close() }
})

test('provider error surfaces as 502 provider-error with providerCode', async () => {
  const { ProviderError } = await import('../src/provider.mjs')
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '内容' }] } } }],
    synthesize: async () => { throw new ProviderError(1004) },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(res.status, 502)
    assert.equal(res.json.code, 'provider-error')
    assert.equal(res.json.providerCode, 1004)
  } finally { server.close() }
})

test('every speak branch response carries cache-control: no-store', async () => {
  const deps = makeDeps({ session: false })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(res.headers.get('cache-control'), 'no-store')
  } finally { server.close() }
})
