import * as THREE from 'three'
import { createRng, damp, easeOutCubic } from './math'
import type { RGB } from './palettes'

const HORIZON_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const HORIZON_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uWarm;
  uniform vec3 uCool;
  uniform vec3 uSkyGlow;
  varying vec2 vUv;

  void main() {
    float d = vUv.y;
    float line = exp(-pow((d - 0.072) * 32.0, 2.0));
    float rise = exp(-max(d - 0.072, 0.0) * 7.8) * step(0.045, d);
    float shimmer = 0.85 + 0.15 * sin(vUv.x * 140.0 + uTime * 1.5) * sin(vUv.x * 37.0 - uTime * 0.85);
    vec3 baseCol = mix(uWarm, uCool, smoothstep(0.07, 0.75, d));
    vec3 col = baseCol + uSkyGlow * (rise * 1.1 + line * 0.65);
    float a = (line * 1.45 + rise * 0.72) * shimmer * uOpacity;
    if (a < 0.002) discard;
    gl_FragColor = vec4(col * a * 1.32, 1.0);
  }
`

const GROUND_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const GROUND_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uSkyGlow;
  varying vec2 vUv;

  void main() {
    // Dark midnight reflective ground/water plane catching warm fountain & cosmic sky light washes
    vec3 base = vec3(0.012, 0.012, 0.026);
    float cx = (vUv.x - 0.5) * 2.0;
    float cz = vUv.y;

    float shimmer = 0.86 + 0.14 * sin(vUv.x * 78.0 + uTime * 1.4) * cos(vUv.y * 28.0 - uTime * 1.1);
    float horizonFade = smoothstep(0.99, 0.68, cz) * smoothstep(0.18, 0.55, cz);
    float fountainGlow = exp(-pow(cx * 3.4, 2.0)) * exp(-pow((cz - 0.72) * 5.0, 2.0));
    float cosmicWash = exp(-pow(cx * 1.45, 2.0)) * horizonFade;

    vec3 warmGold = vec3(0.95, 0.56, 0.22) * fountainGlow * 0.24 * shimmer;
    vec3 skyReflect = uSkyGlow * cosmicWash * 0.28 * shimmer;

    gl_FragColor = vec4(base + warmGold + skyReflect, uOpacity * 0.94);
  }
`

/** Paints a palm silhouette directly on a 2D canvas for billboard use. */
function paintPalm(seed: number): HTMLCanvasElement {
  const rng = createRng(seed)
  const width = 512
  const height = 768
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const baseX = width * 0.5
  const topX = baseX + (rng() - 0.5) * 95
  const topY = height * (0.35 + rng() * 0.07)

  ctx.strokeStyle = '#03030a'
  ctx.fillStyle = '#03030a'
  ctx.lineCap = 'round'
  ctx.shadowColor = 'rgba(255, 160, 90, 0.22)'
  ctx.shadowBlur = 14

  ctx.beginPath()
  ctx.moveTo(baseX, height + 10)
  ctx.quadraticCurveTo(baseX + (topX - baseX) * 0.22, height * 0.68, topX, topY)
  ctx.lineWidth = 30
  ctx.stroke()

  const frondCount = 9 + Math.floor(rng() * 3)
  for (let i = 0; i < frondCount; i++) {
    const spread = (i / (frondCount - 1)) * 2 - 1
    const dir = spread * 1.0 + (rng() - 0.5) * 0.18
    const length = width * (0.34 + rng() * 0.16)
    const lift = 0.75 + rng() * 0.5
    const tipX = topX + Math.sin(dir) * length
    const tipY = topY + Math.cos(dir) * length * 0.34 + length * (0.3 - lift * 0.22)
    const ctrlX = topX + Math.sin(dir) * length * 0.55
    const ctrlY = topY - lift * length * 0.36

    ctx.save()
    ctx.lineWidth = 13
    ctx.beginPath()
    ctx.moveTo(topX, topY)
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY)
    ctx.stroke()

    const leaflets = 9
    for (let j = 2; j <= leaflets; j++) {
      const t = j / leaflets
      const px = (1 - t) * (1 - t) * topX + 2 * (1 - t) * t * ctrlX + t * t * tipX
      const py = (1 - t) * (1 - t) * topY + 2 * (1 - t) * t * ctrlY + t * t * tipY
      const leaf = 34 * (1 - t * 0.6)
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.lineTo(px + (rng() - 0.5) * 26, py + leaf)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.lineTo(px - dir * 30, py + leaf * 0.42)
      ctx.stroke()
    }
    ctx.restore()
  }

  return canvas
}

/** Paints a tapered conifer/cypress tree silhouette for natural treeline framing. */
function paintConifer(seed: number): HTMLCanvasElement {
  const rng = createRng(seed)
  const width = 420
  const height = 720
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const cx = width * 0.5
  ctx.fillStyle = '#030309'
  ctx.strokeStyle = '#030309'
  ctx.lineCap = 'round'

  ctx.lineWidth = 18
  ctx.beginPath()
  ctx.moveTo(cx, height + 6)
  ctx.lineTo(cx + (rng() - 0.5) * 14, height * 0.14)
  ctx.stroke()

  const tiers = 16
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1)
    const y = height * (0.14 + t * 0.74)
    const spread = (22 + t * 150) * (0.86 + rng() * 0.28)
    const droop = 16 + t * 28
    ctx.beginPath()
    ctx.moveTo(cx, y - 22)
    ctx.quadraticCurveTo(cx - spread * 0.52, y + droop * 0.35, cx - spread, y + droop)
    ctx.lineTo(cx, y + droop * 0.55)
    ctx.lineTo(cx + spread, y + droop)
    ctx.quadraticCurveTo(cx + spread * 0.52, y + droop * 0.35, cx, y - 22)
    ctx.closePath()
    ctx.fill()
  }

  return canvas
}

const TREES: Array<{ x: number; z: number; height: number; flip: number; seed: number; kind: 'palm' | 'conifer' }> = [
  { x: -112, z: -136, height: 52, flip: -0.18, seed: 7, kind: 'conifer' },
  { x: -88, z: -122, height: 46, flip: -0.14, seed: 11, kind: 'palm' },
  { x: -64, z: -108, height: 34, flip: 0.08, seed: 19, kind: 'conifer' },
  { x: -54, z: -100, height: 36, flip: 0.1, seed: 23, kind: 'palm' },
  { x: -36, z: -92, height: 27, flip: -0.06, seed: 37, kind: 'conifer' },
  { x: 38, z: -90, height: 29, flip: 0.08, seed: 41, kind: 'conifer' },
  { x: 56, z: -104, height: 38, flip: -0.1, seed: 53, kind: 'palm' },
  { x: 70, z: -112, height: 35, flip: -0.06, seed: 61, kind: 'conifer' },
  { x: 90, z: -124, height: 47, flip: 0.14, seed: 67, kind: 'palm' },
  { x: 114, z: -138, height: 54, flip: 0.18, seed: 79, kind: 'conifer' },
]

/** Panoramic finale staging: dynamic glowing cosmic horizon, reflective dark ground, and silhouetted treeline. */
export class Landscape {
  readonly group = new THREE.Group()
  private readonly horizonMat: THREE.ShaderMaterial
  private readonly groundMat: THREE.ShaderMaterial
  private readonly treeMaterials: THREE.MeshBasicMaterial[] = []
  private readonly textures: THREE.Texture[] = []
  private readonly geometries: THREE.BufferGeometry[] = []
  private opacity = 0
  private target = 0

  constructor(scene: THREE.Scene) {
    const horizonGeo = new THREE.PlaneGeometry(1600, 114)
    this.horizonMat = new THREE.ShaderMaterial({
      vertexShader: HORIZON_VERT,
      fragmentShader: HORIZON_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uWarm: { value: new THREE.Vector3(0.82, 0.36, 0.18) },
        uCool: { value: new THREE.Vector3(0.18, 0.07, 0.36) },
        uSkyGlow: { value: new THREE.Vector3(0, 0, 0) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
    })
    const horizon = new THREE.Mesh(horizonGeo, this.horizonMat)
    horizon.position.set(0, 44, -198)
    horizon.renderOrder = 0
    this.group.add(horizon)
    this.geometries.push(horizonGeo)

    const groundGeo = new THREE.PlaneGeometry(1800, 760)
    this.groundMat = new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT,
      fragmentShader: GROUND_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSkyGlow: { value: new THREE.Vector3(0, 0, 0) },
      },
      transparent: true,
      depthWrite: false,
      toneMapped: true,
    })
    const ground = new THREE.Mesh(groundGeo, this.groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.position.set(0, -0.2, -170)
    this.group.add(ground)
    this.geometries.push(groundGeo)

    const treeGeo = new THREE.PlaneGeometry(1, 1)
    this.geometries.push(treeGeo)
    for (const tree of TREES) {
      const canvas = tree.kind === 'palm' ? paintPalm(tree.seed) : paintConifer(tree.seed)
      const texture = new THREE.CanvasTexture(canvas)
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = 4
      this.textures.push(texture)
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: true,
      })
      this.treeMaterials.push(material)
      const mesh = new THREE.Mesh(treeGeo, material)
      const aspect = tree.kind === 'palm' ? 0.68 : 0.58
      mesh.scale.set(tree.height * aspect, tree.height, 1)
      mesh.position.set(tree.x, tree.height / 2 - 1.5, tree.z)
      mesh.rotation.y = tree.flip
      mesh.renderOrder = 1
      this.group.add(mesh)
    }

    this.group.visible = false
    scene.add(this.group)
  }

  setTarget(value: number) {
    this.target = value
  }

  update(time: number, dt: number, ambientGlow: RGB = [0, 0, 0]) {
    this.opacity = damp(this.opacity, this.target, 1.7, dt)
    if (this.opacity < 0.005 && this.target === 0) {
      this.opacity = 0
      this.group.visible = false
      return
    }
    this.group.visible = true
    const o = easeOutCubic(this.opacity)
    this.horizonMat.uniforms.uTime.value = time
    this.horizonMat.uniforms.uOpacity.value = o * 0.88
    this.horizonMat.uniforms.uSkyGlow.value.set(ambientGlow[0], ambientGlow[1], ambientGlow[2])

    this.groundMat.uniforms.uTime.value = time
    this.groundMat.uniforms.uOpacity.value = o
    this.groundMat.uniforms.uSkyGlow.value.set(ambientGlow[0], ambientGlow[1], ambientGlow[2])

    for (const material of this.treeMaterials) material.opacity = o
  }

  dispose() {
    for (const geo of this.geometries) geo.dispose()
    for (const tex of this.textures) tex.dispose()
    for (const mat of this.treeMaterials) mat.dispose()
    this.horizonMat.dispose()
    this.groundMat.dispose()
    this.group.removeFromParent()
  }
}
