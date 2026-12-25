import * as THREE from 'three'
import type { RGB } from './palettes'

const FLARE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const FLARE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uProgress;
  uniform float uIntensity;
  uniform float uPulsar; // 0 = standard anamorphic flare, 1 = sweeping rotating pulsar flare
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Blinding white-gold supernova core flash + volumetric bloom halo
    float coreFlash = exp(-r * r * 34.0) * (1.85 + 0.85 * exp(-uProgress * 7.0));
    float halo = exp(-r * r * 4.2) * 0.45;

    // Anamorphic horizontal cinema streak
    float anamorphic = exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 2.3) * 1.05;

    // Sweeping pulsar beams that rotate smoothly across the detonation
    float sweep = uProgress * 2.6 * uPulsar;
    float cs = cos(sweep);
    float sn = sin(sweep);
    vec2 rp = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
    float pulsarBeamA = exp(-abs(rp.y) * 30.0) * exp(-abs(rp.x) * 2.1) * uPulsar * 1.15;
    float pulsarBeamB = exp(-abs(rp.x) * 32.0) * exp(-abs(rp.y) * 2.8) * uPulsar * 0.75;

    // 6-point cosmic star diffraction + prismatic ghost ring
    float angle = atan(p.y, p.x) + sweep * 0.4;
    float rays = pow(abs(cos(angle * 3.0)), 14.0) * exp(-r * 3.9) * 0.36;
    float ghostRing = smoothstep(0.075, 0.0, abs(r - 0.52 - uProgress * 0.14)) * 0.2;

    float envelope = smoothstep(0.0, 0.06, uProgress) * pow(1.0 - clamp(uProgress, 0.0, 1.0), 1.75);
    float total = (coreFlash + halo + anamorphic + pulsarBeamA + pulsarBeamB + rays + ghostRing) * envelope * uIntensity;
    if (total < 0.003) discard;

    vec3 streakTint = mix(uColor, vec3(0.76, 0.93, 1.0), 0.36);
    vec3 col =
      uColor * (halo + rays) +
      vec3(1.0, 0.96, 0.86) * coreFlash +
      streakTint * (anamorphic + pulsarBeamA + pulsarBeamB + ghostRing);
    gl_FragColor = vec4(col * envelope * uIntensity, 1.0);
  }
`

interface FlareItem {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  start: number
  duration: number
  size: number
  active: boolean
}

/** 3D additive supernova core flashes, anamorphic lens flares, and sweeping rotating pulsar beams. */
export class LensFlares {
  private readonly pool: FlareItem[] = []
  private readonly geometry = new THREE.PlaneGeometry(2.8, 1.8)
  private next = 0
  private now = 0

  constructor(scene: THREE.Scene, size = 16) {
    for (let i = 0; i < size; i++) {
      const material = new THREE.ShaderMaterial({
        vertexShader: FLARE_VERT,
        fragmentShader: FLARE_FRAG,
        uniforms: {
          uColor: { value: new THREE.Vector3(1, 0.85, 0.5) },
          uProgress: { value: 0 },
          uIntensity: { value: 1 },
          uPulsar: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.Mesh(this.geometry, material)
      mesh.visible = false
      mesh.renderOrder = 6
      mesh.frustumCulled = false
      scene.add(mesh)
      this.pool.push({
        mesh,
        material,
        start: -100,
        duration: 0.8,
        size: 16,
        active: false,
      })
    }
  }

  spawn(p: {
    x: number
    y: number
    z: number
    color: RGB
    size?: number
    duration?: number
    intensity?: number
    pulsar?: boolean
    start?: number
  }) {
    const item = this.pool[this.next]
    this.next = (this.next + 1) % this.pool.length
    item.start = p.start ?? this.now
    item.duration = p.duration ?? (p.pulsar ? 1.15 : 0.76)
    item.size = p.size ?? 18
    item.active = true
    item.mesh.position.set(p.x, p.y, p.z)
    item.mesh.visible = false
    const u = item.material.uniforms
    u.uColor.value.set(p.color[0], p.color[1], p.color[2])
    u.uIntensity.value = p.intensity ?? 1.0
    u.uPulsar.value = p.pulsar ? 1.0 : 0.0
    u.uProgress.value = 0
  }

  update(time: number, camera: THREE.Camera) {
    this.now = time
    for (const item of this.pool) {
      if (!item.active) continue
      const progress = (time - item.start) / item.duration
      if (progress < 0 || progress >= 1) {
        if (progress >= 1) {
          item.active = false
          item.mesh.visible = false
        }
        continue
      }
      const expand = 0.72 + 0.52 * Math.sin(progress * Math.PI * 0.65)
      item.mesh.visible = true
      item.mesh.scale.setScalar(item.size * expand)
      item.mesh.quaternion.copy(camera.quaternion)
      item.material.uniforms.uProgress.value = progress
    }
  }

  clear() {
    for (const item of this.pool) {
      item.active = false
      item.mesh.visible = false
    }
  }

  dispose() {
    for (const item of this.pool) {
      item.mesh.removeFromParent()
      item.material.dispose()
    }
    this.geometry.dispose()
  }
}
