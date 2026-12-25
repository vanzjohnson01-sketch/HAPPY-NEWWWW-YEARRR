import * as THREE from 'three'
import { rand } from './math'

const STAR_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPointScale;
  uniform float uHighs;

  attribute vec3 aColor;
  attribute vec4 aParams; // size, twinkleSpeed, seed, layer

  varying vec4 vColor;
  varying float vLayer;

  void main() {
    // Subtle cosmic drift on foreground stardust layer for living deep-space parallax
    vec3 pos = position;
    if (aParams.w > 1.5) {
      float s = aParams.z * 6.2831;
      pos.x += sin(uTime * 0.12 + s) * 1.6;
      pos.y += cos(uTime * 0.1 + s * 1.7) * 1.2;
    }

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    float tw = 0.56 + 0.44 * sin(uTime * aParams.y + aParams.z * 41.0);
    float shimmer = 1.0 + uHighs * (0.28 + 0.32 * tw);
    float size = aParams.x * (0.76 + 0.24 * tw) * (1.0 + uHighs * 0.14);
    float maxPx = aParams.w > 1.5 ? 11.0 : 8.5;
    gl_PointSize = clamp(size * uPointScale / max(1.0, -mv.z), 1.1, maxPx);

    float nearFade = smoothstep(4.0, 18.0, -mv.z);
    vColor = vec4(aColor * shimmer, (0.48 + 0.52 * tw) * nearFade);
    vLayer = aParams.w;
  }
`

const STAR_FRAG = /* glsl */ `
  varying vec4 vColor;
  varying float vLayer;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;

    float core = exp(-r2 * 11.0);
    float halo = exp(-r2 * 2.6) * 0.28;
    // Crisp subtle 4-point diffraction sparkle on bright foreground/mid stars
    float crossRay = vLayer > 0.5
      ? (exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 3.2) + exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 3.2)) * 0.22
      : 0.0;

    float intensity = (core + halo + crossRay) * vColor.a * 1.75;
    if (intensity < 0.003) discard;
    gl_FragColor = vec4(vColor.rgb * intensity, 1.0);
  }
`

const STAR_TINTS: Array<[number, number, number]> = [
  [1.0, 1.0, 1.0],
  [0.78, 0.88, 1.0],
  [1.0, 0.92, 0.78],
  [0.98, 0.78, 0.96],
  [0.72, 0.94, 1.0],
  [0.84, 0.76, 1.0],
]

/** Multi-layer 3D deep-space starfield with cosmic parallax and subtle foreground stardust motes. */
export class Starfield {
  readonly points: THREE.Points
  private readonly material: THREE.ShaderMaterial
  private readonly geometry: THREE.BufferGeometry

  constructor(scene: THREE.Scene, count: number) {
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const params = new Float32Array(count * 4)

    for (let i = 0; i < count; i++) {
      const roll = Math.random()
      let layer = 0
      let r: number
      let u: number

      if (roll < 0.62) {
        // Layer 0: Deep infinite cosmos dome
        layer = 0
        r = rand(420, 620)
        u = rand(-0.1, 1)
      } else if (roll < 0.88) {
        // Layer 1: Mid-space galactic parallax stars
        layer = 1
        r = rand(180, 360)
        u = rand(-0.08, 0.96)
      } else {
        // Layer 2: Near-field drifting cosmic stardust for dramatic camera parallax
        layer = 2
        r = rand(55, 165)
        u = rand(-0.05, 0.85)
      }

      const theta = rand(0, Math.PI * 2)
      const s = Math.sqrt(Math.max(0, 1 - u * u))
      positions[i * 3] = s * Math.cos(theta) * r
      positions[i * 3 + 1] = u * r + (layer === 2 ? 12 : 0)
      positions[i * 3 + 2] = s * Math.sin(theta) * r - (layer === 2 ? 16 : 0)

      const tint = STAR_TINTS[Math.floor(Math.random() * STAR_TINTS.length)]
      const bright = layer === 0 ? rand(0.28, 0.95) : layer === 1 ? rand(0.45, 1.05) : rand(0.35, 0.8)
      colors[i * 3] = tint[0] * bright
      colors[i * 3 + 1] = tint[1] * bright
      colors[i * 3 + 2] = tint[2] * bright

      params[i * 4] = layer === 0 ? rand(14, 48) : layer === 1 ? rand(16, 42) : rand(4, 14)
      params[i * 4 + 1] = rand(0.45, 2.5)
      params[i * 4 + 2] = Math.random()
      params[i * 4 + 3] = layer
    }

    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    this.geometry.setAttribute('aParams', new THREE.BufferAttribute(params, 4))
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 720)

    this.material = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPointScale: { value: 800 },
        uHighs: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
    })

    this.points = new THREE.Points(this.geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = 0
    scene.add(this.points)
  }

  update(time: number, pointScale: number, highs = 0) {
    this.material.uniforms.uTime.value = time
    this.material.uniforms.uPointScale.value = pointScale
    this.material.uniforms.uHighs.value = highs
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
    this.points.removeFromParent()
  }
}
