// The flat sheet of a blank as a picture to paint in another program, and what comes back from there.
import { cuffsOf, insideColor, liningOf, outline, QUICK, toSheet, type Pattern, type Shirt } from './shirt.ts'

type Ctx = CanvasRenderingContext2D
type NewCanvas = (side: number) => { canvas: HTMLCanvasElement; ctx: Ctx }
/** A place of a blank: its name, the piece it is on, and from the sheet to its square. */
export interface TemplatePlace { name: string; part: number; place: number[] }
export interface Box { x: number; y: number; w: number; h: number }

/** The game has them half as large. */
export const TEMPLATE = 2048
/** Cells of the sheet that say where a name has room. */
const CELLS = 256
const INK = '#e0641a'

const printed = (shirt: Shirt) => [...shirt.part.keys()].filter(face => shirt.part[face] !== 255)

/** These faces, and `more` pixels around them. */
function mask(shirt: Shirt, part: number | number[], side: number, more: number, newCanvas: NewCanvas): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(side)
  outline(ctx, shirt, part, side)
  ctx.fill()
  if (more) {
    ctx.lineWidth = more * 2
    ctx.lineJoin = 'round'
    ctx.stroke()
  }
  return canvas
}

const whole = new WeakMap<Shirt, Map<number, HTMLCanvasElement>>()
/** All that is seen from outside. */
function cloth(shirt: Shirt, side: number, newCanvas: NewCanvas): HTMLCanvasElement {
  const made = whole.get(shirt) ?? new Map<number, HTMLCanvasElement>()
  whole.set(shirt, made)
  if (!made.has(side)) made.set(side, mask(shirt, printed(shirt), side, 0, newCanvas))
  return made.get(side)!
}

function only(picture: CanvasImageSource, shape: HTMLCanvasElement, newCanvas: NewCanvas): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(shape.width)
  ctx.drawImage(picture, 0, 0, shape.width, shape.width)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(shape, 0, 0)
  return canvas
}

/** How far each cell is from a piece, around the other pieces and not over them. */
export function awayFrom(own: Uint8Array, taken: Uint8Array, size: number): Float32Array {
  const away = new Float32Array(size * size).fill(Infinity)
  let now: number[] = []
  own.forEach((on, i) => { if (on) { away[i] = 0; now.push(i) } })
  for (let step = 1; now.length; step++) {
    const next: number[] = []
    for (const i of now) {
      const x = i % size
      for (const near of [x ? i - 1 : -1, x + 1 < size ? i + 1 : -1, i - size, i + size]) {
        if (near < 0 || near >= away.length || away[near] < Infinity || (taken[near] && step > 3)) continue
        away[near] = step
        next.push(near)
      }
    }
    now = next
  }
  return away
}

/** The free place for a name that is nearest to its piece. `taken` has a 1 for each cell that is not free. */
export function freePlace(taken: Uint8Array, size: number, w: number, h: number, away: Float32Array): Box & { far: number } | null {
  const sums = new Uint32Array((size + 1) * (size + 1))
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) sums[(y + 1) * (size + 1) + x + 1] = taken[y * size + x] + sums[y * (size + 1) + x + 1] + sums[(y + 1) * (size + 1) + x] - sums[y * (size + 1) + x]
  }
  let best: Box & { far: number } | null = null
  let least = Infinity
  for (let y = 0; y + h <= size; y++) {
    for (let x = 0; x + w <= size; x++) {
      const at = (cx: number, cy: number) => sums[cy * (size + 1) + cx]
      if (at(x + w, y + h) - at(x, y + h) - at(x + w, y) + at(x, y)) continue
      let [far, all] = [Infinity, 0]
      for (let cy = y; cy < y + h; cy += Math.max(1, h - 1)) for (let cx = x; cx < x + w; cx++) { far = Math.min(far, away[cy * size + cx]); all += away[cy * size + cx] }
      // Along the piece rather than only touching it with a corner.
      const cost = far * 4 + all / w
      if (cost >= least) continue
      least = cost
      best = { x, y, w, h, far }
    }
  }
  return best
}

/** The flat sheet to paint on. Lines and names are only where no cloth is, so they do not have to be taken out. */
export function drawTemplate(shirt: Shirt, flat: HTMLCanvasElement, places: TemplatePlace[], newCanvas: NewCanvas): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(TEMPLATE)
  const all = printed(shirt)
  const cells = (part: number | number[], more: number) => {
    const small = mask(shirt, part, CELLS, more, newCanvas).getContext('2d')!.getImageData(0, 0, CELLS, CELLS).data
    return Uint8Array.from({ length: CELLS * CELLS }, (_, i) => small[i * 4 + 3] > 20 ? 1 : 0)
  }
  const taken = cells(all, 1.5)
  const names: { name: string; part: number | number[]; up?: number }[] = places.map(({ name, part, place }) => {
    const [, , x, y] = toSheet(place, 1)
    return { name, part, up: Math.atan2(-y, -x) }
  })
  for (const [sleeve, faces] of cuffsOf(shirt)) {
    const name = places.find(place => place.part === sleeve)?.name
    if (name) names.push({ name: `${name}, end`, part: faces })
  }
  const collar = shirt.parts.findIndex(part => part.name === 'collar')
  if (collar >= 0) names.push({ name: 'Collar', part: collar })
  const step = TEMPLATE / CELLS
  ctx.fillStyle = ctx.strokeStyle = INK
  ctx.textBaseline = 'middle'
  for (const { name, part, up } of names) {
    const own = cells(part, 0)
    if (!own.includes(1)) continue
    const away = awayFrom(own, taken, CELLS)
    let found: { box: Box & { far: number }; size: number; text: number; down: boolean } | undefined
    // As large as it can be right beside its piece, also from top to bottom. Else where it is nearest.
    for (const size of [44, 36, 28, 22]) {
      ctx.font = `600 ${size}px sans-serif`
      const text = ctx.measureText(name).width
      const [w, h] = [Math.ceil((text + (up === undefined ? 0 : size)) / step) + 1, Math.ceil(size * 0.9 / step) + 1]
      for (const down of [false, true]) {
        const box = freePlace(taken, CELLS, down ? h : w, down ? w : h, away)
        if (box && box.far < (found?.box.far ?? Infinity) - 1) found = { box, size, text, down }
      }
      if (found && found.box.far < 6) break
    }
    if (!found) continue
    const { box, size, text, down } = found
    for (let row = box.y; row < box.y + box.h; row++) taken.fill(1, row * CELLS + box.x, row * CELLS + box.x + box.w)
    // A line to the nearest bit of the piece. The pieces go over it.
    let [near, far, from] = [0, Infinity, [0, 0]]
    own.forEach((on, i) => {
      if (!on) return
      const [cx, cy] = [i % CELLS, i / CELLS | 0]
      const edge = [Math.min(Math.max(cx, box.x), box.x + box.w), Math.min(Math.max(cy, box.y), box.y + box.h)]
      const gap = Math.hypot(edge[0] - cx, edge[1] - cy)
      if (gap < far) [near, far, from] = [i, gap, edge]
    })
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(from[0] * step, from[1] * step)
    ctx.lineTo((near % CELLS + 0.5) * step, ((near / CELLS | 0) + 0.5) * step)
    ctx.stroke()
    ctx.save()
    ctx.font = `600 ${size}px sans-serif`
    ctx.translate((box.x + (down ? box.w / 2 : 0.5)) * step, (box.y + (down ? 0.5 : box.h / 2)) * step)
    if (down) ctx.rotate(Math.PI / 2)
    ctx.fillText(name, 0, 0)
    if (up !== undefined) {
      ctx.translate(text + size * 0.55, 0)
      ctx.rotate(up - (down ? Math.PI / 2 : 0))
      ctx.beginPath()
      for (const [i, [px, py]] of [[0.42, 0], [0, -0.32], [0, -0.1], [-0.4, -0.1], [-0.4, 0.1], [0, 0.1], [0, 0.32]].entries()) ctx[i ? 'lineTo' : 'moveTo'](px * size, py * size)
      ctx.closePath()
      ctx.fill()
    }
    ctx.restore()
  }
  // A line around each piece, a little away from it.
  outline(ctx, shirt, all, TEMPLATE)
  ctx.lineWidth = 14
  ctx.lineJoin = 'round'
  ctx.stroke()
  const shape = mask(shirt, all, TEMPLATE, 4, newCanvas)
  ctx.globalCompositeOperation = 'destination-out'
  ctx.drawImage(shape, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(only(flat, shape, newCanvas), 0, 0)
  return canvas
}

/** Only what is on the pieces, and its edge pixels a bit further, so that no line or name shows on a seam. */
export function drawPainted(shirt: Shirt, picture: CanvasImageSource, pattern: Pattern, side: number, newCanvas: NewCanvas): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(side)
  // What was left empty is cloth, too.
  const { canvas: full, ctx: below } = newCanvas(side)
  below.fillStyle = ctx.fillStyle = insideColor(shirt, pattern)
  below.fillRect(0, 0, side, side)
  below.drawImage(picture, 0, 0, side, side)
  ctx.drawImage(only(full, cloth(shirt, side, newCanvas), newCanvas), 0, 0)
  ctx.globalCompositeOperation = 'destination-over'
  for (const by of side > QUICK ? [1, 2, 4] : [2]) {
    const { canvas: now, ctx: copy } = newCanvas(side)
    copy.drawImage(canvas, 0, 0)
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) ctx.drawImage(now, x * by, y * by)
  }
  ctx.fillRect(0, 0, side, side)
  ctx.globalCompositeOperation = 'source-over'
  for (const [u, v] of liningOf(shirt)) ctx.fillRect(u * side - side * 0.0015, v * side - side * 0.0015, side * 0.003, side * 0.003)
  return canvas
}

/** Where a piece is in the square of its place. */
function boxOf(shirt: Shirt, { part, place: [a, b, c, d, e, f] }: TemplatePlace): Box {
  const [xs, ys]: number[][] = [[], []]
  shirt.part.forEach((own, face) => {
    if (own !== part) return
    for (let k = 0; k < 3; k++) {
      const [u, v] = [0, 1].map(n => shirt.uv[shirt.faces[face * 3 + k] * 2 + n])
      xs.push(a * u + b * v + c)
      ys.push(d * u + e * v + f)
    }
  })
  const least = (all: number[]) => all.reduce((one, two) => Math.min(one, two), Infinity)
  const most = (all: number[]) => all.reduce((one, two) => Math.max(one, two), -Infinity)
  return { x: least(xs), y: least(ys), w: most(xs) - least(xs), h: most(ys) - least(ys) }
}

/** The other person's garment is cut differently: each piece with the same name gets the paint of this one, as large as it is there. */
export function refit(from: Shirt, painted: HTMLCanvasElement, places: TemplatePlace[], to: Shirt, theirs: TemplatePlace[], newCanvas: NewCanvas): HTMLCanvasElement {
  const side = painted.width
  const { canvas, ctx } = newCanvas(side)
  for (const place of theirs) {
    const own = places.find(item => item.name === place.name)
    if (!own) continue
    const [one, two] = [boxOf(from, own), boxOf(to, place)]
    if (!(one.w > 0 && one.h > 0)) continue
    const piece = only(painted, mask(from, own.part, side, side / 200, newCanvas), newCanvas)
    const [a, b, c, d, e, f] = own.place
    ctx.save()
    outline(ctx, to, place.part, side)
    ctx.clip()
    ctx.setTransform(...toSheet(place.place, side))
    ctx.translate(two.x, two.y)
    ctx.scale(two.w / one.w, two.h / one.h)
    ctx.translate(-one.x, -one.y)
    ctx.transform(a / side, d / side, b / side, e / side, c, f)
    ctx.drawImage(piece, 0, 0)
    ctx.restore()
  }
  return canvas
}

/** The color that most of the cloth has. */
export function mainColor(data: Uint8ClampedArray): string | null {
  const seen = new Map<number, number[]>()
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue
    const key = data[i] >> 4 << 8 | data[i + 1] >> 4 << 4 | data[i + 2] >> 4
    const sum = seen.get(key) ?? [0, 0, 0, 0]
    seen.set(key, sum)
    for (let k = 0; k < 3; k++) sum[k] += data[i + k]
    sum[3]++
  }
  const most = [...seen.values()].sort((one, two) => two[3] - one[3])[0]
  return most ? `#${most.slice(0, 3).map(sum => Math.round(sum / most[3]).toString(16).padStart(2, '0')).join('')}` : null
}

/** The paint on the cloth, without lines and names. */
export const paintOf = (shirt: Shirt, picture: CanvasImageSource, side: number, newCanvas: NewCanvas) =>
  only(picture, cloth(shirt, side, newCanvas), newCanvas)

/** Whose template this is, from the name it was saved with. */
export const wearerOf = (file: string) => /\bwomen\b/i.test(file) ? 'f' : /\bmen\b/i.test(file) ? 'm' : null
