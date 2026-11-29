/**
 * MiniMax T2A v2 client: one non-streaming synthesis call returning a
 * playable CDN link. The API key stays inside this module's call frame and
 * never enters a log, error message, or response body.
 * @module minimax-tts-playback/provider
 */

/** Raised for a well-formed provider answer that reports an error. */
export class ProviderError extends Error {
  /**
   * @param {number} providerCode - MiniMax `base_resp.status_code`.
   */
  constructor(providerCode) {
    super(`speech provider reported an error (code ${providerCode})`)
    this.name = 'ProviderError'
    this.providerCode = providerCode
  }
}

/**
 * Synthesize one cleaned text into a playable audio URL.
 * @param {{ model: string, text: string, voiceId: string, speed: number, vol: number, pitch: number, languageBoost: string }} params - voice parameters.
 * @param {string} apiKey - bearer credential; never logged.
 * @param {string} baseUrl - provider origin, no trailing slash.
 * @param {number} timeoutMs - per-request deadline.
 * @returns {Promise<{ url: string, usageCharacters: number | undefined }>} the CDN link and billed characters.
 * @throws {ProviderError} when the provider answers with a nonzero status code.
 * @throws {Error} on network failure, timeout, non-JSON body, or a malformed success frame.
 */
export async function synthesize(params, apiKey, baseUrl, timeoutMs) {
  let response
  try {
    response = await fetch(`${baseUrl}/v1/t2a_v2`, {
      method: 'POST',
      headers: {
        'authorization': `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: params.model,
        text: params.text,
        stream: false,
        voice_setting: {
          voice_id: params.voiceId,
          speed: params.speed,
          vol: params.vol,
          pitch: params.pitch,
        },
        audio_setting: {
          format: 'mp3',
          sample_rate: 32000,
          bitrate: 128000,
          channel: 1,
        },
        output_format: 'url',
        language_boost: params.languageBoost,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    // Timeout (TimeoutError) and network failures read the same to callers:
    // this attempt produced no audio. The key never appears in the message.
    throw new Error(`speech provider request failed: ${error?.name ?? 'Error'}`)
  }
  if (!response.ok) {
    throw new Error(`speech provider request failed: HTTP ${response.status}`)
  }
  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error('speech provider returned a non-JSON body')
  }
  const statusCode = payload?.base_resp?.status_code
  if (statusCode !== 0) {
    throw new ProviderError(statusCode)
  }
  const url = payload?.data?.audio
  if (typeof url !== 'string' || url === '') {
    throw new Error('speech provider response lacks an audio URL')
  }
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('speech provider returned a non-http(s) audio URL')
  }
  const usageCharacters = payload?.extra_info?.usage_characters
  return { url, usageCharacters: typeof usageCharacters === 'number' ? usageCharacters : undefined }
}
