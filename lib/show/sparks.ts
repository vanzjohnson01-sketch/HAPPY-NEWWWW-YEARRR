import * as THREE from 'three'
import type { RGB } from './palettes'

export interface SparkInit {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  color: RGB
  size: number
  life: number
  opacity?: number
  gravity?: number
  drag?: number
  twinkle?: number
  trail?: number
  swirl?: number
  /** Restrained natural glow + gentle beat-synced radial pulse (used for balanced Heart Fireworks). */
  soft?: boolean
  start?: number
}

const SPARK_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uBeatPulse;

  attribute vec3 aOrigin;
  attribute vec3 aVelocity;
  attribute vec3 aColor;
  attribute vec2 aTiming;   // start, life
  attribute vec4 aProps;    // size, signed opacity (<0 = soft balanced mode), seed, drag
  attribute vec4 aDynamics; // gravity, twinkle, trail, swirl

  varying vec4 vColor;
  varying vec2 vQuad;
  varying float vStreak;
  varying float vSoft;

  vec3 evalPos(float t, float k, float g, float swirl, float isSoft) {
    float expK = exp(-k * t);
    float drift = (1.0 - expK) / k;
    vec3 offset = aVelocity * drift;

    // Gentle beat-synced mid-air hover/pulse followed by delicate downward drift for Balanced Heart Fireworks
    if (isSoft > 0.5) {
      float hoverWindow = smoothstep(0.22, 0.58, t) * (1.0 - smoothstep(2.1, 3.4, t));
      offset *= 1.0 + uBeatPulse * 0.095 * hoverWindow;
      float dropT = max(0.0, t - 0.62);
      offset.y -= 0.5 * g * dropT * dropT;
      return aOrigin + offset;
    }

    // Subtle cosmic gravitational swirl around burst origin for spiraling galaxy arms & stardust eddies
    if (abs(swirl) > 0.001) {
      float ang = swirl * t * (0.65 + 0.35 * expK);
      float c = cos(ang);
      float s = sin(ang);
      offset = vec3(
        offset.x * c - offset.z * s,
        offset.y,
        offset.x * s + offset.z * c
      );
    }

    offset.y -= 0.5 * g * t * t;
    return aOrigin + offset;
  }

  void main() {
    float t = uTime - aTiming.x;
    float life = aTiming.y;
    if (life <= 0.0 || t < 0.0 || t >= life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColor = vec4(0.0);
      vQuad = vec2(0.0);
      vStreak = 0.0;
      vSoft = 0.0;
      return;
    }

    float isSoft = aProps.y < 0.0 ? 1.0 : 0.0;
    float baseOpacity = abs(aProps.y);
    float k = max(aProps.w, 0.001);
    float g = aDynamics.x;
    float swirl = aDynamics.w;
    float f = t / life;

    vec3 pos = evalPos(t, k, g, swirl, isSoft);
    float dtTrail = min(t, 0.072 * aDynamics.z);
    vec3 tailPos = dtTrail > 0.0005 ? evalPos(max(0.0, t - dtTrail), k, g, swirl, isSoft) : pos;

    vec3 headView = (modelViewMatrix * vec4(pos, 1.0)).xyz;
    if (headView.z > -0.6) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColor = vec4(0.0);
      vQuad = vec2(0.0);
      vStreak = 0.0;
      vSoft = 0.0;
      return;
    }

    vec3 tailView = (modelViewMatrix * vec4(tailPos, 1.0)).xyz;
    if (tailView.z > -0.55) {
      tailView = headView;
    }

    vec3 seg = headView - tailView;
    float segLen = length(seg);
    if (segLen > 10.5) {
      tailView = headView - seg * (10.5 / segLen);
      seg = headView - tailView;
      segLen = 10.5;
    }

    float radius = aProps.x * mix(0.48, 0.17, f);
    if (isSoft > 0.5) {
      radius *= 1.0 + uBeatPulse * 0.14;
    }

    vec3 viewDir = normalize(-headView);
    vec3 side = cross(viewDir, seg);
    float sideLen = length(side);
    vec3 right;
    vec3 up;
    if (sideLen > 0.0005) {
      right = side / sideLen;
      up = normalize(cross(right, viewDir));
    } else {
      right = vec3(1.0, 0.0, 0.0);
      up = vec3(0.0, 1.0, 0.0);
    }

    float halfY = position.y * 0.5 + 0.5;
    vec3 center = mix(tailView, headView, halfY);
    vec3 viewPos = center + right * (position.x * radius) + up * (position.y * radius);

    gl_Position = projectionMatrix * vec4(viewPos, 1.0);

    float s = aProps.z * 6.2831;
    float softTwinkleRamp = isSoft > 0.5 ? mix(0.28, 1.0, smoothstep(0.45, 0.92, f)) : 1.0;
    float flicker = 0.52 + 0.48 * sin(t * (isSoft > 0.5 ? 16.0 : 40.0) + s) * sin(t * 13.0 + s * 2.7);
    float tw = mix(1.0, flicker, aDynamics.y * softTwinkleRamp);
    float fade = isSoft > 0.5
      ? smoothstep(0.0, 0.1, f) * pow(1.0 - smoothstep(0.46, 1.0, f), 1.4)
      : pow(1.0 - f, 1.38) * smoothstep(0.0, 0.035, f);
    float hot = isSoft > 0.5 ? (0.68 + 0.18 * uBeatPulse) : (0.72 + 0.78 * (1.0 - f));

    vColor = vec4(aColor * hot, baseOpacity * fade * max(0.0, tw));
    vQuad = position.xy;
    vStreak = clamp(segLen / max(radius * 2.0, 0.05), 0.0, 1.0);
    vSoft = isSoft;
  }
`

const SPARK_FRAG = /* glsl */ `
  varying vec4 vColor;
  varying vec2 vQuad;
  varying float vStreak;
  varying float vSoft;

  void main() {
    float x = abs(vQuad.x);
    float y = vQuad.y;

    float r2 = dot(vQuad, vQuad);
    if (vSoft > 0.5) {
      // Balanced, refined natural glow for Heart Fireworks — crisp, soft, never blown out or blinding
      float softDot = exp(-r2 * 11.5) * 0.86 + exp(-r2 * 3.0) * 0.14;
      float along = clamp(y * 0.5 + 0.5, 0.0, 1.0);
      float softStreak = exp(-x * x * 10.5) * pow(along, 1.25) * 0.65 + exp(-pow((y - 0.62) * 3.8, 2.0) - x * x * 8.5) * 0.78;
      float intensity = mix(softDot, softStreak, vStreak * 0.55);
      float a = intensity * vColor.a;
      if (a < 0.004) discard;
      gl_FragColor = vec4(vColor.rgb * a * 0.62, 1.0);
      return;
    }

    // Incandescent star point for slow stardust, blazing comet streak for fast ejecta
    float dotCore = exp(-r2 * 13.5) * 1.55 + exp(-r2 * 3.1) * 0.36;

    float along = clamp(y * 0.5 + 0.5, 0.0, 1.0);
    float widthFalloff = exp(-x * x * 11.5);
    float headCap = exp(-pow((y - 0.66) * 3.6, 2.0) - x * x * 8.5) * 1.6;
    float tailBody = widthFalloff * pow(along, 1.45) * smoothstep(1.0, 0.86, y) * 0.96;
    float halo = exp(-x * x * 2.6) * pow(along, 1.15) * 0.24;
    float streakShape = headCap + tailBody + halo;

    float intensity = mix(dotCore, streakShape, vStreak);
    float a = intensity * vColor.a;
    if (a < 0.004) discard;

    float tipHot = clamp(intensity * (0.2 + 0.18 * along), 0.0, 0.65);
    vec3 hotCore = mix(vColor.rgb, vec3(1.0, 0.97, 0.91), tipHot);
    gl_FragColor = vec4(hotCore * a * 1.2, 1.0);
  }
`

/** Additive GPU motion-blur comet streaks + balanced soft-glow Heart Firework particles. */
export class SparkSystem {
  readonly mesh: THREE.Mesh
  private readonly capacity: number
  private readonly geometry: THREE.InstancedBufferGeometry
  private readonly material: THREE.ShaderMaterial

  private readonly origin: Float32Array
  private readonly velocity: Float32Array
  private readonly color: Float32Array
  private readonly timing: Float32Array
  private readonly props: Float32Array
  private readonly dynamics: Float32Array
  private readonly attributes: Array<[THREE.InstancedBufferAttribute, number]>

  private cursor = 0
  private flushHead = -1

  constructor(scene: THREE.Scene, capacity: number) {
    this.capacity = capacity
    this.origin = new Float32Array(capacity * 3)
    this.velocity = new Float32Array(capacity * 3)
    this.color = new Float32Array(capacity * 3)
    this.timing = new Float32Array(capacity * 2)
    this.props = new Float32Array(capacity * 4)
    this.dynamics = new Float32Array(capacity * 4)

    const quad = new THREE.PlaneGeometry(2, 2)
    this.geometry = new THREE.InstancedBufferGeometry()
    this.geometry.index = quad.index
    this.geometry.attributes.position = quad.attributes.position
    this.geometry.instanceCount = capacity

    const make = (data: Float32Array, size: number) =>
      new THREE.InstancedBufferAttribute(data, size).setUsage(THREE.DynamicDrawUsage)

    const originAttr = make(this.origin, 3)
    const velocityAttr = make(this.velocity, 3)
    const colorAttr = make(this.color, 3)
    const timingAttr = make(this.timing, 2)
    const propsAttr = make(this.props, 4)
    const dynamicsAttr = make(this.dynamics, 4)
    this.attributes = [
      [originAttr, 3],
      [velocityAttr, 3],
      [colorAttr, 3],
      [timingAttr, 2],
      [propsAttr, 4],
      [dynamicsAttr, 4],
    ]

    this.geometry.setAttribute('aOrigin', originAttr)
    this.geometry.setAttribute('aVelocity', velocityAttr)
    this.geometry.setAttribute('aColor', colorAttr)
    this.geometry.setAttribute('aTiming', timingAttr)
    this.geometry.setAttribute('aProps', propsAttr)
    this.geometry.setAttribute('aDynamics', dynamicsAttr)
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 40, -40), 1600)

    this.material = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uBeatPulse: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
    })

    this.mesh = new THREE.Mesh(this.geometry, this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 3
    scene.add(this.mesh)
  }

  get time() {
    return this.material.uniforms.uTime.value as number
  }

  add(s: SparkInit) {
    const i = this.cursor
    if (this.flushHead < 0) this.flushHead = i
    const i3 = i * 3
    const i2 = i * 2
    const i4 = i * 4
    this.origin[i3] = s.x
    this.origin[i3 + 1] = s.y
    this.origin[i3 + 2] = s.z
    this.velocity[i3] = s.vx
    this.velocity[i3 + 1] = s.vy
    this.velocity[i3 + 2] = s.vz
    this.color[i3] = s.color[0]
    this.color[i3 + 1] = s.color[1]
    this.color[i3 + 2] = s.color[2]
    this.timing[i2] = s.start ?? this.time
    this.timing[i2 + 1] = s.life
    this.props[i4] = s.size
    const op = s.opacity ?? 1
    this.props[i4 + 1] = s.soft ? -Math.abs(op) : Math.abs(op)
    this.props[i4 + 2] = Math.random()
    this.props[i4 + 3] = s.drag ?? 1.6
    this.dynamics[i4] = s.gravity ?? 9.2
    this.dynamics[i4 + 1] = s.twinkle ?? 0.25
    this.dynamics[i4 + 2] = s.trail ?? 1.05
    this.dynamics[i4 + 3] = s.swirl ?? 0
    this.cursor = i + 1 >= this.capacity ? 0 : i + 1
  }

  update(time: number, beatPulse = 0) {
    this.material.uniforms.uTime.value = time
    this.material.uniforms.uBeatPulse.value = beatPulse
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
    this.mesh.removeFromParent()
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
