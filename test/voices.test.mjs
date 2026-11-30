/**
 * Integrity checks over the client's built-in official voice list and its
 * pure helpers (change add-voice-settings-form). `client.js` is a single
 * handwritten browser module with no build step and no React test
 * environment, so the data and pure functions live between markers and are
 * validated here: the voices block is cut out and JSON.parsed; the helpers
 * block is evaluated in a fresh `vm` context and exercised directly.
 * @module minimax-tts-playback/voices-test
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Cut the source between the `// <name>:begin` and `// <name>:end` markers. */
function extractBlock(source, name) {
  const begin = `// ${name}:begin`
  const end = `// ${name}:end`
  const start = source.indexOf(begin)
  if (start === -1) throw new Error(`marker not found: ${begin}`)
  const from = start + begin.length
  const stop = source.indexOf(end, from)
  if (stop === -1) throw new Error(`marker not found: ${end}`)
  return source.slice(from, stop)
}

/** The voice array, parsed out of the marked `const VOICES = [...]` block. */
function parseVoices(source) {
  const block = extractBlock(source, 'minimax-system-voices')
  const arrayText = block.slice(block.indexOf('['), block.lastIndexOf(']') + 1)
  return JSON.parse(arrayText)
}

/** Evaluate the helpers block in a fresh context and return its top-level bindings. */
function evalHelpers(source) {
  const block = extractBlock(source, 'minimax-voices-helpers')
  // A script's completion value carries the bindings out of the context:
  // top-level `const` stays in the global lexical environment, off the sandbox object.
  return vm.runInNewContext(`${block}; ({ groupVoices, isKnownVoice, parseBoundedNumber, VOICE_RANGES })`)
}

test('voice list data: 332 entries, complete fields, unique ids, default voice present, 24 languages', () => {
  const voices = parseVoices(clientSource)
  assert.equal(voices.length, 332)
  const seen = new Set()
  for (const voice of voices) {
    assert.equal(typeof voice.voiceId, 'string')
    assert.equal(typeof voice.language, 'string')
    assert.equal(typeof voice.name, 'string')
    assert.ok(voice.voiceId !== '', 'voiceId non-empty')
    assert.ok(voice.language !== '', 'language non-empty')
    assert.ok(voice.name !== '', 'name non-empty')
    assert.equal(voice.voiceId, voice.voiceId.trim(), 'no leading/trailing whitespace in voiceId')
    assert.equal(seen.has(voice.voiceId), false, `duplicate voiceId: ${voice.voiceId}`)
    seen.add(voice.voiceId)
  }
  assert.equal(seen.has('Chinese (Mandarin)_Warm_Bestie'), true, 'current default voice is listed')
  assert.equal(new Set(voices.map(voice => voice.language)).size, 24)
})

test('groupVoices: Mandarin first, every entry grouped exactly once', () => {
  const voices = parseVoices(clientSource)
  const { groupVoices } = evalHelpers(clientSource)
  const groups = groupVoices(voices)
  // vm-realm arrays carry a foreign prototype; spread into host arrays to compare.
  const languages = [...groups.map(group => group.language)]
  assert.equal(languages[0], 'Chinese (Mandarin)')
  // First-appearance order for the rest, per the official list.
  const expected = []
  for (const voice of voices) {
    if (voice.language !== 'Chinese (Mandarin)' && !expected.includes(voice.language)) expected.push(voice.language)
  }
  assert.deepEqual(languages.slice(1), expected)
  // No entry lost, duplicated, or reordered within its group: the Mandarin
  // group hoists to the front, the rest keep first-appearance order.
  // Array.from lands the elements in a host-realm array (a vm-realm
  // receiver's own flatMap/map would keep returning vm-realm arrays).
  const regrouped = Array.from(groups).flatMap(group => Array.from(group.voices))
  assert.equal(regrouped.length, voices.length)
  const ids = voices.map(voice => voice.voiceId)
  const regroupedIds = regrouped.map(voice => voice.voiceId)
  assert.deepEqual(new Set(regroupedIds), new Set(ids), 'same id set, each exactly once')
  const mandarin = Array.from(groups[0].voices).map(voice => voice.voiceId)
  // Two official Mandarin voices carry no id prefix; the language field is the truth.
  assert.deepEqual(mandarin, voices.filter(voice => voice.language === 'Chinese (Mandarin)').map(voice => voice.voiceId), 'Mandarin entries keep list order')
  const groupsTail = Array.from(groups.slice(1)).flatMap(group => Array.from(group.voices))
  assert.deepEqual(groupsTail.map(voice => voice.voiceId), voices.filter(voice => voice.language !== 'Chinese (Mandarin)').map(voice => voice.voiceId), 'non-Mandarin entries keep list order')
  assert.equal(groups.reduce((sum, group) => sum + group.voices.length, 0), 332)
})

test('isKnownVoice: the default voice is known; a cloned id is not', () => {
  const voices = parseVoices(clientSource)
  const { isKnownVoice } = evalHelpers(clientSource)
  assert.equal(isKnownVoice(voices, 'Chinese (Mandarin)_Warm_Bestie'), true)
  assert.equal(isKnownVoice(voices, 'my-cloned-voice'), false)
})

test('parseBoundedNumber: bounds and integer rules mirror the host schema', () => {
  const { parseBoundedNumber, VOICE_RANGES } = evalHelpers(clientSource)
  const { speed, vol, pitch } = VOICE_RANGES
  // vm-realm objects carry a foreign prototype; assert fields, not identity.
  assert.equal(speed.min, 0.5)
  assert.equal(speed.max, 2)
  assert.equal('integer' in speed, false)
  assert.equal(vol.min, 0)
  assert.equal(vol.max, 10)
  assert.equal('integer' in vol, false)
  assert.equal(pitch.min, -12)
  assert.equal(pitch.max, 12)
  assert.equal(pitch.integer, true)
  assert.equal(parseBoundedNumber('1.3', speed), 1.3)
  assert.equal(parseBoundedNumber('3', speed), undefined, 'above the speed max')
  assert.equal(parseBoundedNumber('abc', speed), undefined, 'not a number')
  assert.equal(parseBoundedNumber('3.5', pitch), undefined, 'pitch must be a whole number')
  assert.equal(parseBoundedNumber('-12', pitch), -12)
})
