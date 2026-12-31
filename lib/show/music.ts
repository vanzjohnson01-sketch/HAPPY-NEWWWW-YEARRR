import { clamp } from './math'

export interface MusicTrack {
  title: string
  url: string
  objectUrl?: boolean
}

/**
 * Configurable local soundtrack playlist served from `/music/` (static `public/music/` + `./music/` fallback).
 * Supports `.mp3`, `.wav`, and `.ogg` tracks — drop files into `public/music/` or `./music/`.
 */
export const MUSIC_CONFIG: MusicTrack[] = [
  { title: 'Midnight Spark Anthem I', url: '/music/ssstik.io_1798199892195.mp3' },
  { title: 'Midnight Spark Anthem II', url: '/music/ssstik.io_1798200162665.mp3' },
]

export interface AudioBands {
  subBass: number
  mids: number
  highs: number
  subBassPeak: boolean
  midPeak: boolean
  highPeak: boolean
}

export type MusicStatus = 'loading' | 'ready' | 'playing' | 'fallback'

export interface MusicSnapshot {
  status: MusicStatus
  needsGesture: boolean
  tracks: Array<{ title: string; url: string }>
  trackIndex: number
  trackTitle: string
  volume: number
  muted: boolean
  isSynthFallback: boolean
}

interface Deck {
  audio: HTMLAudioElement
  source: MediaElementAudioSourceNode | null
  gain: GainNode | null
}

const CROSSFADE_SEC = 2.4
const SYNTH_TRACK_INDEX = -1

/** Emotional cinematic chord progression (Dm9 -> Bbmaj7 -> Fadd9 -> C6/9) for fallback soundtrack. */
const CHORD_PROGRESSION: Array<{ bass: number; pad: number[]; arp: number[] }> = [
  {
    bass: 36.71, // D1
    pad: [146.83, 220.0, 261.63, 329.63, 349.23], // Dm9
    arp: [587.33, 698.46, 880.0, 1046.5, 1318.51, 1760.0],
  },
  {
    bass: 29.14, // Bb0
    pad: [116.54, 174.61, 220.0, 293.66, 349.23], // Bbmaj7
    arp: [587.33, 698.46, 880.0, 1174.66, 1396.91, 1760.0],
  },
  {
    bass: 43.65, // F1
    pad: [174.61, 220.0, 261.63, 329.63, 392.0], // Fadd9
    arp: [523.25, 659.25, 698.46, 880.0, 1046.5, 1567.98],
  },
  {
    bass: 32.7, // C1
    pad: [130.81, 196.0, 220.0, 293.66, 329.63], // C6/9
    arp: [523.25, 587.33, 659.25, 783.99, 1046.5, 1318.51],
  },
]

function prettifyTitle(raw: string, fallbackIndex: number): string {
  const clean = raw.replace(/\.(mp3|wav|ogg|m4a|flac)$/i, '').trim()
  if (!clean || /^ssstik\.io_/i.test(clean)) {
    return `Midnight Spark Anthem ${fallbackIndex === 0 ? 'I' : fallbackIndex === 1 ? 'II' : fallbackIndex + 1}`
  }
  return clean.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
}

function configurePlaybackAudioSession() {
  if (typeof navigator === 'undefined') return
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } }
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback'
    }
  } catch {
    // Ignore unsupported audioSession API
  }
}

/**
 * On mobile devices, iOS/Safari, and in-app QR scanner WebViews, routing `<audio>` through
 * `createMediaElementSource()` can output silence (WebKit streaming bug, iOS hardware silent-switch
 * muting Web Audio, or suspended AudioContext). Native `<audio>` playback is 100% reliable there.
 */
function shouldUseNativeAudio(): boolean {
  if (typeof navigator === 'undefined') return true
  const ua = navigator.userAgent || ''
  const isMobile = /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua)
  const isWebView = /wv|FBAN|FBAV|Instagram|Line|MicroMessenger|Twitter|Snapchat|TikTok/i.test(ua)
  return isMobile || isIOS || isSafari || isWebView
}

function isMediaSourceError(err: unknown, audio?: HTMLAudioElement | null): boolean {
  if (audio?.error) return true
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name)
    return name === 'NotSupportedError'
  }
  return false
}

/**
 * Continuous music engine built for instant desktop AND mobile/QR-code playback:
 * - Native `<audio>` output on iOS, Android, Safari, and QR in-app WebViews (bypasses silent-switch & WebKit bugs)
 * - Dual-deck Web Audio `AnalyserNode` crossfading on desktop browsers
 * - Synchronous user-gesture unlock chain (never breaks activation with `await` before `.play()`)
 * - Built-in Web Audio API Cinematic Fallback Soundtrack if local audio files are unavailable
 */
export class MusicEngine {
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private masterGain: GainNode | null = null
  private compressor: DynamicsCompressorNode | null = null
  private freqData: Uint8Array<ArrayBuffer> | null = null

  private decks: [Deck, Deck] | null = null
  private activeDeckIdx: 0 | 1 = 0
  private useNativeAudio: boolean
  private crossfading = false
  private crossfadeToken = 0
  private failedTracks = new Set<number>()
  private bootWatchdog: number | null = null
  private disposed = false

  // Built-in Web Audio API Cinematic Fallback Soundtrack nodes
  private synthBus: GainNode | null = null
  private synthPadFilter: BiquadFilterNode | null = null
  private synthPadOscs: OscillatorNode[] = []
  private synthDelayL: DelayNode | null = null
  private synthDelayR: DelayNode | null = null
  private synthTimer: number | null = null
  private synthActive = false
  private synthStep = 0
  private synthStartClock = 0

  private playlist: MusicTrack[] = [...MUSIC_CONFIG]
  private trackIndex = 0
  private status: MusicStatus = 'loading'
  private needsGesture = false
  private muted = false
  private volume = 0.85
  private onSnapshot?: (snapshot: MusicSnapshot) => void

  private avgBass = 0.24
  private avgMids = 0.2
  private avgHighs = 0.14
  private lastBassPeakAt = -10
  private lastMidPeakAt = -10
  private lastHighPeakAt = -10

  readonly bands: AudioBands = {
    subBass: 0,
    mids: 0,
    highs: 0,
    subBassPeak: false,
    midPeak: false,
    highPeak: false,
  }

  constructor(onSnapshot?: (snapshot: MusicSnapshot) => void) {
    this.onSnapshot = onSnapshot
    this.useNativeAudio = shouldUseNativeAudio()
    if (typeof window !== 'undefined') {
      this.ensureDecks()
      this.prepareInitialDeck()
      void this.discoverServerTracks()
      this.tryAutoplayOnBoot()
    }
  }

  get currentTime(): number | null {
    if (this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX) {
      if (!this.synthActive || !this.ctx || this.ctx.state !== 'running') return null
      return Math.max(0, this.ctx.currentTime - this.synthStartClock)
    }
    const deck = this.activeDeck
    if (!deck || this.status !== 'playing' || deck.audio.paused || !Number.isFinite(deck.audio.currentTime)) {
      return null
    }
    return deck.audio.currentTime
  }

  get isPlaying(): boolean {
    if (this.muted || this.volume <= 0.001) return false
    if (this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX) {
      return this.synthActive && this.ctx?.state === 'running'
    }
    return this.status === 'playing' && !(this.activeDeck?.audio.paused ?? true)
  }

  get isLocalAudioPlaying(): boolean {
    return this.isPlaying && this.trackIndex !== SYNTH_TRACK_INDEX
  }

  get currentTrackTitle(): string {
    if (this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX) {
      return 'Cinematic Synth (Live)'
    }
    return this.playlist[this.trackIndex]?.title ?? 'Midnight Spark'
  }

  get snapshot(): MusicSnapshot {
    return {
      status: this.status,
      needsGesture: this.needsGesture,
      tracks: this.playlist.map((t) => ({ title: t.title, url: t.url })),
      trackIndex: this.trackIndex,
      trackTitle: this.currentTrackTitle,
      volume: this.volume,
      muted: this.muted,
      isSynthFallback: this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX,
    }
  }

  private get activeDeck(): Deck | null {
    return this.decks ? this.decks[this.activeDeckIdx] : null
  }

  private get inactiveDeck(): Deck | null {
    return this.decks ? this.decks[this.activeDeckIdx === 0 ? 1 : 0] : null
  }

  private emitSnapshot() {
    if (this.disposed) return
    this.onSnapshot?.(this.snapshot)
  }

  private clearBootWatchdog() {
    if (this.bootWatchdog !== null) {
      window.clearTimeout(this.bootWatchdog)
      this.bootWatchdog = null
    }
  }

  private syncDeckNativeLevels() {
    if (!this.decks) return
    for (let i = 0; i < 2; i++) {
      const audio = this.decks[i].audio
      const active = i === this.activeDeckIdx
      if (this.useNativeAudio) {
        audio.muted = this.muted || !active
        try {
          audio.volume = this.muted || !active ? 0 : this.volume
        } catch {
          // iOS Safari treats HTMLAudioElement.volume as read-only
        }
      } else {
        audio.muted = false
        try {
          audio.volume = 1
        } catch {
          // ignore
        }
      }
    }
  }

  private prepareInitialDeck() {
    const deck = this.activeDeck
    const first = this.playlist[0]
    if (!deck || !first) return
    deck.audio.src = first.url
    deck.audio.loop = this.playlist.length <= 1
    this.syncDeckNativeLevels()
  }

  /** Discover extra tracks from `/api/music` in the background without interrupting playback. */
  private async discoverServerTracks() {
    if (typeof window === 'undefined') return
    try {
      const res = await fetch('/api/music', { cache: 'no-store' })
      if (!res.ok || this.disposed) return
      const data = (await res.json()) as { tracks?: MusicTrack[] }
      if (!Array.isArray(data.tracks) || data.tracks.length === 0) return

      const discovered: MusicTrack[] = data.tracks.map((t, i) => ({
        title: prettifyTitle(t.title, i),
        url: t.url.startsWith('./') ? t.url.slice(1) : t.url,
      }))

      // Preserve currently playing/loaded track index if its URL still exists
      const currentUrl = this.playlist[this.trackIndex]?.url
      this.playlist = discovered
      const matchedIdx = currentUrl ? this.playlist.findIndex((t) => t.url === currentUrl) : 0
      if (this.trackIndex !== SYNTH_TRACK_INDEX) {
        this.trackIndex = matchedIdx >= 0 ? matchedIdx : 0
      }
      if (this.activeDeck) {
        this.activeDeck.audio.loop = this.playlist.length <= 1
      }
      this.emitSnapshot()
    } catch {
      // Running via file:// or static hosting without API — keep MUSIC_CONFIG
    }
  }

  /** Attempt immediate autoplay on boot; if mobile/QR browser blocks it, expose `needsGesture` within milliseconds. */
  private tryAutoplayOnBoot() {
    const deck = this.activeDeck
    if (!deck || this.playlist.length === 0) {
      this.activateSynthFallback()
      return
    }

    configurePlaybackAudioSession()

    if (!this.useNativeAudio) {
      const ok = this.ensureGraph()
      if (ok && this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {})
      }
    }

    this.syncDeckNativeLevels()

    // Watchdog: some mobile QR WebViews leave play() unsettled before a user gesture
    this.clearBootWatchdog()
    this.bootWatchdog = window.setTimeout(() => {
      this.bootWatchdog = null
      if (this.disposed) return
      if (this.status !== 'playing' && this.status !== 'fallback') {
        this.status = 'ready'
        this.needsGesture = true
        this.emitSnapshot()
      }
    }, 650)

    try {
      const playPromise = deck.audio.play()
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (this.disposed) return
            this.clearBootWatchdog()
            // On desktop Web Audio mode, ensure AudioContext actually started running too
            if (!this.useNativeAudio && this.ctx && this.ctx.state !== 'running') {
              deck.audio.pause()
              this.status = 'ready'
              this.needsGesture = true
              this.emitSnapshot()
              return
            }
            this.status = 'playing'
            this.needsGesture = false
            this.emitSnapshot()
          })
          .catch((err) => {
            if (this.disposed) return
            this.clearBootWatchdog()
            if (isMediaSourceError(err, deck.audio)) {
              this.handleTrackFailure(this.trackIndex, false)
            } else {
              this.status = 'ready'
              this.needsGesture = true
              this.emitSnapshot()
            }
          })
      } else {
        this.clearBootWatchdog()
        this.status = 'playing'
        this.needsGesture = false
        this.emitSnapshot()
      }
    } catch {
      this.clearBootWatchdog()
      this.status = 'ready'
      this.needsGesture = true
      this.emitSnapshot()
    }
  }

  private handleTrackFailure(failedIdx: number, fromUserGesture: boolean) {
    this.failedTracks.add(failedIdx)
    for (let offset = 1; offset < this.playlist.length; offset++) {
      const nextIdx = (failedIdx + offset) % this.playlist.length
      if (!this.failedTracks.has(nextIdx)) {
        this.trackIndex = nextIdx
        const deck = this.activeDeck
        if (deck) {
          deck.audio.src = this.playlist[nextIdx].url
          deck.audio.loop = this.playlist.length <= 1
          if (fromUserGesture) {
            this.playActiveDeckSync()
          } else {
            this.tryAutoplayOnBoot()
          }
          return
        }
      }
    }
    // Every MP3 track failed to load — activate built-in Web Audio Cinematic Synth fallback
    this.activateSynthFallback()
  }

  private ensureDecks() {
    if (this.decks) return
    const makeAudio = (deckIdx: 0 | 1): Deck => {
      const audio = document.createElement('audio')
      audio.preload = 'auto'
      audio.loop = false
      audio.setAttribute('playsinline', '')
      audio.setAttribute('webkit-playsinline', '')
      ;(audio as HTMLAudioElement & { playsInline?: boolean }).playsInline = true
      // Only set crossOrigin when using Web Audio MediaElementSource on desktop
      if (!this.useNativeAudio) {
        audio.crossOrigin = 'anonymous'
      }
      audio.addEventListener('ended', () => {
        if (this.disposed) return
        if (deckIdx !== this.activeDeckIdx) return
        if (this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX) return
        if (this.playlist.length > 1) {
          if (this.useNativeAudio) {
            // Reuse the SAME blessed <audio> element on mobile/iOS so track 2 never hits NotAllowedError
            const nextIdx = (this.trackIndex + 1) % this.playlist.length
            this.trackIndex = nextIdx
            audio.src = this.playlist[nextIdx].url
            audio.currentTime = 0
            this.syncDeckNativeLevels()
            void audio
              .play()
              .then(() => {
                this.status = 'playing'
                this.needsGesture = false
                this.emitSnapshot()
              })
              .catch(() => {
                this.status = 'ready'
                this.needsGesture = true
                this.emitSnapshot()
              })
          } else {
            void this.crossfadeToNext(1.2)
          }
        } else {
          audio.currentTime = 0
          this.playActiveDeckSync()
        }
      })
      audio.addEventListener('error', () => {
        if (this.disposed) return
        if (deckIdx !== this.activeDeckIdx) return
        if (!audio.getAttribute('src')) return
        if (this.status === 'playing' || this.status === 'loading') {
          this.handleTrackFailure(this.trackIndex, this.status === 'playing')
        }
      })
      return { audio, source: null, gain: null }
    }
    this.decks = [makeAudio(0), makeAudio(1)]
  }

  private ensureGraph(): boolean {
    if (this.ctx) return true
    if (typeof window === 'undefined') return false
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return false
    try {
      const ctx = new Ctor()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      analyser.smoothingTimeConstant = 0.76

      const masterGain = ctx.createGain()
      masterGain.gain.value = this.muted ? 0 : this.volume

      const compressor = ctx.createDynamicsCompressor()
      compressor.threshold.value = -10
      compressor.knee.value = 18
      compressor.ratio.value = 4
      compressor.attack.value = 0.005
      compressor.release.value = 0.22

      // Route analyser BEFORE masterGain so 3-band reactivity stays vibrant at any volume
      analyser.connect(masterGain)
      masterGain.connect(compressor)
      compressor.connect(ctx.destination)

      this.ctx = ctx
      this.analyser = analyser
      this.masterGain = masterGain
      this.compressor = compressor
      this.freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))

      if (!this.useNativeAudio) {
        this.connectDecksToGraph()
      }
      return true
    } catch {
      this.ctx = null
      this.analyser = null
      this.useNativeAudio = true
      return false
    }
  }

  private connectDecksToGraph() {
    if (this.useNativeAudio || !this.ctx || !this.analyser || !this.decks) return
    for (let i = 0; i < 2; i++) {
      const deck = this.decks[i]
      if (!deck.source) {
        try {
          deck.source = this.ctx.createMediaElementSource(deck.audio)
          deck.gain = this.ctx.createGain()
          deck.gain.gain.value = i === this.activeDeckIdx ? 1 : 0
          deck.source.connect(deck.gain)
          deck.gain.connect(this.analyser)
        } catch {
          // Fallback to native playback if MediaElementSource cannot be created
          this.useNativeAudio = true
          this.syncDeckNativeLevels()
          return
        }
      }
    }
  }

  /**
   * Synchronously initiate playback on the active deck (MUST NOT `await` before `.play()` so mobile
   * browsers preserve user gesture activation!).
   */
  private playActiveDeckSync(): Promise<boolean> {
    this.ensureDecks()
    const deck = this.activeDeck
    if (!deck) return Promise.resolve(false)

    configurePlaybackAudioSession()

    const track = this.playlist[this.trackIndex] ?? this.playlist[0]
    if (!track) {
      this.activateSynthFallback()
      return Promise.resolve(this.synthActive)
    }

    if (!deck.audio.getAttribute('src')) {
      deck.audio.src = track.url
      deck.audio.loop = this.playlist.length <= 1
    }

    if (!this.useNativeAudio) {
      this.ensureGraph()
      this.connectDecksToGraph()
      if (this.ctx) {
        const state = this.ctx.state as string
        if (state === 'suspended' || state === 'interrupted') {
          void this.ctx.resume().catch(() => {})
        }
        if (deck.gain) {
          deck.gain.gain.cancelScheduledValues(this.ctx.currentTime)
          deck.gain.gain.setValueAtTime(1, this.ctx.currentTime)
        }
        const other = this.inactiveDeck
        if (other?.gain) {
          other.gain.gain.cancelScheduledValues(this.ctx.currentTime)
          other.gain.gain.setValueAtTime(0, this.ctx.currentTime)
        }
      }
    }

    this.syncDeckNativeLevels()
    this.clearBootWatchdog()

    try {
      const playPromise = deck.audio.play()
      if (!playPromise || typeof playPromise.then !== 'function') {
        this.status = 'playing'
        this.needsGesture = false
        this.emitSnapshot()
        return Promise.resolve(true)
      }
      return playPromise
        .then(() => {
          if (this.disposed) return false
          this.status = 'playing'
          this.needsGesture = false
          this.emitSnapshot()
          return true
        })
        .catch((err) => {
          if (this.disposed) return false
          if (isMediaSourceError(err, deck.audio)) {
            this.handleTrackFailure(this.trackIndex, true)
            return this.status === 'fallback' || this.status === 'playing'
          }
          this.status = 'ready'
          this.needsGesture = true
          this.emitSnapshot()
          return false
        })
    } catch {
      this.status = 'ready'
      this.needsGesture = true
      this.emitSnapshot()
      return Promise.resolve(false)
    }
  }

  private tryLoadTrackOnDeck(deck: Deck, track: MusicTrack): Promise<boolean> {
    return new Promise((resolve) => {
      const audio = deck.audio
      let settled = false
      const done = (ok: boolean) => {
        if (settled) return
        settled = true
        audio.removeEventListener('canplay', onReady)
        audio.removeEventListener('loadeddata', onReady)
        audio.removeEventListener('error', onError)
        window.clearTimeout(timer)
        resolve(ok)
      }
      const onReady = () => done(true)
      const onError = () => done(false)
      const timer = window.setTimeout(() => done(!audio.error), 3500)

      audio.addEventListener('canplay', onReady, { once: true })
      audio.addEventListener('loadeddata', onReady, { once: true })
      audio.addEventListener('error', onError, { once: true })
      audio.src = track.url
      audio.load()
    })
  }

  private async executeCrossfadeTo(nextDeckIdx: 0 | 1, durationSec: number) {
    if (!this.decks) return
    const token = ++this.crossfadeToken
    this.crossfading = true
    const outgoing = this.decks[this.activeDeckIdx]
    const incoming = this.decks[nextDeckIdx]

    try {
      this.ensureGraph()
      this.connectDecksToGraph()
      if (this.ctx) {
        const state = this.ctx.state as string
        if (state === 'suspended' || state === 'interrupted') {
          void this.ctx.resume().catch(() => {})
        }
      }
      incoming.audio.currentTime = 0
      const now = this.ctx?.currentTime ?? 0
      const fade = Math.max(0.25, durationSec)

      if (incoming.gain && outgoing.gain && this.ctx) {
        incoming.gain.gain.cancelScheduledValues(now)
        incoming.gain.gain.setValueAtTime(0.0001, now)
        incoming.gain.gain.linearRampToValueAtTime(1, now + fade)

        outgoing.gain.gain.cancelScheduledValues(now)
        outgoing.gain.gain.setValueAtTime(Math.max(0.0001, outgoing.gain.gain.value), now)
        outgoing.gain.gain.linearRampToValueAtTime(0.0001, now + fade)
      }

      await incoming.audio.play()
      this.activeDeckIdx = nextDeckIdx
      this.status = 'playing'
      this.needsGesture = false
      this.emitSnapshot()

      window.setTimeout(() => {
        if (token !== this.crossfadeToken) return
        outgoing.audio.pause()
        outgoing.audio.currentTime = 0
        if (outgoing.gain && this.ctx) {
          outgoing.gain.gain.setValueAtTime(0, this.ctx.currentTime)
        }
        this.crossfading = false
      }, Math.round(fade * 1000) + 80)
    } catch {
      this.activeDeckIdx = nextDeckIdx
      this.crossfading = false
      this.status = 'ready'
      this.needsGesture = true
      this.emitSnapshot()
    }
  }

  private async crossfadeToNext(durationSec = CROSSFADE_SEC) {
    if (this.crossfading || this.playlist.length <= 1 || !this.decks) return
    if (this.useNativeAudio) return
    this.crossfading = true
    const nextTrackIdx = (this.trackIndex + 1) % this.playlist.length
    const nextDeckIdx: 0 | 1 = this.activeDeckIdx === 0 ? 1 : 0
    const ok = await this.tryLoadTrackOnDeck(this.decks[nextDeckIdx], this.playlist[nextTrackIdx])
    if (!ok) {
      this.crossfading = false
      return
    }
    this.trackIndex = nextTrackIdx
    this.decks[nextDeckIdx].audio.loop = false
    await this.executeCrossfadeTo(nextDeckIdx, durationSec)
  }

  // ── Built-In Web Audio API Cinematic Fallback Soundtrack ─────────

  private activateSynthFallback() {
    this.clearBootWatchdog()
    this.status = 'fallback'
    this.trackIndex = SYNTH_TRACK_INDEX
    if (this.decks) {
      for (const d of this.decks) {
        d.audio.pause()
        if (d.gain && this.ctx) d.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08)
      }
    }
    configurePlaybackAudioSession()
    const ok = this.ensureGraph()
    if (!ok || !this.ctx || !this.analyser) {
      this.needsGesture = true
      this.emitSnapshot()
      return
    }
    this.startSynthNodes()
    const state = this.ctx.state as string
    if (state === 'suspended' || state === 'interrupted') {
      void this.ctx
        .resume()
        .then(() => {
          this.needsGesture = this.ctx?.state !== 'running'
          this.synthStartClock = this.ctx?.currentTime ?? 0
          this.emitSnapshot()
        })
        .catch(() => {
          this.needsGesture = true
          this.emitSnapshot()
        })
    } else {
      this.needsGesture = false
      this.emitSnapshot()
    }
  }

  private startSynthNodes() {
    if (!this.ctx || !this.analyser) return
    if (this.synthActive) {
      if (this.synthBus) {
        this.synthBus.gain.setTargetAtTime(0.85, this.ctx.currentTime, 0.45)
      }
      return
    }

    const ctx = this.ctx
    const bus = ctx.createGain()
    bus.gain.setValueAtTime(0.0001, ctx.currentTime)
    bus.gain.linearRampToValueAtTime(0.85, ctx.currentTime + 1.4)
    bus.connect(this.analyser)

    const padFilter = ctx.createBiquadFilter()
    padFilter.type = 'lowpass'
    padFilter.frequency.value = 540
    padFilter.Q.value = 1.1
    padFilter.connect(bus)

    const padMaster = ctx.createGain()
    padMaster.gain.value = 0.24
    padMaster.connect(padFilter)

    const initialChord = CHORD_PROGRESSION[0].pad
    this.synthPadOscs = []
    initialChord.forEach((freq, i) => {
      for (const detune of [-7, 7]) {
        const osc = ctx.createOscillator()
        osc.type = i === 0 ? 'triangle' : i % 2 === 0 ? 'sawtooth' : 'sine'
        osc.frequency.value = freq
        osc.detune.value = detune + (i - 2) * 1.6
        const vGain = ctx.createGain()
        vGain.gain.value = i === 0 ? 0.22 : 0.12
        osc.connect(vGain)
        vGain.connect(padMaster)
        osc.start()
        this.synthPadOscs.push(osc)
      }
    })

    const delayL = ctx.createDelay(1.0)
    delayL.delayTime.value = 0.277
    const delayR = ctx.createDelay(1.0)
    delayR.delayTime.value = 0.416
    const fbL = ctx.createGain()
    fbL.gain.value = 0.36
    const fbR = ctx.createGain()
    fbR.gain.value = 0.34
    const arpTone = ctx.createBiquadFilter()
    arpTone.type = 'highpass'
    arpTone.frequency.value = 1200
    const panL = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain()
    const panR = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain()
    if ('pan' in panL) (panL as StereoPannerNode).pan.value = -0.58
    if ('pan' in panR) (panR as StereoPannerNode).pan.value = 0.58

    delayL.connect(fbL)
    fbL.connect(delayR)
    delayR.connect(fbR)
    fbR.connect(delayL)
    delayL.connect(arpTone)
    delayR.connect(arpTone)
    arpTone.connect(panL)
    arpTone.connect(panR)
    panL.connect(bus)
    panR.connect(bus)

    this.synthBus = bus
    this.synthPadFilter = padFilter
    this.synthDelayL = delayL
    this.synthDelayR = delayR
    this.synthActive = true
    this.synthStep = 0
    this.synthStartClock = ctx.currentTime

    this.scheduleSynthStep()
    this.synthTimer = window.setInterval(() => this.scheduleSynthStep(), 278)
  }

  private scheduleSynthStep() {
    const ctx = this.ctx
    if (!ctx || !this.synthActive || !this.synthBus || ctx.state !== 'running') return

    const step = this.synthStep++
    const chordIdx = Math.floor(step / 16) % CHORD_PROGRESSION.length
    const stepInBar = step % 16
    const chord = CHORD_PROGRESSION[chordIdx]
    const now = ctx.currentTime + 0.02

    if (stepInBar === 0) {
      chord.pad.forEach((freq, i) => {
        const oscA = this.synthPadOscs[i * 2]
        const oscB = this.synthPadOscs[i * 2 + 1]
        if (oscA) oscA.frequency.setTargetAtTime(freq, now, 0.38)
        if (oscB) oscB.frequency.setTargetAtTime(freq, now, 0.38)
      })
      if (this.synthPadFilter) {
        this.synthPadFilter.frequency.cancelScheduledValues(now)
        this.synthPadFilter.frequency.setValueAtTime(380, now)
        this.synthPadFilter.frequency.exponentialRampToValueAtTime(1620, now + 2.8)
        this.synthPadFilter.frequency.exponentialRampToValueAtTime(460, now + 4.35)
      }
    }

    const isStrongBeat = stepInBar === 0 || stepInBar === 8
    const isEchoBeat = stepInBar === 2 || stepInBar === 10
    if (isStrongBeat || isEchoBeat) {
      const sub = ctx.createOscillator()
      sub.type = 'sine'
      const baseF = Math.max(36, chord.bass * (chord.bass < 34 ? 2 : 1))
      sub.frequency.setValueAtTime(isStrongBeat ? 112 : 84, now)
      sub.frequency.exponentialRampToValueAtTime(baseF, now + 0.24)
      const subG = ctx.createGain()
      const amp = isStrongBeat ? 0.56 : 0.34
      subG.gain.setValueAtTime(0.0001, now)
      subG.gain.exponentialRampToValueAtTime(amp, now + 0.014)
      subG.gain.exponentialRampToValueAtTime(0.0001, now + (isStrongBeat ? 0.62 : 0.36))
      sub.connect(subG)
      subG.connect(this.synthBus)
      sub.start(now)
      sub.stop(now + 0.66)
    }

    const arpPattern = [0, 1, 2, 4, 3, 2, 5, 3, 1, 2, 4, 5, 4, 3, 2, 1]
    const noteFreq = chord.arp[arpPattern[stepInBar] % chord.arp.length]
    const arpOsc = ctx.createOscillator()
    arpOsc.type = 'triangle'
    arpOsc.frequency.setValueAtTime(noteFreq, now)
    const harmonic = ctx.createOscillator()
    harmonic.type = 'sine'
    harmonic.frequency.setValueAtTime(noteFreq * 2, now)

    const arpGain = ctx.createGain()
    const accent = stepInBar % 4 === 0 ? 0.11 : 0.068
    arpGain.gain.setValueAtTime(0.0001, now)
    arpGain.gain.exponentialRampToValueAtTime(accent, now + 0.01)
    arpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42)

    const harmGain = ctx.createGain()
    harmGain.gain.value = 0.32

    arpOsc.connect(arpGain)
    harmonic.connect(harmGain)
    harmGain.connect(arpGain)
    arpGain.connect(this.synthBus)
    if (this.synthDelayL && step % 2 === 0) arpGain.connect(this.synthDelayL)
    if (this.synthDelayR && step % 2 === 1) arpGain.connect(this.synthDelayR)

    arpOsc.start(now)
    harmonic.start(now)
    arpOsc.stop(now + 0.45)
    harmonic.stop(now + 0.45)
  }

  private stopSynthFallback() {
    if (!this.synthActive) return
    this.synthActive = false
    if (this.synthTimer !== null) {
      window.clearInterval(this.synthTimer)
      this.synthTimer = null
    }
    if (this.synthBus && this.ctx) {
      this.synthBus.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.12)
    }
    const oscs = this.synthPadOscs
    this.synthPadOscs = []
    window.setTimeout(() => {
      for (const o of oscs) {
        try {
          o.stop()
          o.disconnect()
        } catch {
          // ignore
        }
      }
      this.synthBus?.disconnect()
      this.synthBus = null
      this.synthPadFilter = null
      this.synthDelayL = null
      this.synthDelayR = null
    }, 450)
  }

  // ── Public Controls (Continuous Unstoppable Playback) ────────────

  /**
   * Synchronously unlock and start playback on the user's tap, click, or keypress.
   * Calls `audio.play()` BEFORE any `await` so mobile/iOS/QR WebViews always allow playback.
   */
  unlock(): Promise<boolean> {
    configurePlaybackAudioSession()

    if (this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX) {
      this.ensureGraph()
      if (!this.synthActive) this.startSynthNodes()
      if (this.ctx) {
        const state = this.ctx.state as string
        if (state === 'suspended' || state === 'interrupted') {
          return this.ctx
            .resume()
            .then(() => {
              const running = this.ctx?.state === 'running'
              if (running) {
                this.needsGesture = false
                this.emitSnapshot()
              }
              return running
            })
            .catch(() => false)
        }
        const running = this.ctx.state === 'running'
        if (running) {
          this.needsGesture = false
          this.emitSnapshot()
        }
        return Promise.resolve(running)
      }
      return Promise.resolve(false)
    }

    if (this.status === 'playing' && !this.needsGesture && this.activeDeck && !this.activeDeck.audio.paused) {
      if (!this.useNativeAudio && this.ctx) {
        const state = this.ctx.state as string
        if (state === 'suspended' || state === 'interrupted') {
          void this.ctx.resume().catch(() => {})
        }
      }
      return Promise.resolve(true)
    }

    return this.playActiveDeckSync()
  }

  /** Resume audio cleanly after returning from background / screen lock. */
  resumeIfNeeded() {
    if (this.muted || this.disposed) return
    if (this.status === 'playing' && this.activeDeck?.audio.paused) {
      void this.unlock()
    } else if (this.status === 'fallback' && this.ctx) {
      const state = this.ctx.state as string
      if (state === 'suspended' || state === 'interrupted') {
        void this.unlock()
      }
    }
  }

  /** Load user-selected local audio files (folder or file picker fallback). */
  async loadLocalFiles(fileList: FileList | null): Promise<boolean> {
    if (!fileList || fileList.length === 0) return false
    const audioFiles = Array.from(fileList)
      .filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name))
    if (audioFiles.length === 0) return false

    for (const item of this.playlist) {
      if (item.objectUrl) URL.revokeObjectURL(item.url)
    }

    this.failedTracks.clear()
    this.playlist = audioFiles.map((file, i) => ({
      title: prettifyTitle(file.name, i),
      url: URL.createObjectURL(file),
      objectUrl: true,
    }))
    this.trackIndex = 0
    this.muted = false
    this.stopSynthFallback()
    this.ensureDecks()
    const deck = this.activeDeck
    if (deck) {
      deck.audio.src = this.playlist[0].url
      deck.audio.loop = this.playlist.length <= 1
    }
    this.updateMasterGain()
    return this.playActiveDeckSync()
  }

  /** Switch or crossfade to a specific track index (or -1 for the built-in Cinematic Synth). */
  async selectTrack(index: number) {
    if (index === SYNTH_TRACK_INDEX) {
      this.activateSynthFallback()
      return
    }
    if (index < 0 || index >= this.playlist.length) return
    if (index === this.trackIndex && this.status === 'playing' && !this.activeDeck?.audio.paused) return

    this.ensureDecks()
    this.stopSynthFallback()

    if (this.useNativeAudio) {
      // Reuse Deck 0 synchronously so iOS Safari keeps user activation intact
      this.trackIndex = index
      const deck = this.activeDeck!
      deck.audio.src = this.playlist[index].url
      deck.audio.loop = this.playlist.length <= 1
      deck.audio.currentTime = 0
      await this.playActiveDeckSync()
      return
    }

    const targetDeckIdx: 0 | 1 = this.status === 'playing' ? (this.activeDeckIdx === 0 ? 1 : 0) : this.activeDeckIdx
    const ok = await this.tryLoadTrackOnDeck(this.decks![targetDeckIdx], this.playlist[index])
    if (!ok) {
      this.handleTrackFailure(index, true)
      return
    }
    this.trackIndex = index
    this.decks![targetDeckIdx].audio.loop = this.playlist.length <= 1
    if (this.status === 'playing') {
      await this.executeCrossfadeTo(targetDeckIdx, 0.9)
    } else {
      this.activeDeckIdx = targetDeckIdx
      await this.playActiveDeckSync()
    }
  }

  async nextTrack() {
    if (this.playlist.length === 0) {
      this.activateSynthFallback()
      return
    }
    if (this.trackIndex === SYNTH_TRACK_INDEX) {
      await this.selectTrack(0)
      return
    }
    if (this.playlist.length === 1) {
      this.restartFromZero()
      return
    }
    const nextIdx = (this.trackIndex + 1) % this.playlist.length
    await this.selectTrack(nextIdx)
  }

  restartFromZero() {
    if (this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX) {
      if (this.ctx) this.synthStartClock = this.ctx.currentTime
      void this.unlock()
      return
    }
    const deck = this.activeDeck
    if (!deck) return
    try {
      if (deck.audio.readyState >= 1) {
        deck.audio.currentTime = 0
      }
    } catch {
      // Ignore seek errors before metadata is ready
    }
    void this.playActiveDeckSync()
  }

  /** Align active track playback time when the user scrubs the 5-stage timeline. */
  seekTo(seconds: number) {
    const safeSec = Math.max(0, seconds)
    if (this.status === 'fallback' || this.trackIndex === SYNTH_TRACK_INDEX) {
      if (this.ctx) this.synthStartClock = this.ctx.currentTime - safeSec
      return
    }
    const deck = this.activeDeck
    if (!deck || !Number.isFinite(deck.audio.duration) || deck.audio.duration <= 0.5) return
    try {
      deck.audio.currentTime = safeSec % Math.max(1, deck.audio.duration - 0.4)
    } catch {
      // Ignore seek errors
    }
  }

  setVolume(level: number) {
    this.volume = clamp(level, 0, 1)
    if (this.volume > 0.005 && this.muted) {
      this.muted = false
    }
    this.updateMasterGain()
    if (this.needsGesture && this.volume > 0.005) {
      void this.unlock()
    }
    this.emitSnapshot()
  }

  setMuted(muted: boolean) {
    this.muted = muted
    this.updateMasterGain()
    if (!muted && (this.needsGesture || this.activeDeck?.audio.paused)) {
      void this.unlock()
    }
    this.emitSnapshot()
  }

  private updateMasterGain() {
    this.syncDeckNativeLevels()
    if (!this.masterGain || !this.ctx) return
    const target = this.muted ? 0 : this.volume
    this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime)
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04)
  }

  /** Sample 3 frequency bands (sub-bass, mids, highs), detect peaks, and trigger seamless crossfades. */
  sample(clock: number, dt: number): AudioBands {
    this.bands.subBassPeak = false
    this.bands.midPeak = false
    this.bands.highPeak = false

    // Automatic seamless track crossfade on desktop multi-deck mode
    if (
      !this.useNativeAudio &&
      this.status === 'playing' &&
      this.trackIndex !== SYNTH_TRACK_INDEX &&
      this.playlist.length > 1 &&
      !this.crossfading &&
      this.activeDeck
    ) {
      const audio = this.activeDeck.audio
      if (Number.isFinite(audio.duration) && audio.duration > 4) {
        const remaining = audio.duration - audio.currentTime
        const fadeWindow = Math.min(CROSSFADE_SEC, audio.duration * 0.22)
        if (remaining > 0.05 && remaining <= fadeWindow) {
          void this.crossfadeToNext(remaining)
        }
      }
    }

    // Native mobile/Safari audio playback: drive vibrant rhythm-synced bands from live audio.currentTime
    if (this.useNativeAudio && this.isLocalAudioPlaying) {
      const t = this.activeDeck?.audio.currentTime ?? clock
      const beatPhase = (t * 2.02) % 1 // ~121 BPM upbeat pulse
      const rawBass = Math.pow(Math.max(0, 1 - beatPhase * 2.6), 2) * 0.72 + 0.16
      const rawMids = 0.28 + 0.28 * (0.5 + 0.5 * Math.sin(t * 4.04)) + 0.12 * Math.sin(t * 1.35)
      const rawHighs = 0.18 + 0.24 * Math.pow(0.5 + 0.5 * Math.sin(t * 8.08 + 0.7), 2)

      const smooth = 1 - Math.exp(-dt * 14)
      this.bands.subBass += (rawBass - this.bands.subBass) * smooth
      this.bands.mids += (rawMids - this.bands.mids) * smooth
      this.bands.highs += (rawHighs - this.bands.highs) * smooth

      if (beatPhase < 0.08 && clock - this.lastBassPeakAt > 0.45) {
        this.lastBassPeakAt = clock
        this.bands.subBassPeak = true
      }
      if (rawMids > 0.56 && clock - this.lastMidPeakAt > 0.65) {
        this.lastMidPeakAt = clock
        this.bands.midPeak = true
      }
      if (rawHighs > 0.36 && clock - this.lastHighPeakAt > 0.28) {
        this.lastHighPeakAt = clock
        this.bands.highPeak = true
      }
      return this.bands
    }

    const activeGraph =
      this.analyser &&
      this.freqData &&
      this.ctx?.state === 'running' &&
      !this.muted &&
      this.volume > 0.005 &&
      (this.status === 'playing' || (this.status === 'fallback' && this.synthActive))

    if (!activeGraph) {
      const decay = Math.exp(-dt * 4.5)
      this.bands.subBass *= decay
      this.bands.mids *= decay
      this.bands.highs *= decay
      return this.bands
    }

    this.analyser!.getByteFrequencyData(this.freqData!)
    const sr = this.ctx!.sampleRate || 48000
    const binHz = sr / this.analyser!.fftSize
    const len = this.freqData!.length

    const bandAvg = (loHz: number, hiHz: number) => {
      const i0 = clamp(Math.floor(loHz / binHz), 0, len - 1)
      const i1 = clamp(Math.ceil(hiHz / binHz), i0 + 1, len)
      let sum = 0
      for (let i = i0; i < i1; i++) sum += this.freqData![i]
      return sum / ((i1 - i0) * 255)
    }

    const rawBass = bandAvg(24, 135)
    const rawMids = bandAvg(210, 1950)
    const rawHighs = bandAvg(2500, 11800)

    const smooth = 1 - Math.exp(-dt * 15)
    this.bands.subBass += (rawBass - this.bands.subBass) * smooth
    this.bands.mids += (rawMids - this.bands.mids) * smooth
    this.bands.highs += (rawHighs - this.bands.highs) * smooth

    const envRate = 1 - Math.exp(-dt * 2.3)
    this.avgBass += (rawBass - this.avgBass) * envRate
    this.avgMids += (rawMids - this.avgMids) * envRate
    this.avgHighs += (rawHighs - this.avgHighs) * envRate

    if (rawBass > Math.max(0.42, this.avgBass * 1.24) && clock - this.lastBassPeakAt > 0.32) {
      this.lastBassPeakAt = clock
      this.bands.subBassPeak = true
    }
    if (rawMids > Math.max(0.32, this.avgMids * 1.22) && clock - this.lastMidPeakAt > 0.4) {
      this.lastMidPeakAt = clock
      this.bands.midPeak = true
    }
    if (rawHighs > Math.max(0.24, this.avgHighs * 1.24) && clock - this.lastHighPeakAt > 0.22) {
      this.lastHighPeakAt = clock
      this.bands.highPeak = true
    }

    return this.bands
  }

  dispose() {
    this.disposed = true
    this.clearBootWatchdog()
    this.stopSynthFallback()
    if (this.decks) {
      for (const deck of this.decks) {
        deck.audio.pause()
        deck.audio.removeAttribute('src')
        deck.audio.load()
      }
      this.decks = null
    }
    for (const item of this.playlist) {
      if (item.objectUrl) URL.revokeObjectURL(item.url)
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {})
      this.ctx = null
    }
    this.analyser = null
    this.masterGain = null
    this.compressor = null
  }
}
