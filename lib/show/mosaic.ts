import * as THREE from 'three'
import { clamp, createRng, damp, easeOutBack, easeOutCubic } from './math'
import type { RGB } from './palettes'

const CARD_TOTAL = 12
const CARD_W = 2.2
const CARD_H = 2.9
const CARD_COUNT = 132

export type MosaicShape = '2027' | 'heart'

interface MosaicCard {
  scatter: THREE.Vector3
  scatterRot: THREE.Euler
  delay: number
  swirl: number
  current: THREE.Vector3
}

interface Formation {
  targets: THREE.Vector3[]
  scaleX: number
  scaleY: number
}

type MaskDraw = (ctx: CanvasRenderingContext2D, width: number, height: number) => void

/** Samples a filled 2D mask on a canvas into evenly spread formation points. */
function sampleMask(draw: MaskDraw, count: number, seed: number): Array<{ x: number; y: number }> {
  const width = 420
  const height = 200
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  draw(ctx, width, height)

  const data = ctx.getImageData(0, 0, width, height).data
  const points: Array<{ x: number; y: number }> = []
  const step = 9
  for (let y = step / 2; y < height; y += step) {
    for (let x = step / 2; x < width; x += step) {
      const idx = (Math.floor(y) * width + Math.floor(x)) * 4
      if (data[idx] > 128) points.push({ x: x / width - 0.5, y: 0.5 - y / height })
    }
  }

  const rng = createRng(seed)
  for (let i = points.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[points[i], points[j]] = [points[j], points[i]]
  }
  return points.slice(0, count)
}

const drawTitle: MaskDraw = (ctx, width, height) => {
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '900 168px Arial, Helvetica, sans-serif'
  ctx.fillText('2027', width / 2, height / 2 + 8)
}

const drawHeart: MaskDraw = (ctx, width, height) => {
  const scale = 6.6
  ctx.fillStyle = '#fff'
  ctx.beginPath()
  for (let i = 0; i <= 200; i++) {
    const t = (i / 200) * Math.PI * 2
    const hx = 16 * Math.sin(t) ** 3
    const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
    const px = width / 2 + hx * scale
    const py = height / 2 - (hy + 2.65) * scale
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()
}

const FALLBACK_CARDS: Array<[string, string, string]> = [
  ['#ff3d8b', '#5b1163', '2027'],
  ['#ffc857', '#7a2c05', 'CHEERS'],
  ['#39e6f7', '#0b2a63', 'SHINE'],
  ['#a45bff', '#1a0b4d', 'DREAM'],
  ['#ff4d4d', '#3d0a1f', 'LOVE'],
  ['#ffe9a8', '#8a4b12', 'HAPPY'],
  ['#7df9ff', '#10265c', 'NEW'],
  ['#ff7ad9', '#4a0c4a', 'YEAR'],
  ['#ffd166', '#4d1a00', 'JOY'],
  ['#8b7bff', '#120a3d', 'HOPE'],
  ['#ff5e5e', '#4a1010', 'TOAST'],
  ['#5ef2c6', '#0a3a33', '2027'],
]

/** Painted stand-in so the mosaic still forms when a card image is missing. */
function fallbackTexture(index: number): THREE.Texture {
  const [from, to, label] = FALLBACK_CARDS[index % FALLBACK_CARDS.length]
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 340
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)
  const gradient = ctx.createLinearGradient(0, 0, 256, 340)
  gradient.addColorStop(0, from)
  gradient.addColorStop(1, to)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 256, 340)
  ctx.strokeStyle = 'rgba(255,255,255,0.65)'
  ctx.lineWidth = 6
  ctx.strokeRect(14, 14, 228, 312)
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `900 ${label.length > 4 ? 44 : 64}px Arial, Helvetica, sans-serif`
  ctx.fillText(label, 128, 150)
  ctx.font = '600 20px Arial, Helvetica, sans-serif'
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.fillText('HAPPY NEW YEAR', 128, 216)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Floating 3D photo-card mosaic that swirls on a spiral path into a glowing "2027" or heart illuminated by live firework reflections. */
export class CardMosaic {
  readonly group = new THREE.Group()
  private readonly meshes: THREE.InstancedMesh[] = []
  private readonly assignments: number[][] = []
  private readonly items: MosaicCard[] = []
  private readonly formations: Partial<Record<MosaicShape, Formation>> = {}
  private readonly geometry = new THREE.PlaneGeometry(CARD_W, CARD_H)
  private readonly textures: THREE.Texture[] = []
  private readonly dummy = new THREE.Object3D()
  private readonly loader = new THREE.TextureLoader()

  private shape: MosaicShape = '2027'
  private progress = 0
  private target = 0
  private ready = false

  constructor(scene: THREE.Scene) {
    this.group.position.set(0, 32, -30)
    this.group.visible = false
    scene.add(this.group)
    void this.build()
  }

  private async build() {
    const titlePoints = sampleMask(drawTitle, CARD_COUNT, 2027)
    const heartPoints = sampleMask(drawHeart, CARD_COUNT, 2027)
    const count = Math.min(titlePoints.length, heartPoints.length)
    if (count === 0) return

    const rng = createRng(77)
    const buildTargets = (points: Array<{ x: number; y: number }>, scaleX: number, scaleY: number) =>
      points
        .slice(0, count)
        .map((p) => new THREE.Vector3(p.x * scaleX, p.y * scaleY, (rng() - 0.5) * 3.2))

    this.formations['2027'] = { targets: buildTargets(titlePoints, 48, 24), scaleX: 48, scaleY: 24 }
    this.formations.heart = { targets: buildTargets(heartPoints, 68, 32), scaleX: 68, scaleY: 32 }

    const initial = this.formations[this.shape]?.targets
    for (let i = 0; i < count; i++) {
      const angle = rng() * Math.PI * 2
      const radius = 28 + rng() * 54
      this.items.push({
        scatter: new THREE.Vector3(
          Math.cos(angle) * radius,
          (rng() - 0.5) * 44,
          -18 + Math.sin(angle) * radius * 0.72,
        ),
        scatterRot: new THREE.Euler((rng() - 0.5) * 2.4, (rng() - 0.5) * 2.4, (rng() - 0.5) * 2.4),
        delay: i / count,
        swirl: (rng() < 0.5 ? -1 : 1) * (1.8 + rng() * 2.4),
        current: initial ? initial[i].clone() : new THREE.Vector3(),
      })
    }

    const buckets: number[][] = Array.from({ length: CARD_TOTAL }, () => [])
    this.items.forEach((_, i) => buckets[i % CARD_TOTAL].push(i))

    const loaded = await Promise.all(
      buckets.map(
        (_, c) =>
          new Promise<THREE.Texture>((resolve) => {
            this.loader.load(
              `/cards/card-${String(c + 1).padStart(2, '0')}.jpg`,
              (tex) => {
                tex.colorSpace = THREE.SRGBColorSpace
                this.textures[c] = tex
                resolve(tex)
              },
              undefined,
              () => {
                const tex = fallbackTexture(c)
                this.textures[c] = tex
                resolve(tex)
              },
            )
          }),
      ),
    )

    buckets.forEach((list, c) => {
      const map = loaded[c]
      if (!map || list.length === 0) return
      const material = new THREE.MeshBasicMaterial({
        map,
        color: new THREE.Color(1.04, 1.04, 1.04),
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.InstancedMesh(this.geometry, material, list.length)
      mesh.frustumCulled = false
      mesh.renderOrder = 1
      this.group.add(mesh)
      this.meshes.push(mesh)
      this.assignments.push(list)
    })

    this.ready = true
    this.writeInstances(0, 0.016)
  }

  setVisible(visible: boolean) {
    this.target = visible ? 1 : 0
  }

  setShape(shape: MosaicShape) {
    this.shape = shape
  }

  get currentShape(): MosaicShape {
    return this.shape
  }

  get isVisible() {
    return this.target > 0.5
  }

  update(time: number, dt: number, flash = 0, burstGlow: RGB = [0, 0, 0], beatPulse = 0) {
    if (!this.ready) return
    this.progress = damp(this.progress, this.target, 2.5, dt)

    // Cast live firework reflection tint, specular luminance, and gentle beat warmth across floating cards
    const beatLift = beatPulse * 0.14
    const r = 1.02 + beatLift + flash * 0.42 + burstGlow[0] * 0.65
    const g = 1.02 + beatLift * 0.85 + flash * 0.38 + burstGlow[1] * 0.65
    const b = 1.02 + beatLift * 0.92 + flash * 0.36 + burstGlow[2] * 0.65
    for (const mesh of this.meshes) {
      ;(mesh.material as THREE.MeshBasicMaterial).color.setRGB(r, g, b)
    }

    if (this.progress < 0.004 && this.target === 0) {
      this.group.visible = false
      return
    }
    this.group.visible = true
    this.group.position.y = 32 + Math.sin(time * 0.6) * 0.65
    this.group.rotation.y = Math.sin(time * 0.22) * 0.07
    this.group.scale.setScalar(1 + beatPulse * 0.045)
    this.writeInstances(time, dt, beatPulse)
  }

  private writeInstances(time: number, dt: number, beatPulse = 0) {
    const p = clamp(this.progress, 0, 1)
    const formation = this.formations[this.shape]
    if (!formation) return
    const follow = 1 - Math.exp(-dt * 4.5)

    for (let c = 0; c < this.meshes.length; c++) {
      const mesh = this.meshes[c]
      const list = this.assignments[c]
      for (let j = 0; j < list.length; j++) {
        const index = list[j]
        const item = this.items[index]
        item.current.lerp(formation.targets[index], follow)
        const local = clamp((p - item.delay * 0.48) / 0.52, 0, 1)
        const move = easeOutCubic(local)
        const scale = easeOutBack(local, 1.12)

        this.dummy.position.lerpVectors(item.scatter, item.current, move)

        const swirl = (1 - move) * item.swirl
        if (Math.abs(swirl) > 0.0001) {
          const cs = Math.cos(swirl)
          const sn = Math.sin(swirl)
          const x = this.dummy.position.x
          const z = this.dummy.position.z
          this.dummy.position.x = x * cs + z * sn
          this.dummy.position.z = -x * sn + z * cs
          this.dummy.position.y += Math.sin(move * Math.PI) * 3.6
        }

        this.dummy.rotation.set(
          item.scatterRot.x * (1 - move),
          item.scatterRot.y * (1 - move),
          item.scatterRot.z * (1 - move) + swirl * 0.18,
        )
        const pulse = 1 + 0.038 * Math.sin(time * 1.7 + index * 1.3) + beatPulse * 0.042
        this.dummy.scale.setScalar(local <= 0.001 ? 0.0001 : Math.max(0.05, scale) * pulse)
        this.dummy.updateMatrix()
        mesh.setMatrixAt(j, this.dummy.matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  dispose() {
    for (const mesh of this.meshes) {
      ;(mesh.material as THREE.Material).dispose()
      mesh.removeFromParent()
    }
    for (const tex of this.textures) tex?.dispose()
    this.geometry.dispose()
    this.group.removeFromParent()
  }
}
