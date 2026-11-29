import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractAssistantText } from '../src/text.mjs'

const message = (id, content) => ({ type: 'assistant/message', data: { message: { id, content } } })

test('multi-step turn: only the targeted message is read', () => {
  const events = [
    message('m1', [{ type: 'text', text: '我来看一下' }]),
    { type: 'tool/call', data: { name: 'ls' } },
    message('m2', [{ type: 'text', text: '最终回复' }]),
  ]
  assert.equal(extractAssistantText(events, 'm2'), '最终回复')
  assert.equal(extractAssistantText(events, 'm1'), '我来看一下')
})

test('tool-call and reasoning blocks are skipped; text blocks joined with newline', () => {
  const events = [
    message('m1', [
      { type: 'reasoning', text: '内部思考' },
      { type: 'text', text: '第一段' },
      { type: 'tool-call', name: 'ls' },
      { type: 'text', text: '第二段' },
    ]),
  ]
  assert.equal(extractAssistantText(events, 'm1'), '第一段\n第二段')
})

test('replacement events: the last event for the id wins', () => {
  const events = [
    message('m1', [{ type: 'text', text: '初版' }]),
    message('m2', [{ type: 'text', text: '别的消息' }]),
    message('m1', [{ type: 'text', text: '替换版' }]),
  ]
  assert.equal(extractAssistantText(events, 'm1'), '替换版')
})

test('unknown id returns null', () => {
  assert.equal(extractAssistantText([], 'm1'), null)
  assert.equal(extractAssistantText([message('m2', [{ type: 'text', text: 'x' }])], 'm1'), null)
})

test('message without text blocks yields empty string (skipped-empty path)', () => {
  const events = [message('m1', [{ type: 'tool-call', name: 'ls' }])]
  assert.equal(extractAssistantText(events, 'm1'), '')
})

test('non assistant/message events are ignored', () => {
  const events = [
    { type: 'user/message', data: { message: { id: 'm1', content: [{ type: 'text', text: '冒充' }] } } },
    message('m1', [{ type: 'text', text: '真身' }]),
  ]
  assert.equal(extractAssistantText(events, 'm1'), '真身')
})
