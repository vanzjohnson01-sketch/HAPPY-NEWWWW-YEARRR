import * as THREE from 'three'
import { rand } from './math'
import type { RGB } from './palettes'

export const LIGHT_SLOTS = 12

export interface SharedLightUniforms {
  positions: Float32Array
  colors: Float32Array
}

const SMOKE_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPointScale;
  uniform vec3 uBurstPos[12];
  uniform vec3 uBurstCol[12];
  uniform vec3 uAmbient;

  attribute vec3 aVelocity;
  attribute vec3 aColor;
  attribute vec2 aTiming;
  attribute vec4 aProps;     // size0, size1, opacity, seed
  attribute vec3 aDynamics;  // drag, riseAccel, swirl

  varying vec4 vColor;
  varying vec3 vCoreGlow;
  varying float vSeed;

  void main() {
    float t = uTime - aTiming.x;
    float life = aTiming.y;
    if (life <= 0.0 || t < 0.0 || t >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vColor = vec4(0.0);
      vCoreGlow = vec3(0.0);
      vSeed = 0.0;
      return;
    }

    float f = t / life;
    float k = max(aDynamics.x, 0.001);
    float drift = (1.0 - exp(-k * t)) / k;
    vec3 pos = position + aVelocity * drift;
    pos.y += aDynamics.y * t * t * 0.5;

    float s = aProps.w * 6.2831;
    float sw = aDynamics.z * (0.45 + f * 1.15);
    pos.x += sin(t * 0.58 + s) * sw + sin(t * 0.25 + s * 2.3) * sw * 0.5;
    pos.z += cos(t * 0.49 + s * 1.7) * sw;

    float grow = 1.0 - exp(-t * (0.9 + f * 1.6));
    float size = mix(aProps.x, aProps.y, grow);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(size * uPointScale / max(1.0, -mv.z), 2.0, 420.0);

    float fadeIn = smoothstep(0.0, 0.18 + f * 0.35, t);
    float fadeOut = 1.0 - smoothstep(0.36, 1.0, f);

    // Real-time internal nebula illumination from up to 12 nearby supernova detonations
    vec3 lit = uAmbient;
    vec3 inner = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      vec3 d = uBurstPos[i] - pos;
      float dist2 = dot(d, d);
      float att = 1.0 / (1.0 + dist2 * 0.0055);
      lit += uBurstCol[i] * att;
      inner += uBurstCol[i] * (1.0 / (1.0 + dist2 * 0.018));
    }

    // Subtle self-luminous cosmic nebula shimmer right after ignition
    float ignition = exp(-t * 1.35) * 0.65;
    vColor = vec4(aColor * (lit + ignition), aProps.z * fadeIn * fadeOut);
    vCoreGlow = inner * 0.45 + aColor * ignition * 0.8;
    vSeed = s;
  }
`

const SMOKE_FRAG = /* glsl */ `
  uniform float uTime;

  varying vec4 vColor;
  varying vec3 vCoreGlow;
  varying float vSeed;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv) * 2.0;
    if (r >= 1.0) discard;

    // Rotating cosmic nebula turbulence
    float rot = uTime * 0.08 + vSeed;
    float cs = cos(rot);
    float sn = sin(rot);
    vec2 ruv = vec2(uv.x * cs - uv.y * sn, uv.x * sn + uv.y * cs);

    vec2 q = ruv * 2.7 + vec2(vSeed * 11.3, vSeed * 5.7 - uTime * 0.05);
    float n1 = noise(q * 1.65);
    float n2 = noise(q * 3.6 + vec2(4.2, -2.1));
    float n3 = noise(q * 7.2 + 1.7);
    float n = n1 * 0.55 + n2 * 0.3 + n3 * 0.15;

    float edge = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.78);
    float core = exp(-r * r * 3.8) * n1;
    float density = edge * (0.4 + 0.6 * n);
    if (density < 0.003) discard;

    vec3 col = vColor.rgb + vCoreGlow * core * 0.85;
    gl_FragColor = vec4(col, density * vColor.a);
  }
`

/** Volumetric cosmic nebula plumes illuminated from within by nearby supernova detonations. */
export class SmokeSystem {
  readonly points: THREE.Points
  private readonly capacity: number
  private readonly material: THREE.ShaderMaterial
  private readonly geometry: THREE.BufferGeometry

  private cursor = 0
  private flushHead = -1

  private readonly origin: Float32Array
  private readonly velocity: Float32Array
  private readonly color: Float32Array
  private readonly timing: Float32Array
  private readonly props: Float32Array
  private readonly dynamics: Float32Array

  private readonly attributes: Array<[THREE.BufferAttribute, number]>

  constructor(scene: THREE.Scene, lights: SharedLightUniforms, capacity: number) {
    this.capacity = capacity
    this.origin = new Float32Array(capacity * 3)
    this.velocity = new Float32Array(capacity * 3)
    this.color = new Float32Array(capacity * 3)
    this.timing = new Float32Array(capacity * 2)
    this.props = new Float32Array(capacity * 4)
    this.dynamics = new Float32Array(capacity * 3)

    const make = (data: Float32Array, size: number) =>
      new THREE.BufferAttribute(data, size).setUsage(THREE.DynamicDrawUsage)
    const originAttr = make(this.origin, 3)
    const velocityAttr = make(this.velocity, 3)
    const colorAttr = make(this.color, 3)
    const timingAttr = make(this.timing, 2)
    const propsAttr = make(this.props, 4)
    const dynamicsAttr = make(this.dynamics, 3)
    this.attributes = [
      [originAttr, 3],
      [velocityAttr, 3],
      [colorAttr, 3],
      [timingAttr, 2],
      [propsAttr, 4],
      [dynamicsAttr, 3],
    ]

    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', originAttr)
    this.geometry.setAttribute('aVelocity', velocityAttr)
    this.geometry.setAttribute('aColor', colorAttr)
    this.geometry.setAttribute('aTiming', timingAttr)
    this.geometry.setAttribute('aProps', propsAttr)
    this.geometry.setAttribute('aDynamics', dynamicsAttr)
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 30, -40), 1000)

    this.material = new THREE.ShaderMaterial({
      vertexShader: SMOKE_VERT,
      fragmentShader: SMOKE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPointScale: { value: 800 },
        uBurstPos: { value: lights.positions },
        uBurstCol: { value: lights.colors },
        uAmbient: { value: new THREE.Vector3(0.14, 0.12, 0.24) },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      toneMapped: true,
    })

    this.points = new THREE.Points(this.geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = 1
    scene.add(this.points)
  }

  /** Launch-site cosmic plume: glowing crimson, neon pink, and deep violet nebula billows. */
  launchPlume(x: number, y: number, z: number, scale = 1) {
    const count = Math.round(18 * Math.min(1.5, scale))
    for (let i = 0; i < count; i++) {
      const delay = i * 0.03 + rand(0, 0.12)
      const roll = Math.random()
      const tint: RGB =
        roll < 0.36
          ? [0.76, 0.14, 0.44] // neon magenta-pink
          : roll < 0.7
            ? [0.64, 0.12, 0.22] // fiery crimson
            : [0.38, 0.14, 0.72] // deep cosmic violet
      this.puff({
        x: x + rand(-1.0, 1.0) * scale,
        y: y + rand(0, 1.6),
        z: z + rand(-1.0, 1.0) * scale,
        vx: rand(-2.0, 2.0) * scale,
        vy: rand(0.6, 2.8),
        vz: rand(-1.3, 1.5),
        tint,
        size0: rand(2.6, 4.6) * scale,
        size1: rand(10, 17) * scale,
        life: rand(3.5, 6.2),
        opacity: rand(0.18, 0.34),
        drag: rand(0.45, 0.8),
        rise: rand(0.08, 0.34),
        swirl: rand(0.9, 1.9),
        start: this.material.uniforms.uTime.value + delay,
      })
    }
  }

  rocketTrail(pos: THREE.Vector3, vel: THREE.Vector3, scale: number, tint: RGB) {
    this.puff({
      x: pos.x + rand(-0.16, 0.16),
      y: pos.y + rand(-0.16, 0.16),
      z: pos.z + rand(-0.16, 0.16),
      vx: vel.x * 0.08 + rand(-0.8, 0.8),
      vy: vel.y * 0.1 + rand(-0.3, 1.0),
      vz: vel.z * 0.08 + rand(-0.8, 0.8),
      tint,
      size0: rand(0.75, 1.35) * scale,
      size1: rand(3.0, 5.6) * scale,
      life: rand(1.6, 3.0),
      opacity: rand(0.11, 0.22),
      drag: 1.12,
      rise: rand(0.08, 0.45),
      swirl: rand(0.3, 0.85),
      start: this.material.uniforms.uTime.value,
    })
  }

  /** Multi-tone swirling cosmic nebula cloud that blossoms from a supernova and catches nearby flashes. */
  nebulaCloud(x: number, y: number, z: number, primary: RGB, secondary: RGB, scale: number, rich = false) {
    const count = rich ? 10 : 6
    for (let i = 0; i < count; i++) {
      const dir = randomDirection()
      const spread = rand(0.5, rich ? 6.5 : 4.8) * scale
      const mixT = Math.random()
      const tint: RGB = [
        (primary[0] * (1 - mixT) + secondary[0] * mixT) * 0.72,
        (primary[1] * (1 - mixT) + secondary[1] * mixT) * 0.68,
        (primary[2] * (1 - mixT) + secondary[2] * mixT) * 0.78,
      ]
      this.puff({
        x: x + dir.x * spread,
        y: y + dir.y * spread,
        z: z + dir.z * spread,
        vx: dir.x * rand(0.9, 3.2),
        vy: dir.y * rand(0.6, 2.4) + 0.45,
        vz: dir.z * rand(0.9, 3.2),
        tint,
        size0: rand(4.0, 7.0) * scale,
        size1: rand(14, 24) * scale,
        life: rand(3.4, 6.0),
        opacity: rand(0.12, rich ? 0.25 : 0.2),
        drag: 0.78,
        rise: rand(0.02, 0.16),
        swirl: rand(1.1, 2.6),
        start: this.material.uniforms.uTime.value + rand(0, 0.1),
      })
    }
  }

  update(time: number, pointScale: number) {
    this.material.uniforms.uTime.value = time
    this.material.uniforms.uPointScale.value = pointScale
    this.flush()
  }

  clear() {
    this.timing.fill(0)
    for (const [attr] of this.attributes) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, attr.array.length)
      attr.needsUpdate = true
    }
    this.cursor = 0
    this.flushHead = -1
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
    this.points.removeFromParent()
  }

  private puff(p: {
    x: number
    y: number
    z: number
    vx: number
    vy: number
    vz: number
    tint: RGB
    size0: number
    size1: number
    life: number
    opacity: number
    drag: number
    rise: number
    swirl: number
    start: number
  }) {
    const i = this.cursor
    if (this.flushHead < 0) this.flushHead = i
    const i3 = i * 3
    const i2 = i * 2
    const i4 = i * 4
    this.origin[i3] = p.x
    this.origin[i3 + 1] = p.y
    this.origin[i3 + 2] = p.z
    this.velocity[i3] = p.vx
    this.velocity[i3 + 1] = p.vy
    this.velocity[i3 + 2] = p.vz
    this.color[i3] = p.tint[0]
    this.color[i3 + 1] = p.tint[1]
    this.color[i3 + 2] = p.tint[2]
    this.timing[i2] = p.start
    this.timing[i2 + 1] = p.life
    this.props[i4] = p.size0
    this.props[i4 + 1] = p.size1
    this.props[i4 + 2] = p.opacity
    this.props[i4 + 3] = Math.random()
    this.dynamics[i3] = p.drag
    this.dynamics[i3 + 1] = p.rise
    this.dynamics[i3 + 2] = p.swirl
    this.cursor = i + 1 >= this.capacity ? 0 : i + 1
  }

  private flush() {
    if (this.flushHead < 0) return
    const head = this.flushHead
    const tail = this.cursor
    this.flushHead = -1
    if (tail === head) {
      this.applyRange(0, this.capacity)
    } else if (tail > head) {
      this.applyRange(head, tail - head)
    } else {
      this.applyRange(head, this.capacity - head)
      if (tail > 0) this.applyRange(0, tail)
    }
  }

  private applyRange(start: number, count: number) {
    for (const [attr, size] of this.attributes) {
      attr.addUpdateRange(start * size, count * size)
      attr.needsUpdate = true
    }
  }
}

const tmpDir = new THREE.Vector3()
function randomDirection() {
  const u = Math.random() * 2 - 1
  const theta = Math.random() * Math.PI * 2
  const s = Math.sqrt(1 - u * u)
  return tmpDir.set(s * Math.cos(theta), u, s * Math.sin(theta))
}
