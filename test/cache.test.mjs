import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cacheKey, SynthesisCache, CACHE_CAPACITY, CACHE_TTL_MS } from '../src/cache.mjs'

test('cache key changes with every voice parameter (config change invalidates)', () => {
  const base = { model: 'm', voiceId: 'v', speed: 1, vol: 1, pitch: 0, languageBoost: 'auto', text: 't' }
  const key = cacheKey(base)
  assert.equal(cacheKey({ ...base }), key, 'same params → same key')
  assert.notEqual(cacheKey({ ...base, voiceId: 'other' }), key, 'voice change → new key')
  assert.notEqual(cacheKey({ ...base, model: 'hd' }), key)
  assert.notEqual(cacheKey({ ...base, speed: 1.3 }), key)
  assert.notEqual(cacheKey({ ...base, vol: 2 }), key, 'volume change → new key (regression)')
  assert.notEqual(cacheKey({ ...base, pitch: 3 }), key)
  assert.notEqual(cacheKey({ ...base, languageBoost: 'zh' }), key, 'language_boost change → new key (regression)')
  assert.notEqual(cacheKey({ ...base, text: 't2' }), key)
})

test('hit returns cached:true; spec 修改音色后缓存失效 never hits the old entry', () => {
  const clock = (() => { let t = 0; return { now: () => t, tick: ms => { t += ms } } })()
  const cache = new SynthesisCache({ now: clock.now })
  const key = cacheKey({ model: 'm', voiceId: 'v', speed: 1, pitch: 0, text: 't' })
  cache.set(key, 'https://cdn/audio.mp3')
  const hit = cache.get(key)
  assert.equal(hit.cached, true)
  assert.equal(hit.url, 'https://cdn/audio.mp3')
  const other = cacheKey({ model: 'm', voiceId: 'changed', speed: 1, pitch: 0, text: 't' })
  assert.equal(cache.get(other).cached, false)
})

test('expired entries do not hit (TTL 20h)', () => {
  const clock = (() => { let t = 0; return { now: () => t, tick: ms => { t += ms } } })()
  const cache = new SynthesisCache({ now: clock.now })
  const key = cacheKey({ model: 'm', voiceId: 'v', speed: 1, pitch: 0, text: 't' })
  cache.set(key, 'https://cdn/audio.mp3')
  clock.tick(CACHE_TTL_MS - 1)
  assert.equal(cache.get(key).cached, true, 'still fresh at TTL-1')
  clock.tick(1)
  assert.equal(cache.get(key).cached, false, 'expired at TTL')
})

test('past the capacity, the oldest entry is evicted', () => {
  const cache = new SynthesisCache({ capacity: 3 })
  const params = i => cacheKey({ model: 'm', voiceId: 'v', speed: 1, pitch: 0, text: `t${i}` })
  cache.set(params(1), 'u1')
  cache.set(params(2), 'u2')
  cache.set(params(3), 'u3')
  assert.equal(cache.get(params(1)).cached, true)
  cache.set(params(4), 'u4') // evicts params(2): params(1) was refreshed by the get
  assert.equal(cache.get(params(2)).cached, false, 'oldest evicted')
  assert.equal(cache.get(params(1)).cached, true)
  assert.equal(cache.get(params(3)).cached, true)
  assert.equal(cache.get(params(4)).cached, true)
})

test('defaults: capacity 200, TTL 20h', () => {
  assert.equal(CACHE_CAPACITY, 200)
  assert.equal(CACHE_TTL_MS, 20 * 60 * 60 * 1000)
})
