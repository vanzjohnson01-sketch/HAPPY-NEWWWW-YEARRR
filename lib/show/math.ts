export const TAU = Math.PI * 2

export const clamp = (value: number, min: number, max: number) =>
  value < min ? min : value > max ? max : value

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Frame-rate independent exponential smoothing. */
export const damp = (current: number, target: number, lambda: number, dt: number) =>
  lerp(current, target, 1 - Math.exp(-lambda * dt))

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3)

export const easeInOutCubic = (t: number) => {
  const x = clamp(t, 0, 1)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

export const easeOutBack = (t: number, tension = 1.4) => {
  const x = clamp(t, 0, 1)
  const c3 = tension + 1
  return 1 + c3 * Math.pow(x - 1, 3) + tension * Math.pow(x - 1, 2)
}

export const rand = (min = 0, max = 1) => min + Math.random() * (max - min)

export const pick = <T,>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]

/** Deterministic mulberry32 generator for repeatable layouts. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function isCoarsePointer() {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(pointer: coarse)').matches
}

export function prefersReducedMotion() {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
