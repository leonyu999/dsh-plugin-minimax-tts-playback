import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RateLimiter, WINDOW_LIMIT, WINDOW_MS } from '../src/ratelimit.mjs'

test('spec 短时间大量请求: the 31st acquisition within the window is refused', () => {
  const limiter = new RateLimiter()
  for (let i = 0; i < WINDOW_LIMIT; i++) {
    assert.equal(limiter.tryAcquire(), true, `acquisition ${i + 1} passes`)
  }
  assert.equal(limiter.tryAcquire(), false, '31st refused')
})

test('after the window passes, acquisition recovers', () => {
  let t = 0
  const limiter = new RateLimiter({ now: () => t })
  for (let i = 0; i < WINDOW_LIMIT; i++) limiter.tryAcquire()
  assert.equal(limiter.tryAcquire(), false)
  t += WINDOW_MS + 1
  assert.equal(limiter.tryAcquire(), true, 'recovered past the window')
})

test('cache hits do not consume quota: a release frees the slot', () => {
  const limiter = new RateLimiter()
  for (let i = 0; i < WINDOW_LIMIT; i++) limiter.tryAcquire()
  assert.equal(limiter.tryAcquire(), false)
  limiter.release() // the route releases the slot its cache-hit request acquired
  assert.equal(limiter.tryAcquire(), true)
})

test('a cache hit leaves no stamp behind: it never steals a slot from the next window', () => {
  let t = 0
  const limiter = new RateLimiter({ now: () => t })
  for (let i = 0; i < WINDOW_LIMIT - 1; i++) limiter.tryAcquire() // 29 real calls at t=0
  t = WINDOW_MS * 0.75 // 45s later
  assert.equal(limiter.tryAcquire(), true, 'cache-hit request acquires the 30th slot')
  limiter.release() // must return ITS OWN stamp (the newest), not the oldest one
  // Every real stamp has now expired; a release that dropped the oldest stamp
  // would leave the 45s one behind and admit only 29 of the next 30 real calls.
  t = WINDOW_MS + 1
  let admitted = 0
  for (let i = 0; i < WINDOW_LIMIT; i++) if (limiter.tryAcquire()) admitted++
  assert.equal(admitted, WINDOW_LIMIT, 'the whole window is free again')
})

test('defaults: 30 per 60s sliding window', () => {
  assert.equal(WINDOW_LIMIT, 30)
  assert.equal(WINDOW_MS, 60_000)
})

test('the window slides: only recent stamps count', () => {
  let t = 0
  const limiter = new RateLimiter({ now: () => t })
  for (let i = 0; i < WINDOW_LIMIT; i++) limiter.tryAcquire()
  t += WINDOW_MS / 2
  assert.equal(limiter.tryAcquire(), false, 'half-window still saturated')
  t += WINDOW_MS / 2 + 1 // the first batch is now outside the window
  assert.equal(limiter.tryAcquire(), true)
})
