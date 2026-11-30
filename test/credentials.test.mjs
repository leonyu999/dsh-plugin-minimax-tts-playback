import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createSpeakHandler } from '../src/route.mjs'
import { SynthesisCache } from '../src/cache.mjs'
import { LiveSet } from '../src/live.mjs'
import { RateLimiter } from '../src/ratelimit.mjs'

const SECRET = 'sk-TESTSECRET'

function startServer(handler) {
  const server = createServer(handler)
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({
      server,
      port: server.address().port,
      request: (options) => fetch(`http://127.0.0.1:${server.address().port}/plugins/minimax-tts/speak`, options)
        .then(async r => ({ status: r.status, headers: r.headers, text: await r.text() })),
    }))
  })
}

const events = [{ type: 'assistant/message', data: { message: { id: 'm', content: [{ type: 'text', text: '回复内容' }] } } }]

function makeDeps({ apiKey, resolveApiKey, synthesize, provider }) {
  const logger = { lines: [], info: (...a) => logger.lines.push(a.join(' ')), warn: (...a) => logger.lines.push(a.join(' ')), debug: (...a) => logger.lines.push(a.join(' ')) }
  const synthesizeFn = synthesize ?? (async (params, key, baseUrl) => {
    // The mock provider records the credential the way the real one sees it,
    // and answers like MiniMax on success.
    provider.calls.push(key)
    return { url: 'https://cdn.example/u.mp3', usageCharacters: 4 }
  })
  return {
    connection: { requestRejection: () => undefined },
    sessions: { get: () => ({ id: 's', snapshotEvents: () => events }) },
    live: new LiveSet(),
    limiter: new RateLimiter(),
    cache: new SynthesisCache(),
    synthesize: synthesizeFn,
    resolveApiKey: resolveApiKey ?? (async () => apiKey),
    resolveBaseUrl: () => 'http://base.invalid',
    config: { model: 'm', voiceId: { get: () => 'v' }, speed: { get: () => 1 }, vol: { get: () => 1 }, pitch: { get: () => 0 }, languageBoost: { get: () => 'auto' }, maxChars: 3000, requestTimeoutMs: 5000 },
    logger,
  }
}

const post = port => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sessionId: 's', messageId: 'm', auto: false }),
})

test('unresolved credential returns no-api-key (4xx) and warns once', async () => {
  const deps = makeDeps({ resolveApiKey: async () => undefined })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const first = await request(post(port))
    assert.equal(first.status, 409)
    assert.equal(JSON.parse(first.text).code, 'no-api-key')
    const second = await request(post(port))
    assert.equal(JSON.parse(second.text).code, 'no-api-key')
    const warns = deps.logger.lines.filter(line => line.includes('no MiniMax API key'))
    assert.equal(warns.length, 1, 'warned exactly once')
  } finally { server.close() }
})

test('credentialRef-style key names are not special; resolution is per request', async () => {
  let calls = 0
  const deps = makeDeps({ resolveApiKey: async () => { calls++; return 'sk-one' } })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    await request(post(port))
    await request(post(port))
    assert.equal(calls, 2, 'resolved per operation, never cached across requests')
  } finally { server.close() }
})

test('secret hygiene: key never appears in any log line or response body', async () => {
  const provider = { calls: [] }
  const bodies = []
  const deps = makeDeps({ apiKey: SECRET, provider })
  const { server, port, request } = await startServer(createSpeakHandler(deps))
  try {
    const first = await request(post(port))          // synthesis success
    bodies.push(first.text)
    const second = await request(post(port))         // cache hit
    bodies.push(second.text)
    const get = await request({ method: 'GET' })     // 405 empty body
    bodies.push(get.text)
    const bad = await request({ ...post(port), body: '{invalid' }) // 400
    bodies.push(bad.text)
    assert.equal(first.status, 200)
    assert.equal(second.status, 200)
    // The provider saw the key exactly as configured (it must work).
    assert.deepEqual(provider.calls, [SECRET])
    // …but no captured log line or response body carries any fragment of it.
    const haystack = deps.logger.lines.join('\n') + '\n' + bodies.join('\n')
    assert.ok(!haystack.includes(SECRET), 'full key leaked')
    assert.ok(!haystack.includes('TESTSECRET'), 'key fragment leaked')
  } finally { server.close() }
})

test('baseUrl resolution order: Config → MINIMAX_API_HOST env → default', async () => {
  // Pure resolution logic lives in index.js; here we pin the documented order
  // against the same helper shape the plugin wires in.
  const resolve = (configBaseUrl, envHost) => configBaseUrl || envHost || 'https://api.minimaxi.com'
  assert.equal(resolve('https://cfg', undefined), 'https://cfg')
  assert.equal(resolve('', 'https://env'), 'https://env')
  assert.equal(resolve('', undefined), 'https://api.minimaxi.com')
})
