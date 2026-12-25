import * as THREE from 'three'
import type { RGB } from './palettes'

const RING_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const RING_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uSecondary;
  uniform float uProgress;
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv - 0.5;
    float d = length(p) * 2.0;
    if (d >= 0.99) discard;
    float angle = atan(p.y, p.x);

    // Concentric supernova shockwave ripples with clean circular edge falloff
    float waveMod = 1.0 + 0.14 * sin(angle * 8.0 + uProgress * 9.0) * sin(angle * 3.0 - uProgress * 5.0);
    float outerBand = smoothstep(0.042, 0.0, abs(d - 0.84)) * waveMod;
    float midBand = smoothstep(0.032, 0.0, abs(d - 0.66)) * 0.45;
    float innerBand = smoothstep(0.026, 0.0, abs(d - 0.48)) * 0.24;
    float aura = smoothstep(0.18, 0.0, abs(d - 0.80)) * 0.16;
    float circleClip = smoothstep(0.99, 0.88, d);

    float fade = pow(1.0 - clamp(uProgress, 0.0, 1.0), 1.65);
    float a = (outerBand + midBand + innerBand + aura) * circleClip * fade;
    if (a < 0.002) discard;

    // Chromatic plasma transition: white-gold leading edge -> primary -> secondary nebula rim
    vec3 col = mix(uColor, uSecondary, clamp((0.86 - d) * 2.3, 0.0, 1.0));
    col = mix(col, vec3(1.0, 0.96, 0.88), clamp(outerBand * 0.48, 0.0, 0.6));
    gl_FragColor = vec4(col * a * uIntensity, 1.0);
  }
`

interface Ring {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  start: number
  duration: number
  radius: number
  active: boolean
  tiltEuler: THREE.Euler | null
}

/** Concentric expanding cosmic shockwave rings for countdown beats and supernova detonations. */
export class ShockwaveRings {
  private readonly pool: Ring[] = []
  private readonly geometry = new THREE.PlaneGeometry(2, 2)
  private next = 0
  private now = 0

  constructor(scene: THREE.Scene, size = 18) {
    for (let i = 0; i < size; i++) {
      const material = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uColor: { value: new THREE.Vector3(1, 0.8, 0.4) },
          uSecondary: { value: new THREE.Vector3(0.4, 0.8, 1.0) },
          uProgress: { value: 0 },
          uIntensity: { value: 1.4 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.Mesh(this.geometry, material)
      mesh.visible = false
      mesh.renderOrder = 4
      mesh.frustumCulled = false
      scene.add(mesh)
      this.pool.push({
        mesh,
        material,
        start: -100,
        duration: 1,
        radius: 10,
        active: false,
        tiltEuler: null,
      })
    }
  }

  spawn(p: {
    x: number
    y: number
    z: number
    color: RGB
    secondary?: RGB
    radius: number
    duration?: number
    intensity?: number
    tilt?: THREE.Euler | null
    start?: number
  }) {
    const ring = this.pool[this.next]
    this.next = (this.next + 1) % this.pool.length
    ring.start = p.start ?? this.now
    ring.duration = p.duration ?? 1.1
    ring.radius = p.radius
    ring.active = true
    ring.tiltEuler = p.tilt ?? null
    ring.mesh.position.set(p.x, p.y, p.z)
    ring.mesh.visible = false
    const sec = p.secondary ?? p.color
    const u = ring.material.uniforms
    u.uColor.value.set(p.color[0], p.color[1], p.color[2])
    u.uSecondary.value.set(sec[0], sec[1], sec[2])
    u.uIntensity.value = p.intensity ?? 1.35
    u.uProgress.value = 0
  }

  update(time: number, camera: THREE.Camera) {
    this.now = time
    for (const ring of this.pool) {
      if (!ring.active) continue
      const progress = (time - ring.start) / ring.duration
      if (progress < 0 || progress >= 1) {
        if (progress >= 1) {
          ring.active = false
          ring.mesh.visible = false
        }
        continue
      }
      const eased = 1 - Math.pow(1 - progress, 2.55)
      ring.mesh.visible = true
      ring.mesh.scale.setScalar(ring.radius * (0.08 + 0.92 * eased))
      if (ring.tiltEuler) {
        ring.mesh.rotation.copy(ring.tiltEuler)
      } else {
        ring.mesh.quaternion.copy(camera.quaternion)
      }
      ring.material.uniforms.uProgress.value = progress
    }
  }

  clear() {
    for (const ring of this.pool) {
      ring.active = false
      ring.mesh.visible = false
    }
  }

  dispose() {
    for (const ring of this.pool) {
      ring.mesh.removeFromParent()
      ring.material.dispose()
    }
    this.geometry.dispose()
  }
}
