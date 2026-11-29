import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { synthesize, ProviderError } from '../src/provider.mjs'

/** Start a one-shot mock MiniMax server; resolves { url, requests }. */
function startMock(handler) {
  return new Promise(resolve => {
    const requests = []
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        requests.push({ method: req.method, url: req.url, headers: req.headers, body })
        handler(req, res, body)
      })
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, requests }))
  })
}

const params = {
  model: 'speech-2.8-turbo',
  text: '你好',
  voiceId: 'Chinese (Mandarin)_Warm_Bestie',
  speed: 1,
  vol: 1,
  pitch: 0,
  languageBoost: 'auto',
}

test('success: returns the CDN URL and usage characters with a complete request', async () => {
  const { server, port, requests } = await startMock((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({
      base_resp: { status_code: 0, status_msg: 'success' },
      data: { audio: 'https://cdn.example/a.mp3' },
      extra_info: { usage_characters: 42 },
    }))
  })
  try {
    const result = await synthesize(params, 'sk-mock', `http://127.0.0.1:${port}`, 5000)
    assert.equal(result.url, 'https://cdn.example/a.mp3')
    assert.equal(result.usageCharacters, 42)
    const call = requests[0]
    assert.equal(call.method, 'POST')
    assert.equal(call.url, '/v1/t2a_v2')
    assert.equal(call.headers.authorization, 'Bearer sk-mock')
    assert.match(String(call.headers['content-type']), /^application\/json/)
    const body = JSON.parse(call.body)
    assert.deepEqual(body, {
      model: params.model,
      text: params.text,
      stream: false,
      voice_setting: { voice_id: params.voiceId, speed: 1, vol: 1, pitch: 0 },
      audio_setting: { format: 'mp3', sample_rate: 32000, bitrate: 128000, channel: 1 },
      output_format: 'url',
      language_boost: 'auto',
    })
  } finally {
    server.close()
  }
})

test('1004 auth failure raises ProviderError with providerCode', async () => {
  const { server, port } = await startMock((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ base_resp: { status_code: 1004, status_msg: 'invalid api key' } }))
  })
  try {
    await assert.rejects(
      synthesize(params, 'sk-bad', `http://127.0.0.1:${port}`, 5000),
      error => error instanceof ProviderError && error.providerCode === 1004,
    )
  } finally {
    server.close()
  }
})

test('timeout raises (AbortSignal.timeout honored)', async () => {
  const { server, port } = await startMock((req, res) => {
    // Never answer within the deadline.
    setTimeout(() => { try { res.end() } catch {} }, 2000)
  })
  try {
    await assert.rejects(synthesize(params, 'sk-mock', `http://127.0.0.1:${port}`, 50))
  } finally {
    server.close()
  }
})

test('non-JSON body raises', async () => {
  const { server, port } = await startMock((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<html>oops</html>')
  })
  try {
    await assert.rejects(synthesize(params, 'sk-mock', `http://127.0.0.1:${port}`, 5000), /non-JSON/)
  } finally {
    server.close()
  }
})

test('missing data.audio raises', async () => {
  const { server, port } = await startMock((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ base_resp: { status_code: 0 }, data: {} }))
  })
  try {
    await assert.rejects(synthesize(params, 'sk-mock', `http://127.0.0.1:${port}`, 5000), /audio URL/)
  } finally {
    server.close()
  }
})
