import * as THREE from 'three'
import { damp, rand } from './math'
import { LINEAR_PALETTES, type RGB } from './palettes'

const RAIN_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPointScale;

  attribute vec3 aColor;
  attribute vec4 aParams; // speed, phase, size, seed

  varying vec4 vColor;
  varying float vSeed;

  void main() {
    float span = 110.0;
    float y = mod(aParams.y * span - uTime * aParams.x, span) - 24.0;
    vec3 pos = vec3(position.x, y, position.z);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    float pulse = 0.8 + 0.2 * sin(uTime * 3.6 + aParams.w * 37.0);
    gl_PointSize = clamp(aParams.z * uPointScale / max(2.0, -mv.z), 6.0, 115.0);
    float nearFade = smoothstep(3.0, 15.0, -mv.z);
    vColor = vec4(aColor * pulse, nearFade);
    vSeed = aParams.w;
  }
`

const RAIN_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uTime;

  varying vec4 vColor;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord;
    float dx = abs(uv.x * 2.0 - 1.0);
    float strand = smoothstep(0.085, 0.0, dx);
    float glowColumn = smoothstep(0.24, 0.0, dx) * 0.14;

    // Subtle Matrix digital cadence along each falling neon strand
    float cells = 0.65 + 0.35 * step(0.32, fract(uv.y * 8.0 - uTime * 2.4 + vSeed * 19.0));
    float trail = pow(clamp(uv.y, 0.0, 1.0), 2.5) * cells;
    float head = exp(-pow((uv.y - 0.9) * 9.5, 2.0));

    float a = (strand * (trail * 0.62 + head * 1.05) + glowColumn * trail * 0.35) * uOpacity * vColor.a;
    if (a < 0.004) discard;

    vec3 col = mix(vColor.rgb, vec3(1.0, 0.97, 0.94), head * 0.42);
    gl_FragColor = vec4(col * a * 0.68, 1.0);
  }
`

const RAIN_COLORS: RGB[] = [
  LINEAR_PALETTES.magenta[0], // Neon pink
  LINEAR_PALETTES.cyan[0],    // Electric cyan
  LINEAR_PALETTES.gold[0],    // Radiant gold
]

/** Cascading vertical 3D Matrix-style rain of neon pink, cyan, and gold light strands. */
export class MatrixRain {
  readonly points: THREE.Points
  private readonly material: THREE.ShaderMaterial
  private readonly geometry: THREE.BufferGeometry
  private opacity = 1
  private targetOpacity = 1

  constructor(scene: THREE.Scene, count: number) {
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const params = new Float32Array(count * 4)

    for (let i = 0; i < count; i++) {
      // Spread throughout the camera push-in corridor so the viewer flies through the rain.
      const angle = rand(0, Math.PI * 2)
      const radius = 5 + Math.sqrt(Math.random()) * 58
      positions[i * 3] = Math.cos(angle) * radius
      positions[i * 3 + 1] = 0
      positions[i * 3 + 2] = rand(-68, 92)

      const roll = Math.random()
      const color = RAIN_COLORS[roll < 0.42 ? 0 : roll < 0.74 ? 1 : 2]
      const gain = rand(0.75, 1.35)
      colors[i * 3] = color[0] * gain
      colors[i * 3 + 1] = color[1] * gain
      colors[i * 3 + 2] = color[2] * gain

      params[i * 4] = rand(22, 50)
      params[i * 4 + 1] = Math.random()
      params[i * 4 + 2] = rand(3.2, 6.4)
      params[i * 4 + 3] = Math.random()
    }

    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    this.geometry.setAttribute('aParams', new THREE.BufferAttribute(params, 4))
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 26, 12), 180)

    this.material = new THREE.ShaderMaterial({
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPointScale: { value: 800 },
        uOpacity: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
    })

    this.points = new THREE.Points(this.geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = 2
    scene.add(this.points)
  }

  setTarget(opacity: number) {
    this.targetOpacity = opacity
  }

  setImmediate(opacity: number) {
    this.opacity = opacity
    this.targetOpacity = opacity
    this.material.uniforms.uOpacity.value = opacity
    this.points.visible = opacity > 0.004
  }

  update(time: number, dt: number, pointScale: number) {
    this.opacity = damp(this.opacity, this.targetOpacity, 4.2, dt)
    if (this.opacity < 0.004 && this.targetOpacity === 0) {
      this.opacity = 0
      this.points.visible = false
      return
    }
    this.points.visible = true
    this.material.uniforms.uTime.value = time
    this.material.uniforms.uPointScale.value = pointScale
    this.material.uniforms.uOpacity.value = this.opacity
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
    this.points.removeFromParent()
  }
}
