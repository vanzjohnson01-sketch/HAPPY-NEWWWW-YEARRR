import * as THREE from 'three'
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js'
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js'
import { clamp, damp, easeOutBack, easeOutCubic, lerp } from './math'
import type { SharedLightUniforms } from './smoke'

interface TitleLine {
  mesh: THREE.Mesh
  baseY: number
  delay: number
}

/** Massive glossy metallic 3D typography ("HAPPY NEW YEAR 2027") illuminated by live explosion reflections. */
export class MetallicTitle {
  readonly group = new THREE.Group()
  private readonly lines: TitleLine[] = []
  private readonly dynamicLights: THREE.PointLight[] = []
  private readonly keyLight: THREE.DirectionalLight
  private readonly rimLight: THREE.DirectionalLight
  private material: THREE.MeshPhysicalMaterial | null = null
  private readonly loader = new FontLoader()
  private reveal = 0
  private target = 0
  private flash = 0
  private loaded = false

  constructor(scene: THREE.Scene, envMap: THREE.Texture | null) {
    this.group.position.set(0, 20.6, 0)
    this.group.visible = false
    scene.add(this.group)

    // Crisp champagne key + cool cyan rim light for metallic bevel readability
    this.keyLight = new THREE.DirectionalLight(0xffe6b3, 1.6)
    this.keyLight.position.set(12, 34, 28)
    this.group.add(this.keyLight)

    this.rimLight = new THREE.DirectionalLight(0x7ae8ff, 0.9)
    this.rimLight.position.set(-18, 12, -14)
    this.group.add(this.rimLight)

    // 4 pooled dynamic PointLights that track live firework detonations across the metallic bevels
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffc857, 0, 120, 1.35)
      scene.add(light)
      this.dynamicLights.push(light)
    }

    this.loader.load('/fonts/helvetiker_bold.typeface.json', (font) => {
      const material = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xffd06b),
        metalness: 0.98,
        roughness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        reflectivity: 1.0,
        envMap,
        envMapIntensity: 1.25,
        emissive: new THREE.Color(0x6b3d00),
        emissiveIntensity: 0.22,
        side: THREE.FrontSide,
      })
      this.material = material

      const build = (text: string, size: number, y: number, delay: number) => {
        const geometry = new TextGeometry(text, {
          font,
          size,
          depth: size * 0.28,
          curveSegments: 6,
          bevelEnabled: true,
          bevelThickness: size * 0.04,
          bevelSize: size * 0.032,
          bevelSegments: 4,
        })
        geometry.center()
        const mesh = new THREE.Mesh(geometry, material)
        mesh.position.set(0, y, 0)
        mesh.scale.setScalar(0.2)
        mesh.visible = false
        this.group.add(mesh)
        this.lines.push({ mesh, baseY: y, delay })
      }

      build('HAPPY NEW YEAR', 2.05, 3.7, 0)
      build('2027', 5.8, -2.15, 0.16)
      this.loaded = true
    })
  }

  get isReady() {
    return this.loaded
  }

  setReveal(value: number) {
    this.target = clamp(value, 0, 1)
  }

  /** Brighten the metallic sheen when a nearby firework detonates. */
  addFlash(amount: number) {
    this.flash = Math.min(2.8, this.flash + amount)
  }

  update(time: number, dt: number, lights: SharedLightUniforms) {
    this.reveal = damp(this.reveal, this.target, 4.8, dt)
    if (!this.loaded || !this.material) return

    this.flash = Math.max(0, this.flash - dt * 2.2)
    this.material.emissiveIntensity = 0.22 + this.flash * 0.36
    this.material.envMapIntensity = 1.2 + this.flash * 0.45

    const active = !(this.reveal < 0.006 && this.target === 0)
    this.group.visible = active

    // Sync the 4 brightest live cosmic explosion lights onto the metallic bevels
    const slotCount = Math.floor(lights.colors.length / 3)
    const ranked: Array<{ idx: number; mag: number }> = []
    if (active) {
      for (let s = 0; s < slotCount; s++) {
        const mag = Math.max(lights.colors[s * 3], lights.colors[s * 3 + 1], lights.colors[s * 3 + 2])
        if (mag > 0.02) ranked.push({ idx: s, mag })
      }
      ranked.sort((a, b) => b.mag - a.mag)
    }

    for (let i = 0; i < this.dynamicLights.length; i++) {
      const pl = this.dynamicLights[i]
      const pickSlot = ranked[i]
      if (!active || !pickSlot) {
        pl.intensity = 0
        continue
      }
      const s = pickSlot.idx
      const lx = lights.positions[s * 3]
      const ly = lights.positions[s * 3 + 1]
      const lz = lights.positions[s * 3 + 2]
      const cr = lights.colors[s * 3]
      const cg = lights.colors[s * 3 + 1]
      const cb = lights.colors[s * 3 + 2]
      const mag = pickSlot.mag
      pl.position.set(lx, ly, lz + 12)
      pl.color.setRGB(cr / mag, cg / mag, cb / mag)
      pl.intensity = Math.min(220, mag * 72) * this.reveal
    }

    if (!active) return

    this.group.position.y = 20.6 + Math.sin(time * 0.65) * 0.35
    this.group.rotation.y = Math.sin(time * 0.28) * 0.095
    this.group.rotation.x = Math.sin(time * 0.34) * 0.024

    for (const line of this.lines) {
      const local = clamp((this.reveal - line.delay) / (1 - line.delay), 0, 1)
      const scale = easeOutBack(local, 1.18)
      const rise = lerp(-3.6, 0, easeOutCubic(local))
      line.mesh.visible = local > 0.001
      line.mesh.scale.setScalar(Math.max(0.001, scale))
      line.mesh.position.y = line.baseY + rise
    }
  }

  dispose() {
    for (const line of this.lines) line.mesh.geometry.dispose()
    for (const pl of this.dynamicLights) pl.removeFromParent()
    this.material?.dispose()
    this.group.removeFromParent()
  }
}
