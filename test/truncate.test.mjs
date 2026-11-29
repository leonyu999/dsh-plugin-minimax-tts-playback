import { test } from 'node:test'
import assert from 'node:assert/strict'
import { truncateAtSentence } from '../src/text.mjs'

test('spec scenario: text over the limit is cut at a sentence boundary', () => {
  const sentence = '这是第一句话。'.repeat(500) // 3500 chars of sentence-ended prose
  const result = truncateAtSentence(sentence, 3000)
  assert.ok(result.length <= 3000 + '后续内容已省略。'.length, `too long: ${result.length}`)
  assert.ok(result.endsWith('后续内容已省略。'), 'notice appended')
  const head = result.slice(0, -'后续内容已省略。'.length)
  assert.ok(head.length <= 3000, 'kept head within maxChars')
  assert.ok(head.endsWith('。'), 'cut after a sentence boundary')
})

test('no sentence punctuation: hard cut at maxChars', () => {
  const raw = 'a'.repeat(50)
  const result = truncateAtSentence(raw, 10)
  assert.equal(result, 'a'.repeat(10) + '后续内容已省略。')
})

test('exactly at the limit: unchanged, no notice', () => {
  const raw = '一句话。'.repeat(375) // exactly 1500 chars
  assert.equal(truncateAtSentence(raw, 1500), raw)
})

test('short text: unchanged, no notice', () => {
  assert.equal(truncateAtSentence('短文本', 3000), '短文本')
})

test('custom suffix is honored', () => {
  const result = truncateAtSentence('第一句。第二句超长'.padEnd(40, 'x'), 6, '…略')
  assert.ok(result.endsWith('…略'))
})

test('newline counts as a boundary', () => {
  const raw = '第一段\n' + 'b'.repeat(30)
  const result = truncateAtSentence(raw, 20)
  const head = result.slice(0, -'后续内容已省略。'.length)
  assert.ok(head.endsWith('\n'))
})
