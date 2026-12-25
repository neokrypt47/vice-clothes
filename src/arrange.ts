// Moving layers about: their edges, lining them up, and where they hold while someone drags them.
import { tall, type Item } from './layers.ts'

/** Left, top, right, bottom. */
export type Edges = [number, number, number, number]
export type Point = [number, number]

const radians = (turn: number) => turn * Math.PI / 180

/** From the upper left one around. */
export function corners(item: Item): Point[] {
  const [cos, sin] = [Math.cos(radians(item.turn)), Math.sin(radians(item.turn))]
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => {
    const [x, y] = [a * item.w / 2, b * tall(item) / 2]
    return [item.x + x * cos - y * sin, item.y + x * sin + y * cos]
  })
}
/** A place as the layer sees it: 0 in its middle, not turned. */
export function within(item: Item, x: number, y: number): Point {
  const [cos, sin, dx, dy] = [Math.cos(radians(item.turn)), Math.sin(radians(item.turn)), x - item.x, y - item.y]
  return [dx * cos + dy * sin, dy * cos - dx * sin]
}
export function covers(item: Item, x: number, y: number): boolean {
  const [a, b] = within(item, x, y)
  // Thin lines are easier to catch than they look.
  return Math.abs(a) <= Math.max(0.012, item.w / 2) && Math.abs(b) <= Math.max(0.012, tall(item) / 2)
}
export function edgesOf(items: Item[]): Edges {
  const all = items.flatMap(corners)
  const [xs, ys] = [all.map(p => p[0]), all.map(p => p[1])]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
export const middleOf = ([left, top, right, bottom]: Edges): Point => [(left + right) / 2, (top + bottom) / 2]

/** The middle of a layer stays on the print, or no one would find it again. */
const kept = (value: number) => Math.min(1, Math.max(0, value))
export function moveBy(items: Item[], dx: number, dy: number): void {
  if (!items.length) return
  // All of them go as far as the first one that is at the edge.
  const range = (key: 'x' | 'y', by: number) => Math.max(Math.max(...items.map(item => -item[key])), Math.min(Math.min(...items.map(item => 1 - item[key])), by))
  const [x, y] = [range('x', dx), range('y', dy)]
  for (const item of items) { item.x = kept(item.x + x); item.y = kept(item.y + y) }
}
const SMALL = 0.01
const LARGE = 3
export const sized = (w: number) => Math.min(LARGE, Math.max(SMALL, w))
/** Around a place, as they were in `from`. */
export function scaleTo(items: Item[], from: Item[], [x, y]: Point, by: number): void {
  const most = Math.min(...from.map(item => LARGE / item.w))
  const least = Math.max(...from.map(item => SMALL / item.w))
  const scale = Math.min(most, Math.max(least, by))
  items.forEach((item, i) => {
    item.w = from[i].w * scale
    item.x = kept(x + (from[i].x - x) * scale)
    item.y = kept(y + (from[i].y - y) * scale)
  })
}
const upright = (turn: number) => ((turn + 180) % 360 + 360) % 360 - 180
export function turnTo(items: Item[], from: Item[], [x, y]: Point, by: number): void {
  const [cos, sin] = [Math.cos(radians(by)), Math.sin(radians(by))]
  items.forEach((item, i) => {
    const [dx, dy] = [from[i].x - x, from[i].y - y]
    item.turn = upright(from[i].turn + by)
    item.x = kept(x + dx * cos - dy * sin)
    item.y = kept(y + dx * sin + dy * cos)
  })
}
/** As in a mirror that stands on the line `x`, or lies on `y`. Letters stay readable. */
export function mirror(items: Item[], x: number | null, y: number | null = null): void {
  for (const item of items) {
    if (x !== null) item.x = kept(2 * x - item.x)
    if (y !== null) item.y = kept(2 * y - item.y)
    item.turn = upright(-item.turn)
    if (item.kind === 'text') continue
    if (x !== null) item.flipX = !item.flipX
    if (y !== null) item.flipY = !item.flipY
  }
}

export type Align = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
/** Lines up each unit: a layer, or a group of them. `frame`: what they are lined up with. */
export function align(units: Item[][], how: Align, frame: Edges, center: Point = middleOf(frame)): void {
  for (const unit of units) {
    const [left, top, right, bottom] = edgesOf(unit)
    const by = { left: frame[0] - left, center: center[0] - (left + right) / 2, right: frame[2] - right, top: frame[1] - top, middle: center[1] - (top + bottom) / 2, bottom: frame[3] - bottom }[how]
    if (how === 'left' || how === 'center' || how === 'right') moveBy(unit, by, 0)
    else moveBy(unit, 0, by)
  }
}
/** The same room between each two. The outer ones stay. */
export function spread(units: Item[][], down: boolean): void {
  const [from, to] = down ? [1, 3] : [0, 2]
  const all = units.map(unit => ({ unit, edges: edgesOf(unit) })).sort((a, b) => a.edges[from] + a.edges[to] - b.edges[from] - b.edges[to])
  if (all.length < 3) return
  const sizes = all.reduce((sum, { edges }) => sum + edges[to] - edges[from], 0)
  const room = (all.at(-1)!.edges[to] - all[0].edges[from] - sizes) / (all.length - 1)
  let at = all[0].edges[from]
  for (const { unit, edges } of all) {
    const by = at - edges[from]
    if (down) moveBy(unit, 0, by)
    else moveBy(unit, by, 0)
    at += edges[to] - edges[from] + room
  }
}
/** Moves and sizes the layers so that all of them fill this place. */
export function fitInto(items: Item[], spot: { x: number; y: number; w: number; h: number; turn?: number }): void {
  if (items.length === 1) items[0].turn = spot.turn ?? 0
  const [left, top, right, bottom] = edgesOf(items)
  const [wide, high] = spot.turn && spot.turn % 180 ? [spot.h, spot.w] : [spot.w, spot.h]
  const from = items.map(item => ({ ...item }))
  const center = middleOf([left, top, right, bottom])
  scaleTo(items, from, center, Math.min(wide / Math.max(0.001, right - left), high / Math.max(0.001, bottom - top)))
  const [x, y] = middleOf(edgesOf(items))
  moveBy(items, spot.x - x, spot.y - y)
}

export interface Hold { by: number; line: number }
/** The nearest line that an edge or the middle is close to, and how far it is away. */
export function holdAt(from: number, to: number, lines: number[], reach: number): Hold | null {
  let best: Hold | null = null
  // The middle comes first if two are as near.
  for (const value of [(from + to) / 2, from, to]) for (const line of lines) {
    const by = line - value
    if (Math.abs(by) < Math.min(reach, best ? Math.abs(best.by) - 1e-9 : Infinity)) best = { by, line }
  }
  return best
}
