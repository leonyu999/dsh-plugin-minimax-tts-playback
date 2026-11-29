/**
 * Sliding-window rate limit over actual synthesis calls. Cache hits are
 * released back by the route, so only billable provider calls consume the
 * window. Guards the counted resource (MiniMax usage_characters) against a
 * validated page script gone abusive.
 * @module minimax-tts-playback/ratelimit
 */

/** Window length and its quota. */
export const WINDOW_MS = 60_000
export const WINDOW_LIMIT = 30

/**
 * One global sliding window: at most `limit` acquisitions per `windowMs`.
 */
export class RateLimiter {
  /** @param {{ limit?: number, windowMs?: number, now?: () => number }} [options] - test seams. */
  constructor({ limit = WINDOW_LIMIT, windowMs = WINDOW_MS, now = Date.now } = {}) {
    this.limit = limit
    this.windowMs = windowMs
    this.now = now
    /** @type {number[]} */ this.stamps = []
  }

  /**
   * Drop timestamps older than the window.
   * @returns {void}
   */
  prune() {
    const cutoff = this.now() - this.windowMs
    while (this.stamps.length > 0 && this.stamps[0] <= cutoff) this.stamps.shift()
  }

  /**
   * Try to consume one slot for an actual synthesis.
   * @returns {boolean} true when the call may proceed.
   */
  tryAcquire() {
    this.prune()
    if (this.stamps.length >= this.limit) return false
    this.stamps.push(this.now())
    return true
  }

  /**
   * Return one slot after a cache hit (the route acquires before the cache
   * lookup, per its documented branch order, and releases on a hit).
   * @returns {void}
   */
  release() {
    this.prune()
    // The route acquires and releases synchronously around a cache lookup,
    // so the stamp to return is the newest one — the one this request pushed.
    // Dropping the oldest instead would leave this request's stamp in the
    // window, so every cache hit would steal one slot from later real synthesis.
    this.stamps.pop()
  }
}
