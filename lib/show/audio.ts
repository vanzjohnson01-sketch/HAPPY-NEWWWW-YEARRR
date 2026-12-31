import { clamp } from './math'

/**
 * Spatial Web Audio API fireworks sound-effects engine:
 * rocket whooshes, seismic sub-bass supernova booms, crisp pops, sparkling crackles, and countdown beats.
 */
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

export class SoundEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private baseLevel = 0.68
  private userVolume = 0.85
  private muted = false
  private lastBurstAt = 0
  private primed = false

  get isRunning(): boolean {
    return this.ctx?.state === 'running'
  }

  start() {
    configurePlaybackAudioSession()
    if (this.ctx) {
      const state = this.ctx.state as string
      if (state === 'suspended' || state === 'interrupted') {
        void this.ctx.resume().catch(() => {})
      }
      return
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    try {
      const ctx = new Ctor()
      const master = ctx.createGain()
      master.gain.value = this.muted ? 0 : this.baseLevel * this.userVolume
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -14
      limiter.knee.value = 22
      limiter.ratio.value = 5
      limiter.attack.value = 0.004
      limiter.release.value = 0.24
      master.connect(limiter)
      limiter.connect(ctx.destination)
      this.ctx = ctx
      this.master = master
      this.noiseBuffer = this.makeNoise(ctx)
      const state = ctx.state as string
      if (state === 'suspended' || state === 'interrupted') {
        void ctx.resume().catch(() => {})
      }
    } catch {
      this.ctx = null
      this.master = null
    }
  }

  /** Safely unlock suspended/interrupted audio synchronously on the user's tap, click, or keypress. */
  unlock() {
    configurePlaybackAudioSession()
    if (!this.ctx) {
      this.start()
    }
    const ctx = this.ctx
    if (!ctx) return
    const state = ctx.state as string
    if (state === 'suspended' || state === 'interrupted') {
      void ctx.resume().catch(() => {})
    }
    // Prime iOS Safari / mobile WebView audio hardware synchronously inside the user gesture
    if (!this.primed || state !== 'running') {
      try {
        const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 22050)
        const src = ctx.createBufferSource()
        src.buffer = silent
        src.connect(ctx.destination)
        src.start(0)
        this.primed = true
      } catch {
        // Ignore if context is closed
      }
    }
    this.syncGain()
  }

  setVolume(level: number) {
    this.userVolume = clamp(level, 0, 1)
    if (this.userVolume > 0.005) this.muted = false
    this.syncGain()
  }

  setMuted(muted: boolean) {
    this.muted = muted
    if (!muted) this.unlock()
    this.syncGain()
  }

  private syncGain() {
    if (!this.ctx || !this.master) return
    this.master.gain.cancelScheduledValues(this.ctx.currentTime)
    this.master.gain.setTargetAtTime(
      this.muted ? 0 : this.baseLevel * this.userVolume,
      this.ctx.currentTime,
      0.04,
    )
  }

  whoosh(pan = 0, volume = 1, duration = 1.05) {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running' || !this.noiseBuffer) return
    const t0 = ctx.currentTime + 0.01
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    src.loop = true
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 1.25
    bp.frequency.setValueAtTime(380, t0)
    bp.frequency.exponentialRampToValueAtTime(2600, t0 + duration * 0.55)
    bp.frequency.exponentialRampToValueAtTime(840, t0 + duration)
    const gain = ctx.createGain()
    const peak = 0.1 * clamp(volume, 0.2, 1.5)
    gain.gain.setValueAtTime(0.0001, t0)
    gain.gain.exponentialRampToValueAtTime(peak, t0 + duration * 0.3)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
    src.connect(bp)
    bp.connect(gain)
    gain.connect(this.panned(pan))
    src.start(t0, Math.random())
    src.stop(t0 + duration + 0.05)
  }

  /** Deep seismic sub-bass supernova boom + air shock + sparkling cosmic crackles. */
  burst(scale = 1, pan = 0, volume = 1) {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running' || !this.noiseBuffer) return
    const t0 = ctx.currentTime
    if (t0 - this.lastBurstAt < 0.036) return
    this.lastBurstAt = t0
    const vol = clamp(0.44 + 0.52 * scale, 0.28, 1.25) * volume
    const out = this.panned(pan)

    // Seismic sub-bass supernova drop (98 Hz -> 26 Hz)
    const sub = ctx.createOscillator()
    sub.type = 'sine'
    const f0 = 96 + Math.random() * 28
    sub.frequency.setValueAtTime(f0, t0)
    sub.frequency.exponentialRampToValueAtTime(26, t0 + 0.78)
    const subGain = ctx.createGain()
    subGain.gain.setValueAtTime(0.0001, t0)
    subGain.gain.exponentialRampToValueAtTime(0.56 * vol, t0 + 0.015)
    subGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.96)
    sub.connect(subGain)
    subGain.connect(out)
    sub.start(t0)
    sub.stop(t0 + 1.02)

    // Warm harmonic chest-thump body
    const body = ctx.createOscillator()
    body.type = 'triangle'
    body.frequency.setValueAtTime(145 + Math.random() * 25, t0)
    body.frequency.exponentialRampToValueAtTime(48, t0 + 0.34)
    const bodyGain = ctx.createGain()
    bodyGain.gain.setValueAtTime(0.0001, t0)
    bodyGain.gain.exponentialRampToValueAtTime(0.2 * vol, t0 + 0.01)
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42)
    body.connect(bodyGain)
    bodyGain.connect(out)
    body.start(t0)
    body.stop(t0 + 0.46)

    // Concussive cosmic air shockwave
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    src.loop = true
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(2400, t0)
    lp.frequency.exponentialRampToValueAtTime(190, t0 + 0.56)
    const punch = ctx.createGain()
    punch.gain.setValueAtTime(0.0001, t0)
    punch.gain.exponentialRampToValueAtTime(0.38 * vol, t0 + 0.01)
    punch.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.62)
    src.connect(lp)
    lp.connect(punch)
    punch.connect(out)
    src.start(t0, Math.random())
    src.stop(t0 + 0.68)

    this.crackle(pan, 0.65 + scale * 0.52, 0.1 + Math.random() * 0.16)
  }

  /** Crisp mid-high pop for secondary crackle bursts and gentle Heart Fireworks. */
  pop(pan = 0, volume = 0.7) {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running' || !this.noiseBuffer) return
    const t0 = ctx.currentTime + 0.005
    const out = this.panned(pan)
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 1400 + Math.random() * 900
    bp.Q.value = 1.6
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, t0)
    gain.gain.exponentialRampToValueAtTime(0.18 * clamp(volume, 0.1, 1.2), t0 + 0.006)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09)
    src.connect(bp)
    bp.connect(gain)
    gain.connect(out)
    src.start(t0, Math.random())
    src.stop(t0 + 0.11)
  }

  crackle(pan = 0, amount = 1, delay = 0.05) {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running' || !this.noiseBuffer) return
    const count = Math.round(9 + 9 * amount)
    for (let i = 0; i < count; i++) {
      const at = ctx.currentTime + delay + Math.random() * 0.78
      const src = ctx.createBufferSource()
      src.buffer = this.noiseBuffer
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 2300 + Math.random() * 2100
      const gain = ctx.createGain()
      const dur = 0.018 + Math.random() * 0.036
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime((0.016 + Math.random() * 0.052) * amount, at + 0.003)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur)
      src.connect(hp)
      hp.connect(gain)
      gain.connect(this.panned(pan + (Math.random() - 0.5) * 0.65))
      src.start(at, Math.random())
      src.stop(at + dur + 0.02)
    }
  }

  /** Countdown beat: deep pulse + crystalline harmonic ping for 3 → 2 → 1. */
  tick(index: number, volume = 1) {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return
    const t0 = ctx.currentTime + 0.005
    const pitch = [392, 440, 523.25][clamp(index, 0, 2)]
    const vol = clamp(volume, 0.15, 1.2)

    const sub = ctx.createOscillator()
    sub.type = 'sine'
    sub.frequency.setValueAtTime(138, t0)
    sub.frequency.exponentialRampToValueAtTime(42, t0 + 0.45)
    const subGain = ctx.createGain()
    subGain.gain.setValueAtTime(0.0001, t0)
    subGain.gain.exponentialRampToValueAtTime(0.52 * vol, t0 + 0.012)
    subGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.58)
    sub.connect(subGain)
    subGain.connect(this.master!)
    sub.start(t0)
    sub.stop(t0 + 0.62)

    const ping = ctx.createOscillator()
    ping.type = 'triangle'
    ping.frequency.setValueAtTime(pitch, t0)
    const pingGain = ctx.createGain()
    pingGain.gain.setValueAtTime(0.0001, t0)
    pingGain.gain.exponentialRampToValueAtTime(0.14 * vol, t0 + 0.008)
    pingGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36)
    ping.connect(pingGain)
    pingGain.connect(this.master!)
    ping.start(t0)
    ping.stop(t0 + 0.4)
  }

  dispose() {
    const ctx = this.ctx
    this.ctx = null
    this.master = null
    this.noiseBuffer = null
    if (ctx) void ctx.close().catch(() => {})
  }

  private makeNoise(ctx: AudioContext) {
    const length = Math.floor(ctx.sampleRate * 2)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    return buffer
  }

  private panned(pan: number): AudioNode {
    const ctx = this.ctx!
    const node = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain()
    if ('pan' in node) (node as StereoPannerNode).pan.value = clamp(pan, -1, 1)
    node.connect(this.master!)
    return node
  }
}
