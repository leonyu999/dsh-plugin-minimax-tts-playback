/**
 * Synthesis-result cache: key = sha256(model|voice|speed|vol|pitch|languageBoost|text),
 * LRU eviction at a cap, TTL-based expiry. A config change (any voice
 * parameter sent to the provider) changes the key, so old entries can never
 * be hit. Process restart clears
 * the cache; a replay then synthesizes once more.
 * @module minimax-tts-playback/cache
 */

import { createHash } from 'node:crypto'

/** Cache capacity (entries) and entry TTL (20h; MiniMax links live 24h). */
export const CACHE_CAPACITY = 200
export const CACHE_TTL_MS = 20 * 60 * 60 * 1000

/**
 * The cache identity of one synthesis request.
 * @param {{ model: string, voiceId: string, speed: number, vol: number, pitch: number, languageBoost: string, text: string }} params - voice parameters and cleaned text.
 * @returns {string} hex sha256 of the parameter tuple.
 */
export function cacheKey({ model, voiceId, speed, vol, pitch, languageBoost, text }) {
  return createHash('sha256').update(`${model}|${voiceId}|${speed}|${vol}|${pitch}|${languageBoost}|${text}`).digest('hex')
}

/**
 * One synthesis URL cache: hit returns `{ cached: true, url }`, expiry and
 * eviction never do. Fresh synthesis replaces an entry under its key.
 */
export class SynthesisCache {
  /** @param {{ capacity?: number, ttlMs?: number, now?: () => number }} [options] - test seams. */
  constructor({ capacity = CACHE_CAPACITY, ttlMs = CACHE_TTL_MS, now = Date.now } = {}) {
    this.capacity = capacity
    this.ttlMs = ttlMs
    this.now = now
    /** @type {Map<string, { url: string, storedAt: number }>} */
    this.entries = new Map()
  }

  /**
   * Look up one key; a hit refreshes its LRU position.
   * @param {string} key - cache key.
   * @returns {{ cached: true, url: string } | { cached: false }} hit or miss.
   */
  get(key) {
    const entry = this.entries.get(key)
    if (entry === undefined) return { cached: false }
    if (this.now() - entry.storedAt >= this.ttlMs) {
      this.entries.delete(key)
      return { cached: false }
    }
    // Re-insert to move the key to the LRU's most-recent position.
    this.entries.delete(key)
    this.entries.set(key, entry)
    return { cached: true, url: entry.url }
  }

  /**
   * Store one synthesis result, evicting the oldest entry past the cap.
   * @param {string} key - cache key.
   * @param {string} url - playable audio URL.
   */
  set(key, url) {
    this.entries.delete(key)
    this.entries.set(key, { url, storedAt: this.now() })
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value
      this.entries.delete(oldest)
    }
  }
}
