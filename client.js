window.__ModuleLoader__.load({
  id: 'dsh-plugin-minimax-tts-playback',
  factory(require) {
    const React = require('react')
    // The host's Tooltip primitive: portals to the document body, flips to
    // stay on screen — the documented requirement for controls inside the
    // docked composer, and the same component the host action rows use.
    const { Tooltip } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    // ---------------------------------------------------------------------------
    // Locale dictionaries. Keys are flat dotted strings, matching the framework
    // convention (see dsh-client-ui-message-feedback). Registered as the
    // 'minimax-tts' namespace; slot entries reference it via `locale`.
    // ---------------------------------------------------------------------------
    const zh = {
      'toggle.muted': '语音播报已静音，点击开启',
      'toggle.unmuted': '语音播报开启，点击静音',
      'replay.idle': '朗读这条回复',
      'replay.playing': '正在播放，点击停止',
      'error.bad-request': '请求无效，语音合成失败',
      'error.payload-too-large': '请求超出大小限制',
      'error.rate-limited': '请求过于频繁，请稍后再试',
      'error.no-api-key': '未配置 MiniMax API Key',
      'error.message-not-found': '找不到这条消息的文本',
      'error.session-not-live': '此会话不在当前进程中，无法朗读',
      'error.skipped-empty': '这条回复没有可朗读的文本',
      'error.skipped-not-live': '当前连接无法重播这条消息',
      'error.provider-error': '语音合成失败',
      'error.network': '网络错误，语音合成失败',
      'error.blocked': '浏览器阻止了自动播放，请再点一次',
      'error.generic': '语音合成失败',
    }
    const en = {
      'toggle.muted': 'Speech playback muted. Turn on',
      'toggle.unmuted': 'Speech playback on. Mute',
      'replay.idle': 'Read this reply aloud',
      'replay.playing': 'Playing. Click to stop',
      'error.bad-request': 'Speech synthesis failed: invalid request',
      'error.payload-too-large': 'Speech synthesis failed: request too large',
      'error.rate-limited': 'Too many requests. Try again shortly',
      'error.no-api-key': 'No MiniMax API key is configured',
      'error.message-not-found': 'No text found for this message',
      'error.session-not-live': 'Playback unavailable: this session is not live',
      'error.skipped-empty': 'Nothing speakable in this reply',
      'error.skipped-not-live': 'Playback unavailable: this message predates this connection',
      'error.provider-error': 'Speech synthesis failed',
      'error.network': 'Speech synthesis failed: network error',
      'error.blocked': 'The browser blocked autoplay. Click again',
      'error.generic': 'Speech synthesis failed',
    }

    // ---------------------------------------------------------------------------
    // Muted state (design D5): `localStorage['minimax-tts.muted']`, '1' by
    // default; the `storage` event syncs other tabs. Read failures (private
    // mode) fall back to muted.
    // ---------------------------------------------------------------------------
    const MUTED_KEY = 'minimax-tts.muted'
    let muted = readMuted()
    const mutedListeners = new Set()

    function readMuted() {
      try {
        const value = localStorage.getItem(MUTED_KEY)
        if (value === '0') return false
        if (value === '1') return true
      } catch {}
      return true
    }

    function isMuted() {
      return muted
    }

    function setMuted(next) {
      muted = next
      try {
        localStorage.setItem(MUTED_KEY, next ? '1' : '0')
      } catch {}
      emitMuted()
    }

    function emitMuted() {
      for (const listener of mutedListeners) listener(muted)
    }

    /** Subscribe to muted-state changes, including the cross-tab `storage` mirror. */
    function subscribeMuted(listener) {
      mutedListeners.add(listener)
      listener(muted)
      return () => mutedListeners.delete(listener)
    }

    /** Window `storage` mirror; apply registers it under ctx.effect with this disposer. */
    function observeStorageEvents() {
      const onStorage = (event) => {
        if (event.key !== MUTED_KEY) return
        const next = event.newValue === '0' ? false : true
        if (next !== muted) {
          muted = next
          emitMuted()
        }
      }
      window.addEventListener('storage', onStorage)
      return () => window.removeEventListener('storage', onStorage)
    }

    // ---------------------------------------------------------------------------
    // Player singleton (design D10): at most one audio plays; a new play stops
    // the old element first. Buttons subscribe per message id for the playing
    // state, and for load errors to retry once with `fresh: true`.
    // ---------------------------------------------------------------------------
    const player = (() => {
      let audio = null
      let playingId = null
      const playingListeners = new Map() // id → Set<cb(playing)>
      const errorListeners = new Map() // id → Set<cb()>

      function emit() {
        for (const [id, listeners] of playingListeners) {
          for (const cb of listeners) cb(id === playingId)
        }
      }

      function stop() {
        if (audio !== null) {
          audio.pause()
          audio.src = ''
          audio = null
        }
        playingId = null
        emit()
      }

      function play(url, id) {
        stop()
        const element = new Audio(url)
        audio = element
        playingId = id
        emit()
        element.onerror = () => {
          if (audio !== element) return
          audio = null
          playingId = null
          emit()
          for (const cb of errorListeners.get(id) ?? []) cb()
        }
        const playing = element.play()
        if (playing !== undefined) {
          playing.catch(() => {
            // Autoplay policy refused; surface `blocked` to the button. The
            // user already sees the idle button, so a click replays.
            if (audio !== element) return
            audio = null
            playingId = null
            emit()
            for (const cb of errorListeners.get(id) ?? []) cb('blocked')
          })
        }
      }

      return {
        play,
        stop,
        get playingId() {
          return playingId
        },
        subscribe(id, cb) {
          let listeners = playingListeners.get(id)
          if (listeners === undefined) {
            listeners = new Set()
            playingListeners.set(id, listeners)
          }
          listeners.add(cb)
          cb(id === playingId)
          return () => {
            listeners.delete(cb)
            if (listeners.size === 0) playingListeners.delete(id)
          }
        },
        subscribeError(id, cb) {
          let listeners = errorListeners.get(id)
          if (listeners === undefined) {
            listeners = new Set()
            errorListeners.set(id, listeners)
          }
          listeners.add(cb)
          return () => {
            listeners.delete(cb)
            if (listeners.size === 0) errorListeners.delete(id)
          }
        },
      }
    })()

    // ---------------------------------------------------------------------------
    // Auto-trigger (design D4): message ids mount-collected in one macrotask
    // are judged in one microtask — exactly one mounting message, unmuted,
    // visible tab, past the 3 s activation grace, and never seen before.
    // ---------------------------------------------------------------------------
    const activatedAt = Date.now()
    const seen = new Set()
    let autoQueue = []
    let autoScheduled = false

    function enqueueAuto(messageId, attempt) {
      autoQueue.push({ messageId, attempt })
      if (autoScheduled) return
      autoScheduled = true
      Promise.resolve().then(() => {
        autoScheduled = false
        const batch = autoQueue
        autoQueue = []
        if (batch.length !== 1) return // page load, session switch, pagination
        const entry = batch[0]
        if (isMuted()) return
        if (document.visibilityState !== 'visible') return
        if (Date.now() - activatedAt <= 3000) return
        if (seen.has(entry.messageId)) return
        seen.add(entry.messageId)
        entry.attempt(true, false)
      })
    }

    // ---------------------------------------------------------------------------
    // Styles: classes carry the `mtt-` prefix (collision safety) and reference
    // only `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-focus-ring-*` /
    // `--dsh-content-font-delta` tokens, the same aliases the host rows use.
    // No ancestor scope: the rules must match elements anywhere they render.
    // ---------------------------------------------------------------------------
    const STYLES = `
.mtt-iconbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.mtt-iconbtn svg {
  width: calc(15px + var(--dsh-content-font-delta, 0px));
  height: calc(15px + var(--dsh-content-font-delta, 0px));
}
@media (hover: hover) {
  .mtt-iconbtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
}
.mtt-iconbtn:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.mtt-iconbtn[data-active] { color: var(--dsw-alias-state-business-primary); }
.mtt-playing svg { animation: mtt-pulse 1.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .mtt-playing svg { animation: none; }
}
@keyframes mtt-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }
.mtt-failure {
  padding-left: 4px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 13px;
  line-height: 20px;
}
`

    // Speaker glyph: filled horn; waves when audible, a slash when muted.
    function speakerSvg(muted) {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          'aria-hidden': true,
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 1.8,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        },
        h('path', { d: 'M4 9.5v5h3l4.5 4v-13l-4.5 4z', fill: 'currentColor', stroke: 'none' }),
        ...(muted
          ? [
              h('line', { x1: 16, y1: 9.5, x2: 21, y2: 14.5 }),
              h('line', { x1: 21, y1: 9.5, x2: 16, y2: 14.5 }),
            ]
          : [
              h('path', { d: 'M15.5 9.2a4.2 4.2 0 0 1 0 5.6' }),
              h('path', { d: 'M18 7a7.5 7.5 0 0 1 0 10' }),
            ]),
      )
    }

    function withTip(label, control, side) {
      return h(Tooltip, { label, side, portal: true, delayMs: 400 }, control)
    }

    // ---------------------------------------------------------------------------
    // MuteToggle — the composer toolbar entry (conversation.input.left).
    // ---------------------------------------------------------------------------
    function MuteToggle({ t }) {
      const [muted, setMutedState] = React.useState(isMuted())
      React.useEffect(() => subscribeMuted(next => setMutedState(next)), [])
      const label = muted ? t('toggle.muted') : t('toggle.unmuted')
      return withTip(
        label,
        h('button', {
          type: 'button',
          className: 'mtt-iconbtn',
          'aria-pressed': !muted ? 'true' : 'false',
          'aria-label': label,
          'data-active': !muted || undefined,
          onClick: () => {
            const next = !isMuted()
            setMuted(next)
            if (next) player.stop() // muting stops whatever is playing
          },
        }, speakerSvg(muted)),
        'top',
      )
    }

    // ---------------------------------------------------------------------------
    // ReplayButton — the assistant-actions entry (conversation.chat.assistant-
    // actions). Idle click speaks explicitly (mute has no say); while playing
    // or with a synthesis in flight, the same button stops/cancels (design D3
    // of fix-tts-concurrent-replay-billing). Load errors retry once with
    // `fresh: true`.
    // ---------------------------------------------------------------------------
    function ReplayButton({ messageId, speak, player: audio, t }) {
      const [playing, setPlaying] = React.useState(false)
      const [pending, setPending] = React.useState(false) // request in flight, audio not started yet
      const [error, setError] = React.useState(null)
      const alive = React.useRef(true)
      const retried = React.useRef(false)
      const errorTimer = React.useRef(null)
      const pendingRef = React.useRef(false) // synchronous in-flight guard: renders lag behind two rapid clicks
      const seqRef = React.useRef(0) // latest issued request; an outcome applies only while its seq is still the latest

      React.useEffect(() => () => {
        alive.current = false
        if (errorTimer.current !== null) window.clearTimeout(errorTimer.current)
      }, [])

      React.useEffect(() => audio.subscribe(messageId, value => {
        if (alive.current) setPlaying(value)
      }), [audio, messageId])

      const showError = React.useCallback(code => {
        if (!alive.current) return
        const key = `error.${code}`
        const known = key in zh || key in en
        setError(known ? t(key) : t('error.generic'))
        if (errorTimer.current !== null) window.clearTimeout(errorTimer.current)
        errorTimer.current = window.setTimeout(() => {
          errorTimer.current = null
          if (alive.current) setError(null)
        }, 4000)
      }, [t])

      const request = React.useCallback((auto, fresh) => {
        // Already in flight: the click path turns a busy button into a cancel,
        // so this guard only backstops double entry in one event turn.
        if (pendingRef.current) return
        setError(null)
        // Each request carries a sequence number; only the latest one may
        // apply its outcome. A cancel advances the counter, so a cancelled
        // request that settles later — even after a re-click issued a newer
        // request — is dropped whole: no play, no error, no state writes.
        const seq = ++seqRef.current
        pendingRef.current = true
        setPending(true)
        Promise.resolve(speak(messageId, auto, fresh)).then(result => {
          if (!alive.current) return
          // Cancelled while in flight: drop the outcome — no play, no error.
          // The host still finishes and caches the synthesis, so the next
          // click replays from cache without a second bill.
          if (seq !== seqRef.current) return
          pendingRef.current = false
          setPending(false)
          if (result && result.ok) {
            audio.play(result.url, messageId)
            return
          }
          const code = result && typeof result.code === 'string' ? result.code : 'network'
          // Auto requests stay silent about their designed skips.
          const silentForAuto = code === 'skipped-empty' || code === 'skipped-not-live' || code === 'session-not-live'
          if (!(auto && silentForAuto)) showError(code)
        }).catch(() => {
          if (!alive.current) return
          if (seq !== seqRef.current) return
          pendingRef.current = false
          setPending(false)
          if (!auto) showError('network')
        })
      }, [audio, messageId, showError, speak])

      // A dead audio link retries once with `fresh: true` (design D3).
      React.useEffect(() => audio.subscribeError(messageId, reason => {
        if (!alive.current) return
        if (reason === 'blocked') {
          showError('blocked')
          return
        }
        if (retried.current) {
          showError('provider-error')
          return
        }
        retried.current = true
        request(false, true)
      }), [audio, messageId, request, showError])

      // Auto-trigger registration (design D4's browser-side gates).
      React.useEffect(() => {
        enqueueAuto(messageId, (auto, fresh) => {
          if (alive.current) request(auto, fresh)
        })
      }, [messageId, request])

      // In flight reads as "playing" (same pulse, same accessible name): to
      // the user both mean "this is about to speak — click to stop/cancel".
      const busy = playing || pending
      const label = busy ? t('replay.playing') : t('replay.idle')
      return h(
        'span',
        { className: 'mtt-replay' },
        withTip(
          label,
          h('button', {
            type: 'button',
            className: `mtt-iconbtn${busy ? ' mtt-playing' : ''}`,
            'aria-label': label,
            'aria-pressed': busy ? 'true' : 'false',
            onClick: () => {
              if (busy) {
                // Stop playback, or cancel an in-flight synthesis; failure to
                // reset here would strand the button in the playing look.
                // Advancing the sequence is the cancel: the in-flight request
                // no longer carries the latest number, so its outcome is dropped.
                seqRef.current++
                audio.stop()
                pendingRef.current = false
                setPending(false)
              } else {
                request(false, false)
              }
            },
          }, speakerSvg(false)),
          'bottom',
        ),
        error !== null && h('span', { className: 'mtt-failure', role: 'status' }, error),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('minimax-tts', { zh, en }), 'minimax-tts: dictionaries')

        ctx.effect(() => {
          const styleEl = document.createElement('style')
          styleEl.className = 'minimax-tts-styles'
          styleEl.textContent = STYLES
          document.head.appendChild(styleEl)
          return () => styleEl.remove()
        }, 'minimax-tts: styles')

        ctx.effect(() => observeStorageEvents(), 'minimax-tts: cross-tab muted sync')

        // Composer toolbar toggle. The comparator ranks list entries ascending
        // by order; 50 places the toggle after other plugins' entries in the
        // left cluster (the framework's own composer controls are siblings of
        // the slot, not competing entries).
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'minimax-tts-toggle',
          order: 50,
          locale: 'minimax-tts',
        }, MuteToggle))

        // Per-message replay control; the injected face carries the speak verb
        // bound to the owning session and the shared player.
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'minimax-tts-replay',
          order: 20,
          locale: 'minimax-tts',
          inject: (sessionId) => ({
            // The message id arrives per call from the owning button; the face
            // binds only the session.
            speak: (messageId, auto, fresh) => fetch('/plugins/minimax-tts/speak', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, messageId, auto: Boolean(auto), fresh: fresh === true }),
              credentials: 'same-origin',
            }).then(response => response.json()),
            player,
          }),
        }, ReplayButton))
      },
    }
  },
})
