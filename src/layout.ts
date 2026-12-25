// Where a print lies on its garment: the cloth below it, its middle and edges, and how many centimeters it has.
import type { Shirt } from './shirt.ts'

/** The cells of a field go one print further on each side, so that the collar and the hem are in it. */
const CELLS = 60
const WIDE = CELLS * 3
const cellOf = (value: number) => Math.floor((value + 1) * CELLS)
const placeOf = (cell: number) => (cell + 0.5) / CELLS - 1

/** One piece of cloth below a print. Places are those of the print, from 0 to 1. */
export interface Field {
  /** How much of the print is on it. */
  share: number
  /** 1 where there is cloth. */
  cloth: Uint8Array
  /** How many centimeters the print is wide and high on the garment. Some garments pull it in one direction. */
  cm: number
  high: number
  /** The line up and down through its middle. `body`: it is the middle of the person, too. */
  middle: number
  body: boolean
  /** Where the cloth begins and ends on that line. */
  top: number
  bottom: number
  /** How wide it is on most of its height, as far as it is seen from this side. */
  width: number
  /** Left and right edge of that for each row of cells. */
  edges: ([number, number] | null)[]
  /** What is up on the garment, turned from what is up on the print, in degrees. */
  up: number
  /** From -1, seen from behind, to 1, from the front. */
  front: number
  /** 1: the toes are on the right side of the print, -1: on the left one. */
  toes: number
}

const known = new WeakMap<Shirt, Map<string, Field[]>>()

/** The pieces of cloth that this print is on, the largest first. `part`: only that one, for the blanks. */
export function fieldsOf(shirt: Shirt, at: number[], part?: number): Field[] {
  let mine = known.get(shirt)
  if (!mine) known.set(shirt, mine = new Map())
  const key = `${part} ${at}`
  let made = mine.get(key)
  if (!made) mine.set(key, made = measure(shirt, at, part))
  return made
}

function measure(shirt: Shirt, at: number[], part?: number): Field[] {
  const uv = at[6] && shirt.chest ? shirt.chest : shirt.uv
  const { faces, at: points, normal } = shirt
  const count = points.length / 3
  // Faces with a point in common are one piece of cloth.
  const next = Int32Array.from({ length: count }, (_, i) => i)
  const root = (i: number): number => { while (next[i] !== i) i = next[i] = next[next[i]]; return i }
  const used: number[] = []
  for (let face = 0; face < faces.length / 3; face++) {
    const own = shirt.part[face]
    if (part === undefined ? own === 255 : own !== part) continue
    used.push(face)
    const [a, b, c] = [root(faces[face * 3]), root(faces[face * 3 + 1]), root(faces[face * 3 + 2])]
    next[b] = a
    next[root(c)] = a
  }
  interface Piece { cloth: Uint8Array; x: Float32Array; inner: number; flat: number; area: number; size: [number, number]; weight: number; up: [number, number]; toes: number; front: number; near: number; all: number }
  const pieces = new Map<number, Piece>()
  for (const face of used) {
    const ids = [0, 1, 2].map(k => faces[face * 3 + k])
    const [a, b, c] = ids.map(i => [at[0] * uv[i * 2] + at[1] * uv[i * 2 + 1] + at[2], at[3] * uv[i * 2] + at[4] * uv[i * 2 + 1] + at[5]])
    const turned = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
    if (Math.abs(turned) < 1e-9) continue
    const [low, high] = [[Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1])], [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1])]]
    if (high[0] < -1 || high[1] < -1 || low[0] > 2 || low[1] > 2) continue
    const key = part === undefined ? root(ids[0]) : -1
    let piece = pieces.get(key)
    if (!piece) pieces.set(key, piece = { cloth: new Uint8Array(WIDE * WIDE), x: new Float32Array(WIDE * WIDE), inner: 0, flat: 0, area: 0, size: [0, 0], weight: 0, up: [0, 0], toes: 0, front: 0, near: 0, all: 0 })
    const [p, q, r] = ids.map(i => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]])
    const [u, v] = [[q[0] - p[0], q[1] - p[1], q[2] - p[2]], [r[0] - p[0], r[1] - p[1], r[2] - p[2]]]
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    piece.flat += Math.abs(turned)
    piece.area += area
    // How the height and the way to the front grow over the print.
    const slope = (k: number) => [(u[k] * (c[1] - a[1]) - v[k] * (b[1] - a[1])) / turned, (v[k] * (b[0] - a[0]) - u[k] * (c[0] - a[0])) / turned]
    const [out, rise, fore] = [slope(0), slope(1), slope(2)]
    piece.up[0] += rise[0] * Math.abs(turned)
    piece.up[1] += rise[1] * Math.abs(turned)
    piece.toes += fore[0] * Math.abs(turned)
    const forward = (normal[ids[0] * 3 + 2] + normal[ids[1] * 3 + 2] + normal[ids[2] * 3 + 2]) / 3 * area
    piece.all += forward
    // Only what is near the print: cloth that goes all around has its other side further away.
    const [midX, midY] = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]
    if (Math.abs(midX - 0.5) < 0.35 && Math.abs(midY - 0.5) < 0.5) {
      piece.near += area
      piece.front += forward
      for (const k of [0, 1]) piece.size[k] += Math.hypot(out[k], rise[k], fore[k]) * Math.abs(turned)
      piece.weight += Math.abs(turned)
    }
    for (let y = Math.max(0, cellOf(low[1])); y <= Math.min(WIDE - 1, cellOf(high[1])); y++) {
      for (let x = Math.max(0, cellOf(low[0])); x <= Math.min(WIDE - 1, cellOf(high[0])); x++) {
        const [px, py] = [placeOf(x), placeOf(y)]
        const s = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / turned
        const t = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / turned
        if (s < -0.02 || t < -0.02 || s + t > 1.02) continue
        const cell = y * WIDE + x
        if (!piece.cloth[cell] && px > 0 && px < 1 && py > 0 && py < 1) piece.inner++
        piece.cloth[cell] = 1
        piece.x[cell] = p[0] + u[0] * s + v[0] * t - shirt.middle[0]
      }
    }
  }
  return [...pieces.values()].filter(piece => piece.inner > CELLS * CELLS * 0.01).sort((one, two) => two.inner - one.inner).map(({ cloth, x, inner, flat, area, size, weight, up, toes, front: facing, near, all }) => {
    const front = near ? facing / near : 0
    const rows = Array.from({ length: WIDE }, (_, y) => edgesIn(cloth, y))
    const there = rows.flatMap((row, y) => row ? [y] : [])
    const [first, last] = [there[0], there.at(-1)!]
    // Where left becomes right on the person who wears it, if that is not at the edge of the cloth. Cloth that goes all
    // around has two such lines, and the print is on the nearer one.
    const crossings: number[] = []
    let sum = 0
    let cells = 0
    for (const y of there) {
      const [from, to] = rows[y]!
      let best = -1
      for (let i = from; i <= to; i++) {
        const [a, b] = [y * WIDE + i - 1, y * WIDE + i]
        if (!cloth[b]) continue
        sum += i
        cells++
        if (i > from && cloth[a] && x[a] * x[b] < 0 && Math.abs(i - WIDE / 2) < Math.abs(best - WIDE / 2)) best = i
      }
      if (best - from > (to - from) * 0.12 && to - best > (to - from) * 0.12) crossings.push(best)
    }
    const mean = crossings.reduce((sum, i) => sum + i, 0) / crossings.length
    // On a wristband, that line has nothing to do with the print.
    const body = crossings.length > there.length * 0.3 && (part === undefined || Math.abs(mean - WIDE / 2) < CELLS * 0.15) && crossings.reduce((sum, i) => sum + Math.abs(i - mean), 0) / crossings.length < CELLS * 0.06
    // The places of a blank are in the middle of what they are for.
    const middle = body ? mean : part === undefined ? sum / cells + 0.5 : WIDE / 2
    const between = there.filter(y => y > first + (last - first) * 0.3 && y < first + (last - first) * 0.75)
    const median = (of: number[]) => of.sort((a, b) => a - b)[of.length >> 1] ?? CELLS
    // A sleeve or leg in one piece: only half of it is seen at once.
    const tube = !body && Math.abs(all / area) < 0.15 && part !== undefined ? median(between.map(y => rows[y]![1] - rows[y]![0] + 1)) / 4 : Infinity
    const edges = rows.map((row, y): [number, number] | null => {
      if (!row) return null
      const seen = [-1, 1].map(way => {
        const edge = way < 0 ? row[0] : row[1] + 1
        if (!body) return way < 0 ? Math.max(edge, middle - tube) : Math.min(edge, middle + tube)
        // On the body it ends where it goes around to the other side.
        let [at, far] = [Math.round(middle), 0]
        for (let i = at; way < 0 ? i >= edge : i < edge; i += way) {
          const cell = y * WIDE + i
          if (!cloth[cell]) continue
          const out = Math.abs(x[cell])
          if (out < far - 0.03) break
          if (out > far) [far, at] = [out, way < 0 ? i : i + 1]
        }
        return at
      })
      return seen[1] > seen[0] ? [seen[0] / CELLS - 1, seen[1] / CELLS - 1] : null
    })
    const line = there.filter(y => cloth[y * WIDE + Math.round(middle)] || cloth[y * WIDE + Math.round(middle) - 1])
    return {
      share: inner / CELLS / CELLS, cloth, ...(weight ? { cm: size[0] / weight * 100, high: size[1] / weight * 100 } : { cm: Math.sqrt(area / flat) * 100, high: Math.sqrt(area / flat) * 100 }), middle: middle / CELLS - 1, body, edges,
      top: (line[0] ?? first) / CELLS - 1, bottom: ((line.at(-1) ?? last) + 1) / CELLS - 1,
      width: median(between.map(y => edges[y] ? edges[y]![1] - edges[y]![0] : 0).filter(Boolean)) || 1,
      up: Math.atan2(up[0], -up[1]) * 180 / Math.PI, front, toes: Math.sign(toes),
    }
  })
}

/** How long one unit along an item's width and its height is on the garment, in centimeters, for an item turned like this. */
export function lengths({ cm, high }: { cm: number; high?: number }, turn: number): [number, number] {
  const [cos, sin] = [Math.cos(turn * Math.PI / 180), Math.sin(turn * Math.PI / 180)]
  return [Math.hypot(cm * cos, (high ?? cm) * sin), Math.hypot(cm * sin, (high ?? cm) * cos)]
}
/** How much higher an item has to be on the print, so that it is not pulled out of shape on the garment. */
export function pullOf(field: Field | undefined, turn = 0): number {
  if (!field) return 1
  const [wide, high] = lengths(field, turn)
  return Math.min(5, Math.max(0.2, wide / high))
}

function edgesIn(cloth: Uint8Array, y: number): [number, number] | null {
  let [from, to] = [-1, -1]
  for (let x = 0; x < WIDE; x++) if (cloth[y * WIDE + x]) { if (from < 0) from = x; to = x }
  return from < 0 ? null : [from, to]
}
/** Left and right edge of the cloth at this height. */
export const edgesAt = (field: Field, y: number) => field.edges[cellOf(y)] ?? null
export const isCloth = (field: Field, x: number, y: number) => {
  const [a, b] = [cellOf(x), cellOf(y)]
  return a >= 0 && b >= 0 && a < WIDE && b < WIDE && !!field.cloth[b * WIDE + a]
}

// ---- where prints usually go ----

/** What part of the body a print is on. */
type Zone = 'front' | 'back' | 'half' | 'sleeve' | 'leg' | 'cap' | 'side' | 'shoe' | 'head' | 'other'
/** A place that a print usually has, with the room for it. */
export interface Spot { id: string; name: string; x: number; y: number; w: number; h: number; turn?: number }

const BODY = new Set(['Bras & bikini tops', 'Dresses & bodysuits', 'Hoodies & sweatshirts', 'Jackets', 'Jerseys', 'Shirts', 'Swimwear', 'T-shirts', 'Tank tops', 'Tops'])

/** `name`: that of the place on a blank. */
export function zoneOf(type: string, name: string | undefined, field: Field): Zone {
  if (name && /sleeve/i.test(name)) return 'sleeve'
  if (name && /leg/i.test(name)) return 'leg'
  if (type === 'Shoes') return name === 'Front' ? 'other' : 'shoe'
  if (type === 'Masks') return 'head'
  if (type === 'Caps & hats') return name ? name === 'Front' ? 'cap' : 'side' : field.body && field.front > 0 ? 'cap' : 'side'
  if (type === 'Pants & shorts') return 'leg'
  if (!BODY.has(type)) return 'other'
  if (name) return name === 'Back' ? 'back' : name === 'Front' ? 'front' : 'half'
  if (field.body) return field.front < 0 ? 'back' : 'front'
  return Math.abs(field.front) < 0.3 ? 'sleeve' : 'half'
}

/** Across from the middle, down from the top, width and height, in parts of the cloth. Left and right are those of the wearer. */
type Rule = [id: string, name: string, across: number, down: number, w: number, h: number, turn?: number]
const RULES: Record<Zone, Rule[]> = {
  front: [['chest', 'Chest', 0, 0.24, 0.62, 0.26], ['whole', 'Whole front', 0, 0.46, 0.74, 0.74], ['belly', 'Belly', 0, 0.62, 0.52, 0.34],
    ['chest-left', 'Left chest', 0.23, 0.21, 0.2, 0.14], ['chest-right', 'Right chest', -0.23, 0.21, 0.2, 0.14],
    ['hem-left', 'Above the hem, left', 0.3, 0.91, 0.18, 0.09], ['hem-right', 'Above the hem, right', -0.3, 0.91, 0.18, 0.09]],
  back: [['name', 'Name', 0, 0.15, 0.62, 0.1], ['number', 'Number', 0, 0.42, 0.54, 0.36], ['whole', 'Whole back', 0, 0.47, 0.76, 0.76],
    ['neck', 'Below the neck', 0, 0.065, 0.16, 0.07], ['hem', 'Above the hem', 0, 0.91, 0.42, 0.09]],
  half: [['chest', 'Chest', 0, 0.26, 0.6, 0.16], ['middle', 'Middle', 0, 0.5, 0.75, 0.4], ['hem', 'Above the hem', 0, 0.88, 0.6, 0.1]],
  sleeve: [['shoulder', 'Below the shoulder', 0, 0.24, 0.7, 0.24], ['middle', 'Middle', 0, 0.5, 0.75, 0.4], ['end', 'Above the end', 0, 0.86, 0.7, 0.12], ['down', 'Down the sleeve', 0, 0.52, 0.74, 0.6, 90]],
  leg: [['hip', 'Hip', 0, 0.14, 0.6, 0.12], ['thigh', 'Thigh', 0, 0.32, 0.7, 0.2], ['middle', 'Middle', 0, 0.5, 0.75, 0.3], ['end', 'Above the end', 0, 0.91, 0.7, 0.08], ['down', 'Down the leg', 0, 0.5, 0.76, 0.6, 90]],
  cap: [['middle', 'Middle', 0, 0.55, 0.55, 0.5], ['brim', 'Above the brim', 0, 0.84, 0.5, 0.16], ['whole', 'All of it', 0, 0.52, 0.9, 0.9]],
  side: [['middle', 'Middle', 0, 0.55, 0.5, 0.5], ['whole', 'All of it', 0, 0.5, 0.9, 0.9]],
  shoe: [['middle', 'Middle', 0, 0.5, 0.35, 0.5], ['toe', 'Toe', 0.34, 0.62, 0.2, 0.4], ['heel', 'Heel', -0.34, 0.5, 0.2, 0.5]],
  head: [['forehead', 'Forehead', 0, 0.15, 0.5, 0.18], ['middle', 'Middle', 0, 0.5, 0.6, 0.4], ['chin', 'Chin', 0, 0.82, 0.4, 0.2]],
  other: [['middle', 'Middle', 0, 0.5, 0.6, 0.6], ['whole', 'All of it', 0, 0.5, 0.92, 0.92]],
}

/** The usual places that this print reaches. */
export function spotsOn(field: Field, zone: Zone): Spot[] {
  const [width, height] = [Math.min(1, field.width), field.bottom - field.top]
  // On a print that lies turned, only its middle is known.
  const turned = Math.round(field.up / 90) * 90 % 360
  const rules = turned ? RULES.other.slice(0, 1) : RULES[zone]
  return rules.map(([id, name, across, down, w, h, turn]): Spot => {
    const x = field.middle + across * width * (zone === 'shoe' ? field.toes || 1 : 1)
    const y = field.top + down * height
    // One that goes down the cloth has the height for its width.
    return turn ? { id, name, x, y, w: w * height, h: h * width, turn } : { id, name, x, y, w: w * width, h: h * height, ...turned && { turn: turned } }
  }).filter(({ x, y, w, h, turn }) => {
    const [wide, high] = turn && turn % 180 ? [h, w] : [w, h]
    const out = (at: number, size: number) => Math.max(0, size / 2 - at, at + size / 2 - 1) / size
    return out(x, wide) < 0.12 && out(y, high) < 0.12
  })
}
