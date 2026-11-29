/**
 * Pure host-side text handling for speech synthesis: markdown cleaning,
 * sentence-boundary truncation, and assistant-text extraction from session
 * events. No DSH imports — these functions are exercised directly by the unit
 * tests in `test/`.
 * @module minimax-tts-playback/text
 */

/**
 * Strip markdown so the remainder reads as spoken prose: fenced code blocks
 * (with their content), table rows, and image references are dropped
 * entirely; link syntax keeps the link text; heading, blockquote, and list
 * prefixes go away; emphasis markers and backticks go away; three or more
 * consecutive newlines collapse to a paragraph break. Paragraphs stay
 * newline-separated.
 * @param {string} raw - the raw assistant text.
 * @returns {string} the cleaned text.
 */
export function preprocessMarkdown(raw) {
  let text = String(raw ?? '')

  // Fenced code blocks first, contents included. A fence occupies whole
  // lines, so its own lines go away too; an unterminated fence drops
  // everything from its opener to the end.
  text = text.replace(/(?:^|\n)[ \t]*```[^\n]*\n[\s\S]*?(?:\n[ \t]*```[^\n]*(?=\n|$)|$)/g, '')
  // Image references: dropped entirely.
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  // Links: keep the link text.
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  // Table rows (leading pipe), and bare separator rows such as `|---|---|`.
  text = text.replace(/^[ \t]*\|.*$/gm, '')
  // Heading, blockquote, and list prefixes.
  text = text.replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
  text = text.replace(/^[ \t]*>[ \t]?/gm, '')
  text = text.replace(/^[ \t]*[-*+][ \t]+/gm, '')
  text = text.replace(/^[ \t]*\d+[.)][ \t]+/gm, '')
  // Emphasis markers, then any leftover inline backticks (keep content).
  text = text.replace(/\*\*|__/g, '')
  text = text.replace(/\*/g, '')
  text = text.replace(/_/g, '')
  text = text.replace(/`/g, '')
  // Collapse 3+ newlines; trim outer whitespace.
  text = text.replace(/\n{3,}/g, '\n\n')
  return text.trim()
}

/**
 * Truncate beyond the configured maximum at the nearest sentence boundary,
 * appending a fixed notice. The notice is appended only when truncation
 * happened; text at or below the limit passes through unchanged.
 * @param {string} text - cleaned text to bound.
 * @param {number} maxChars - maximum kept characters before the notice.
 * @param {string} [suffix] - notice appended after a truncation.
 * @returns {string} the bounded text.
 */
export function truncateAtSentence(text, maxChars, suffix = '后续内容已省略。') {
  if (text.length <= maxChars) return text
  const window = text.slice(0, maxChars)
  // Last sentence-ending punctuation (or newline) inside the window; cut
  // after it so the boundary reads naturally.
  const boundary = Math.max(
    window.lastIndexOf('。'),
    window.lastIndexOf('！'),
    window.lastIndexOf('？'),
    window.lastIndexOf('.'),
    window.lastIndexOf('!'),
    window.lastIndexOf('?'),
    window.lastIndexOf('\n'),
  )
  const head = boundary >= 0 ? window.slice(0, boundary + 1) : window
  return head + suffix
}

/**
 * Read one assistant message's visible text from a session event snapshot:
 * the LAST `assistant/message` event carrying the id (replacement events
 * override earlier ones), keeping only `text` content blocks joined with a
 * newline. Reasoning and tool-call blocks never reach speech.
 * @param {ReadonlyArray<{ type: string, data: any }>} events - session snapshot events.
 * @param {string} messageId - target assistant message id.
 * @returns {string | null} the raw text, `''` when the message has no text blocks, or null when absent.
 */
export function extractAssistantText(events, messageId) {
  let event
  for (const candidate of events) {
    if (candidate?.type === 'assistant/message' && candidate?.data?.message?.id === messageId) {
      event = candidate
    }
  }
  if (event === undefined) return null
  const content = event.data.message.content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}
