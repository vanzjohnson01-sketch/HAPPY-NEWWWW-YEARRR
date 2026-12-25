import { clamp } from './math'

export interface MusicTrack {
  title: string
  url: string
  objectUrl?: boolean
}

/**
 * Configurable local soundtrack playlist loaded from `./music/`.
 * Add `.mp3`, `.wav`, or `.ogg` tracks here or drop them into `./music/`.
 */
export const MUSIC_CONFIG: MusicTrack[] = [
  { title: 'Midnight Spark Track 1', url: './music/ssstik.io_1798199892195.mp3' },
  { title: 'Midnight Spark Track 2', url: './music/ssstik.io_1798200162665.mp3' },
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

/**
 * Local `./music/` player with Web Audio API 3-band `AnalyserNode`,
 * folder/file picker fallback, silent preloading, and beat detection.
 */
export class MusicEngine {
  private audio: HTMLAudioElement | null = null
  private ctx: AudioContext | null = null
  private source: MediaElementAudioSourceNode | null = null
  private analyser: AnalyserNode | null = null
  private gain: GainNode | null = null
  private freqData: Uint8Array<ArrayBuffer> | null = null

  private playlist: MusicTrack[] = [...MUSIC_CONFIG]
  private trackIndex = 0
  private status: MusicStatus = 'loading'
  private muted = false
  private baseVolume = 0.78
  private wantPlay = true
  private onStatus?: (status: MusicStatus, trackTitle: string | null) => void

  private avgBass = 0.25
  private avgMids = 0.2
  private avgHighs = 0.15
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

  constructor(onStatus?: (status: MusicStatus, trackTitle: string | null) => void) {
    this.onStatus = onStatus
    void this.preloadFromLocalFolder()
  }

  get currentTime(): number | null {
    if (!this.audio || this.status !== 'playing' || !Number.isFinite(this.audio.currentTime)) {
      return null
    }
    return this.audio.currentTime
  }

  get isPlaying(): boolean {
    return this.status === 'playing' && !this.muted
  }

  get currentTrackTitle(): string | null {
    return this.playlist[this.trackIndex]?.title ?? null
  }

  get trackCount(): number {
    return this.playlist.length
  }

  /** Discover `./music/` files dynamically (if served via HTTP) and silently preload the first working track. */
  private async preloadFromLocalFolder() {
    if (typeof window === 'undefined') return

    // Discover real files from `./music/` when served via HTTP
    try {
      const res = await fetch('/api/music', { cache: 'no-store' })
      if (res.ok) {
        const data = (await res.json()) as { tracks?: MusicTrack[] }
        if (Array.isArray(data.tracks) && data.tracks.length > 0) {
          this.playlist = data.tracks
        }
      }
    } catch {
      // Running via file:// or static server — keep MUSIC_CONFIG as configured
    }

    await this.loadFirstAvailable(0)
  }

  private async loadFirstAvailable(startIndex: number) {
    for (let offset = 0; offset < this.playlist.length; offset++) {
      const idx = (startIndex + offset) % this.playlist.length
      const track = this.playlist[idx]
      const ok = await this.tryLoadTrack(track)
      if (ok) {
        this.trackIndex = idx
        if (this.audio) {
          this.audio.loop = this.playlist.length <= 1
        }
        this.setStatus('ready')
        // Try silent/unmuted autoplay if allowed by browser policy
        await this.tryStartPlayback()
        return
      }
    }
    this.setStatus('fallback')
  }

  private tryLoadTrack(track: MusicTrack): Promise<boolean> {
    return new Promise((resolve) => {
      const audio = this.ensureAudioElement()
      let settled = false
      const done = (ok: boolean) => {
        if (settled) return
        settled = true
        audio.removeEventListener('canplaythrough', onReady)
        audio.removeEventListener('loadeddata', onReady)
        audio.removeEventListener('error', onError)
        window.clearTimeout(timer)
        resolve(ok)
      }
      const onReady = () => done(true)
      const onError = () => done(false)
      const timer = window.setTimeout(() => done(audio.readyState >= 2), 4500)

      audio.addEventListener('canplaythrough', onReady, { once: true })
      audio.addEventListener('loadeddata', onReady, { once: true })
      audio.addEventListener('error', onError, { once: true })
      audio.src = track.url
      audio.load()
    })
  }

  private ensureAudioElement(): HTMLAudioElement {
    if (this.audio) return this.audio
    const audio = document.createElement('audio')
    audio.crossOrigin = 'anonymous'
    audio.preload = 'auto'
    audio.loop = false
    audio.addEventListener('ended', () => {
      if (this.playlist.length > 1) {
        void this.nextTrack()
      } else {
        audio.currentTime = 0
        void this.tryStartPlayback()
      }
    })
    this.audio = audio
    return audio
  }

  private ensureGraph() {
    if (this.ctx || !this.audio) return
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    try {
      const ctx = new Ctor()
      const source = ctx.createMediaElementSource(this.audio)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      analyser.smoothingTimeConstant = 0.78

      const gain = ctx.createGain()
      gain.gain.value = this.muted ? 0 : this.baseVolume

      source.connect(analyser)
      analyser.connect(gain)
      gain.connect(ctx.destination)

      this.ctx = ctx
      this.source = source
      this.analyser = analyser
      this.gain = gain
      this.freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
    } catch {
      this.ctx = null
      this.analyser = null
    }
  }

  private async tryStartPlayback(): Promise<boolean> {
    if (!this.audio || !this.wantPlay || this.muted) return false
    try {
      this.ensureGraph()
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume()
      }
      await this.audio.play()
      this.setStatus('playing')
      return true
    } catch {
      // Autoplay blocked until first gesture — stay ready & wait for unlock()
      if (this.status !== 'fallback') this.setStatus('ready')
      return false
    }
  }

  /** Unlock and start playback on the user's first gesture or "Tap for Music" click. */
  async unlock(): Promise<boolean> {
    this.wantPlay = true
    if (this.status === 'fallback') return false
    if (this.muted) return false
    return this.tryStartPlayback()
  }

  /** Load user-selected local audio files (folder or single file picker fallback). */
  async loadLocalFiles(fileList: FileList | null): Promise<boolean> {
    if (!fileList || fileList.length === 0) return false
    const audioFiles = Array.from(fileList)
      .filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name))
    if (audioFiles.length === 0) return false

    // Revoke any previous object URLs
    for (const item of this.playlist) {
      if (item.objectUrl) URL.revokeObjectURL(item.url)
    }

    this.playlist = audioFiles.map((file) => ({
      title: file.name.replace(/\.(mp3|wav|ogg|m4a|flac)$/i, ''),
      url: URL.createObjectURL(file),
      objectUrl: true,
    }))
    this.trackIndex = 0
    const ok = await this.tryLoadTrack(this.playlist[0])
    if (ok) {
      if (this.audio) {
        this.audio.loop = this.playlist.length <= 1
      }
      this.muted = false
      this.wantPlay = true
      this.setStatus('ready')
      await this.tryStartPlayback()
      return true
    }
    this.setStatus('fallback')
    return false
  }

  async nextTrack() {
    if (this.playlist.length <= 1) return
    const nextIdx = (this.trackIndex + 1) % this.playlist.length
    await this.loadFirstAvailable(nextIdx)
  }

  restartFromZero() {
    if (!this.audio) return
    try {
      this.audio.currentTime = 0
      if (!this.muted && this.status !== 'fallback') {
        void this.tryStartPlayback()
      }
    } catch {
      // Ignore seek errors before metadata is ready
    }
  }

  setPaused(paused: boolean) {
    if (!this.audio || this.status === 'fallback') return
    if (paused) {
      this.audio.pause()
    } else if (!this.muted && this.wantPlay) {
      void this.tryStartPlayback()
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted
    if (this.gain && this.ctx) {
      this.gain.gain.cancelScheduledValues(this.ctx.currentTime)
      this.gain.gain.setTargetAtTime(muted ? 0 : this.baseVolume, this.ctx.currentTime, 0.05)
    }
    if (!muted && this.status !== 'fallback') {
      void this.unlock()
    }
  }

  /** Sample 3 frequency bands (sub-bass, mids, highs) and detect musical peaks every frame. */
  sample(clock: number, dt: number): AudioBands {
    this.bands.subBassPeak = false
    this.bands.midPeak = false
    this.bands.highPeak = false

    if (!this.analyser || !this.freqData || this.status !== 'playing' || this.muted) {
      // Smoothly decay bands when music is silent/paused so visuals stay graceful
      const decay = Math.exp(-dt * 4.5)
      this.bands.subBass *= decay
      this.bands.mids *= decay
      this.bands.highs *= decay
      return this.bands
    }

    this.analyser.getByteFrequencyData(this.freqData)
    const sr = this.ctx?.sampleRate ?? 48000
    const binHz = sr / this.analyser.fftSize
    const len = this.freqData.length

    const bandAvg = (loHz: number, hiHz: number) => {
      const i0 = clamp(Math.floor(loHz / binHz), 0, len - 1)
      const i1 = clamp(Math.ceil(hiHz / binHz), i0 + 1, len)
      let sum = 0
      for (let i = i0; i < i1; i++) sum += this.freqData![i]
      return sum / ((i1 - i0) * 255)
    }

    const rawBass = bandAvg(24, 130)
    const rawMids = bandAvg(220, 1900)
    const rawHighs = bandAvg(2600, 11500)

    const smooth = 1 - Math.exp(-dt * 14)
    this.bands.subBass += (rawBass - this.bands.subBass) * smooth
    this.bands.mids += (rawMids - this.bands.mids) * smooth
    this.bands.highs += (rawHighs - this.bands.highs) * smooth

    const envRate = 1 - Math.exp(-dt * 2.2)
    this.avgBass += (rawBass - this.avgBass) * envRate
    this.avgMids += (rawMids - this.avgMids) * envRate
    this.avgHighs += (rawHighs - this.avgHighs) * envRate

    if (rawBass > Math.max(0.46, this.avgBass * 1.28) && clock - this.lastBassPeakAt > 0.34) {
      this.lastBassPeakAt = clock
      this.bands.subBassPeak = true
    }
    if (rawMids > Math.max(0.36, this.avgMids * 1.24) && clock - this.lastMidPeakAt > 0.42) {
      this.lastMidPeakAt = clock
      this.bands.midPeak = true
    }
    if (rawHighs > Math.max(0.28, this.avgHighs * 1.25) && clock - this.lastHighPeakAt > 0.24) {
      this.lastHighPeakAt = clock
      this.bands.highPeak = true
    }

    return this.bands
  }

  private setStatus(status: MusicStatus) {
    this.status = status
    this.onStatus?.(status, this.currentTrackTitle)
  }

  dispose() {
    if (this.audio) {
      this.audio.pause()
      this.audio.src = ''
      this.audio = null
    }
    for (const item of this.playlist) {
      if (item.objectUrl) URL.revokeObjectURL(item.url)
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {})
      this.ctx = null
    }
    this.source = null
    this.analyser = null
    this.gain = null
  }
}
