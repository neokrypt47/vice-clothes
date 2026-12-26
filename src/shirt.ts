// The blanks: patterns on their cut pieces, and how they look worn.

import { dye, type Item } from './layers.ts'
import { isTexture, textureTile } from './textures.ts'

/** Left to right is x as seen from outside, down is y. In meters of cloth, 0 in the middle of the neck or sleeve. */
export interface ShirtPart { name: 'front' | 'back' | 'left' | 'right' | 'collar' | 'other'; flat: number[]; box: [number, number, number, number] }
/** The model of a garment as the catalog has it, numbers as base64. `chest`: a second place for each point, on the front and back seen straight on. `pair`: left and right have the same place on the sheet. */
export interface ShirtData { points: string; faces: string; part: string; parts: ShirtPart[]; size?: number; chest?: string; pair?: boolean }
export interface Shirt {
  parts: ShirtPart[]
  /** Of the pattern, 1 is as large as its widths say. */
  size: number
  /** x, y, z in meters for each point, with y up and z to the front. */
  at: Float32Array
  /** The place on the sheet, 0 to 1. Outside of that is the inside of the shirt. */
  uv: Float32Array
  chest?: Float32Array
  normal: Float32Array
  faces: Uint16Array
  /** The part of each face, 255 for the inside, 254 for what is too small to be a part. */
  part: Uint8Array
  /** Left and right have the same place on the sheet, so one of them shows it mirrored. */
  pair: boolean
  /** What it turns around, how far it reaches from there, and its height. */
  middle: number[]
  reach: number
  tall: number
}

/** A picture on a garment. `at` is from a place on the garment to one in the picture, 0 to 1: x = 0 * u + 1 * v + 2, y = 3 * u + 4 * v + 5. A seventh number other than 0: from its place in `chest`. */
export interface WornPrint { data: Uint8ClampedArray; width: number; height: number; at: number[] }
export const WHOLE = [1, 0, 0, 0, 1, 0]

export interface Band { color: string; width: number }
export type PatternKind = 'plain' | 'stripes' | 'hoops' | 'diagonal' | 'checks' | 'texture' | 'picture' | 'sheet'
/** `color` is what the lining got from it. */
export interface Painted { src: string; color?: string }

export interface Pattern {
  kind: PatternKind
  /** Stripe after stripe, widths in cm. After the last one it starts again. */
  bands: Band[]
  /** Moves the pattern, in cm. */
  shift: number
  /** The picture that repeats, and its width in cm. */
  src?: string
  size: number
  /** Or a texture in the first two colors, turned this far. */
  texture?: string
  way?: number
  /** Painted templates. Someone without one of their own gets the other one, cut to size. */
  sheets?: { m?: Painted; f?: Painted }
  /** One color for a part of the shirt, or empty for the pattern. */
  collar: string
  cuffs: string
  sleeves: string
  /** A strip on the back, along the sleeve and down the side. */
  seam?: string
}

export const patternNames: Record<PatternKind, string> = {
  plain: 'One color', stripes: 'Stripes', hoops: 'Hoops', diagonal: 'Diagonal stripes', checks: 'Checks', texture: 'Texture', picture: 'My own picture', sheet: 'My painted template',
}
/** One color, and a second one for when it gets stripes. */
export const newPattern = (color = '#f0f0f0'): Pattern => ({
  kind: 'plain', bands: [{ color, width: 6 }, { color: '#1f3a8a', width: 6 }], shift: 0, size: 12, collar: '', cuffs: '', sleeves: '',
})
/** Of the end of the sleeve. */
const CUFF = 0.022
/** How wide the strip behind the sleeve is at the shoulder and further down, in cm. */
const SEAM = [0.5, 2.2]
const MAX_BANDS = 12
/** The pattern of a design from a file, with what it lacks. */
export function tidyPattern(from: unknown): Pattern | undefined {
  if (!from || typeof from !== 'object') return undefined
  const usual = newPattern()
  const next = { ...usual, ...from } as Pattern
  if (!Object.hasOwn(patternNames, next.kind)) next.kind = 'plain'
  for (const key of ['shift', 'size'] as const) if (!Number.isFinite(next[key])) next[key] = usual[key]
  const bands = (Array.isArray(next.bands) ? next.bands : []).filter(band => typeof band?.color === 'string' && Number.isFinite(band.width))
  next.bands = bands.length ? bands.slice(0, MAX_BANDS) : usual.bands
  // A texture has two colors.
  if (next.kind === 'texture' && next.bands.length < 2) next.bands.push({ color: '#000000', width: next.bands[0].width })
  return next
}
export const moreBands = (pattern: Pattern) => pattern.bands.length < MAX_BANDS

const bytes = (text: string) => Uint8Array.from(atob(text), char => char.charCodeAt(0)).buffer

const known = new WeakMap<ShirtData, Shirt>()
export function readShirt(data: ShirtData): Shirt {
  let shirt = known.get(data)
  if (!shirt) known.set(data, shirt = read(data))
  return shirt
}

function read(data: ShirtData): Shirt {
  const points = new Int16Array(bytes(data.points))
  const faces = new Uint16Array(bytes(data.faces))
  const count = points.length / 5
  const at = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const same = new Map<string, number>()
  const first = new Uint16Array(count)
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) at[i * 3 + k] = points[i * 5 + k] / 10000
    uv[i * 2] = points[i * 5 + 3] / 16384
    uv[i * 2 + 1] = points[i * 5 + 4] / 16384
    // Points at a seam are there once for each piece, and the light goes over the seam.
    const key = `${points[i * 5]},${points[i * 5 + 1]},${points[i * 5 + 2]}`
    if (!same.has(key)) same.set(key, i)
    first[i] = same.get(key)!
  }
  const normal = new Float32Array(count * 3)
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [faces[i] * 3, faces[i + 1] * 3, faces[i + 2] * 3]
    const [x1, y1, z1] = [at[b] - at[a], at[b + 1] - at[a + 1], at[b + 2] - at[a + 2]]
    const [x2, y2, z2] = [at[c] - at[a], at[c + 1] - at[a + 1], at[c + 2] - at[a + 2]]
    const cross = [y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2]
    for (let k = 0; k < 3; k++) for (let n = 0; n < 3; n++) normal[first[faces[i + k]] * 3 + n] += cross[n]
  }
  for (let i = 0; i < count; i++) {
    const from = first[i] * 3
    const length = from === i * 3 ? Math.hypot(normal[from], normal[from + 1], normal[from + 2]) || 1 : 1
    for (let n = 0; n < 3; n++) normal[i * 3 + n] = normal[from + n] / length
  }
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < at.length; i++) {
    low[i % 3] = Math.min(low[i % 3], at[i])
    high[i % 3] = Math.max(high[i % 3], at[i])
  }
  const middle = low.map((value, i) => (value + high[i]) / 2)
  let reach = 0
  for (let i = 0; i < count; i++) reach = Math.max(reach, Math.hypot(at[i * 3] - middle[0], at[i * 3 + 2] - middle[2]))
  return {
    parts: data.parts, size: data.size ?? 1, at, uv, normal, faces, part: new Uint8Array(bytes(data.part)), pair: !!data.pair, middle, reach, tall: high[1] - low[1],
    ...data.chest && { chest: Float32Array.from(new Int16Array(bytes(data.chest)), value => value / 16384) },
  }
}

type Point = [number, number]
/** Where a part meets the others, in meters of that part. */
interface Joins {
  /** The shoulder seam on a sleeve. The pattern has its middle there. */
  middle: number
  /** On the front and back: the edge along each sleeve from the shoulder down, and the side below it. */
  arms: { arm: Point[]; side: Point[] }[]
}

const joined = new WeakMap<Shirt, Joins[]>()
export function joins(shirt: Shirt): Joins[] {
  const known = joined.get(shirt)
  if (known) return known
  // Points of different parts that are at the same place, to half a millimeter.
  const places = new Map<string, Map<number, number>>()
  shirt.faces.forEach((point, i) => {
    const part = shirt.part[i / 3 | 0]
    if (part >= shirt.parts.length) return
    const key = [0, 1, 2].map(k => Math.round(shirt.at[point * 3 + k] * 2000)).join()
    if (!places.has(key)) places.set(key, new Map())
    places.get(key)!.set(part, point)
  })
  const flat = (part: number, point: number): Point => {
    const [a, b, c, d, e, f] = shirt.parts[part].flat
    const [u, v] = [shirt.uv[point * 2], shirt.uv[point * 2 + 1]]
    return [a * u + b * v + c, d * u + e * v + f]
  }
  const seam = (part: number, other: number) => [...places.values()].filter(all => all.has(part) && all.has(other))
    .map(all => flat(part, all.get(part)!)).sort((one, two) => one[1] - two[1])
  const named = (name: ShirtPart['name']) => shirt.parts.findIndex(part => part.name === name)
  const [front, back] = [named('front'), named('back')]
  const sleeves = [named('left'), named('right')].filter(i => i >= 0)
  const made = shirt.parts.map((part, i): Joins => {
    if (sleeves.includes(i)) {
      const top = [...places.values()].filter(all => all.has(i) && all.has(front) && all.has(back)).map(all => flat(i, all.get(i)!)).sort((one, two) => one[1] - two[1])[0]
      return { middle: top && top[1] < 0.02 ? top[0] : 0, arms: [] }
    }
    if (i !== front && i !== back) return { middle: 0, arms: [] }
    const arms = sleeves.map(sleeve => seam(i, sleeve)).filter(arm => arm.length > 2).map(arm => {
      const [x, y] = arm[arm.length - 1]
      return { arm, side: seam(i, i === front ? back : front).filter(point => point[0] * x > 0 && point[1] >= y) }
    })
    return { middle: 0, arms }
  })
  joined.set(shirt, made)
  return made
}

/** The stripe that ends at the shoulder: a sliver of the next one there would look like a mistake. */
export function lastStripe(bands: Band[], shift: number, tip: number): { edge: number; color: string } | null {
  const [from, to, i] = bandsIn(bands, shift, tip - 1e-6, tip + 1e-6)[0] ?? []
  if (from === undefined || bands.length < 2) return null
  const [edge, seen] = tip > 0 ? [from, tip - from] : [to, to - tip]
  if (seen >= (to - from) / 2 || Math.abs(edge) > Math.abs(tip) || edge * tip <= 0) return null
  return { edge, color: bands[(i + (tip > 0 ? bands.length - 1 : 1)) % bands.length].color }
}

/** The stripes that cover `from` to `to`, all in cm: where each starts and ends, and its number. */
export function bandsIn(bands: Band[], shift: number, from: number, to: number): [number, number, number][] {
  const all = bands.reduce((sum, band) => sum + band.width, 0)
  const found: [number, number, number][] = []
  if (!(all > 0)) return found
  let start = Math.floor((from - shift) / all) * all + shift
  while (start < to) {
    for (const [i, band] of bands.entries()) {
      if (start + band.width > from && start < to) found.push([start, start + band.width, i])
      start += band.width
    }
  }
  return found
}

/** What turns meters of a part into places on a sheet of this size, as a canvas has it. */
export function toSheet(matrix: number[], side: number): [number, number, number, number, number, number] {
  const [a, b, c, d, e, f] = matrix
  const all = a * e - b * d
  // The canvas wants the columns of the inverse.
  return [e / all * side, -d / all * side, -b / all * side, a / all * side, (b * f - c * e) / all * side, (c * d - a * f) / all * side]
}

type Ctx = CanvasRenderingContext2D
type NewCanvas = (side: number) => { canvas: HTMLCanvasElement; ctx: Ctx }
const REACH = 150
/** Pixels of a sheet that is only seen while a color or a slider moves. It has to be quick, and may be a little off at the edges. */
export const QUICK = 512

/** Fills what is around the middle with the pattern. One unit is one cm. */
function fillPattern(ctx: Ctx, pattern: Pattern, picture: ImageBitmap | null): void {
  const { bands, shift } = pattern
  ctx.fillStyle = bands[0]?.color ?? '#ffffff'
  ctx.fillRect(-REACH, -REACH, REACH * 2, REACH * 2)
  // A little wider, so no line shows between two.
  const over = 0.05
  switch (pattern.kind) {
    case 'plain': case 'sheet': return
    case 'texture': {
      if (!isTexture(pattern.texture)) return
      const tile = textureTile(pattern.texture, bands[0]?.color ?? '#ffffff', bands[1]?.color ?? '#000000')
      const made = ctx.createPattern(tile, 'repeat')!
      made.setTransform(new DOMMatrix().rotate(pattern.way ?? 0).scale(Math.max(1, pattern.size) / tile.width))
      ctx.fillStyle = made
      ctx.fillRect(-REACH, -REACH, REACH * 2, REACH * 2)
      return
    }
    case 'picture': {
      if (!picture) return
      const width = Math.max(1, pattern.size)
      const height = width * picture.height / picture.width
      const left = shift - width / 2
      for (let y = -Math.ceil(REACH / height) * height; y < REACH; y += height) {
        for (let x = left - Math.ceil((REACH + left) / width) * width; x < REACH; x += width) ctx.drawImage(picture, x, y, width + over, height + over)
      }
      return
    }
    case 'checks': {
      const step = Math.max(1, bands[0]?.width ?? 5)
      for (let y = -Math.ceil(REACH / step), row = y; y * step < REACH; y++, row++) {
        for (let x = -Math.ceil(REACH / step) - 1; x * step < REACH; x++) {
          const i = ((x + row) % bands.length + bands.length) % bands.length
          ctx.fillStyle = bands[i].color
          ctx.fillRect(x * step + shift % (step * bands.length), y * step, step + over, step + over)
        }
      }
      return
    }
    default: {
      ctx.save()
      if (pattern.kind === 'diagonal') ctx.rotate(Math.PI / 4)
      for (const [from, to, i] of bandsIn(bands, shift, -REACH * 1.5, REACH * 1.5)) {
        ctx.fillStyle = bands[i].color
        if (pattern.kind === 'hoops') ctx.fillRect(-REACH * 1.5, from, REACH * 3, to - from + over)
        else ctx.fillRect(from, -REACH * 1.5, to - from + over, REACH * 3)
      }
      ctx.restore()
    }
  }
}

/** Twice the area of a face on the sheet, less than 0 if it goes around the other way. */
function areaOn(shirt: Shirt, face: number): number {
  const [a, b, c] = [0, 1, 2].map(k => shirt.faces[face * 3 + k] * 2)
  const { uv } = shirt
  return (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[b + 1] - uv[a + 1]) * (uv[c] - uv[a])
}

/** The shape of a part, or of these faces, on a sheet of this size. */
export function outline(ctx: Ctx, shirt: Shirt, part: number | number[], side: number): void {
  ctx.beginPath()
  trace(ctx, shirt, part, side)
}

function trace(ctx: CanvasPath, shirt: Shirt, part: number | number[], side: number): void {
  const add = (face: number) => {
    // All the same way around: where left and right lie on each other, they would cancel out.
    for (const [i, k] of (areaOn(shirt, face) < 0 ? [2, 1, 0] : [0, 1, 2]).entries()) {
      const p = shirt.faces[face * 3 + k] * 2
      if (i) ctx.lineTo(shirt.uv[p] * side, shirt.uv[p + 1] * side)
      else ctx.moveTo(shirt.uv[p] * side, shirt.uv[p + 1] * side)
    }
    ctx.closePath()
  }
  if (typeof part !== 'number') part.forEach(add)
  else shirt.part.forEach((own, face) => { if (own === part) add(face) })
}

const ends = new WeakMap<Shirt, Map<number, number[]>>()
/** The faces of cuffs that are pieces of their own, for each sleeve that has one. */
export function cuffsOf(shirt: Shirt): Map<number, number[]> {
  const known = ends.get(shirt)
  if (known) return known
  const place = (point: number) => [0, 1, 2].map(k => Math.round(shirt.at[point * 3 + k] * 2000)).join()
  const corners = (face: number) => [0, 1, 2].map(k => place(shirt.faces[face * 3 + k]))
  const far = (at: string) => parseInt(at) / 2000 - shirt.middle[0]
  // The small pieces, put together where they meet.
  const next = new Map<string, string>()
  const root = (at: string): string => {
    while (next.has(at)) at = next.get(at)!
    return at
  }
  const small = [...shirt.part.keys()].filter(face => shirt.part[face] === 254 || shirt.parts[shirt.part[face]]?.name === 'other')
  for (const face of small) {
    const [a, ...others] = corners(face)
    for (const other of others) if (root(a) !== root(other)) next.set(root(other), root(a))
  }
  const pieces = new Map<string, number[]>()
  for (const face of small) {
    const key = root(corners(face)[0])
    pieces.set(key, [...pieces.get(key) ?? [], face])
  }
  const found = new Map<number, number[]>()
  shirt.parts.forEach(({ name }, sleeve) => {
    if (name !== 'left' && name !== 'right') return
    const own = new Set([...shirt.part.keys()].filter(face => shirt.part[face] === sleeve).flatMap(corners))
    const reach = [...own].map(far)
    const way = Math.sign(reach.reduce((sum, x) => sum + x, 0))
    const [from, to] = [Math.min(...reach.map(x => x * way)), Math.max(...reach.map(x => x * way))]
    for (const faces of pieces.values()) {
      const points = [...new Set(faces.flatMap(corners))]
      const at = points.map(point => far(point) * way)
      const shared = points.filter(point => own.has(point)).length
      // It goes on where the sleeve ends, and is more than the seam there.
      if (shared > 2 && shared < points.length / 2 && Math.max(...at) >= to && Math.min(...at) > (from + to) / 2 - 0.02) found.set(sleeve, [...found.get(sleeve) ?? [], ...faces])
    }
  })
  ends.set(shirt, found)
  return found
}

const dots = new WeakMap<Shirt, Point[]>()
/** Where a lining takes its one color from: all of it lies on a dot of the sheet, beside the pieces. */
export function liningOf(shirt: Shirt): Point[] {
  const known = dots.get(shirt)
  if (known) return known
  const corners = (face: number) => [0, 1, 2].map(k => shirt.faces[face * 3 + k] * 2).map((p): Point => [shirt.uv[p], shirt.uv[p + 1]])
  const found = new Map<string, Point>()
  const cloth: Point[][] = []
  for (let face = 0; face < shirt.part.length; face++) {
    if (shirt.part[face] === 255) continue
    const all = corners(face)
    if ([0, 1].some(k => Math.max(...all.map(p => p[k])) - Math.min(...all.map(p => p[k])) > 0.004)) cloth.push(all)
    else for (const [u, v] of all) found.set(`${Math.round(u * 1024)} ${Math.round(v * 1024)}`, [u, v])
  }
  // One that is on a piece has the color of that piece.
  const made = [...found.values()].filter(([u, v]) => !cloth.some(points => {
    const ways = points.map(([x, y], k) => {
      const [x2, y2] = points[(k + 1) % 3]
      return Math.sign((x2 - x) * (v - y) - (y2 - y) * (u - x))
    })
    return !(ways.includes(1) && ways.includes(-1))
  }))
  dots.set(shirt, made)
  return made
}

const paths = new WeakMap<Shirt, Map<string, Path2D>>()
/** The same as a path to use again and again. */
export function shapeOn(shirt: Shirt, part: number, side: number): Path2D {
  const made = paths.get(shirt) ?? new Map<string, Path2D>()
  paths.set(shirt, made)
  let path = made.get(`${part} ${side}`)
  if (!path) {
    trace(path = new Path2D(), shirt, part, side)
    made.set(`${part} ${side}`, path)
  }
  return path
}

/** Where on a quick sheet a part is, with what `cover` has around it. In whole pixels: x, y, width, height. */
function room(shirt: Shirt, part: number, side: number): [number, number, number, number] {
  let [left, top, right, bottom] = [side, side, 0, 0]
  shirt.part.forEach((own, face) => {
    if (own !== part) return
    for (let k = 0; k < 3; k++) {
      const p = shirt.faces[face * 3 + k] * 2
      const [x, y] = [shirt.uv[p] * side, shirt.uv[p + 1] * side]
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  })
  const more = side * 0.006 + 2
  const [x, y] = [Math.max(0, Math.floor(left - more)), Math.max(0, Math.floor(top - more))]
  return [x, y, Math.max(0, Math.min(side, Math.ceil(right + more)) - x), Math.max(0, Math.min(side, Math.ceil(bottom + more)) - y)]
}

interface Cover { mask: HTMLCanvasElement; box: [number, number, number, number] }
const covers = new WeakMap<Shirt, Map<string, Cover>>()
/** A part and a few pixels around it. It never changes, and its many triangles take a while. */
function cover(shirt: Shirt, part: number, side: number, newCanvas: NewCanvas): Cover {
  const made = covers.get(shirt) ?? new Map<string, Cover>()
  covers.set(shirt, made)
  let own = made.get(`${part} ${side}`)
  if (!own) {
    const { canvas, ctx } = newCanvas(side)
    outline(ctx, shirt, part, side)
    ctx.lineWidth = side * 0.012
    ctx.lineJoin = 'round'
    ctx.fill()
    ctx.stroke()
    made.set(`${part} ${side}`, own = { mask: canvas, box: side > QUICK ? [0, 0, side, side] : room(shirt, part, side) })
  }
  return own
}

/** What can have a color of its own on this garment. */
export function ownColors(shirt: Shirt): Record<'collar' | 'cuffs' | 'sleeves' | 'seam', boolean> {
  const has = (...names: ShirtPart['name'][]) => shirt.parts.some(part => names.includes(part.name))
  const sleeves = has('left', 'right')
  return { collar: has('collar'), cuffs: sleeves, sleeves, seam: joins(shirt).some((one, i) => shirt.parts[i].name === 'back' && one.arms.length > 0) }
}

/** The color of what has no pattern: between the pieces, and inside. */
export const insideColor = (shirt: Shirt, pattern: Pattern) => (pattern.kind !== 'sheet' && ownColors(shirt).collar && pattern.collar) || pattern.bands[0]?.color || '#ffffff'

/** The whole garment laid flat with its pattern. */
export function drawSheet(shirt: Shirt, pattern: Pattern, picture: ImageBitmap | null, side: number, newCanvas: NewCanvas): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(side)
  ctx.fillStyle = insideColor(shirt, pattern)
  ctx.fillRect(0, 0, side, side)
  if (pattern.kind === 'plain' && !pattern.collar && !pattern.cuffs && !pattern.sleeves && !pattern.seam) return canvas
  const seams = joins(shirt)
  const { canvas: piece, ctx: own } = newCanvas(side)
  shirt.parts.forEach((part, index) => {
    const { middle, arms } = seams[index]
    const { mask, box } = cover(shirt, index, side, newCanvas)
    if (!box[2] || !box[3]) return
    // Nothing is drawn where the piece is not.
    own.save()
    own.clearRect(...box)
    own.beginPath()
    own.rect(...box)
    own.clip()
    const sleeve = part.name === 'left' || part.name === 'right'
    const color = part.name === 'collar' ? pattern.collar : sleeve ? pattern.sleeves : ''
    own.setTransform(...toSheet(part.flat, side))
    own.scale(0.01, 0.01)
    if (color) {
      own.fillStyle = color
      own.fillRect(-REACH, -REACH, REACH * 2, REACH * 2)
    } else {
      own.save()
      own.translate(middle * 100, 0)
      own.scale(shirt.size, shirt.size)
      fillPattern(own, pattern, picture)
      own.restore()
    }
    for (const { arm, side: edge } of arms) {
      const [tip] = arm
      const inner = arm.reduce((one, two) => Math.abs(two[0]) < Math.abs(one[0]) ? two : one)
      const last = pattern.kind === 'stripes' ? lastStripe(pattern.bands, pattern.shift, tip[0] * 100 / shirt.size) : null
      if (last) {
        const from = last.edge * shirt.size
        own.fillStyle = last.color
        own.fillRect(from, -REACH, Math.sign(from) * REACH, REACH + inner[1] * 100)
      }
      if (part.name !== 'back' || !pattern.seam) continue
      own.strokeStyle = pattern.seam
      own.lineCap = 'round'
      const line = [...arm, ...edge]
      for (let i = 1; i < line.length; i++) {
        // It starts narrow at the shoulder.
        const down = (line[i][1] - tip[1]) * 100
        own.lineWidth = 2 * (SEAM[0] + (SEAM[1] - SEAM[0]) * Math.min(1, down / 12))
        own.beginPath()
        own.moveTo(line[i - 1][0] * 100, line[i - 1][1] * 100)
        own.lineTo(line[i][0] * 100, line[i][1] * 100)
        own.stroke()
      }
    }
    if (sleeve && pattern.cuffs && !cuffsOf(shirt).has(index)) {
      const [, , , d, e, f] = part.flat
      const end = Math.max(d * part.box[0], d * part.box[2]) + Math.max(e * part.box[1], e * part.box[3]) + f - CUFF
      own.fillStyle = pattern.cuffs
      own.fillRect(-REACH, end * 100, REACH * 2, REACH)
    }
    // Only this piece, and a few pixels around it so that no seam shows the color beneath.
    own.resetTransform()
    own.globalCompositeOperation = 'destination-in'
    own.drawImage(mask, ...box, ...box)
    ctx.drawImage(piece, ...box, ...box)
    own.restore()
  })
  if (pattern.cuffs) {
    ctx.fillStyle = ctx.strokeStyle = pattern.cuffs
    ctx.lineWidth = side * 0.004
    for (const faces of cuffsOf(shirt).values()) {
      outline(ctx, shirt, faces, side)
      ctx.fill()
      ctx.stroke()
    }
  }
  drawLining(ctx, shirt, pattern, side)
  return canvas
}
/** Not the color of a piece that happens to be next to it. */
function drawLining(ctx: Ctx, shirt: Shirt, pattern: Pattern, side: number): void {
  ctx.fillStyle = insideColor(shirt, pattern)
  for (const [u, v] of liningOf(shirt)) ctx.fillRect(u * side - side * 0.0015, v * side - side * 0.0015, side * 0.003, side * 0.003)
}

/** What fills one part of a blank. `place` is that of its print, `others` those of prints on the same piece of cloth. */
export interface PartFill { part: number; item: Item; place: number[]; others: number[][] }

/** How many cm a print is wide and high on this part. */
export function printCm(part: ShirtPart, place: number[]): [number, number] {
  const [a, b, , d, e] = part.flat
  const [p, q, r, s] = toSheet(place, 1)
  return [Math.hypot(a * p + b * q, d * p + e * q) * 100, Math.hypot(a * r + b * s, d * r + e * s) * 100]
}
/** Where the middle of a print is on the sheet. */
export function middleOn(place: number[], side: number): Point {
  const [a, b, c, d, e, f] = toSheet(place, side)
  return [(a + c) / 2 + e, (b + d) / 2 + f]
}

/** Puts the fills on a sheet, each on its own part of the garment only. */
export function drawFills(ctx: Ctx, shirt: Shirt, pattern: Pattern, fills: PartFill[], side: number, newCanvas: NewCanvas): void {
  for (const { part, item, place, others } of fills) {
    if (!shirt.parts[part]) continue
    const { canvas, ctx: own } = newCanvas(side)
    const [x, y] = middleOn(place, side)
    for (const other of others) {
      // Two prints on one piece of cloth, such as front and back: each has the half that is nearer to it.
      const [ox, oy] = middleOn(other, side)
      const long = Math.hypot(ox - x, oy - y)
      if (long < 1) continue
      const [nx, ny, far] = [(ox - x) / long, (oy - y) / long, side * 3]
      const [mx, my] = [(x + ox) / 2, (y + oy) / 2]
      own.beginPath()
      own.moveTo(mx - ny * far, my + nx * far)
      own.lineTo(mx + ny * far, my - nx * far)
      own.lineTo(mx + ny * far - nx * far, my - nx * far - ny * far)
      own.lineTo(mx - ny * far - nx * far, my + nx * far - ny * far)
      own.clip()
    }
    const [wide, high] = printCm(shirt.parts[part], place)
    own.save()
    own.transform(...toSheet(place, side))
    own.translate(0.5, 0.5)
    own.scale(1 / wide, 1 / high)
    own.fillStyle = dye(own, item, wide, high)
    own.fillRect(-REACH, -REACH, REACH * 2, REACH * 2)
    own.restore()
    let { mask } = cover(shirt, part, side, newCanvas)
    const cuff = cuffsOf(shirt).get(part)
    if (cuff) {
      const { canvas: more, ctx: both } = newCanvas(side)
      both.drawImage(mask, 0, 0)
      outline(both, shirt, cuff, side)
      both.lineWidth = side * 0.004
      both.fill()
      both.stroke()
      mask = more
    }
    const { canvas: cut, ctx: only } = newCanvas(side)
    only.drawImage(mask, 0, 0)
    only.globalCompositeOperation = 'source-in'
    only.drawImage(canvas, 0, 0)
    ctx.globalAlpha = Math.max(0, Math.min(1, item.opacity ?? 1))
    ctx.drawImage(cut, 0, 0)
    ctx.globalAlpha = 1
  }
  if (fills.length) drawLining(ctx, shirt, pattern, side)
}

/** Pixels for a meter, so that it fits however it is turned. */
export const scaleOf = (shirt: Shirt, width: number, height: number) => 0.94 * Math.min(width / (2 * shirt.reach), height / shirt.tall)

/** How many pixels wide a picture is on a garment that is drawn this large. */
export function printSide(shirt: Shirt, at: number[], width: number, height: number): number {
  const places = at[6] && shirt.chest ? shirt.chest : shirt.uv
  let [cloth, flat] = [0, 0]
  for (let i = 0; i < shirt.faces.length; i += 3) {
    if (shirt.part[i / 3] === 255) continue
    const [a, b, c] = [shirt.faces[i], shirt.faces[i + 1], shirt.faces[i + 2]]
    const [x1, y1, z1, x2, y2, z2] = [b, c].flatMap(p => [0, 1, 2].map(k => shirt.at[p * 3 + k] - shirt.at[a * 3 + k]))
    const [u1, v1, u2, v2] = [b, c].flatMap(p => [0, 1].map(k => places[p * 2 + k] - places[a * 2 + k]))
    const area = Math.abs(u1 * v2 - v1 * u2)
    if (!(area > 0)) continue
    cloth += Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2)
    flat += area
  }
  const shrink = Math.sqrt(Math.abs(at[0] * at[4] - at[1] * at[3]))
  return flat && shrink ? Math.sqrt(cloth / flat) / shrink * scaleOf(shirt, width, height) : 0
}

/** What is seen where, from one side and in one size. It stays the same while only colors and pictures change. */
interface Seen {
  shirt?: Shirt; turn: number; width: number; height: number
  /** For each pixel: the first corner of its face in `faces` and 1, or 0 for nothing. */
  face: Uint32Array
  /** How near it is to the second and third corner. */
  second: Float64Array; third: Float64Array
  light: Float64Array; depth: Float32Array
}
let seen: Seen = { turn: 0, width: 0, height: 0, face: new Uint32Array(), second: new Float64Array(), third: new Float64Array(), light: new Float64Array(), depth: new Float32Array() }

function look(shirt: Shirt, turn: number, width: number, height: number): Seen {
  if (seen.shirt === shirt && seen.turn === turn && seen.width === width && seen.height === height) return seen
  const size = width * height
  seen = seen.face.length === size ? { ...seen, shirt, turn, width, height }
    : { shirt, turn, width, height, face: new Uint32Array(size), second: new Float64Array(size), third: new Float64Array(size), light: new Float64Array(size), depth: new Float32Array(size) }
  const { face, second, third, light: shades, depth } = seen
  const { at, normal, faces, middle } = shirt
  const count = at.length / 3
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const scale = scaleOf(shirt, width, height)
  const x = new Float32Array(count)
  const y = new Float32Array(count)
  const z = new Float32Array(count)
  const light = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const [a, b, c] = [at[i * 3] - middle[0], at[i * 3 + 1] - middle[1], at[i * 3 + 2] - middle[2]]
    x[i] = (a * cos + c * sin) * scale + width / 2
    y[i] = height / 2 - b * scale
    z[i] = c * cos - a * sin
    const [front, right] = [normal[i * 3 + 2] * cos - normal[i * 3] * sin, normal[i * 3] * cos + normal[i * 3 + 2] * sin]
    light[i] = 0.5 + 0.44 * Math.abs(front) + 0.12 * normal[i * 3 + 1] - 0.1 * right
  }
  depth.fill(-Infinity)
  face.fill(0)
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [faces[i], faces[i + 1], faces[i + 2]]
    const area = (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a])
    if (Math.abs(area) < 1e-6) continue
    const left = Math.max(0, Math.floor(Math.min(x[a], x[b], x[c]))), right = Math.min(width - 1, Math.ceil(Math.max(x[a], x[b], x[c])))
    const top = Math.max(0, Math.floor(Math.min(y[a], y[b], y[c]))), bottom = Math.min(height - 1, Math.ceil(Math.max(y[a], y[b], y[c])))
    // The lining often lies right on the cloth. Then the cloth is what is seen.
    const back = shirt.part[i / 3] === 255 ? 0.004 : 0
    for (let py = top; py <= bottom; py++) {
      for (let px = left; px <= right; px++) {
        const dx = px + 0.5 - x[a], dy = py + 0.5 - y[a]
        const wb = (dx * (y[c] - y[a]) - dy * (x[c] - x[a])) / area
        const wc = ((x[b] - x[a]) * dy - (y[b] - y[a]) * dx) / area
        const wa = 1 - wb - wc
        if (wa < -1e-4 || wb < -1e-4 || wc < -1e-4) continue
        const far = wa * z[a] + wb * z[b] + wc * z[c] - back
        const to = py * width + px
        if (far <= depth[to]) continue
        depth[to] = far
        face[to] = i + 1
        second[to] = wb
        third[to] = wc
        shades[to] = Math.min(1.08, Math.max(0.25, wa * light[a] + wb * light[b] + wc * light[c]))
      }
    }
  }
  return seen
}

/** The garment as it is worn, turned by `turn`, drawn into `out`: cloth in the color `base` with its prints, the last one on top. */
export function drawWorn(shirt: Shirt, prints: WornPrint[], base: number[], turn: number, out: { data: Uint8ClampedArray; width: number; height: number }): void {
  const { width, height, data } = out
  const { faces } = shirt
  const { face, second, third, light } = look(shirt, turn, width, height)
  // The place of each point in each picture, in its pixels.
  const places = prints.map(({ at: m, width: w, height: h }) => {
    const from = m[6] && shirt.chest ? shirt.chest : shirt.uv
    const to = new Float32Array(from.length)
    for (let i = 0; i < from.length; i += 2) {
      to[i] = (m[0] * from[i] + m[1] * from[i + 1] + m[2]) * w - 0.5
      to[i + 1] = (m[3] * from[i] + m[4] * from[i + 1] + m[5]) * h - 0.5
    }
    return to
  })
  data.fill(0)
  for (let to = 0; to < face.length; to++) {
    if (!face[to]) continue
    const i = face[to] - 1
    const a = faces[i], b = faces[i + 1], c = faces[i + 2]
    const wb = second[to], wc = third[to], wa = 1 - wb - wc
    const printed = shirt.part[i / 3] === 255 ? 0 : prints.length
    let red = base[0], green = base[1], blue = base[2]
    for (let n = 0; n < printed; n++) {
      const { data: from, width: w, height: h } = prints[n]
      const place = places[n]
      const u = wa * place[a * 2] + wb * place[b * 2] + wc * place[c * 2]
      const v = wa * place[a * 2 + 1] + wb * place[b * 2 + 1] + wc * place[c * 2 + 1]
      if (!(u >= -0.5 && v >= -0.5 && u <= w - 0.5 && v <= h - 0.5)) continue
      // Between the four pixels around it, so nothing jumps while it turns.
      const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0
      const l = Math.max(0, u0), r = Math.min(w - 1, u0 + 1), t = Math.max(0, v0) * w, d = Math.min(h - 1, v0 + 1) * w
      const p1 = (t + l) * 4, p2 = (t + r) * 4, p3 = (d + l) * 4, p4 = (d + r) * 4
      const a1 = from[p1 + 3] * (1 - fu) * (1 - fv), a2 = from[p2 + 3] * fu * (1 - fv), a3 = from[p3 + 3] * (1 - fu) * fv, a4 = from[p4 + 3] * fu * fv
      const under = 1 - (a1 + a2 + a3 + a4) / 255
      if (under > 0.996) continue
      red = red * under + (from[p1] * a1 + from[p2] * a2 + from[p3] * a3 + from[p4] * a4) / 255
      green = green * under + (from[p1 + 1] * a1 + from[p2 + 1] * a2 + from[p3 + 1] * a3 + from[p4 + 1] * a4) / 255
      blue = blue * under + (from[p1 + 2] * a1 + from[p2 + 2] * a2 + from[p3 + 2] * a3 + from[p4 + 2] * a4) / 255
    }
    const shade = light[to]
    data[to * 4] = red * shade
    data[to * 4 + 1] = green * shade
    data[to * 4 + 2] = blue * shade
    data[to * 4 + 3] = 255
  }
}

/** How far to turn a garment to see most of a print. From the front, if enough of it is there. */
export function facing(shirt: Shirt, at: number[]): number {
  if (shirt.pair) {
    // The side where it is not mirrored.
    let [x, z] = [0, 0]
    for (let face = 0; face < shirt.part.length; face++) {
      if (shirt.part[face] === 255) continue
      const points = [0, 1, 2].map(k => shirt.faces[face * 3 + k])
      const [u, v] = [0, 1].map(k => points.reduce((sum, p) => sum + shirt.uv[p * 2 + k] / 3, 0))
      const place = [at[0] * u + at[1] * v + at[2], at[3] * u + at[4] * v + at[5]]
      const area = areaOn(shirt, face) * (at[0] * at[4] - at[1] * at[3])
      if (area >= 0 || place.some(n => n < 0.1 || n > 0.9)) continue
      for (const p of points) {
        x -= shirt.normal[p * 3] * area
        z -= shirt.normal[p * 3 + 2] * area
      }
    }
    return Math.atan2(-x, z)
  }
  // The middle of the print in white, on a small black garment.
  const print = { data: new Uint8ClampedArray(16 * 16 * 4), width: 16, height: 16, at }
  for (let i = 0; i < 256; i++) if (Math.abs(i % 16 - 7.5) < 6 && Math.abs((i >> 4) - 7.5) < 6) print.data.fill(255, i * 4, i * 4 + 4)
  const out = { data: new Uint8ClampedArray(72 * 72 * 4), width: 72, height: 72 }
  const seen = [0, 1, 2, 3, 4, 5, 6, 7].map(step => {
    drawWorn(shirt, [print], [0, 0, 0], step * Math.PI / 4, out)
    let sum = 0
    for (let i = 0; i < out.data.length; i += 4) sum += out.data[i]
    return sum
  })
  const most = Math.max(...seen)
  return seen[0] >= most * 0.6 ? 0 : seen.indexOf(most) * Math.PI / 4
}
