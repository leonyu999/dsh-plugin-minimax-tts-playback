/**
 * Host half of the MiniMax speech playback bundle: one HTTP route,
 * `POST /plugins/minimax-tts/speak`, that turns a finalized assistant message
 * into a playable audio URL. Text extraction and cleaning read the session's
 * own event log; synthesis calls MiniMax T2A v2 with the API key resolved
 * through the credentials service (the key never enters a log, error, or
 * response body); results are cached per voice-parameter tuple; a sliding
 * window rate-limits actual provider calls; a live set fed by `session/event`
 * keeps history from being auto-spoken. The Client half (`client.js`) owns
 * the UI: the composer mute toggle and the per-message replay control.
 */

import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Schema from '@deepseek-ai/schemastery'
import { LiveSet } from './src/live.mjs'
import { SynthesisCache } from './src/cache.mjs'
import { RateLimiter } from './src/ratelimit.mjs'
import { synthesize } from './src/provider.mjs'
import { createSpeakHandler } from './src/route.mjs'

/** Cordis function-plugin name. */
export const name = 'minimax-tts-playback'

/** The route carrier, the session store, and credential resolution. */
export const inject = ['webServer', 'sessions', 'credentials']

/** Speech route served on the composition's webserver. */
export const SPEAK_PATH = '/plugins/minimax-tts/speak'

/**
 * Plugin configuration (design D11); values feed the cache key, so a change
 * invalidates prior entries. The five voice parameters are `volatile`
 * (design D1): editable in the plugin page settings form, saved straight into
 * the profile patch, effective on the next synthesis without a reload — the
 * route reads them per request. The deployment parameters below stay plain
 * fields: patch-layer only, effective after the plugin reloads.
 */
export const Config = Schema.object({
  // Patch layer; effective after reload.
  model: Schema.string().default('speech-2.8-turbo').description('MiniMax T2A model (speech-2.8-turbo for latency, speech-2.8-hd for quality)'),
  // Plugin-page form, saved without a reload. `min(1)` keeps the host refusing empty ids.
  voiceId: Schema.string().min(1).default('Chinese (Mandarin)_Warm_Bestie').description('MiniMax voice id').volatile(),
  speed: Schema.number().min(0.5).max(2).step(0.01).default(1).description('Speech rate, 0.5–2').volatile(),
  vol: Schema.number().min(0).max(10).step(0.1).default(1).description('Volume, 0–10').volatile(),
  pitch: Schema.number().min(-12).max(12).step(1).default(0).description('Pitch, −12–12').volatile(),
  languageBoost: Schema.string().default('auto').description('language_boost value (auto or a language code)').volatile(),
  // Patch layer; effective after reload.
  maxChars: Schema.number().min(1).max(9000).step(1).default(3000).description('Maximum spoken characters per message; longer text truncates at a sentence boundary'),
  baseUrl: Schema.string().pattern(/^(?:$|https?:\/\/\S+)$/).default('').description('MiniMax API origin; empty falls back to $MINIMAX_API_HOST, then https://api.minimaxi.com'),
  apiKeyRef: Schema.string().pattern(/^[A-Z][A-Z0-9_]*$/).default('MINIMAX_API_KEY').description('Credential reference name resolved through the credentials service'),
  requestTimeoutMs: Schema.number().min(1000).max(120_000).step(1).default(30_000).description('Per-synthesis deadline in milliseconds'),
})

/**
 * Plugin body: the session-event live set and the synthesis route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {{ model: string, voiceId: import('@deepseek-ai/cordis').Volatile<string>, speed: import('@deepseek-ai/cordis').Volatile<number>, vol: import('@deepseek-ai/cordis').Volatile<number>, pitch: import('@deepseek-ai/cordis').Volatile<number>, languageBoost: import('@deepseek-ai/cordis').Volatile<string>, maxChars: number, baseUrl: string, apiKeyRef: string, requestTimeoutMs: number }} config - validated config; the five voice params are editable in the plugin-page form and effective on save without a reload, the rest are patch-layer and effective after reload.
 */
export function apply(ctx, config) {
  // Auto-speak eligibility: messages this process saw commit (design D4).
  const live = new LiveSet()
  ctx.on('session/event', (session, event) => { live.observe(session, event) })

  const cache = new SynthesisCache()
  const limiter = new RateLimiter()

  // baseUrl: Config → MINIMAX_API_HOST → the public default (design D8).
  const resolveBaseUrl = () => config.baseUrl || process.env.MINIMAX_API_HOST || 'https://api.minimaxi.com'
  // The key resolves per operation and lives only in the call frame.
  const resolveApiKey = async () => {
    const resolved = await ctx.credentials.resolve(credentialRef(config.apiKeyRef))
    return resolved?.value
  }

  const handler = createSpeakHandler({
    sessions: ctx.sessions,
    live,
    limiter,
    cache,
    synthesize,
    resolveApiKey,
    resolveBaseUrl,
    config,
    logger: ctx.logger,
  })
  // WebServer 在进入 handler 之前完成认证与来源检查；`auth: 'required'` 显式声明
  // 该路由只接受已认证的浏览器 Peer（未认证请求由 WebServer 直接返回 401/403）。
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: SPEAK_PATH, handler, auth: 'required' }), `minimax-tts: POST ${SPEAK_PATH}`)
}
