import * as THREE from 'three'
import { clamp, easeOutBack } from './math'

interface DigitRender {
  group: THREE.Group
  materials: THREE.MeshBasicMaterial[]
  haloMat: THREE.MeshBasicMaterial
}

/** Paint a razor-sharp metallic 3D numeral face onto a 512x512 canvas synchronously. */
function paintNumeral(digit: string, rimColor: string, accentColor: string): THREE.CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)

  ctx.clearRect(0, 0, size, size)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '900 370px "Sora", "Arial Black", "Helvetica Neue", sans-serif'

  // Soft neon outer aura
  ctx.save()
  ctx.shadowColor = rimColor
  ctx.shadowBlur = 46
  ctx.fillStyle = rimColor
  ctx.globalAlpha = 0.55
  ctx.fillText(digit, size / 2, size / 2 + 12)
  ctx.restore()

  // Metallic gold-to-chrome vertical gradient fill
  const fillGrad = ctx.createLinearGradient(0, 75, 0, 445)
  fillGrad.addColorStop(0.0, '#ffffff')
  fillGrad.addColorStop(0.18, '#fff2cf')
  fillGrad.addColorStop(0.46, '#ffc857')
  fillGrad.addColorStop(0.72, accentColor)
  fillGrad.addColorStop(1.0, '#ffe8b6')

  ctx.fillStyle = fillGrad
  ctx.fillText(digit, size / 2, size / 2 + 12)

  // Crisp luminous rim bevel highlight
  ctx.lineWidth = 7
  ctx.strokeStyle = 'rgba(255, 252, 240, 0.92)'
  ctx.strokeText(digit, size / 2, size / 2 + 12)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** Crisp, pulsing mid-air 3D layered "3 → 2 → 1" countdown rendered right inside WebGL. */
export class Countdown3D {
  readonly group = new THREE.Group()
  private readonly digits = new Map<number, DigitRender>()
  private readonly textures: THREE.Texture[] = []
  private readonly geometry = new THREE.PlaneGeometry(14, 14)

  private activeDigit: number | null = null
  private beatStart = -100
  private beatDuration = 0.96
  private now = 0

  constructor(scene: THREE.Scene) {
    this.group.position.set(0, 24, 18)
    this.group.visible = false
    scene.add(this.group)

    const specs: Array<{ digit: number; rim: string; accent: string; backHex: number }> = [
      { digit: 3, rim: '#38e8ff', accent: '#62d9ff', backHex: 0x1aa4d9 },
      { digit: 2, rim: '#ff3d9a', accent: '#ff7cc2', backHex: 0xd91c7c },
      { digit: 1, rim: '#ffc857', accent: '#ff9e2c', backHex: 0xd9871c },
    ]

    for (const spec of specs) {
      const tex = paintNumeral(String(spec.digit), spec.rim, spec.accent)
      this.textures.push(tex)

      const digitGroup = new THREE.Group()
      digitGroup.visible = false
      const materials: THREE.MeshBasicMaterial[] = []

      // Extruded multi-slice depth stack gives genuine 3D thickness from any push-in angle.
      const slices = 7
      for (let s = slices - 1; s >= 0; s--) {
        const isFront = s === 0
        const t = s / slices
        const col = isFront
          ? new THREE.Color(1.06, 1.04, 1.0)
          : new THREE.Color(spec.backHex).multiplyScalar(0.42 - t * 0.2)
        const mat = new THREE.MeshBasicMaterial({
          map: tex,
          color: col,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: isFront ? THREE.NormalBlending : THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        })
        materials.push(mat)
        const mesh = new THREE.Mesh(this.geometry, mat)
        mesh.position.z = -s * 0.34
        mesh.renderOrder = 5
        digitGroup.add(mesh)
      }

      // Additive front bloom shimmer layer
      const haloMat = new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color(spec.rim),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
      const halo = new THREE.Mesh(this.geometry, haloMat)
      halo.position.z = 0.16
      halo.scale.setScalar(1.06)
      halo.renderOrder = 6
      digitGroup.add(halo)

      this.group.add(digitGroup)
      this.digits.set(spec.digit, { group: digitGroup, materials, haloMat })
    }
  }

  trigger(digit: number, start?: number, duration = 1.65) {
    this.activeDigit = digit
    this.beatStart = start ?? this.now
    this.beatDuration = duration
    this.group.visible = true
    for (const [d, item] of this.digits) {
      item.group.visible = d === digit
    }
  }

  clear() {
    this.activeDigit = null
    this.group.visible = false
    for (const item of this.digits.values()) {
      item.group.visible = false
    }
  }

  update(time: number, camera: THREE.Camera) {
    this.now = time
    if (this.activeDigit === null) return
    const item = this.digits.get(this.activeDigit)
    if (!item) return

    const p = (time - this.beatStart) / this.beatDuration
    if (p < 0 || p >= 1) {
      if (p >= 1) this.clear()
      return
    }

    // Punch forward in 3D space with elastic snap and gentle cinematic drift
    const enter = clamp(p / 0.22, 0, 1)
    const exit = clamp((p - 0.72) / 0.28, 0, 1)
    const popScale = easeOutBack(enter, 1.65)
    const scale = popScale * (1 - exit * 0.28)
    const opacity = clamp(enter * 1.4, 0, 1) * (1 - exit * exit)

    item.group.visible = true
    item.group.scale.setScalar(Math.max(0.01, scale))
    item.group.position.z = (1 - enter) * -14 + exit * 9
    item.group.rotation.y = Math.sin(time * 2.2) * 0.14 + (1 - enter) * 0.22
    item.group.rotation.x = Math.cos(time * 1.7) * 0.04

    // Keep subtly angled toward camera while preserving 3D extrusion parallax
    this.group.position.set(0, 24.5, 18)
    this.group.lookAt(camera.position.x * 0.25, camera.position.y, camera.position.z)

    for (let i = 0; i < item.materials.length; i++) {
      const isFront = i === item.materials.length - 1
      item.materials[i].opacity = opacity * (isFront ? 1.0 : 0.65)
    }
    item.haloMat.opacity = opacity * (0.24 + 0.22 * Math.pow(1 - p, 2))
  }

  dispose() {
    for (const item of this.digits.values()) {
      for (const m of item.materials) m.dispose()
      item.haloMat.dispose()
    }
    for (const t of this.textures) t.dispose()
    this.geometry.dispose()
    this.group.removeFromParent()
  }
}
