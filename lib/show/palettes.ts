import * as THREE from 'three'

export type PaletteName =
  | 'gold'
  | 'magenta'
  | 'violet'
  | 'electric'
  | 'sapphire'
  | 'crimson'
  | 'cyan'
  | 'white'
  | 'ember'
  | 'heart'
  | 'multi'

export type RGB = [number, number, number]

export const PALETTE_HEX: Record<PaletteName, number[]> = {
  gold: [0xffc857, 0xffe29a, 0xff9f1c, 0xfff5d6, 0xffb347],
  magenta: [0xff3d9a, 0xff70c2, 0xd40c70, 0xffa8df, 0xff2985],
  violet: [0x9b6bff, 0xbd94ff, 0x6f2dff, 0xdfd0ff, 0x8447ff],
  electric: [0x3d8bff, 0x4ec8ff, 0x245bff, 0xb5ecff, 0x5ca3ff],
  sapphire: [0x2264ff, 0x4b94ff, 0x153acc, 0x99ccff, 0x3b7bff],
  crimson: [0xff334b, 0xff6b5c, 0xcf0d2b, 0xffb8a8, 0xff2440],
  cyan: [0x38e8ff, 0x8ef5ff, 0x0ec4ff, 0xd8fcff, 0x4ce0ff],
  white: [0xffffff, 0xfff6e5, 0xffe6c2, 0xfffaf0],
  ember: [0xffb84d, 0xff8224, 0xffd782],
  heart: [0xd46a84, 0xb03a5b, 0xeba4b8, 0xdcb474, 0xc45672],
  multi: [0xff3d9a, 0xffc857, 0x38e8ff, 0x9b6bff, 0x2264ff, 0xff334b],
}

/** sRGB hex → linear-light RGB triples used by custom additive shaders. */
const linearize = (hex: number): RGB => {
  const color = new THREE.Color(hex)
  return [color.r, color.g, color.b]
}

export const LINEAR_PALETTES: Record<PaletteName, RGB[]> = Object.fromEntries(
  (Object.keys(PALETTE_HEX) as PaletteName[]).map((name) => [name, PALETTE_HEX[name].map(linearize)]),
) as Record<PaletteName, RGB[]>

export const SHOW_PALETTES: PaletteName[] = [
  'magenta',
  'gold',
  'violet',
  'cyan',
  'sapphire',
  'crimson',
  'electric',
]

export const WHITE_HOT: RGB = [1.0, 0.96, 0.88]
export const SUPERNOVA_CORE: RGB = [1.0, 0.93, 0.78]

export function palettePrimary(name: PaletteName): RGB {
  return LINEAR_PALETTES[name][0]
}
