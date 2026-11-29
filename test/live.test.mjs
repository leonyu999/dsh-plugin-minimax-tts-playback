import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LiveSet, LIVE_CAPACITY } from '../src/live.mjs'

const assistantEvent = id => ({ type: 'assistant/message', data: { message: { id } } })

test('a simulated session/event makes the message live', () => {
  const live = new LiveSet()
  live.observe({ id: 's1' }, assistantEvent('m1'))
  assert.equal(live.isLive('s1', 'm1'), true)
})

test('non assistant/message events are not recorded', () => {
  const live = new LiveSet()
  live.observe({ id: 's1' }, { type: 'tool/call', data: { name: 'ls' } })
  live.observe({ id: 's1' }, { type: 'user/message', data: { message: { id: 'm9' } } })
  assert.equal(live.isLive('s1', 'm9'), false)
})

test('a fresh instance (process restart) knows nothing', () => {
  const first = new LiveSet()
  first.observe({ id: 's1' }, assistantEvent('m1'))
  const second = new LiveSet()
  assert.equal(second.isLive('s1', 'm1'), false)
})

test('keys are scoped per session', () => {
  const live = new LiveSet()
  live.observe({ id: 's1' }, assistantEvent('m1'))
  assert.equal(live.isLive('s2', 'm1'), false)
})

test('past the capacity, the oldest key is evicted', () => {
  const live = new LiveSet({ capacity: 2 })
  live.observe({ id: 's1' }, assistantEvent('m1'))
  live.observe({ id: 's1' }, assistantEvent('m2'))
  assert.equal(live.isLive('s1', 'm1'), true)
  live.observe({ id: 's1' }, assistantEvent('m3'))
  assert.equal(live.isLive('s1', 'm1'), false, 'oldest evicted')
  assert.equal(live.isLive('s1', 'm2'), true)
  assert.equal(live.isLive('s1', 'm3'), true)
})

test('capacity default is 500', () => {
  assert.equal(LIVE_CAPACITY, 500)
})
