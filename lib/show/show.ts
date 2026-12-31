import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { SoundEngine } from './audio'
import { Countdown3D } from './countdown3d'
import { LensFlares } from './flares'
import { Landscape } from './landscape'
import { MatrixRain } from './matrix-rain'
import { CardMosaic, type MosaicShape } from './mosaic'
import { clamp, damp, easeInOutCubic, lerp, pick, rand, TAU } from './math'
import { MusicEngine, type MusicSnapshot } from './music'
import {
  LINEAR_PALETTES,
  SHOW_PALETTES,
  SUPERNOVA_CORE,
  WHITE_HOT,
  palettePrimary,
  type PaletteName,
  type RGB,
} from './palettes'
import { ShockwaveRings } from './rings'
import { LIGHT_SLOTS, SmokeSystem, type SharedLightUniforms } from './smoke'
import { SparkSystem, type SparkInit } from './sparks'
import { Starfield } from './starfield'
import { MetallicTitle } from './title3d'

export type ShowPhase = 'countdown' | 'launch' | 'title' | 'finale' | 'interactive'
export type PresetId = 'rocket' | 'finale' | 'heart' | 'matrix' | 'mosaic'
export type BurstKind = 'starburst' | 'supernova' | 'willow' | 'pulsar' | 'galaxy' | 'nebula' | 'heart'

export interface ShowHandlers {
  onPhase?: (phase: ShowPhase) => void
  onCountdown?: (value: number | null) => void
  onPreset?: (preset: PresetId) => void
  onMusicSnapshot?: (snapshot: MusicSnapshot) => void
  onTimeline?: (time: number, stageIndex: number) => void
  onReady?: () => void
}

interface Pose {
  px: number
  py: number
  pz: number
  lx: number
  ly: number
  lz: number
  fov: number
}

const POSES: Record<string, Pose> = {
  countdownStart: { px: 0, py: 24.5, pz: 88, lx: 0, ly: 24.5, lz: -24, fov: 56 },
  countdownEnd: { px: 0, py: 24, pz: 44, lx: 0, ly: 24.5, lz: -20, fov: 55 },
  launch: { px: 0, py: 7.5, pz: 35, lx: 0, ly: 19.5, lz: 0, fov: 56 },
  title: { px: 0, py: 14, pz: 40, lx: 0, ly: 19.5, lz: 0, fov: 52 },
  finale: { px: 0, py: 22, pz: 108, lx: 0, ly: 28, lz: -34, fov: 55 },
  heart: { px: 0, py: 24, pz: 84, lx: 0, ly: 34, lz: -30, fov: 52 },
  rocket: { px: 0, py: 7.5, pz: 35, lx: 0, ly: 19.5, lz: 0, fov: 56 },
  matrix: { px: 0, py: 26, pz: 66, lx: 0, ly: 26, lz: -18, fov: 56 },
}

/** Precomputed arc-length-uniform 3D parametric heart points for finely spaced, symmetrical Heart Fireworks. */
const HEART_TABLE_SAMPLES = 720
const HEART_ARC_ANGLES: Float32Array = (() => {
  const xs = new Float32Array(HEART_TABLE_SAMPLES + 1)
  const ys = new Float32Array(HEART_TABLE_SAMPLES + 1)
  const cum = new Float32Array(HEART_TABLE_SAMPLES + 1)
  for (let i = 0; i <= HEART_TABLE_SAMPLES; i++) {
    const a = (i / HEART_TABLE_SAMPLES) * TAU
    xs[i] = (16 * Math.sin(a) ** 3) / 16
    ys[i] = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 2.4) / 16
    if (i > 0) {
      const dx = xs[i] - xs[i - 1]
      const dy = ys[i] - ys[i - 1]
      cum[i] = cum[i - 1] + Math.hypot(dx, dy)
    }
  }
  const total = cum[HEART_TABLE_SAMPLES] || 1
  const out = new Float32Array(HEART_TABLE_SAMPLES)
  let ptr = 0
  for (let k = 0; k < HEART_TABLE_SAMPLES; k++) {
    const target = (k / HEART_TABLE_SAMPLES) * total
    while (ptr < HEART_TABLE_SAMPLES - 1 && cum[ptr + 1] < target) ptr++
    const seg = Math.max(1e-6, cum[ptr + 1] - cum[ptr])
    const frac = (target - cum[ptr]) / seg
    out[k] = ((ptr + frac) / HEART_TABLE_SAMPLES) * TAU
  }
  return out
})()

/** Strict 5-Stage Sequence timing in seconds (driven by audio.currentTime or internal fallback clock). */
const TIMING = {
  countdownBeats: [1.3, 3.5, 5.7], // Stage 1 (0:00 - 0:08)
  launchAt: 8.0,                   // Stage 2 (0:08 - 0:16)
  rocketFlight: 1.28,
  titleAt: 16.0,                   // Stage 3 (0:16 - 0:24)
  finaleAt: 24.0,                  // Stage 4 (0:24 - 0:42)
  interactiveAt: 42.0,             // Stage 5 (0:42+)
}

const NEBULA_COMPANION: Record<PaletteName, PaletteName> = {
  gold: 'violet',
  magenta: 'cyan',
  violet: 'magenta',
  electric: 'violet',
  sapphire: 'cyan',
  crimson: 'violet',
  cyan: 'sapphire',
  white: 'gold',
  ember: 'crimson',
  heart: 'gold',
  multi: 'violet',
}

interface Rocket {
  x: number
  toX: number
  z: number
  fromY: number
  toY: number
  t: number
  duration: number
  palette: PaletteName
  kind: BurstKind
  scale: number
  arc: number
  sparkTimer: number
  smokeTimer: number
  plume: boolean
  closeUp: boolean
}

const tmpDir = new THREE.Vector3()
function randomDir(out: THREE.Vector3) {
  const u = rand(-1, 1)
  const theta = rand(0, TAU)
  const s = Math.sqrt(Math.max(0, 1 - u * u))
  return out.set(s * Math.cos(theta), u, s * Math.sin(theta))
}

/** Midnight Spark 3D: Music-synchronized Explosive Universe & Balanced Heart Firework WebGL engine. */
export class ShowStage {
  private readonly canvas: HTMLCanvasElement
  private readonly handlers: ShowHandlers
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera: THREE.PerspectiveCamera
  private readonly composer: EffectComposer
  private readonly bloom: UnrealBloomPass

  private readonly sparks: SparkSystem
  private readonly smoke: SmokeSystem
  private readonly rings: ShockwaveRings
  private readonly flares: LensFlares
  private readonly countdown3d: Countdown3D
  private readonly stars: Starfield
  private readonly rain: MatrixRain
  private readonly title: MetallicTitle
  private readonly mosaic: CardMosaic
  private readonly landscape: Landscape
  private readonly sound = new SoundEngine()
  private readonly music: MusicEngine

  private readonly lights: SharedLightUniforms = {
    positions: new Float32Array(LIGHT_SLOTS * 3),
    colors: new Float32Array(LIGHT_SLOTS * 3),
  }
  private lightSlot = 0
  private readonly ambientGlow: RGB = [0, 0, 0]

  private readonly density: number
  private readonly reducedMotion: boolean
  private readonly pixelRatio: number
  private width = 1
  private height = 1

  private phase: ShowPhase = 'countdown'
  private mode: 'sequence' | 'preset' = 'sequence'
  private preset: PresetId = 'finale'
  private showTime = 0
  private countdownStage = 0
  private stage4Entered = false
  private stage5Entered = false
  private launchWave2Fired = false
  private launchWave3Fired = false
  private pending: Array<{ at: number; fn: () => void }> = []
  private rockets: Rocket[] = []
  private fountainActive = false
  private fountainAccumulator = 0
  private emberAccumulator = 0
  private nextAutoShellAt = 0
  private nextRocketLoopAt = 0
  private nextHeartAt = 0
  private lastTimelineEmitAt = -1

  private clock = 0
  private lastFrame = 0
  private frameHandle = 0
  private running = false
  private disposed = false
  private audioPromptResolved = false

  private flash = 0
  private shake = 0
  private beatPulse = 0
  private lastAudioAccentAt = -10

  private readonly camPos = new THREE.Vector3()
  private readonly camLook = new THREE.Vector3()
  private readonly camCurrent: Pose = { ...POSES.countdownStart }
  private camFrom: Pose = { ...POSES.countdownStart }
  private camTo: Pose = { ...POSES.countdownEnd }
  private camT = 0
  private camDuration = TIMING.launchAt
  private orbitYaw = 0
  private orbitPitch = 0
  private orbitZoom = 1
  private orbitYawTarget = 0
  private orbitPitchTarget = 0
  private orbitZoomTarget = 1

  private readonly raycaster = new THREE.Raycaster()
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 30)
  private pointerId: number | null = null
  private pointerStartX = 0
  private pointerStartY = 0
  private pointerLastX = 0
  private pointerLastY = 0
  private pointerMoved = false
  private readonly resizeObserver: ResizeObserver

  constructor(canvas: HTMLCanvasElement, handlers: ShowHandlers = {}) {
    this.canvas = canvas
    this.handlers = handlers

    const coarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.density = coarse ? 0.52 : this.reducedMotion ? 0.72 : 1
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2)

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    })
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.08

    this.scene.background = new THREE.Color(0x020208)
    this.scene.fog = new THREE.FogExp2(0x020208, 0.00125)

    this.camera = new THREE.PerspectiveCamera(56, 1, 0.5, 1800)
    this.camera.position.set(POSES.countdownStart.px, POSES.countdownStart.py, POSES.countdownStart.pz)
    this.camera.lookAt(POSES.countdownStart.lx, POSES.countdownStart.ly, POSES.countdownStart.lz)

    const envMap = this.buildEnvironment()

    this.sparks = new SparkSystem(this.scene, coarse ? 12000 : 32000)
    this.smoke = new SmokeSystem(this.scene, this.lights, coarse ? 900 : 2200)
    this.rings = new ShockwaveRings(this.scene, 20)
    this.flares = new LensFlares(this.scene, 18)
    this.countdown3d = new Countdown3D(this.scene)
    this.stars = new Starfield(this.scene, coarse ? 2000 : 4200)
    this.rain = new MatrixRain(this.scene, coarse ? 1100 : 1900)
    this.title = new MetallicTitle(this.scene, envMap)
    this.mosaic = new CardMosaic(this.scene)
    this.landscape = new Landscape(this.scene)

    this.music = new MusicEngine((snapshot) => {
      if (snapshot.status === 'playing' || (snapshot.status === 'fallback' && !snapshot.needsGesture)) {
        this.audioPromptResolved = true
      }
      this.handlers.onMusicSnapshot?.(snapshot)
    })
    // Push initial snapshot so UI immediately reflects current audio state
    this.handlers.onMusicSnapshot?.(this.music.snapshot)

    this.composer = new EffectComposer(this.renderer)
    this.composer.setPixelRatio(this.pixelRatio)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.52, 0.54, 0.45)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    this.resize()
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('wheel', this.onWheel, { passive: true })
    window.addEventListener('pointermove', this.onPointerMove)
    window.addEventListener('pointerup', this.onPointerUp)
    window.addEventListener('pointercancel', this.onPointerUp)
    // Automatically unlock and start audio on the very first click, tap, or keypress (capture phase for mobile/iOS)
    window.addEventListener('click', this.onUnlockAudio, { capture: true, passive: true })
    window.addEventListener('touchend', this.onUnlockAudio, { capture: true, passive: true })
    window.addEventListener('pointerup', this.onUnlockAudio, { capture: true, passive: true })
    window.addEventListener('pointerdown', this.onUnlockAudio, { capture: true, passive: true })
    window.addEventListener('keydown', this.onUnlockAudio, { capture: true, passive: true })
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    window.addEventListener('pageshow', this.onVisibilityChange)

    // Launch directly into Stage 1 (Immediate Countdown & Cosmic Rain) at frame 0.
    this.startShow(true)

    this.running = true
    this.lastFrame = performance.now()
    this.frameHandle = requestAnimationFrame(this.tick)
    handlers.onReady?.()
  }

  private buildEnvironment(): THREE.Texture | null {
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer)
      const envScene = new THREE.Scene()
      envScene.background = new THREE.Color(0x02020a)
      const panel = (hex: number, gain: number, pos: [number, number, number], w: number, h: number) => {
        const material = new THREE.MeshBasicMaterial({
          color: new THREE.Color(hex).multiplyScalar(gain),
          side: THREE.DoubleSide,
        })
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material)
        mesh.position.set(...pos)
        mesh.lookAt(0, 0, 0)
        envScene.add(mesh)
      }
      panel(0xffc857, 1.9, [0, 14, 3], 22, 9)
      panel(0xff3d9a, 1.15, [-14, 0, 6], 11, 16)
      panel(0x38e8ff, 1.0, [14, 2, 4], 11, 14)
      panel(0xfff0d0, 0.78, [0, 4, 16], 18, 10)
      panel(0x9b6bff, 0.85, [0, -10, 6], 18, 10)
      const env = pmrem.fromScene(envScene, 0.05).texture
      pmrem.dispose()
      return env
    } catch {
      return null
    }
  }

  // ── Public controls ──────────────────────────────────────────────

  startShow(immediate = false) {
    this.sound.start()
    if (!immediate) this.music.restartFromZero()
    this.clearShow()
    this.countdown3d.clear()
    this.title.setReveal(0)
    this.mosaic.setVisible(false)
    this.landscape.setTarget(0)
    this.rain.setImmediate(1)
    this.fountainActive = false
    this.pending = []
    this.mode = 'sequence'
    this.preset = 'finale'
    this.showTime = 0
    this.countdownStage = 0
    this.stage4Entered = false
    this.stage5Entered = false
    this.launchWave2Fired = false
    this.launchWave3Fired = false
    this.orbitYaw = this.orbitYawTarget = 0
    this.orbitPitch = this.orbitPitchTarget = 0
    this.orbitZoom = this.orbitZoomTarget = 1

    if (immediate) {
      Object.assign(this.camCurrent, POSES.countdownStart)
    }
    this.camFrom = { ...POSES.countdownStart }
    this.camTo = { ...POSES.countdownEnd }
    this.camT = 0
    this.camDuration = TIMING.launchAt

    this.handlers.onCountdown?.(null)
    this.handlers.onPreset?.(this.preset)
    this.setPhase('countdown')
    this.handlers.onTimeline?.(0, 0)
  }

  /** Scrub directly to any timestamp in the 5-stage sequence (0:00 – 0:48+). */
  seekSequence(targetSeconds: number) {
    this.sound.unlock()
    void this.music.unlock()
    const t = clamp(targetSeconds, 0, 48)
    this.music.seekTo(t)
    this.clearShow()
    this.countdown3d.clear()
    this.pending = []
    this.mode = 'sequence'
    this.preset = 'finale'
    this.showTime = t
    this.orbitYaw = this.orbitYawTarget = 0
    this.orbitPitch = this.orbitPitchTarget = 0
    this.orbitZoom = this.orbitZoomTarget = 1
    this.handlers.onCountdown?.(null)
    this.handlers.onPreset?.('finale')

    if (t < TIMING.launchAt) {
      // Stage 1: Intro & Cosmic Rain
      this.countdownStage = TIMING.countdownBeats.filter((b) => t >= b + 0.15).length
      this.stage4Entered = false
      this.stage5Entered = false
      this.launchWave2Fired = false
      this.launchWave3Fired = false
      this.title.setReveal(0)
      this.mosaic.setVisible(false)
      this.landscape.setTarget(0)
      this.rain.setImmediate(1)
      this.fountainActive = false
      this.camFrom = { ...POSES.countdownStart }
      this.camTo = { ...POSES.countdownEnd }
      this.camT = clamp(t / TIMING.launchAt, 0, 1)
      this.camDuration = TIMING.launchAt
      this.setPhase('countdown')
    } else if (t < TIMING.titleAt) {
      // Stage 2: Close-Up Supernova Rocket Launch
      this.countdownStage = 3
      this.stage4Entered = false
      this.stage5Entered = false
      this.launchWave2Fired = t >= 11.2
      this.launchWave3Fired = t >= 13.8
      this.title.setReveal(0)
      this.mosaic.setVisible(false)
      this.landscape.setTarget(0)
      this.rain.setTarget(0)
      this.fountainActive = false
      this.moveCamera('launch', 0.85)
      this.setPhase('launch')
      this.launchRocket({
        x: 0,
        toX: 0,
        z: 6,
        toY: 34,
        duration: TIMING.rocketFlight,
        palette: 'gold',
        kind: 'starburst',
        scale: 1.6,
        plume: true,
        closeUp: true,
      })
    } else if (t < TIMING.finaleAt) {
      // Stage 3: Kinetic 3D Title Reveal
      this.countdownStage = 3
      this.stage4Entered = false
      this.stage5Entered = false
      this.launchWave2Fired = true
      this.launchWave3Fired = true
      this.title.setReveal(1)
      this.mosaic.setVisible(false)
      this.landscape.setTarget(0)
      this.rain.setTarget(0)
      this.fountainActive = false
      this.moveCamera('title', 0.95)
      this.setPhase('title')
      this.burst(-16, 32, -8, 'magenta', 'supernova', 1.2)
      this.burst(16, 31, -10, 'cyan', 'galaxy', 1.2)
    } else if (t < TIMING.interactiveAt) {
      // Stage 4: Panoramic Explosive Universe Finale
      this.countdownStage = 3
      this.stage4Entered = true
      this.stage5Entered = false
      this.launchWave2Fired = true
      this.launchWave3Fired = true
      this.title.setReveal(0)
      this.mosaic.setVisible(false)
      this.landscape.setTarget(1)
      this.rain.setTarget(0)
      this.fountainActive = true
      this.nextAutoShellAt = this.clock + 0.15
      this.nextHeartAt = this.clock + 1.8
      this.moveCamera('finale', 1.2)
      this.setPhase('finale')
      this.launchAutoShell('supernova')
      this.launchAutoShell('heart')
    } else {
      // Stage 5: Interactive Free-Roam & Mosaic
      this.countdownStage = 3
      this.stage4Entered = true
      this.stage5Entered = true
      this.launchWave2Fired = true
      this.launchWave3Fired = true
      this.mode = 'preset'
      this.preset = 'finale'
      this.title.setReveal(0)
      this.landscape.setTarget(1)
      this.rain.setTarget(0)
      this.fountainActive = true
      this.nextAutoShellAt = this.clock + 0.25
      this.nextHeartAt = this.clock + 2.2
      this.moveCamera('finale', 1.1)
      this.setPhase('interactive')
    }

    this.handlers.onTimeline?.(t, this.stageIndexForTime(t))
  }

  /**
   * Called synchronously from the welcome "Tap to Enter with Sound & Music" prompt.
   * Unlocks Web Audio SFX + music inside the user gesture and launches Stage 1 cleanly in sync.
   */
  beginWithSound() {
    this.audioPromptResolved = true
    this.sound.setMuted(false)
    this.sound.unlock()
    this.music.setMuted(false)
    void this.music.unlock()
    if (this.mode === 'sequence' && this.showTime < 14) {
      this.showTime = 0
      this.countdownStage = 0
      this.countdown3d.clear()
      this.handlers.onCountdown?.(null)
      this.camFrom = { ...POSES.countdownStart }
      this.camTo = { ...POSES.countdownEnd }
      this.camT = 0
      this.camDuration = TIMING.launchAt
      this.handlers.onTimeline?.(0, 0)
    }
  }

  /** Allow viewer to dismiss the initial sound prompt and watch muted. */
  beginMuted() {
    this.audioPromptResolved = true
    this.setMuted(true)
  }

  async unlockMusic() {
    this.audioPromptResolved = true
    this.sound.unlock()
    return this.music.unlock()
  }

  async loadMusicFiles(files: FileList | null) {
    this.sound.unlock()
    return this.music.loadLocalFiles(files)
  }

  async selectMusicTrack(index: number) {
    this.sound.unlock()
    await this.music.selectTrack(index)
  }

  async nextMusicTrack() {
    this.sound.unlock()
    await this.music.nextTrack()
  }

  setVolume(level: number) {
    this.sound.unlock()
    this.sound.setVolume(level)
    this.music.setVolume(level)
  }

  setPreset(preset: PresetId) {
    this.sound.unlock()
    void this.music.unlock()
    this.applyPreset(preset, preset === 'mosaic')
  }

  /** Launch a balanced Heart Firework shell on demand. */
  launchHeartFirework(xOffset?: number, yTarget?: number) {
    this.sound.unlock()
    const tx = xOffset ?? rand(-14, 14)
    this.launchRocket({
      x: tx * 0.72,
      toX: tx,
      z: this.preset === 'rocket' ? 2 : -26,
      toY: yTarget ?? (this.preset === 'rocket' ? 30 : rand(38, 48)),
      duration: 1.02,
      palette: 'heart',
      kind: 'heart',
      scale: this.preset === 'rocket' ? 0.95 : 1.16,
      plume: false,
    })
  }

  private applyPreset(preset: PresetId, cards: boolean) {
    this.clearShow()
    this.countdown3d.clear()
    this.handlers.onCountdown?.(null)
    this.pending = []
    this.mode = 'preset'
    this.preset = preset
    this.title.setReveal(0)
    this.mosaic.setShape(preset === 'mosaic' ? 'heart' : '2027')
    this.mosaic.setVisible(cards)
    this.rain.setTarget(preset === 'matrix' ? 1 : 0)
    this.landscape.setTarget(preset === 'rocket' || preset === 'matrix' ? 0 : 1)
    this.fountainActive = preset !== 'rocket' && preset !== 'matrix'
    this.orbitYaw = this.orbitYawTarget = 0
    this.orbitPitch = this.orbitPitchTarget = 0
    this.orbitZoom = this.orbitZoomTarget = 1
    this.moveCamera(preset, 1.45)
    this.nextRocketLoopAt = this.clock + 0.2
    this.nextAutoShellAt = this.clock + (preset === 'matrix' ? 1.15 : preset === 'heart' ? 1.6 : 0.2)
    this.nextHeartAt = this.clock + (preset === 'heart' ? 2.2 : 1.4)
    this.setPhase('interactive')
    this.handlers.onPreset?.(preset)

    if (preset === 'heart') {
      // Launch a symmetrical choreographed trio of balanced Heart Fireworks right away
      this.launchHeartFirework(0, 44)
      this.pending.push({
        at: this.clock + 0.42,
        fn: () => this.launchHeartFirework(-22, 39),
      })
      this.pending.push({
        at: this.clock + 0.68,
        fn: () => this.launchHeartFirework(22, 39),
      })
    }
  }

  setMuted(muted: boolean) {
    this.sound.setMuted(muted)
    this.music.setMuted(muted)
  }

  setCardsVisible(visible: boolean, shape?: MosaicShape) {
    this.sound.unlock()
    if (visible && (this.preset === 'rocket' || this.preset === 'matrix')) {
      this.applyPreset('finale', true)
      if (shape) this.mosaic.setShape(shape)
      return
    }
    if (shape) {
      this.mosaic.setShape(shape)
    } else if (visible) {
      this.mosaic.setShape(this.preset === 'mosaic' ? 'heart' : '2027')
    }
    this.mosaic.setVisible(visible)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.running = false
    cancelAnimationFrame(this.frameHandle)
    this.resizeObserver.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('pointerup', this.onPointerUp)
    window.removeEventListener('pointercancel', this.onPointerUp)
    window.removeEventListener('click', this.onUnlockAudio, true)
    window.removeEventListener('touchend', this.onUnlockAudio, true)
    window.removeEventListener('pointerup', this.onUnlockAudio, true)
    window.removeEventListener('pointerdown', this.onUnlockAudio, true)
    window.removeEventListener('keydown', this.onUnlockAudio, true)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    window.removeEventListener('pageshow', this.onVisibilityChange)
    this.music.dispose()
    this.sound.dispose()
    this.sparks.dispose()
    this.smoke.dispose()
    this.rings.dispose()
    this.flares.dispose()
    this.countdown3d.dispose()
    this.stars.dispose()
    this.rain.dispose()
    this.title.dispose()
    this.mosaic.dispose()
    this.landscape.dispose()
    this.composer.dispose()
    this.renderer.dispose()
  }

  // ── Internals ────────────────────────────────────────────────────

  private setPhase(phase: ShowPhase) {
    if (this.phase === phase) return
    this.phase = phase
    this.handlers.onPhase?.(phase)
  }

  private clearShow() {
    this.sparks.clear()
    this.smoke.clear()
    this.rings.clear()
    this.flares.clear()
    this.rockets.length = 0
    this.fountainAccumulator = 0
    this.emberAccumulator = 0
    this.lights.colors.fill(0)
    this.ambientGlow[0] = this.ambientGlow[1] = this.ambientGlow[2] = 0
  }

  private moveCamera(key: keyof typeof POSES | 'mosaic', duration: number) {
    const target = key === 'mosaic' ? this.mosaicPose() : POSES[key]
    this.camFrom = { ...this.camCurrent }
    this.camTo = { ...target }
    this.camT = 0
    this.camDuration = duration
  }

  private mosaicPose(): Pose {
    const fov = 50
    const half = 21.5
    const halfTan = Math.tan(THREE.MathUtils.degToRad(fov) / 2)
    const aspect = Math.max(0.35, this.camera.aspect || 1)
    const distance = Math.max(half / halfTan, half / (halfTan * aspect)) + 6
    return { px: 0, py: 33, pz: -30 + distance, lx: 0, ly: 33, lz: -30, fov }
  }

  private stageIndexForTime(t: number): number {
    if (t < TIMING.launchAt) return 0
    if (t < TIMING.titleAt) return 1
    if (t < TIMING.finaleAt) return 2
    if (t < TIMING.interactiveAt) return 3
    return 4
  }

  private isFreeRoamPhase(): boolean {
    return this.phase === 'finale' || this.phase === 'interactive'
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect()
    const width = Math.max(1, Math.round(rect.width || window.innerWidth))
    const height = Math.max(1, Math.round(rect.height || window.innerHeight))
    if (width === this.width && height === this.height) return
    this.width = width
    this.height = height
    this.renderer.setSize(width, height, false)
    this.composer.setSize(width, height)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    if (this.mode === 'preset' && this.preset === 'mosaic' && this.isFreeRoamPhase()) {
      this.moveCamera('mosaic', 0.8)
    }
  }

  private get pointScale() {
    return this.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2))
  }

  // ── Rockets, Supernovas & Balanced Heart Fireworks ───────────────

  private launchRocket(opts: {
    x: number
    toX?: number
    z: number
    toY: number
    duration: number
    palette: PaletteName
    kind: BurstKind
    scale: number
    plume?: boolean
    closeUp?: boolean
  }) {
    const rocket: Rocket = {
      x: opts.x,
      toX: opts.toX ?? opts.x,
      z: opts.z,
      fromY: opts.closeUp ? -1.5 : 0.5,
      toY: opts.toY,
      t: 0,
      duration: opts.duration,
      palette: opts.palette,
      kind: opts.kind,
      scale: opts.scale,
      arc: opts.kind === 'heart' ? rand(-0.6, 0.6) : rand(-1.5, 1.5),
      sparkTimer: 0,
      smokeTimer: 0,
      plume: opts.plume ?? false,
      closeUp: opts.closeUp ?? false,
    }
    this.rockets.push(rocket)
    if (rocket.plume) {
      this.smoke.launchPlume(rocket.x, 0.5, rocket.z, 1.2 + rocket.scale * 0.45)
      this.pushLight(rocket.x, 4, rocket.z, palettePrimary('magenta'), 2.6)
    }
    const sfxScale = this.music.isPlaying ? 0.58 : 0.95
    this.sound.whoosh(clamp(rocket.toX / 65, -1, 1), (rocket.closeUp ? 1.25 : 0.85) * sfxScale, Math.max(0.7, rocket.duration))
    if (rocket.kind !== 'heart') {
      this.shake = Math.min(1.45, this.shake + (rocket.closeUp ? 0.42 : 0.18))
    }
  }

  private rocketPosition(rocket: Rocket, p: number, out: THREE.Vector3) {
    const clamped = clamp(p, 0, 1)
    const e = 1 - Math.pow(1 - clamped, 2.05)
    out.set(
      lerp(rocket.x, rocket.toX, clamped) + Math.sin(clamped * Math.PI) * rocket.arc,
      lerp(rocket.fromY, rocket.toY, e),
      rocket.z,
    )
    return out
  }

  private updateRockets(dt: number) {
    if (this.rockets.length === 0) return
    const pos = new THREE.Vector3()
    const ahead = new THREE.Vector3()
    const vel = new THREE.Vector3()

    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const rocket = this.rockets[i]
      rocket.t += dt
      const p = rocket.t / rocket.duration
      this.rocketPosition(rocket, p, pos)
      this.rocketPosition(rocket, p + 0.02, ahead)
      vel.subVectors(ahead, pos).multiplyScalar(1 / (0.02 * rocket.duration))

      const isHeart = rocket.kind === 'heart'
      const emberColor: RGB = isHeart
        ? LINEAR_PALETTES.heart[Math.floor(Math.random() * 5)]
        : LINEAR_PALETTES.ember[Math.floor(Math.random() * 3)]

      rocket.sparkTimer += dt
      const sparkStep = rocket.closeUp ? 0.009 : 0.016
      while (rocket.sparkTimer >= sparkStep) {
        rocket.sparkTimer -= sparkStep
        this.sparks.add({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          vx: vel.x * 0.22,
          vy: vel.y * 0.22,
          vz: vel.z * 0.22,
          color: isHeart ? LINEAR_PALETTES.heart[3] : WHITE_HOT,
          size: isHeart ? 0.9 : rocket.closeUp ? 1.7 : 1.15,
          life: 0.14,
          gravity: 0.5,
          drag: 3.4,
          twinkle: 0.12,
          trail: isHeart ? 1.0 : 1.7,
          soft: isHeart,
        })
        const count = rocket.closeUp ? (this.density < 0.6 ? 2 : 5) : this.density < 0.6 ? 1 : 2
        for (let s = 0; s < count; s++) {
          const tailCol =
            rocket.closeUp && s === 0
              ? LINEAR_PALETTES.crimson[0]
              : rocket.closeUp && s === 1
                ? LINEAR_PALETTES.magenta[0]
                : emberColor
          this.sparks.add({
            x: pos.x + rand(-0.18, 0.18),
            y: pos.y + rand(-0.26, 0.08),
            z: pos.z + rand(-0.18, 0.18),
            vx: -vel.x * 0.15 + rand(-3.0, 3.0),
            vy: -vel.y * 0.17 + rand(-3.2, 0.9),
            vz: -vel.z * 0.15 + rand(-3.0, 3.0),
            color: tailCol,
            size: rand(0.6, rocket.closeUp ? 1.45 : 1.05),
            life: rand(0.45, 0.95),
            gravity: isHeart ? 2.8 : 4.4,
            drag: 1.85,
            twinkle: 0.6,
            trail: isHeart ? 0.9 : 1.45,
            soft: isHeart,
          })
        }
      }

      rocket.smokeTimer += dt
      const smokeStep = rocket.closeUp ? 0.025 : 0.052
      if (rocket.smokeTimer >= smokeStep) {
        rocket.smokeTimer = 0
        const trailTint: RGB = isHeart
          ? [0.55, 0.24, 0.34]
          : rocket.closeUp
            ? Math.random() < 0.5
              ? [0.85, 0.2, 0.46]
              : [0.55, 0.18, 0.82]
            : [0.58, 0.34, 0.44]
        this.smoke.rocketTrail(pos, vel, (rocket.closeUp ? 1.35 : 0.85) + rocket.scale * 0.3, trailTint)
        if (rocket.closeUp) {
          this.pushLight(pos.x, pos.y, pos.z, palettePrimary('magenta'), 1.55)
        }
      }

      if (p >= 1) {
        this.rockets.splice(i, 1)
        this.burst(pos.x, rocket.toY, rocket.z, rocket.palette, rocket.kind, rocket.scale)
      }
    }
  }

  /** Dedicated Balanced Heart Firework: crisp, arc-length-uniform symmetrical 3D heart outline with restrained natural glow and gentle beat-synced hover. */
  private emitBalancedHeart(x: number, y: number, z: number, scale: number) {
    const pal = LINEAR_PALETTES.heart
    const outlineCount = Math.max(116, Math.round(216 * this.density))
    const innerCount = Math.max(44, Math.round(78 * this.density))
    const yaw = rand(-0.22, 0.22)
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)

    const spawnLayer = (count: number, radiusMult: number, sizeRange: [number, number], opacity: number) => {
      for (let i = 0; i < count; i++) {
        // Uniform arc-length angle lookup ensures crisp, evenly spaced particles around the entire heart silhouette
        const tableIdx = Math.floor((i / count) * HEART_TABLE_SAMPLES) % HEART_TABLE_SAMPLES
        const a = HEART_ARC_ANGLES[tableIdx]
        const hx = (16 * Math.sin(a) ** 3) / 16
        const hy = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 2.4) / 16
        // Subtle sculptural 3D ribbon thickness
        const hz = Math.sin(a * 2) * 0.065 + rand(-0.025, 0.025)

        const rx = hx * cy + hz * sy
        const rz = -hx * sy + hz * cy

        const expandSpeed = 30.5 * scale * radiusMult * rand(0.975, 1.025)
        // Soft warm rose, muted crimson, soft blush pink, and occasional gentle gold glint
        const col = i % 13 === 0 ? pal[3] : pal[i % 4 === 0 ? 2 : i % 3 === 0 ? 1 : 0]

        this.sparks.add({
          x,
          y,
          z,
          vx: rx * expandSpeed,
          vy: hy * expandSpeed,
          vz: rz * expandSpeed,
          color: col,
          size: rand(sizeRange[0], sizeRange[1]),
          life: rand(3.3, 4.2),
          opacity,
          gravity: 1.55,
          drag: 2.35,
          twinkle: 0.48,
          trail: 0.48,
          soft: true,
        })
      }
    }

    // Crisp evenly spaced outer heart + delicate inner echo (zero harsh white core flash or blowout)
    spawnLayer(outlineCount, 1.0, [0.72, 1.02], 0.84)
    spawnLayer(innerCount, 0.77, [0.52, 0.76], 0.48)

    // Restrained warm rose ambient light & delicate nebula wisp — intentionally NO blinding white core or heavy lens flare
    const softRose = pal[0]
    this.pushLight(x, y, z, softRose, 0.92 * scale)
    this.ambientGlow[0] = Math.min(1.4, this.ambientGlow[0] + softRose[0] * 0.14 * scale)
    this.ambientGlow[1] = Math.min(1.4, this.ambientGlow[1] + softRose[1] * 0.14 * scale)
    this.ambientGlow[2] = Math.min(1.4, this.ambientGlow[2] + softRose[2] * 0.14 * scale)

    this.smoke.nebulaCloud(x, y, z, pal[1], pal[0], 0.46 * scale, false)
    const sfxScale = this.music.isPlaying ? 0.5 : 0.8
    this.sound.pop(clamp(x / 65, -1, 1), 0.72 * sfxScale)
    this.sound.crackle(clamp(x / 65, -1, 1), 0.42 * sfxScale, 0.14)
  }

  private spawnChainReaction(
    x: number,
    y: number,
    z: number,
    palette: PaletteName,
    scale: number,
    clustersCount = 8,
  ) {
    const pal = LINEAR_PALETTES[palette]
    const companion = LINEAR_PALETTES[NEBULA_COMPANION[palette]]
    const clusters = Math.max(4, Math.round(clustersCount * this.density))
    for (let c = 0; c < clusters; c++) {
      randomDir(tmpDir)
      const dist = rand(8, 17.5) * scale
      const cx = x + tmpDir.x * dist
      const cy = y + tmpDir.y * dist - 1.8
      const cz = z + tmpDir.z * dist
      const sparksPer = Math.max(10, Math.round(18 * this.density))
      for (let i = 0; i < sparksPer; i++) {
        randomDir(tmpDir)
        const sp = rand(5.5, 13.5) * scale
        const roll = Math.random()
        const col = roll < 0.45 ? WHITE_HOT : roll < 0.78 ? pick(pal) : pick(companion)
        this.sparks.add({
          x: cx,
          y: cy,
          z: cz,
          vx: tmpDir.x * sp,
          vy: tmpDir.y * sp,
          vz: tmpDir.z * sp,
          color: col,
          size: rand(0.5, 1.0),
          life: rand(0.5, 0.98),
          gravity: 8.2,
          drag: 2.55,
          twinkle: 0.95,
          trail: 1.05,
          swirl: rand(-0.4, 0.4),
        })
      }
      if (c < 2) {
        this.pushLight(cx, cy, cz, pick(pal), 1.45 * scale)
      }
    }
    const sfxScale = this.music.isPlaying ? 0.54 : 0.88
    this.sound.pop(clamp(x / 65, -1, 1), 0.78 * scale * sfxScale)
    this.sound.crackle(clamp(x / 65, -1, 1), 0.9 * scale * sfxScale, 0.02)
  }

  private emitSupernovaCore(x: number, y: number, z: number, scale: number, palette: PaletteName) {
    const companion = LINEAR_PALETTES[NEBULA_COMPANION[palette]]
    const coreCount = Math.round(40 * scale * this.density)
    for (let i = 0; i < coreCount; i++) {
      randomDir(tmpDir)
      const speed = rand(3.5, 12.5) * scale
      this.sparks.add({
        x,
        y,
        z,
        vx: tmpDir.x * speed,
        vy: tmpDir.y * speed,
        vz: tmpDir.z * speed,
        color: i % 3 === 0 ? WHITE_HOT : SUPERNOVA_CORE,
        size: rand(1.15, 2.0),
        life: rand(0.32, 0.65),
        gravity: 2.2,
        drag: 3.1,
        twinkle: 0.4,
        trail: 0.85,
      })
    }

    const dustCount = Math.round(80 * scale * this.density)
    for (let i = 0; i < dustCount; i++) {
      randomDir(tmpDir)
      const speed = rand(8, 22) * scale
      this.sparks.add({
        x: x + tmpDir.x * 0.6,
        y: y + tmpDir.y * 0.6,
        z: z + tmpDir.z * 0.6,
        vx: tmpDir.x * speed,
        vy: tmpDir.y * speed,
        vz: tmpDir.z * speed,
        color: Math.random() < 0.35 ? WHITE_HOT : pick(companion),
        size: rand(0.34, 0.65),
        life: rand(2.2, 3.6),
        gravity: 3.8,
        drag: 2.2,
        twinkle: 0.88,
        trail: 0.45,
        swirl: rand(-0.65, 0.65),
      })
    }
  }

  private burst(x: number, y: number, z: number, palette: PaletteName, kind: BurstKind, scale: number) {
    if (kind === 'heart') {
      this.emitBalancedHeart(x, y, z, scale)
      return
    }

    const density = this.density
    const pal = LINEAR_PALETTES[palette]
    const compName = NEBULA_COMPANION[palette]
    const compPal = LINEAR_PALETTES[compName]
    const primary = palettePrimary(palette)
    const secondary = palettePrimary(compName)
    const dir = tmpDir
    const add = (s: SparkInit) => this.sparks.add(s)

    this.emitSupernovaCore(x, y, z, scale, palette)

    let pulsarFlare = false
    let ringTilt: THREE.Euler | null = null

    if (kind === 'supernova') {
      const count = Math.round(280 * scale * density)
      for (let i = 0; i < count; i++) {
        randomDir(dir)
        const inner = i % 4 === 0
        const speed = (inner ? rand(9, 15) : rand(17, 32)) * scale
        const roll = Math.random()
        const color = inner || roll < 0.14 ? WHITE_HOT : roll < 0.78 ? pick(pal) : pick(compPal)
        add({
          x: x + dir.x * 0.3,
          y: y + dir.y * 0.3,
          z: z + dir.z * 0.3,
          vx: dir.x * speed,
          vy: dir.y * speed,
          vz: dir.z * speed,
          color,
          size: inner ? rand(0.8, 1.25) : rand(0.85, 1.5),
          life: inner ? rand(1.2, 1.9) : rand(1.85, 2.85),
          gravity: inner ? 5.2 : 7.6,
          drag: inner ? 2.2 : 1.72,
          twinkle: 0.35,
          trail: inner ? 1.15 : 1.55,
          swirl: inner ? 0.25 : -0.15,
        })
      }
      pulsarFlare = Math.random() < 0.45
    } else if (kind === 'pulsar') {
      pulsarFlare = true
      const count = Math.round(265 * scale * density)
      for (let i = 0; i < count; i++) {
        randomDir(dir)
        const jet = i % 7 === 0
        const speed = (jet ? rand(28, 42) : rand(14, 27)) * scale
        const color = jet ? WHITE_HOT : Math.random() < 0.72 ? pick(pal) : pick(compPal)
        add({
          x,
          y,
          z,
          vx: dir.x * speed,
          vy: dir.y * speed,
          vz: dir.z * speed,
          color,
          size: jet ? rand(1.1, 1.65) : rand(0.75, 1.3),
          life: jet ? rand(1.3, 2.0) : rand(1.7, 2.6),
          gravity: 7.2,
          drag: 1.82,
          twinkle: 0.38,
          trail: jet ? 2.1 : 1.65,
          swirl: jet ? 0 : 0.22,
        })
      }
    } else if (kind === 'willow') {
      const count = Math.round(260 * scale * density)
      for (let i = 0; i < count; i++) {
        randomDir(dir)
        const speed = rand(10, 21) * scale
        const roll = Math.random()
        const color =
          roll < 0.22
            ? WHITE_HOT
            : roll < 0.78
              ? LINEAR_PALETTES.gold[i % 5]
              : LINEAR_PALETTES.ember[i % 3]
        add({
          x,
          y,
          z,
          vx: dir.x * speed,
          vy: dir.y * speed * 0.92 + 2.5,
          vz: dir.z * speed,
          color,
          size: rand(0.9, 1.5),
          life: rand(3.2, 4.6),
          gravity: 13.4,
          drag: 1.18,
          twinkle: 0.42,
          trail: 2.35,
          swirl: rand(-0.12, 0.12),
        })
      }
    } else if (kind === 'galaxy') {
      pulsarFlare = true
      const arms = 3
      const count = Math.round(240 * scale * density)
      ringTilt = new THREE.Euler(rand(-0.75, 0.75), rand(-0.6, 0.6), rand(-0.5, 0.5))
      const basis = new THREE.Matrix4().makeRotationFromEuler(ringTilt)
      const swirlSign = Math.random() < 0.5 ? 1 : -1

      for (let i = 0; i < count; i++) {
        const arm = i % arms
        const frac = i / count
        const angle = (arm / arms) * TAU + frac * TAU * 1.45 + rand(-0.14, 0.14)
        const speed = (10 + frac * 22) * scale
        dir.set(Math.cos(angle), rand(-0.08, 0.08), Math.sin(angle)).applyMatrix4(basis)
        const color = i % 9 === 0 ? WHITE_HOT : frac < 0.55 ? pick(pal) : pick(compPal)
        add({
          x,
          y,
          z,
          vx: dir.x * speed,
          vy: dir.y * speed,
          vz: dir.z * speed,
          color,
          size: rand(0.72, 1.35),
          life: rand(2.1, 3.1),
          gravity: 4.6,
          drag: 1.45,
          twinkle: 0.45,
          trail: 1.7,
          swirl: swirlSign * (0.95 + (1 - frac) * 0.65),
        })
      }
    } else if (kind === 'nebula') {
      const count = Math.round(210 * scale * density)
      for (let i = 0; i < count; i++) {
        randomDir(dir)
        const speed = rand(7, 20) * scale
        add({
          x,
          y,
          z,
          vx: dir.x * speed,
          vy: dir.y * speed,
          vz: dir.z * speed,
          color: Math.random() < 0.35 ? WHITE_HOT : Math.random() < 0.65 ? pick(pal) : pick(compPal),
          size: rand(0.58, 1.15),
          life: rand(1.1, 2.0),
          gravity: 6.5,
          drag: 2.35,
          twinkle: 0.96,
          trail: 1.0,
          swirl: rand(-0.85, 0.85),
        })
      }
    } else {
      pulsarFlare = true
      const spokes = Math.max(46, Math.round(112 * density))
      for (let i = 0; i < spokes; i++) {
        randomDir(dir)
        const speed = rand(26, 44) * scale
        const roll = Math.random()
        const color =
          roll < 0.28
            ? WHITE_HOT
            : roll < 0.54
              ? LINEAR_PALETTES.crimson[i % 5]
              : roll < 0.8
                ? pal[i % pal.length]
                : compPal[i % compPal.length]
        add({
          x,
          y,
          z,
          vx: dir.x * speed,
          vy: dir.y * speed,
          vz: dir.z * speed,
          color,
          size: rand(1.15, 1.95),
          life: rand(1.55, 2.45),
          gravity: 7.4,
          drag: 1.92,
          twinkle: 0.34,
          trail: 1.95,
          swirl: rand(-0.18, 0.18),
        })
        add({
          x,
          y,
          z,
          vx: dir.x * speed * 0.54,
          vy: dir.y * speed * 0.54,
          vz: dir.z * speed * 0.54,
          color: roll < 0.38 ? WHITE_HOT : color,
          size: rand(0.68, 1.12),
          life: rand(0.95, 1.55),
          gravity: 6.2,
          drag: 2.3,
          twinkle: 0.55,
          trail: 1.45,
        })
      }
    }

    if (kind === 'starburst' || kind === 'pulsar' || kind === 'nebula' || kind === 'supernova') {
      const delay = kind === 'starburst' ? 0.5 : kind === 'nebula' ? 0.42 : 0.65
      this.pending.push({
        at: this.clock + delay,
        fn: () => this.spawnChainReaction(x, y, z, palette, scale * 0.9, kind === 'nebula' ? 11 : 7),
      })
      if (kind === 'nebula' || kind === 'supernova') {
        this.pending.push({
          at: this.clock + delay + 0.38,
          fn: () => this.spawnChainReaction(x, y - 2, z, compName, scale * 0.72, 6),
        })
      }
    } else if (kind === 'willow') {
      this.pending.push({
        at: this.clock + 1.15,
        fn: () => this.spawnChainReaction(x, y - 5, z, 'gold', scale * 0.75, 6),
      })
    }

    this.pushLight(x, y, z, primary, 3.2 * scale)
    this.pushLight(x + rand(-4, 4), y + rand(-3, 3), z, secondary, 1.8 * scale)
    this.ambientGlow[0] = Math.min(1.65, this.ambientGlow[0] + (primary[0] * 0.42 + secondary[0] * 0.14) * scale)
    this.ambientGlow[1] = Math.min(1.65, this.ambientGlow[1] + (primary[1] * 0.42 + secondary[1] * 0.14) * scale)
    this.ambientGlow[2] = Math.min(1.65, this.ambientGlow[2] + (primary[2] * 0.42 + secondary[2] * 0.14) * scale)

    this.rings.spawn({
      x,
      y,
      z,
      color: primary,
      secondary,
      radius: (kind === 'galaxy' ? 32 : kind === 'willow' ? 28 : 24) * scale + 8,
      duration: 1.05,
      intensity: 0.68,
      tilt: ringTilt,
      start: this.clock,
    })
    this.rings.spawn({
      x,
      y,
      z,
      color: WHITE_HOT,
      secondary: primary,
      radius: 17 * scale + 5,
      duration: 0.68,
      intensity: 0.52,
      start: this.clock + 0.08,
    })

    this.flares.spawn({
      x,
      y,
      z,
      color: primary,
      size: (pulsarFlare ? 24 : 18) * scale,
      duration: pulsarFlare ? 1.05 : 0.72,
      intensity: pulsarFlare ? 0.92 : 0.74,
      pulsar: pulsarFlare,
      start: this.clock,
    })

    this.smoke.nebulaCloud(x, y, z, primary, secondary, 1.05 * scale, kind === 'nebula' || kind === 'supernova')

    this.flash = Math.min(1.85, this.flash + 0.4 * scale)
    this.shake = Math.min(1.65, this.shake + (this.phase === 'title' || this.phase === 'launch' ? 0.5 : 0.25) * scale)
    this.title.addFlash(0.5 * scale)
    const sfxScale = this.music.isPlaying ? 0.62 : 1.0
    this.sound.burst(scale, clamp(x / 65, -1, 1), sfxScale)
  }

  private pushLight(x: number, y: number, z: number, color: RGB, gain: number) {
    const s = this.lightSlot
    this.lightSlot = (s + 1) % LIGHT_SLOTS
    this.lights.positions[s * 3] = x
    this.lights.positions[s * 3 + 1] = y
    this.lights.positions[s * 3 + 2] = z
    this.lights.colors[s * 3] = color[0] * gain
    this.lights.colors[s * 3 + 1] = color[1] * gain
    this.lights.colors[s * 3 + 2] = color[2] * gain
  }

  private launchAutoShell(forceKind?: BurstKind) {
    const isHeart = forceKind === 'heart' || (!forceKind && Math.random() < 0.18)
    const palette: PaletteName = isHeart ? 'heart' : pick(SHOW_PALETTES)
    const kind: BurstKind = isHeart
      ? 'heart'
      : forceKind ?? pick<BurstKind>(['supernova', 'willow', 'galaxy', 'pulsar', 'nebula', 'supernova'])
    const sparse = this.preset === 'matrix'
    const tx = isHeart ? rand(-32, 32) : sparse ? rand(-46, 46) : rand(-66, 66)
    this.launchRocket({
      x: tx + rand(-5, 5),
      toX: tx,
      z: isHeart ? rand(-38, -22) : sparse ? rand(-64, -34) : rand(-78, -18),
      toY: isHeart ? rand(38, 52) : rand(34, 66),
      duration: isHeart ? rand(0.95, 1.15) : rand(0.88, 1.28),
      palette,
      kind,
      scale: isHeart ? rand(0.95, 1.22) : rand(0.98, 1.48),
      plume: !isHeart && Math.random() < 0.42,
    })
  }

  private emitFountains(dt: number, mids: number) {
    const fountains = [-42, -31.5, -21, -10.5, 0, 10.5, 21, 31.5, 42]
    const rate = 16 * this.density
    this.fountainAccumulator += dt * rate * fountains.length
    let count = Math.floor(this.fountainAccumulator)
    this.fountainAccumulator -= count
    count = Math.min(count, 32)
    const colors: RGB[] = [palettePrimary('gold'), palettePrimary('magenta'), palettePrimary('cyan')]
    const audioBoost = 1 + mids * 0.35
    for (let i = 0; i < count; i++) {
      const fi = i % fountains.length
      const wave = (0.78 + 0.3 * Math.sin(this.clock * 2.9 + fi * 0.65)) * audioBoost
      this.sparks.add({
        x: fountains[fi] + rand(-0.45, 0.45),
        y: 0.6,
        z: -24 + rand(-0.45, 0.45),
        vx: rand(-1.5, 1.5),
        vy: rand(18, 25) * wave,
        vz: rand(-1.5, 1.5),
        color: colors[fi % 3],
        size: rand(0.52, 0.92),
        life: rand(1.05, 1.65),
        gravity: 15.2,
        drag: 0.34,
        twinkle: 0.25,
        trail: 1.45,
      })
    }
  }

  private emitEmbers(dt: number, highs = 0) {
    this.emberAccumulator += dt * (12 + highs * 18)
    let count = Math.floor(this.emberAccumulator)
    this.emberAccumulator -= count
    count = Math.min(count, 8)
    for (let i = 0; i < count; i++) {
      const roll = Math.random()
      const col =
        roll < 0.45
          ? LINEAR_PALETTES.gold[i % 5]
          : roll < 0.75
            ? LINEAR_PALETTES.ember[i % 3]
            : LINEAR_PALETTES.magenta[i % 5]
      this.sparks.add({
        x: rand(-36, 36),
        y: rand(2, 18),
        z: rand(4, 28),
        vx: rand(-0.8, 0.8),
        vy: rand(1.1, 2.8),
        vz: rand(-0.4, 0.4),
        color: col,
        size: rand(0.36, 0.72),
        life: rand(4.2, 6.8),
        gravity: -0.16,
        drag: 0.14,
        twinkle: 0.78,
        trail: 0.35,
        swirl: rand(-0.35, 0.35),
      })
    }
  }

  // ── 5-Stage Audio-Synchronized Choreography ──────────────────────

  private updateSequence(dt: number) {
    if (this.mode !== 'sequence') return
    const t = this.showTime

    // STAGE 1: Intro & Cosmic Rain (0:00 – 0:08)
    while (this.countdownStage < 3 && t >= TIMING.countdownBeats[this.countdownStage]) {
      const value = 3 - this.countdownStage
      this.handlers.onCountdown?.(value)
      this.countdown3d.trigger(value, this.clock, 1.75)
      this.sound.tick(this.countdownStage, this.music.isPlaying ? 0.58 : 1.0)

      const colors: RGB[] = [palettePrimary('cyan'), palettePrimary('magenta'), palettePrimary('gold')]
      const secColors: RGB[] = [palettePrimary('violet'), palettePrimary('cyan'), palettePrimary('magenta')]
      const col = colors[this.countdownStage]
      const sec = secColors[this.countdownStage]

      this.rings.spawn({
        x: 0,
        y: 24.5,
        z: 18,
        color: col,
        secondary: sec,
        radius: 18 + this.countdownStage * 4.2,
        duration: 1.25,
        intensity: 1.15,
        start: this.clock,
      })
      this.flares.spawn({
        x: 0,
        y: 24.5,
        z: 18,
        color: col,
        size: 16 + this.countdownStage * 3.0,
        duration: 0.85,
        intensity: 0.88,
        pulsar: this.countdownStage === 2,
        start: this.clock,
      })

      const sparkCount = Math.round(62 * this.density)
      for (let i = 0; i < sparkCount; i++) {
        const a = (i / sparkCount) * TAU + rand(-0.04, 0.04)
        const spd = rand(11, 24)
        this.sparks.add({
          x: Math.cos(a) * 1.4,
          y: 24.5 + Math.sin(a) * 1.4,
          z: 18,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          vz: rand(-4, 6),
          color: i % 4 === 0 ? WHITE_HOT : i % 2 === 0 ? col : sec,
          size: rand(0.55, 1.0),
          life: rand(0.65, 1.2),
          gravity: 2.0,
          drag: 2.25,
          twinkle: 0.62,
          trail: 1.35,
          swirl: 0.55,
        })
      }
      this.flash = Math.max(this.flash, 0.24)
      this.shake = Math.max(this.shake, 0.18)
      this.countdownStage++
    }

    // STAGE 2: Close-Up Supernova Rocket Launch (0:08 – 0:16)
    if (t >= TIMING.launchAt && this.phase === 'countdown') {
      this.handlers.onCountdown?.(null)
      this.countdown3d.clear()
      this.setPhase('launch')
      this.rain.setTarget(0)
      this.moveCamera('launch', 1.2)

      this.launchRocket({
        x: 0,
        toX: 0,
        z: 6,
        toY: 34,
        duration: TIMING.rocketFlight,
        palette: 'gold',
        kind: 'starburst',
        scale: 1.65,
        plume: true,
        closeUp: true,
      })
      this.pending.push({
        at: this.clock + 0.35,
        fn: () =>
          this.launchRocket({
            x: -8.5,
            toX: -12.5,
            z: 11,
            toY: 31,
            duration: 1.12,
            palette: 'crimson',
            kind: 'supernova',
            scale: 1.24,
            plume: true,
            closeUp: true,
          }),
      })
      this.pending.push({
        at: this.clock + 0.65,
        fn: () =>
          this.launchRocket({
            x: 8.5,
            toX: 13,
            z: 9,
            toY: 30,
            duration: 1.15,
            palette: 'magenta',
            kind: 'pulsar',
            scale: 1.24,
            plume: true,
            closeUp: true,
          }),
      })
    }

    if (this.phase === 'launch' && !this.launchWave2Fired && t >= 11.2) {
      this.launchWave2Fired = true
      this.launchRocket({
        x: -4,
        toX: -6,
        z: 8,
        toY: 35,
        duration: 1.15,
        palette: 'cyan',
        kind: 'galaxy',
        scale: 1.35,
        plume: true,
        closeUp: true,
      })
      this.launchRocket({
        x: 6,
        toX: 10,
        z: 6,
        toY: 33,
        duration: 1.25,
        palette: 'violet',
        kind: 'supernova',
        scale: 1.28,
        plume: true,
        closeUp: true,
      })
    }

    if (this.phase === 'launch' && !this.launchWave3Fired && t >= 13.8) {
      this.launchWave3Fired = true
      this.launchRocket({
        x: 0,
        toX: 0,
        z: 7,
        toY: 35,
        duration: 1.18,
        palette: 'gold',
        kind: 'willow',
        scale: 1.4,
        plume: true,
        closeUp: true,
      })
    }

    // STAGE 3: Kinetic 3D Title Reveal (0:16 – 0:24)
    if (t >= TIMING.titleAt && this.phase === 'launch') {
      this.setPhase('title')
      this.moveCamera('title', 1.45)
      this.title.setReveal(1)

      this.pending.push({
        at: this.clock + 0.4,
        fn: () => this.burst(-18, 32, -8, 'magenta', 'supernova', 1.22),
      })
      this.pending.push({
        at: this.clock + 2.0,
        fn: () => this.burst(18, 31, -10, 'cyan', 'galaxy', 1.24),
      })
      this.pending.push({
        at: this.clock + 3.7,
        fn: () => this.burst(-10, 38, -14, 'crimson', 'pulsar', 1.2),
      })
      this.pending.push({
        at: this.clock + 5.4,
        fn: () => this.burst(8, 37, -14, 'violet', 'willow', 1.25),
      })
    }

    // STAGE 4: Panoramic Explosive Universe Finale (0:24 – 0:42)
    if (t >= TIMING.finaleAt && !this.stage4Entered) {
      this.stage4Entered = true
      this.title.setReveal(0)
      this.moveCamera('finale', 2.9)
      this.landscape.setTarget(1)
      this.rain.setTarget(0)
      this.fountainActive = true
      this.nextAutoShellAt = this.clock + 0.35
      this.nextHeartAt = this.clock + 2.6
      this.setPhase('finale')

      const volley: Array<{ x: number; y: number; z: number; pal: PaletteName; kind: BurstKind; delay: number }> = [
        { x: -36, y: 47, z: -38, pal: 'magenta', kind: 'supernova', delay: 0.2 },
        { x: 0, y: 56, z: -46, pal: 'gold', kind: 'willow', delay: 0.45 },
        { x: 36, y: 47, z: -38, pal: 'sapphire', kind: 'galaxy', delay: 0.7 },
        { x: -18, y: 46, z: -32, pal: 'heart', kind: 'heart', delay: 1.15 },
        { x: 20, y: 52, z: -44, pal: 'crimson', kind: 'pulsar', delay: 1.4 },
      ]
      for (const v of volley) {
        this.pending.push({
          at: this.clock + v.delay,
          fn: () =>
            this.launchRocket({
              x: v.x,
              toX: v.x,
              z: v.z,
              toY: v.y,
              duration: 1.02,
              palette: v.pal,
              kind: v.kind,
              scale: v.kind === 'heart' ? 1.12 : 1.32,
              plume: v.kind !== 'heart',
            }),
        })
      }
    }

    // Keep Stage 4 sky saturated with nonstop supernovas, willows, galaxy rings, nebulae & balanced Hearts
    if (this.stage4Entered && !this.stage5Entered) {
      const gap = this.density < 0.6 ? rand(0.55, 0.95) : rand(0.3, 0.58)
      if (this.clock >= this.nextAutoShellAt && this.rockets.length < 9) {
        this.launchAutoShell()
        this.nextAutoShellAt = this.clock + gap
      }
      if (this.clock >= this.nextHeartAt) {
        this.launchAutoShell('heart')
        this.nextHeartAt = this.clock + rand(4.2, 6.2)
      }
      if (this.fountainActive) this.emitFountains(dt, this.music.bands.mids)
    }

    // STAGE 5: Interactive Free-Roam & Mosaic (0:42+)
    if (t >= TIMING.interactiveAt && !this.stage5Entered) {
      this.stage5Entered = true
      this.mode = 'preset'
      this.preset = 'finale'
      this.setPhase('interactive')
      this.nextAutoShellAt = this.clock + 0.35
      this.nextHeartAt = this.clock + 3.0
    }
  }

  private updatePreset(dt: number) {
    if (this.mode !== 'preset') return

    if (this.preset === 'rocket') {
      if (this.clock >= this.nextRocketLoopAt) {
        this.nextRocketLoopAt = this.clock + 2.85
        this.launchRocket({
          x: rand(-2.2, 2.2),
          toX: rand(-1.5, 1.5),
          z: 6,
          toY: 34,
          duration: TIMING.rocketFlight,
          palette: pick(['gold', 'magenta', 'crimson']),
          kind: 'starburst',
          scale: 1.65,
          plume: true,
          closeUp: true,
        })
        this.pending.push({
          at: this.clock + TIMING.rocketFlight + 0.28,
          fn: () =>
            this.burst(
              rand(-12, 12),
              31,
              -6,
              pick(['magenta', 'violet', 'cyan']),
              pick(['supernova', 'galaxy', 'pulsar']),
              1.12,
            ),
        })
      }
    } else if (this.preset === 'heart') {
      if (this.clock >= this.nextHeartAt && this.rockets.length < 7) {
        this.launchHeartFirework(rand(-26, 26), rand(36, 50))
        this.nextHeartAt = this.clock + rand(1.45, 2.25)
      }
      if (this.clock >= this.nextAutoShellAt && this.rockets.length < 7) {
        this.launchAutoShell(pick(['willow', 'galaxy', 'nebula']))
        this.nextAutoShellAt = this.clock + rand(2.2, 3.6)
      }
    } else {
      const gap =
        this.preset === 'matrix'
          ? rand(1.15, 2.1)
          : this.density < 0.6
            ? rand(0.58, 1.0)
            : rand(0.32, 0.62)
      if (this.clock >= this.nextAutoShellAt && this.rockets.length < 9) {
        this.launchAutoShell()
        this.nextAutoShellAt = this.clock + gap
      }
      if (this.preset !== 'matrix' && this.clock >= this.nextHeartAt) {
        this.launchAutoShell('heart')
        this.nextHeartAt = this.clock + (this.preset === 'mosaic' ? rand(3.2, 4.8) : rand(4.8, 7.0))
      }
    }
    if (this.fountainActive) this.emitFountains(dt, this.music.bands.mids)
  }

  // ── 3-Band Audio Reactivity ──────────────────────────────────────

  private applyAudioReactivity() {
    const { subBass, mids, highs, subBassPeak, midPeak, highPeak } = this.music.bands

    // Gentle Heart Firework & Mosaic radial pulse driven by mids + sub-bass
    const targetPulse = clamp(mids * 0.68 + subBass * 0.46, 0, 1)
    this.beatPulse = Math.max(targetPulse, this.beatPulse * 0.9)

    // Sub-bass: deep supernova booms, expanding shockwaves, and micro camera shake
    if (subBassPeak && this.clock - this.lastAudioAccentAt > 0.5) {
      this.lastAudioAccentAt = this.clock
      this.shake = Math.min(1.5, this.shake + 0.15 + subBass * 0.24)
      if (this.phase === 'title') {
        this.title.addFlash(0.3 + subBass * 0.38)
        this.rings.spawn({
          x: rand(-14, 14),
          y: rand(24, 34),
          z: -12,
          color: palettePrimary(pick(['magenta', 'cyan', 'gold'])),
          radius: 22 + subBass * 12,
          duration: 0.9,
          intensity: 0.58,
          start: this.clock,
        })
      } else if (this.isFreeRoamPhase() && this.rockets.length < 8) {
        if (this.preset === 'heart') {
          this.launchHeartFirework(rand(-24, 24), rand(38, 48))
        } else {
          this.launchAutoShell(pick(['supernova', 'pulsar', 'galaxy']))
        }
      }
    }

    // Mids: rocket launch accents, cinematic swells & balanced Heart Firework appearances
    if (midPeak && this.isFreeRoamPhase() && this.preset !== 'rocket' && this.clock - this.lastAudioAccentAt > 0.44) {
      this.lastAudioAccentAt = this.clock
      if (this.preset === 'heart' || Math.random() < 0.4) {
        this.launchAutoShell('heart')
      }
    }

    // Highs: sparkling crackles, ember shimmers, and star twinkle
    if (highPeak && (this.phase === 'title' || this.isFreeRoamPhase())) {
      const n = Math.max(3, Math.round(7 * this.density))
      for (let i = 0; i < n; i++) {
        this.sparks.add({
          x: rand(-48, 48),
          y: rand(22, 56),
          z: rand(-46, -12),
          vx: rand(-1.6, 1.6),
          vy: rand(-0.6, 1.3),
          vz: rand(-1.6, 1.6),
          color: i % 2 === 0 ? WHITE_HOT : palettePrimary(pick(['gold', 'cyan', 'magenta'])),
          size: rand(0.32, 0.6),
          life: rand(0.6, 1.25),
          gravity: 1.5,
          drag: 1.8,
          twinkle: 0.98,
          trail: 0.32,
        })
      }
    }

    return { subBass, mids, highs }
  }

  // ── Frame loop ───────────────────────────────────────────────────

  private tick = (now: number) => {
    if (!this.running || this.disposed) return
    this.frameHandle = requestAnimationFrame(this.tick)

    const rawDt = (now - this.lastFrame) / 1000
    this.lastFrame = now
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.05)
    this.clock += dt
    const time = this.clock

    const bands = this.music.sample(time, dt)

    // Drive the 5-stage sequence from live audio.currentTime when music is playing, or smoothly from internal clock.
    // While waiting on mobile/QR for the viewer's initial tap-for-sound gesture, hold right before Beat 1 so they don't miss the countdown!
    const waitingForInitialTap =
      !this.audioPromptResolved && this.music.snapshot.needsGesture && !this.music.snapshot.muted
    const audioTime = this.music.currentTime
    if (this.mode === 'sequence') {
      if (waitingForInitialTap && this.showTime < 0.9) {
        this.showTime = Math.min(0.9, this.showTime + dt * 0.25)
      } else if (audioTime !== null && audioTime >= this.showTime - 0.15 && audioTime - this.showTime < 1.5) {
        this.showTime = Math.max(this.showTime, audioTime)
      } else {
        this.showTime += dt
      }
    } else {
      this.showTime = Math.min(48, this.showTime + dt)
    }

    if (time - this.lastTimelineEmitAt >= 0.12) {
      this.lastTimelineEmitAt = time
      this.handlers.onTimeline?.(this.showTime, this.stageIndexForTime(this.showTime))
    }

    if (this.pending.length > 0) {
      const due = this.pending.filter((item) => item.at <= time)
      if (due.length > 0) {
        this.pending = this.pending.filter((item) => item.at > time)
        for (const item of due) item.fn()
      }
    }

    this.updateSequence(dt)
    this.updatePreset(dt)
    this.applyAudioReactivity()
    this.updateRockets(dt)
    if (this.phase === 'title' || this.phase === 'launch') this.emitEmbers(dt, bands.highs)

    const decay = Math.exp(-dt * 2.55)
    for (let i = 0; i < this.lights.colors.length; i++) this.lights.colors[i] *= decay
    const glowDecay = Math.exp(-dt * 1.95)
    this.ambientGlow[0] *= glowDecay
    this.ambientGlow[1] *= glowDecay
    this.ambientGlow[2] *= glowDecay

    this.camT = Math.min(1, this.camT + dt / Math.max(0.001, this.camDuration))

    const k = easeInOutCubic(this.camT)
    const cur = this.camCurrent
    cur.px = lerp(this.camFrom.px, this.camTo.px, k)
    cur.py = lerp(this.camFrom.py, this.camTo.py, k)
    cur.pz = lerp(this.camFrom.pz, this.camTo.pz, k)
    cur.lx = lerp(this.camFrom.lx, this.camTo.lx, k)
    cur.ly = lerp(this.camFrom.ly, this.camTo.ly, k)
    cur.lz = lerp(this.camFrom.lz, this.camTo.lz, k)
    cur.fov = lerp(this.camFrom.fov, this.camTo.fov, k)

    let sweepX = 0
    let sweepY = 0
    if (this.phase === 'title') {
      const titleElapsed = Math.max(0, this.showTime - TIMING.titleAt)
      sweepX = Math.sin(titleElapsed * 0.55 - 0.8) * 11.5
      sweepY = Math.cos(titleElapsed * 0.44) * 1.8
    } else if (this.isFreeRoamPhase() && this.camT < 1 && this.preset === 'finale') {
      const arc = Math.sin(this.camT * Math.PI)
      sweepX = arc * 19
      sweepY = arc * 7.5
    }

    const driftAmp = this.phase === 'countdown' ? 0.9 : 0.45
    this.camPos.set(
      cur.px + sweepX + Math.sin(time * 0.14) * driftAmp,
      cur.py + sweepY + Math.sin(time * 0.19 + 1.2) * driftAmp * 0.6,
      cur.pz + Math.sin(time * 0.11) * driftAmp * 0.8,
    )
    this.camLook.set(cur.lx, cur.ly + Math.sin(time * 0.16) * 0.38, cur.lz)

    if (this.camera.fov !== cur.fov) {
      this.camera.fov = cur.fov
      this.camera.updateProjectionMatrix()
    }

    if (this.isFreeRoamPhase()) {
      this.orbitYaw = damp(this.orbitYaw, this.orbitYawTarget, 5.2, dt)
      this.orbitPitch = damp(this.orbitPitch, this.orbitPitchTarget, 5.2, dt)
      this.orbitZoom = damp(this.orbitZoom, this.orbitZoomTarget, 6.0, dt)
      const off = this.camPos.clone().sub(this.camLook)
      const radius = off.length() * this.orbitZoom
      const theta = Math.atan2(off.x, off.z) + this.orbitYaw
      const phi = clamp(Math.acos(clamp(off.y / Math.max(0.001, off.length()), -1, 1)) - this.orbitPitch, 0.45, 1.72)
      this.camPos.set(
        this.camLook.x + Math.sin(phi) * Math.sin(theta) * radius,
        this.camLook.y + Math.cos(phi) * radius,
        this.camLook.z + Math.sin(phi) * Math.cos(theta) * radius,
      )
    }

    this.camera.position.copy(this.camPos)
    this.camera.lookAt(this.camLook)

    this.shake = Math.max(0, this.shake - dt * 1.95)
    if (this.shake > 0.001) {
      const amp = this.shake * (this.reducedMotion ? 0.12 : 0.5)
      this.camera.position.x += Math.sin(time * 63.7) * amp
      this.camera.position.y += Math.sin(time * 49.3 + 1.3) * amp * 0.85
      this.camera.rotation.z += Math.sin(time * 41.1) * amp * 0.012
    }

    const pointScale = this.pointScale
    this.flash = Math.max(0, this.flash - dt * 2.35)
    this.bloom.strength = 0.48 + this.flash * 0.28 + bands.subBass * 0.09

    this.stars.update(time, pointScale, bands.highs)
    this.rain.update(time, dt, pointScale)
    this.landscape.update(time, dt, this.ambientGlow)
    this.title.update(time, dt, this.lights)
    this.mosaic.update(time, dt, this.flash, this.ambientGlow, this.beatPulse)
    this.sparks.update(time, this.beatPulse)
    this.smoke.update(time, pointScale)
    this.rings.update(time, this.camera)
    this.flares.update(time, this.camera)
    this.countdown3d.update(time, this.camera)

    this.composer.render()
  }

  // ── Pointer & audio unlock input ─────────────────────────────────

  private onUnlockAudio = (event: Event) => {
    if (event.target instanceof Element && event.target.closest('[data-no-audio-unlock]')) {
      return
    }
    this.sound.unlock()
    if (!this.music.snapshot.muted) {
      void this.music.unlock()
    }
  }

  private onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      this.sound.unlock()
      this.music.resumeIfNeeded()
    }
  }

  private onWheel = (event: WheelEvent) => {
    if (!this.isFreeRoamPhase()) return
    this.orbitZoomTarget = clamp(this.orbitZoomTarget + event.deltaY * 0.0005, 0.65, 1.45)
  }

  private onPointerDown = (event: PointerEvent) => {
    this.sound.unlock()
    void this.music.unlock()
    if (event.button !== 0 && event.pointerType === 'mouse') return
    this.pointerId = event.pointerId
    this.pointerStartX = this.pointerLastX = event.clientX
    this.pointerStartY = this.pointerLastY = event.clientY
    this.pointerMoved = false
  }

  private onPointerMove = (event: PointerEvent) => {
    if (this.pointerId === null || event.pointerId !== this.pointerId) return
    const dx = event.clientX - this.pointerLastX
    const dy = event.clientY - this.pointerLastY
    this.pointerLastX = event.clientX
    this.pointerLastY = event.clientY
    if (
      Math.abs(event.clientX - this.pointerStartX) > 6 ||
      Math.abs(event.clientY - this.pointerStartY) > 6
    ) {
      this.pointerMoved = true
    }
    if (this.pointerMoved && this.isFreeRoamPhase()) {
      this.orbitYawTarget = clamp(this.orbitYawTarget - dx * 0.0034, -1.65, 1.65)
      this.orbitPitchTarget = clamp(this.orbitPitchTarget + dy * 0.0024, -0.35, 0.58)
    }
  }

  private onPointerUp = (event: PointerEvent) => {
    if (this.pointerId === null || event.pointerId !== this.pointerId) return
    const moved = this.pointerMoved
    this.pointerId = null
    this.pointerMoved = false
    if (moved || !this.isFreeRoamPhase()) return
    this.launchAtScreen(event.clientX, event.clientY)
  }

  private launchAtScreen(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect()
    const x = ((clientX - rect.left) / rect.width) * 2 - 1
    const y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.camera)

    const planeZ = this.preset === 'rocket' ? 4 : -30
    this.plane.constant = -planeZ
    const hit = new THREE.Vector3()
    if (!this.raycaster.ray.intersectPlane(this.plane, hit)) return

    const narrow = this.preset === 'rocket'
    const tx = clamp(hit.x, narrow ? -15 : -64, narrow ? 15 : 64)
    const ty = clamp(hit.y, narrow ? 16 : 18, narrow ? 44 : 66)
    const tz = narrow ? 4 : rand(-44, -18)

    const useHeart =
      this.preset === 'heart'
        ? true
        : this.preset === 'mosaic'
          ? Math.random() < 0.6
          : Math.random() < 0.28
    this.launchRocket({
      x: tx * 0.84,
      toX: tx,
      z: tz,
      toY: ty,
      duration: rand(0.75, 1.02),
      palette: useHeart ? 'heart' : pick(SHOW_PALETTES),
      kind: useHeart ? 'heart' : pick<BurstKind>(['supernova', 'galaxy', 'willow', 'pulsar', 'nebula', 'starburst']),
      scale: useHeart ? rand(0.98, 1.24) : rand(1.05, 1.48),
      plume: !useHeart && narrow,
      closeUp: !useHeart && narrow,
    })
  }
}
