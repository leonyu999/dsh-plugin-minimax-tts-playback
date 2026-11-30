import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createSpeakHandler, MAX_BODY_BYTES, voiceParams } from '../src/route.mjs'
import { SynthesisCache, cacheKey } from '../src/cache.mjs'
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

/** The fake ctx: an in-memory session with canned events and pure collaborators.
 * The five voice params are volatile (add-voice-settings-form): each is a
 * `{ get }` cell reading through `voiceValues`, which a test may mutate between
 * requests to simulate a form save on the plugin page. */
function makeDeps({ session, events, apiKey = 'sk-test', synthesize, limiter, cache, live } = {}) {
  const logger = { lines: [], info: (...a) => logger.lines.push(['info', ...a]), warn: (...a) => logger.lines.push(['warn', ...a]), debug: (...a) => logger.lines.push(['debug', ...a]) }
  const voiceValues = { voiceId: 'v', speed: 1, vol: 1, pitch: 0, languageBoost: 'auto' }
  const config = {
    model: 'm',
    voiceId: { get: () => voiceValues.voiceId },
    speed: { get: () => voiceValues.speed },
    vol: { get: () => voiceValues.vol },
    pitch: { get: () => voiceValues.pitch },
    languageBoost: { get: () => voiceValues.languageBoost },
    maxChars: 3000,
    requestTimeoutMs: 5000,
  }
  return {
    connection: { requestRejection: () => undefined },
    sessions: { get: id => (session === false ? undefined : { id, snapshotEvents: () => events ?? [] }) },
    live: live ?? new LiveSet(),
    limiter: limiter ?? new RateLimiter(),
    cache: cache ?? new SynthesisCache(),
    synthesize: synthesize ?? (async () => ({ url: 'https://cdn.example/fresh.mp3', usageCharacters: 5 })),
    resolveApiKey: async () => apiKey,
    resolveBaseUrl: () => 'http://base.invalid',
    config,
    voiceValues,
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

// ---------------------------------------------------------------------------
// Single-flight in-flight merging and quota semantics
// (change: fix-tts-concurrent-replay-billing). The 50 ms synthesis delay is
// what puts the concurrent requests inside the in-flight window.
// ---------------------------------------------------------------------------

const twoMessages = [
  { type: 'assistant/message', data: { message: { id: 'a', content: [{ type: 'text', text: '第一条回复' }] } } },
  { type: 'assistant/message', data: { message: { id: 'b', content: [{ type: 'text', text: '第二条回复' }] } } },
]

test('three concurrent same-key requests share one synthesis', async () => {
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async () => {
      syntheses++
      await new Promise(resolve => setTimeout(resolve, 50))
      return { url: 'https://cdn.example/shared.mp3', usageCharacters: 9 }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const responses = await Promise.all([0, 1, 2].map(() => request(post(port, { sessionId: 's', messageId: 'm', auto: false }))))
    assert.equal(syntheses, 1, 'one provider call for the whole in-flight group')
    for (const res of responses) {
      assert.equal(res.status, 200)
      assert.deepEqual(res.json, { ok: true, url: 'https://cdn.example/shared.mp3', cached: false })
    }
  } finally { server.close() }
})

test('concurrent requests with different cache keys synthesize independently', async () => {
  let syntheses = 0
  const deps = makeDeps({
    events: twoMessages,
    synthesize: async () => {
      const n = ++syntheses
      await new Promise(resolve => setTimeout(resolve, 50))
      return { url: `https://cdn.example/v${n}.mp3` }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const [ra, rb] = await Promise.all([
      request(post(port, { sessionId: 's', messageId: 'a', auto: false })),
      request(post(port, { sessionId: 's', messageId: 'b', auto: false })),
    ])
    assert.equal(syntheses, 2, 'different keys never merge')
    assert.equal(ra.json.ok, true)
    assert.equal(rb.json.ok, true)
    assert.notEqual(ra.json.url, rb.json.url)
  } finally { server.close() }
})

test('waiters receive the leader’s provider error; the key clears for a retry', async () => {
  const { ProviderError } = await import('../src/provider.mjs')
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async () => {
      syntheses++
      await new Promise(resolve => setTimeout(resolve, 50))
      if (syntheses === 1) throw new ProviderError(1004)
      return { url: 'https://cdn.example/retry.mp3' }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const [r1, r2] = await Promise.all([
      request(post(port, { sessionId: 's', messageId: 'm', auto: false })),
      request(post(port, { sessionId: 's', messageId: 'm', auto: false })),
    ])
    for (const res of [r1, r2]) {
      assert.equal(res.status, 502)
      assert.equal(res.json.code, 'provider-error')
      assert.equal(res.json.providerCode, 1004, 'waiters see the leader’s error')
    }
    const r3 = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(r3.json.ok, true)
    assert.equal(syntheses, 2, 'the failed key left the in-flight table, so synthesis ran again')
  } finally { server.close() }
})

test('after an in-flight group completes, the next same-key request hits the cache', async () => {
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async () => {
      syntheses++
      await new Promise(resolve => setTimeout(resolve, 50))
      return { url: 'https://cdn.example/shared.mp3' }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    await Promise.all([
      request(post(port, { sessionId: 's', messageId: 'm', auto: false })),
      request(post(port, { sessionId: 's', messageId: 'm', auto: false })),
    ])
    const third = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.deepEqual(third.json, { ok: true, url: 'https://cdn.example/shared.mp3', cached: true })
    assert.equal(syntheses, 1, 'the flight’s cache write serves the follow-up request')
  } finally { server.close() }
})

test('five concurrent same-key requests do not exhaust a limit-1 window', async () => {
  const limiter = new RateLimiter({ limit: 1 })
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    limiter,
    synthesize: async () => {
      syntheses++
      await new Promise(resolve => setTimeout(resolve, 50))
      return { url: 'https://cdn.example/shared.mp3' }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    // The leader holds the window's one slot; joiners must pass without a
    // stamp of their own or the merged group would be refused as a whole.
    const responses = await Promise.all([0, 1, 2, 3, 4].map(() => request(post(port, { sessionId: 's', messageId: 'm', auto: false }))))
    for (const res of responses) assert.equal(res.status, 200)
    assert.equal(syntheses, 1)
  } finally { server.close() }
})

test('a provider-error synthesis returns its rate-limit slot', async () => {
  const { ProviderError } = await import('../src/provider.mjs')
  const limiter = new RateLimiter({ limit: 1 })
  const deps = makeDeps({
    events: twoMessages,
    limiter,
    synthesize: async params => {
      if (params.text === '第一条回复') throw new ProviderError(1004)
      return { url: 'https://cdn.example/ok.mp3' }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const failed = await request(post(port, { sessionId: 's', messageId: 'a', auto: false }))
    assert.equal(failed.status, 502)
    const next = await request(post(port, { sessionId: 's', messageId: 'b', auto: false }))
    assert.equal(next.status, 200, 'the failure released its slot instead of wedging the window')
  } finally { server.close() }
})

test('a transport failure (non-ProviderError) also returns its slot', async () => {
  const limiter = new RateLimiter({ limit: 1 })
  const deps = makeDeps({
    events: twoMessages,
    limiter,
    synthesize: async params => {
      if (params.text === '第一条回复') throw new TypeError('boom')
      return { url: 'https://cdn.example/ok.mp3' }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const failed = await request(post(port, { sessionId: 's', messageId: 'a', auto: false }))
    assert.equal(failed.status, 502)
    assert.equal(failed.json.code, 'provider-error')
    assert.equal('providerCode' in failed.json, false)
    const next = await request(post(port, { sessionId: 's', messageId: 'b', auto: false }))
    assert.equal(next.status, 200)
  } finally { server.close() }
})

test('a no-api-key failure also returns its slot and warns once', async () => {
  const limiter = new RateLimiter({ limit: 1 })
  const deps = makeDeps({ events: twoMessages, limiter, apiKey: '' })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const first = await request(post(port, { sessionId: 's', messageId: 'a', auto: false }))
    assert.equal(first.status, 409)
    assert.equal(first.json.code, 'no-api-key')
    const second = await request(post(port, { sessionId: 's', messageId: 'b', auto: false }))
    assert.equal(second.status, 409, 'reaching key resolution again proves the slot was returned, not 429')
    const warns = deps.logger.lines.filter(([level]) => level === 'warn')
    assert.equal(warns.length, 1, 'the warn-once flag survives the single-flight refactor')
  } finally { server.close() }
})

test('fresh:true joins an in-flight synthesis instead of re-billing', async () => {
  // Intentional decision (design D4 of fix-tts-concurrent-replay-billing):
  // `fresh` exists for the audio.onerror retry, and reusing a same-key
  // synthesis that is already in flight beats paying for a second call.
  let syntheses = 0
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async () => {
      syntheses++
      await new Promise(resolve => setTimeout(resolve, 50))
      return { url: 'https://cdn.example/shared.mp3' }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const [plain, fresh] = await Promise.all([
      request(post(port, { sessionId: 's', messageId: 'm', auto: false })),
      request(post(port, { sessionId: 's', messageId: 'm', auto: false, fresh: true })),
    ])
    assert.equal(syntheses, 1, 'the fresh request joined the flight')
    assert.equal(fresh.json.url, plain.json.url)
    assert.equal(fresh.json.cached, false)
  } finally { server.close() }
})

// ---------------------------------------------------------------------------
// Volatile voice parameters (change: add-voice-settings-form). Each request
// snapshots the five `{ get }` cells once, before the cache key is built; the
// key and the provider call share that snapshot.
// ---------------------------------------------------------------------------

test('voiceParams reads each volatile field once into a plain snapshot', () => {
  const reads = []
  const config = {
    voiceId: { get: () => { reads.push('voiceId'); return 'Chinese (Mandarin)_Warm_Bestie' } },
    speed: { get: () => { reads.push('speed'); return 1.3 } },
    vol: { get: () => { reads.push('vol'); return 2 } },
    pitch: { get: () => { reads.push('pitch'); return -3 } },
    languageBoost: { get: () => { reads.push('languageBoost'); return 'auto' } },
  }
  const snapshot = voiceParams(config)
  assert.deepEqual(snapshot, { voiceId: 'Chinese (Mandarin)_Warm_Bestie', speed: 1.3, vol: 2, pitch: -3, languageBoost: 'auto' })
  assert.deepEqual(reads.sort(), ['languageBoost', 'pitch', 'speed', 'voiceId', 'vol'], 'exactly one read per field')
})

test('a voice change between two requests re-keys the cache and re-synthesizes', async () => {
  let syntheses = 0
  const urls = []
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async params => {
      syntheses++
      urls.push({ voiceId: params.voiceId, url: `https://cdn.example/v${syntheses}.mp3` })
      return { url: `https://cdn.example/v${syntheses}.mp3` }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const first = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.deepEqual(first.json, { ok: true, url: 'https://cdn.example/v1.mp3', cached: false })
    // The plugin-page form save: the volatile cell's value flips before the
    // second request, same message, same text.
    deps.voiceValues.voiceId = 'Chinese (Mandarin)_News_Anchor'
    const second = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(syntheses, 2, 'the new voice missed the old voice’s cache entry')
    assert.equal(second.json.cached, false)
    assert.equal(second.json.ok, true)
    assert.deepEqual(urls[1], { voiceId: 'Chinese (Mandarin)_News_Anchor', url: 'https://cdn.example/v2.mp3' }, 'the second synthesis carries the new voice')
    // A third replay (still the new voice) hits the new voice's own entry.
    const replayNewVoice = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.deepEqual(replayNewVoice.json, { ok: true, url: 'https://cdn.example/v2.mp3', cached: true })
  } finally { server.close() }
})

test('snapshot consistency: the cache key is built from exactly what the provider received', async () => {
  let captured = null
  const deps = makeDeps({
    events: [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }],
    synthesize: async params => {
      captured = params
      return { url: 'https://cdn.example/snap.mp3' }
    },
  })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const res = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.equal(res.json.ok, true)
    assert.notEqual(captured, null)
    // Recompute the key from the provider-visible snapshot alone; the entry
    // the leader wrote must be found under exactly that key.
    const key = cacheKey({ model: captured.model, voiceId: captured.voiceId, speed: captured.speed, vol: captured.vol, pitch: captured.pitch, languageBoost: captured.languageBoost, text: captured.text })
    assert.deepEqual(deps.cache.get(key), { cached: true, url: 'https://cdn.example/snap.mp3' })
    // And a follow-up replay of the same message hits it as cached.
    const replay = await request(post(port, { sessionId: 's', messageId: 'm', auto: false }))
    assert.deepEqual(replay.json, { ok: true, url: 'https://cdn.example/snap.mp3', cached: true })
  } finally { server.close() }
})
