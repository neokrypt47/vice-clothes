// The layers of a print: pictures, letters and shapes, and how they are drawn on top of each other.
import { shapeOf } from './shapes.ts'
import { isTexture, textureTile } from './textures.ts'

/** What a shape or text is filled with. */
export type Fill = 'fade' | 'glow' | 'texture'
/** A layer. Position and width are parts of the square, the height follows. */
export interface Item {
  kind: 'picture' | 'text' | 'shape'
  x: number
  y: number
  w: number
  /** Height by width. */
  ratio: number
  turn: number
  /** How much higher than that it is pulled. */
  stretch?: number
  flipX?: boolean
  flipY?: boolean
  /** From 0 to 1. */
  opacity?: number
  /** It takes away what is below it, down to the cloth. */
  cut?: boolean
  /** It fills the whole part of the garment and lies below all others. Its place and size do not count. */
  base?: boolean
  hidden?: boolean
  locked?: boolean
  /** Layers with the same number are chosen together. */
  group?: number
  /** PNG data. `whole` is the picture before its background was taken out. */
  src?: string
  whole?: string
  shape?: string
  text?: string
  font?: string
  /** More room between the letters, in hundredths of their size. */
  space?: number
  /** How far the text is bent, from -100 to 100. */
  bend?: number
  color?: string
  /** Undefined: one color. */
  fill?: Fill
  /** For the other fills. */
  color2?: string
  /** The direction of the colors, in degrees. */
  way?: number
  texture?: string
  /** One tile of the texture, in hundredths of the width. */
  grain?: number
  /** Only the second color of the texture is there. */
  clear?: boolean
  outline?: string
  /** In hundredths of the size of the letters or the shape. */
  thick?: number
}
type Ctx = CanvasRenderingContext2D
export type Decode = (data: string) => Promise<ImageBitmap | null>

/** The layers that have a place of their own. */
export const loose = (items: Item[]) => items.filter(item => !item.base)
/** A fill goes below the others and takes the place of the one before, and the rest on top. */
export function lay(list: Item[], next: Item[]): void {
  const base = next.findLast(item => item.base)
  const rest = [...loose(list), ...loose(next)]
  const old = list.find(item => item.base)
  if (base) Object.assign(base, { x: 0.5, y: 0.5, w: 1, ratio: 1, turn: 0, stretch: undefined, group: undefined })
  list.splice(0, list.length, ...base ? [base] : old ? [old] : [], ...rest)
}

export const tall = (item: Item) => item.w * item.ratio * (item.stretch ?? 1)
const LETTERS = 200
const THICK = 12

/** The layers of a design that someone else made: only those that can be drawn. */
export function tidy(items: unknown): Item[] {
  const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
  return (Array.isArray(items) ? items as Item[] : []).filter(item => item && ['picture', 'text', 'shape'].includes(item.kind)
    && [item.x, item.y, item.w, item.ratio, item.turn].every(number) && item.ratio > 0
    && Object.entries(item).every(([key, value]) => !['stretch', 'opacity', 'space', 'bend', 'way', 'grain', 'thick', 'group'].includes(key) || number(value))
    && ['src', 'whole', 'text', 'font', 'color', 'color2', 'outline'].every(key => ['undefined', 'string'].includes(typeof item[key as keyof Item])))
}

// ---- letters ----

interface Written { width: number; height: number; letters: { text: string; x: number; y: number; turn: number }[] }
const written = new Map<string, Written>()
let pen: Ctx | undefined

/** Where each letter goes, with letters of 200 pixels and 0 in the middle. */
function write(item: Item): Written {
  const [text, space, bend] = [item.text || ' ', item.space ?? 0, Math.max(-100, Math.min(100, item.bend ?? 0))]
  const key = JSON.stringify([text, item.font, space, bend])
  let made = written.get(key)
  if (made) return made
  pen ??= document.createElement('canvas').getContext('2d')!
  pen.font = `${LETTERS}px "${item.font}"`
  if (!space && !bend) made = { width: Math.max(1, pen.measureText(text).width + 24), height: 240, letters: [{ text, x: 0, y: 0, turn: 0 }] }
  else {
    // By what comes before, so that pairs of letters stay as close as the font has them.
    const letters = [...text]
    const before = letters.map((_, i) => pen!.measureText(letters.slice(0, i).join('')).width + i * space * LETTERS / 100)
    const widths = letters.map(letter => pen!.measureText(letter).width)
    const long = Math.max(1, before.at(-1)! + widths.at(-1)!)
    const angle = bend / 100 * Math.PI
    const all = letters.map((letter, i) => {
      const along = before[i] + widths[i] / 2 - long / 2
      if (!angle) return { text: letter, x: along, y: 0, turn: 0 }
      const [radius, at] = [long / angle, along / long * angle]
      return { text: letter, x: radius * Math.sin(at), y: radius * (1 - Math.cos(at)), turn: at }
    })
    // The box around all of them.
    const box = [Infinity, Infinity, -Infinity, -Infinity]
    all.forEach(({ x, y, turn }, i) => {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const [dx, dy] = [a * (widths[i] / 2 + 12), b * 120]
        const [px, py] = [x + dx * Math.cos(turn) - dy * Math.sin(turn), y + dx * Math.sin(turn) + dy * Math.cos(turn)]
        box[0] = Math.min(box[0], px); box[1] = Math.min(box[1], py); box[2] = Math.max(box[2], px); box[3] = Math.max(box[3], py)
      }
    })
    const [midX, midY] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
    made = { width: box[2] - box[0], height: box[3] - box[1], letters: all.map(letter => ({ ...letter, x: letter.x - midX, y: letter.y - midY })) }
  }
  if (written.size > 300) written.clear()
  written.set(key, made)
  return made
}
/** Gives a text the proportions of its letters. They keep their size, as long as all of them fit. */
export function measured(item: Item, before?: { width: number }): Item {
  const { width, height } = write(item)
  return { ...item, ratio: height / width, w: before ? Math.min(Math.max(1, item.w), item.w * width / before.width) : item.w }
}
export const measure = (item: Item) => ({ width: write(item).width })

// ---- drawing ----

let spare: HTMLCanvasElement[] = []
const MOST = 3072
/** Draws beside the canvas first, with 0 in the middle, and then on it. What is very large is drawn smaller there. */
function beside(ctx: Ctx, width: number, height: number, draw: (ctx: Ctx) => void): void {
  const scale = Math.min(1, MOST / Math.max(width, height))
  const canvas = spare.pop() ?? document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(width * scale))
  canvas.height = Math.max(1, Math.ceil(height * scale))
  const over = canvas.getContext('2d')!
  over.imageSmoothingQuality = 'high'
  over.translate(canvas.width / 2, canvas.height / 2)
  over.scale(scale, scale)
  draw(over)
  const [w, h] = [canvas.width / scale, canvas.height / scale]
  ctx.drawImage(canvas, -w / 2, -h / 2, w, h)
  if (spare.length < 3) spare.push(canvas)
}

/** The color, gradient or texture, for a box with 0 in the middle. */
export function dye(ctx: Ctx, item: Item, width: number, height: number): string | CanvasGradient | CanvasPattern {
  const [color, second] = [item.color ?? '#ffffff', item.color2 ?? '#000000']
  if (item.fill === 'fade') {
    const angle = (item.way ?? 90) * Math.PI / 180
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)]
    const half = (Math.abs(dx) * width + Math.abs(dy) * height) / 2
    const made = ctx.createLinearGradient(-dx * half, -dy * half, dx * half, dy * half)
    made.addColorStop(0, color)
    made.addColorStop(1, second)
    return made
  }
  if (item.fill === 'glow') {
    const made = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(width, height) / 2)
    made.addColorStop(0, color)
    made.addColorStop(1, second)
    return made
  }
  if (item.fill === 'texture' && isTexture(item.texture)) {
    const tile = textureTile(item.texture, item.clear ? '' : color, second)
    const made = ctx.createPattern(tile, 'repeat')!
    const scale = Math.max(0.01, width * Math.max(2, item.grain ?? 40) / 100 / tile.width)
    made.setTransform(new DOMMatrix().rotate(item.way ?? 0).scale(scale))
    return made
  }
  return color
}

/** A shape or text with 0 in its middle. */
function drawInk(ctx: Ctx, item: Item, width: number, height: number): void {
  ctx.lineJoin = 'round'
  if (item.kind === 'shape') {
    const shape = shapeOf(item.shape)
    if (!shape) return
    const path = new Path2D()
    path.addPath(new Path2D(shape.path), new DOMMatrix([width / shape.w, 0, 0, height / shape.h, -width / 2, -height / 2]))
    if (item.outline) {
      ctx.strokeStyle = item.outline
      ctx.lineWidth = Math.min(width, height) * (item.thick ?? THICK) / 100
      ctx.stroke(path)
    }
    ctx.fillStyle = dye(ctx, item, width, height)
    ctx.fill(path)
    return
  }
  const { height: whole, letters } = write(item)
  const pull = item.stretch ?? 1
  const size = height / pull / whole
  const each = (draw: (text: string, x: number, y: number) => void) => letters.forEach(({ text, x, y, turn }) => {
    ctx.save()
    ctx.scale(1, pull)
    if (x || y || turn) ctx.transform(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), x * size, y * size)
    draw(text, 0, 0)
    ctx.restore()
  })
  ctx.font = `${size * LETTERS}px "${item.font}"`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (item.outline) {
    ctx.strokeStyle = item.outline
    ctx.lineWidth = size * LETTERS * (item.thick ?? THICK) / 100
    each((text, x, y) => ctx.strokeText(text, x, y))
  }
  if (!item.fill) {
    ctx.fillStyle = item.color ?? '#ffffff'
    each((text, x, y) => ctx.fillText(text, x, y))
    return
  }
  // One gradient or texture goes over all of the letters.
  beside(ctx, width, height, over => {
    drawInk(over, { ...item, outline: '', fill: undefined, color: '#ffffff' }, width, height)
    over.globalCompositeOperation = 'source-in'
    over.fillStyle = dye(over, item, width, height)
    over.fillRect(-width, -height, 2 * width, 2 * height)
  })
}

function drawItem(ctx: Ctx, item: Item, picture: ImageBitmap | null, side: number): void {
  const width = item.w * side
  const height = tall(item) * side
  if (!(width > 0.2 && height > 0.2)) return
  const opacity = Math.max(0, Math.min(1, item.opacity ?? 1))
  ctx.save()
  ctx.translate(item.x * side, item.y * side)
  ctx.rotate(item.turn * Math.PI / 180)
  if (item.flipX || item.flipY) ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1)
  if (item.cut) ctx.globalCompositeOperation = 'destination-out'
  ctx.globalAlpha = opacity
  if (item.kind === 'picture') {
    if (picture) ctx.drawImage(picture, -width / 2, -height / 2, width, height)
  } else if (item.outline && (opacity < 1 || item.cut)) {
    // The color would show through the outline, or the other way around.
    beside(ctx, width + Math.min(width, height) * 0.7, height * 1.7, over => drawInk(over, item, width, height))
  } else drawInk(ctx, item, width, height)
  ctx.restore()
}

/** Draws the layers on a square. The context may be scaled or turned already. */
export async function drawItems(ctx: Ctx, all: Item[], side: number, decode: Decode): Promise<void> {
  const items = all.filter(item => !item.hidden)
  const pictures = await Promise.all(items.map(item => item.kind === 'picture' && item.src ? decode(item.src) : null))
  const draw = (to: Ctx, side: number) => items.forEach((item, i) => drawItem(to, item, pictures[i], side))
  if (!items.some(item => item.cut)) return draw(ctx, side)
  // Cutting must not reach the cloth, so these layers are put together beside it.
  ctx.save()
  ctx.translate(side / 2, side / 2)
  beside(ctx, side, side, over => { over.translate(-side / 2, -side / 2); draw(over, side) })
  ctx.restore()
}
