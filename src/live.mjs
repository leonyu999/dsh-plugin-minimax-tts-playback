/**
 * Live-set of assistant messages this host process observed committing, fed
 * by `session/event`. Auto-speak requests consult it: a message the process
 * never saw (cold session after restart, history before page load) is not
 * live and is never auto-spoken.
 * @module minimax-tts-playback/live
 */

/** LRU capacity of remembered messages. */
export const LIVE_CAPACITY = 500

/**
 * Bounded map of `${sessionId}:${messageId}` → last-seen timestamp.
 */
export class LiveSet {
  /** @param {{ capacity?: number }} [options] - test seam. */
  constructor({ capacity = LIVE_CAPACITY } = {}) {
    this.capacity = capacity
    /** @type {Map<string, number>} */
    this.seen = new Map()
  }

  /**
   * Record one session event. Only `assistant/message` events leave a trace.
   * @param {{ id: string }} session - the emitting session.
   * @param {{ type: string, data?: { message?: { id?: string } } }} event - the committed event.
   * @returns {void}
   */
  observe(session, event) {
    if (event?.type !== 'assistant/message') return
    const messageId = event?.data?.message?.id
    if (typeof messageId !== 'string' || typeof session?.id !== 'string') return
    const key = `${session.id}:${messageId}`
    this.seen.delete(key)
    this.seen.set(key, Date.now())
    while (this.seen.size > this.capacity) {
      const oldest = this.seen.keys().next().value
      this.seen.delete(oldest)
    }
  }

  /**
   * Whether one assistant message committed while this process was live.
   * @param {string} sessionId - owning session id.
   * @param {string} messageId - assistant message id.
   * @returns {boolean}
   */
  isLive(sessionId, messageId) {
    return this.seen.has(`${sessionId}:${messageId}`)
  }
}
