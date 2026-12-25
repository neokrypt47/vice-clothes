// What the page does: the pieces of the open folder, the draft someone works on, and the pictures drawn for both.
import { invoke } from '@tauri-apps/api/core'
import * as files from '@tauri-apps/plugin-dialog'
import {
  design, findColor, fonts, hasBoth, lead, missing, moveItem, newAreas, second, secondItems, sectionsFor, shownOn, storesWith, storeId, storeText, unchanged, usable,
  type Catalog, type ClothesList, type Draft, type DraftArea, type Garment, type GarmentColor, type Item, type Mode, type Piece, type PieceArea, type Who,
} from './clothes.ts'
import { ask, byId, fail, hush, safe, put, say, work as open } from './kit.ts'
import { drawSheet, drawWorn, facing, insideColor, printSide, QUICK, readShirt, shapeOn, toSheet, WHOLE, type Pattern, type PatternKind, type Shirt, type ShirtData, type WornPrint } from './shirt.ts'
import { drawPainted, drawTemplate, mainColor, paintOf, refit, wearerOf, type TemplatePlace } from './template.ts'
import { renderExport, renderGarments, renderPage, renderTools, type Page } from './view.ts'

/** What the window has for the page. */
export interface Window {
  /** Something runs, and nothing may be changed. */
  busy(): boolean
  /** Runs this alone, and shows the text meanwhile. */
  run(what: () => Promise<unknown>, text: string): Promise<void>
  redraw(): void
}

const BATCH = 24
/** The game's prints are this large, too. */
const SIDE = 1024
/** Clear edge of a decal. The game repeats its last pixels outside of it. */
const EDGE = 4
let desk: Window
let list: ClothesList | undefined
let catalog: Catalog | undefined
let problem = ''
let request = 0
let received = ''
let paused = false
let draft: Draft | undefined
let editing = false
let choosing = false
let filter = { type: 'T-shirts', query: '' }
let shown = BATCH
let selected: Page['selected']
/** Where the file dialog's picture goes. */
let target: { area: number; side: number; painted?: boolean } = { area: 0, side: 0 }
let spot = 1
let wearer: Who = 'm'
/** How far the garment in the preview is turned. */
let turn = 0

export function connect(window: Window): void {
  desk = window
  for (const name of ['focus', 'visibilitychange']) addEventListener(name, spin, true)
  document.addEventListener('paste', event => {
    const file = [...event.clipboardData?.files ?? []].find(item => item.type.startsWith('image/'))
    if (!file || !editing || choosing || !draft || desk.busy() || document.querySelector('dialog[open]')) return
    const index = draft.areas[0]?.pattern ? spot : selected?.area ?? draft.areas.findIndex(area => area.mode === 'picture')
    if (index < 0) return
    event.preventDefault()
    void addPicture(file, index, selected?.side ?? 0).catch(error => fail(error))
  })
}

/** The pieces of another folder come next. False: the user wants to stay with the open one. */
export async function leave(): Promise<boolean> {
  // A new draft fits any folder. One of a piece that is only here does not.
  if (draft?.id && !await discard()) return false
  editing &&= !!draft
  request++
  list = undefined
  received = ''
  worn.clear()
  turns.clear()
  return true
}

/** What is not saved yet. */
export const unsaved = () => draft?.name || (draft ? 'The new piece' : '')

/** For the side of the window. */
export const now = () => ({ pieces: list?.pieces.length ?? 0, ready: !!catalog && !!list && !list.problem, draft: !!draft, editing: editing && !!draft && !!catalog })

export function page(status: string): string {
  paused = desk.busy()
  return renderPage({ list, catalog, problem, status, locked: paused, draft, choosing, filter, shown, selected, spot, wearer }, editing)
}

/** The game’s clothes were read again, so everything from before is old. */
export function forget(): void {
  catalog = undefined
  list = undefined
  guides.clear()
  models.clear()
  worn.clear()
}

export async function refresh(): Promise<void> {
  const current = ++request
  let next = list
  let failure = ''
  try {
    next = await invoke<ClothesList>('clothes_list', { config: open.folder, catalog: !catalog })
  } catch (error) {
    failure = String(error)
  }
  if (current !== request) return
  catalog = next?.catalog ?? catalog
  list = next && { ...next, catalog: null }
  const text = JSON.stringify([list, failure])
  const same = text === received && !paused
  received = text
  problem = failure
  if (failure && list) fail(failure)
  if (!same) desk.redraw()
}

// ---- pictures ----

const bitmaps = new Map<string, Promise<ImageBitmap | null>>()

/** PNG data as a picture. The page may not load it from an address, so it is decoded here. */
function decode(data: string): Promise<ImageBitmap | null> {
  let picture = bitmaps.get(data)
  if (!picture) {
    const [head, body] = data.split(',', 2)
    const bytes = Uint8Array.from(atob(body), char => char.charCodeAt(0))
    picture = createImageBitmap(new Blob([bytes], { type: /^data:([^;]+)/.exec(head)?.[1] })).catch(() => null)
    bitmaps.set(data, picture)
  }
  return picture
}

const guides = new Map<string, Promise<ImageBitmap | null>>()
let wanted: { name: string; done: (data: string | null) => void }[] = []

/** The game's prints, all that one drawing needs at once. */
function guide(name: string): Promise<ImageBitmap | null> {
  let picture = guides.get(name)
  if (!picture && name.startsWith('whole-')) guides.set(name, picture = examplePicture(name))
  if (!picture) {
    picture = new Promise<string | null>(done => {
      if (!wanted.length) queueMicrotask(() => {
        const all = wanted
        wanted = []
        for (let i = 0; i < all.length; i += 64) {
          const some = all.slice(i, i + 64)
          invoke<(string | null)[]>('clothes_pictures', { config: open.folder, names: some.map(item => item.name) })
            .then(found => some.forEach((item, j) => item.done(found[j])), () => some.forEach(item => { guides.delete(item.name); item.done(null) }))
        }
      })
      wanted.push({ name, done })
    }).then(data => data ? decode(data) : null)
    guides.set(name, picture)
  }
  return picture
}

/** A blank with nothing on it, in place of a print of the game. */
async function examplePicture(name: string): Promise<ImageBitmap | null> {
  const garment = catalog?.garments.find(garment => garment.shape && usable(garment.colors[0])[lead(garment.colors[0])]!.areas[0].picture === name)
  const data = garment?.shape?.m ?? garment?.shape?.f
  if (!data) return null
  const { canvas } = newCanvas(320)
  drawInto(canvas, { shirt: readShirt(data), prints: [], base: colorOf(garment!.colors[0].rgb) }, data.pair ? -0.7 : 0)
  return createImageBitmap(canvas)
}

function measure(item: Item): number {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = `200px "${item.font}"`
  return Math.max(1, ctx.measureText(item.text || ' ').width + 24)
}

async function drawItems(ctx: CanvasRenderingContext2D, items: Item[], side: number): Promise<void> {
  const pictures = await Promise.all(items.map(item => item.src ? decode(item.src) : null))
  items.forEach((item, i) => {
    const width = item.w * side
    const height = width * item.ratio
    ctx.save()
    ctx.translate(item.x * side, item.y * side)
    ctx.rotate(item.turn * Math.PI / 180)
    const picture = pictures[i]
    if (picture) ctx.drawImage(picture, -width / 2, -height / 2, width, height)
    else if (item.kind === 'text') {
      const size = height / 1.2
      ctx.font = `${size}px "${item.font}"`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      if (item.outline) {
        ctx.strokeStyle = item.outline
        ctx.lineWidth = size * 0.12
        ctx.strokeText(item.text ?? '', 0, 0)
      }
      ctx.fillStyle = item.color ?? '#ffffff'
      ctx.fillText(item.text ?? '', 0, 0)
    }
    ctx.restore()
  })
}

function newCanvas(side: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

/** For what is seen only while something moves. */
function quickCanvas(side: number): ReturnType<typeof newCanvas> {
  const made = newCanvas(side)
  made.ctx.imageSmoothingQuality = 'low'
  return made
}
const canvases = (side: number) => side === QUICK ? quickCanvas : newCanvas

async function sheet(items: Item[], wide?: boolean): Promise<HTMLCanvasElement> {
  const { canvas, ctx } = newCanvas(SIDE)
  await drawItems(ctx, items, SIDE)
  if (!wide) {
    ctx.clearRect(0, 0, SIDE, EDGE)
    ctx.clearRect(0, SIDE - EDGE, SIDE, EDGE)
    ctx.clearRect(0, 0, EDGE, SIDE)
    ctx.clearRect(SIDE - EDGE, 0, EDGE, SIDE)
  }
  return canvas
}

/** The part of a print that shows something, in the middle of the shop's picture. */
function shopPicture(print: HTMLCanvasElement): HTMLCanvasElement {
  const px = print.getContext('2d')!.getImageData(0, 0, SIDE, SIDE).data
  let [left, top, right, bottom] = [SIDE, SIDE, -1, -1]
  for (let i = 3; i < px.length; i += 4) {
    if (px[i] < 9) continue
    const x = (i >> 2) % SIDE
    const y = (i >> 2) / SIDE | 0
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  const { canvas, ctx } = newCanvas(SIDE)
  if (right < 0) return canvas
  const [width, height] = [right - left + 1, bottom - top + 1]
  const scale = (SIDE - 80) / Math.max(width, height)
  ctx.drawImage(print, left, top, width, height, (SIDE - width * scale) / 2, (SIDE - height * scale) / 2, width * scale, height * scale)
  return canvas
}

// ---- the blanks ----

const sheets = new Map<string, Promise<HTMLCanvasElement>>()
/** A number for each shape, for the keys of `sheets`. */
const numbers = new WeakMap<Shirt, number>()
let shapes = 0

function shirtOf(who: Who, garment = catalog && draft && findColor(catalog, draft.base)?.garment): Shirt | undefined {
  const data = garment?.shape?.[who]
  return data ? readShirt(data) : undefined
}

/** The places of a blank that have a name. */
const placesOf = (shirt: Shirt, color: GarmentColor, who: Who): TemplatePlace[] => (color[who]?.areas ?? []).flatMap(({ name, part, place }) =>
  name && place ? [{ name, part: typeof part === 'number' ? part : shirt.parts.findIndex(item => item.name === part), place }] : [])

/** What was painted, for this person: on their own template, or else on that of the other one. */
async function paintedSheet(shirt: Shirt, pattern: Pattern, color: GarmentColor, who: Who, side: number): Promise<HTMLCanvasElement | null> {
  const own = pattern.sheets?.[who]
  if (own) {
    const picture = await decode(own.src)
    return picture && drawPainted(shirt, picture, pattern, side, canvases(side))
  }
  const [other, garment] = [second(who), catalog?.garments.find(item => item.colors.includes(color))]
  const [theirs, from] = [pattern.sheets?.[other], garment && shirtOf(other, garment)]
  if (!theirs || !from) return null
  const picture = await decode(theirs.src)
  if (!picture) return null
  const painted = drawPainted(from, picture, pattern, side, canvases(side))
  return drawPainted(shirt, refit(from, painted, placesOf(from, color, other), shirt, placesOf(shirt, color, who), canvases(side)), pattern, side, canvases(side))
}

/** A number for each picture, in place of its long text. */
const sources = new Map<string, number>()
function short(name: string, value: unknown): unknown {
  if (name !== 'src' || typeof value !== 'string') return value
  if (!sources.has(value)) sources.set(value, sources.size)
  return sources.get(value)
}

/** The garment laid flat in its pattern, without the pictures. */
function patternSheet(shirt: Shirt, pattern: Pattern, color: GarmentColor, who: Who, side = SIDE): Promise<HTMLCanvasElement> {
  if (!numbers.has(shirt)) numbers.set(shirt, ++shapes)
  const key = `${numbers.get(shirt)} ${side} ${JSON.stringify(pattern, short)}`
  let made = sheets.get(key)
  if (!made) {
    made = (async () => (pattern.kind === 'sheet' && await paintedSheet(shirt, pattern, color, who, side)) || drawSheet(shirt, pattern, pattern.kind === 'picture' && pattern.src ? await decode(pattern.src) : null, side, canvases(side)))()
    if (sheets.size > 5) sheets.delete(sheets.keys().next().value!)
    sheets.set(key, made)
  }
  return made
}

/** With the pictures, as the game puts them on. */
async function finishedSheet(shirt: Shirt, who: Who, areas: DraftArea[], color: GarmentColor, side = SIDE): Promise<HTMLCanvasElement> {
  const flat = await patternSheet(shirt, areas[0].pattern!, color, who, side)
  const { canvas, ctx } = newCanvas(side)
  ctx.drawImage(flat, 0, 0)
  for (const [i, area] of areas.entries()) {
    const place = color[who]!.areas[i].place
    if (!place || !area.items.length) continue
    ctx.setTransform(...toSheet(place, side))
    ctx.scale(1 / SIDE, 1 / SIDE)
    // What is outside of the square is not on the shirt.
    ctx.save()
    ctx.beginPath()
    ctx.rect(EDGE, EDGE, SIDE - 2 * EDGE, SIDE - 2 * EDGE)
    ctx.clip()
    await drawItems(ctx, area.items, SIDE)
    ctx.restore()
  }
  return canvas
}

const insideOf = (shirt: Shirt, pattern: Pattern) => {
  const color = parseInt(insideColor(shirt, pattern).slice(1), 16)
  return [color >> 16, color >> 8 & 255, color & 255] as [number, number, number]
}

const printOf = (canvas: HTMLCanvasElement, at: number[]): WornPrint => {
  const { width, height } = canvas
  return { data: canvas.getContext('2d')!.getImageData(0, 0, width, height).data, width, height, at }
}

function wornPicture(shirt: Shirt, sheet: HTMLCanvasElement, pattern: Pattern, side: number, way: number): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(side)
  const image = ctx.createImageData(side, side)
  drawWorn(shirt, [printOf(sheet, WHOLE)], insideOf(shirt, pattern), way, image)
  ctx.putImageData(image, 0, 0)
  return canvas
}

/** The garment of the draft with its prints, until one of them changes. */
let dressed: Worn | null | undefined
let edits = 0
let showing = false
let again = false
/** The flat pictures that are drawn next, together with the preview. */
const flats = new Set<HTMLCanvasElement>()
/** A color or a slider moves: all is drawn small until it rests. */
let quick = false
let rest = 0

function moving(input: Element, done: boolean): void {
  if (!input.matches('[type=color], [type=range]')) return
  clearTimeout(rest)
  quick = !done
  if (quick) rest = window.setTimeout(() => {
    quick = false
    document.querySelectorAll<HTMLCanvasElement>('canvas[data-area]').forEach(canvas => flats.add(canvas))
    showWorn()
  }, 350)
}

/** Draws the preview soon, and once for many changes. `only` its view is another one. */
function showWorn(only = false): void {
  if (!only) {
    dressed = undefined
    edits++
  }
  if (showing) { again = true; return }
  showing = true
  requestAnimationFrame(async () => {
    const start = performance.now()
    let pause = 0
    // The window with the colors has to share the time with this page.
    const breathe = async () => { if (quick) { pause += 8; await new Promise(done => setTimeout(done, 8)) } }
    try {
      const next = [...flats]
      flats.clear()
      for (const canvas of next) {
        if (!canvas.isConnected) continue
        await paint(canvas)
        await breathe()
      }
      const canvas = byId<HTMLCanvasElement>('clothes-worn')
      if (!canvas || !draft) return
      const now = edits
      const garment = dressed ?? await dressDraft(draft)
      if (now === edits) dressed = garment
      if (garment) drawInto(canvas, garment, turn)
    } finally {
      const next = () => {
        showing = false
        if (again) { again = false; showWorn(true) }
      }
      if (quick) setTimeout(next, Math.min(150, performance.now() - start - pause))
      else next()
    }
  })
}

async function dressDraft(draft: Draft): Promise<Worn | null> {
  const found = catalog && findColor(catalog, draft.base)
  if (!found) return null
  const { garment, color } = found
  const pattern = draft.areas[0]?.pattern
  if (pattern) {
    const shirt = shirtOf(wearer)
    return shirt ? { shirt, prints: [printOf(await finishedSheet(shirt, wearer, draft.areas, color, quick ? QUICK : SIDE), WHOLE)], base: insideOf(shirt, pattern) } : null
  }
  const own = lead(color)
  const guides = usable(color)
  return dress(garment, color, wearer, draft.areas.map((area, i) => ({
    ...area, items: wearer !== own && guides[own] && guides[wearer] ? secondItems(area, guides[own]!.areas[i], guides[wearer]!.areas[i]) ?? area.items : area.items,
  })))
}

function drawInto(canvas: HTMLCanvasElement, { shirt, prints, base }: Worn, way: number): void {
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(canvas.width, canvas.height)
  drawWorn(shirt, prints, base, way, image)
  ctx.putImageData(image, 0, 0)
}

/** Turns the preview to where a print is. */
async function turnTo(index: number): Promise<void> {
  const found = catalog && draft && findColor(catalog, draft.base)
  const area = found && usable(found.color)[wearer]?.areas[index]
  if (!area || area.wide || area.place || !area.at?.length) return
  const shirt = await shapeOf(found.garment, found.color, wearer)
  if (!shirt || !draft) return
  turn = facing(shirt, area.at[0])
  showWorn(true)
}

/** Turns the blank to the place that is open. */
function turnToSpot(): void {
  const found = catalog && draft && findColor(catalog, draft.base)
  const place = found && usable(found.color)[wearer]?.areas[spot]?.place
  const shirt = place && shirtOf(wearer)
  if (shirt) turn = facing(shirt, place)
}

/** Turns what a canvas shows, by dragging or with the arrow keys. */
function wireTurn(canvas: HTMLCanvasElement, way: () => number, to: (way: number) => void): void {
  canvas.onpointerdown = event => {
    if (event.button) return
    canvas.setPointerCapture(event.pointerId)
    const from = way() - event.clientX * 0.01
    canvas.onpointermove = move => to(from + move.clientX * 0.01)
    canvas.onpointerup = canvas.onpointercancel = () => { canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null }
  }
  canvas.onkeydown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    to(way() + (event.key === 'ArrowLeft' ? -0.2 : 0.2))
  }
}

/** After a change to the pattern. */
function patterned(): void {
  const canvas = canvasOf(spot, 0)
  if (canvas) flats.add(canvas)
  showWorn()
  footer()
}

/** A place of the blank as it lies flat, with the pattern on it. */
async function paintPlace(ctx: CanvasRenderingContext2D, side: number, color: GarmentColor, index: number): Promise<void> {
  const own = lead(color)
  const shirt = shirtOf(own)
  const { place, part } = color[own]!.areas[index]
  const pattern = draft?.areas[0].pattern
  if (!shirt || !place || !pattern) return
  const flat = await patternSheet(shirt, pattern, color, own, quick ? QUICK : SIDE)
  const [a, b, c, d, e, f] = place
  ctx.save()
  ctx.setTransform(a * side / SIDE, d * side / SIDE, b * side / SIDE, e * side / SIDE, c * side, f * side)
  ctx.clip(shapeOn(shirt, typeof part === 'number' ? part : shirt.parts.findIndex(item => item.name === part), SIDE))
  ctx.drawImage(flat, 0, 0, SIDE, SIDE)
  ctx.restore()
}

// ---- the turning garments of the list ----

interface Worn { shirt: Shirt; prints: WornPrint[]; base: number[] }
/** Seconds for once around. */
const ROUND = 14
/** Pixels of a card's picture, at most. */
const CARD = 420
const worn = new Map<string, { made: string; garment: Promise<Worn | null>; ready?: Worn | null }>()
/** How far each piece is turned. */
const turns = new Map<string, number>()
const models = new Map<string, Promise<Shirt | null>>()

const colorOf = (text: string) => [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16))

function modelOf(name: string): Promise<Shirt | null> {
  let model = models.get(name)
  if (!model) {
    model = invoke<string | null>('clothes_model', { config: open.folder, name }).then(data => data ? readShirt(JSON.parse(data) as ShirtData) : null)
    model.catch(() => models.delete(name))
    models.set(name, model)
  }
  return model
}

const shapeOf = async (garment: Garment, color: GarmentColor, who: Who): Promise<Shirt | null> => {
  const { model } = color[who] ?? {}
  return shirtOf(who, garment) ?? (model ? await modelOf(model) : null)
}

type Look = Pick<DraftArea, 'mode' | 'size' | 'items' | 'pattern'>

/** A garment on its model with these prints, or null if it has no model. */
async function dress(garment: Garment, color: GarmentColor, who: Who, looks: Look[]): Promise<Worn | null> {
  const shirt = await shapeOf(garment, color, who)
  if (!shirt) return null
  const pattern = looks[0]?.pattern
  const prints: { layer: number; print: WornPrint }[] = []
  for (const [i, area] of color[who]!.areas.entries()) {
    const { mode, size, items } = looks[i] ?? { mode: 'keep', size: 1, items: [] }
    const layer = area.layers[0]
    if (pattern && !i) {
      prints.push({ layer, print: printOf(await patternSheet(shirt, pattern, color, who), WHOLE) })
      continue
    }
    if (mode === 'none' || (mode === 'picture' && !items.length) || (area.place && !items.length)) continue
    const picture = mode === 'keep' ? await guide(area.picture) : null
    if (mode === 'keep' && !picture) continue
    for (const place of area.place ? [area.place] : area.at ?? []) {
      // A larger print has smaller numbers, around the middle of the picture.
      const at = place.map((value, k) => k > 5 ? value : (value - (k % 3 === 2 ? 0.5 : 0)) / (area.wide ? 1 : size) + (k % 3 === 2 ? 0.5 : 0))
      // As large as it is on the page, so that small letters stay clear.
      const side = Math.min(SIDE, Math.max(32, Math.ceil(printSide(shirt, at, 560, 560))))
      const { canvas, ctx } = newCanvas(side)
      if (picture) ctx.drawImage(picture, 0, 0, side, side)
      else await drawItems(ctx, items, side)
      prints.push({ layer, print: printOf(canvas, at) })
    }
  }
  prints.sort((one, two) => one.layer - two.layer)
  return { shirt, prints: prints.map(item => item.print), base: pattern ? insideOf(shirt, pattern) : colorOf(color.rgb) }
}

/** The piece on its model, or null if the flat picture is all there is. */
async function wear3d(piece: Piece): Promise<Worn | null> {
  const found = catalog && findColor(catalog, piece.base)
  if (!found) return null
  // Without its design there is nothing to draw, only the game's own files.
  const design = piece.areas.every(area => area.mode !== 'picture') ? [] : await designOf(piece.id).catch(() => null)
  if (!design || piece.areas.some((area, i) => area.mode === 'picture' && !design[i]?.items.length && !design[i]?.pattern)) return null
  return dress(found.garment, found.color, lead(found.color), piece.areas.map((area, i) => ({ ...area, items: design[i]?.items ?? [], pattern: design[i]?.pattern })))
}

/** Loads the garment of a card, once until the piece changes. */
function wireCard(canvas: HTMLCanvasElement): void {
  const piece = list?.pieces.find(item => item.id === canvas.dataset.thumb)
  if (!piece || !catalog) return
  const made = JSON.stringify([piece.base, piece.areas, piece.thumb?.length])
  let own = worn.get(piece.id)
  if (own?.made !== made) {
    own = { made, garment: wear3d(piece).catch(() => null) }
    worn.set(piece.id, own)
  }
  const mine = own
  void mine.garment.then(garment => {
    mine.ready = garment
    if (!garment || !canvas.isConnected) return
    canvas.tabIndex = 0
    canvas.setAttribute('aria-label', `${piece.name}. Turn it with the arrow keys or by dragging.`)
    wireTurn(canvas, () => turns.get(piece.id) ?? 0, way => { turns.set(piece.id, way); drawCard(canvas, garment) })
    paints.set(canvas, (paints.get(canvas) ?? 0) + 1)
    drawCard(canvas, garment)
    spin()
  })
}

function drawCard(canvas: HTMLCanvasElement, garment: Worn): void {
  const side = Math.min(CARD, Math.round(canvas.clientWidth * devicePixelRatio)) || canvas.width
  if (canvas.width !== side) canvas.width = canvas.height = side
  drawInto(canvas, garment, turns.get(canvas.dataset.thumb!) ?? 0)
}

const still = matchMedia('(prefers-reduced-motion: reduce)')
let spinning = false
/** Turns the garments that are on the screen, as long as this is the window in use. */
function spin(): void {
  if (spinning) return
  spinning = true
  let last = performance.now()
  const step = () => {
    const cards = still.matches || document.hidden || !document.hasFocus() ? []
      : [...document.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]')].filter(canvas => worn.get(canvas.dataset.thumb!)?.ready)
    if (!cards.length) { spinning = false; return }
    const now = performance.now()
    const by = Math.min(0.2, (now - last) / 1000) / ROUND * Math.PI * 2
    last = now
    for (const canvas of cards) {
      const { top, bottom } = canvas.getBoundingClientRect()
      // It holds while someone looks closer.
      if (bottom < 0 || top > innerHeight || canvas.matches(':hover, :focus-visible, :active')) continue
      turns.set(canvas.dataset.thumb!, (turns.get(canvas.dataset.thumb!) ?? 0) + by)
      drawCard(canvas, worn.get(canvas.dataset.thumb!)!.ready!)
    }
    // Drawing takes at most a third of the time.
    setTimeout(() => requestAnimationFrame(step), Math.max(25, (performance.now() - now) * 2))
  }
  requestAnimationFrame(step)
}

// ---- the prints on the page ----

const itemsOf = (area: DraftArea, side: number): Item[] => side ? area.other ?? [] : area.items

function corners(item: Item): [number, number][] {
  const [cos, sin] = [Math.cos(item.turn * Math.PI / 180), Math.sin(item.turn * Math.PI / 180)]
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => {
    const [x, y] = [a * item.w / 2, b * item.w * item.ratio / 2]
    return [item.x + x * cos - y * sin, item.y + x * sin + y * cos]
  })
}

function inItem(item: Item, x: number, y: number): boolean {
  const [cos, sin] = [Math.cos(item.turn * Math.PI / 180), Math.sin(item.turn * Math.PI / 180)]
  const [dx, dy] = [x - item.x, y - item.y]
  return Math.abs(dx * cos + dy * sin) <= item.w / 2 && Math.abs(dy * cos - dx * sin) <= item.w * item.ratio / 2
}

const paints = new WeakMap<HTMLCanvasElement, number>()

async function paint(canvas: HTMLCanvasElement): Promise<void> {
  const turn = (paints.get(canvas) ?? 0) + 1
  paints.set(canvas, turn)
  const side = canvas.width
  const index = canvas.dataset.area === undefined ? -1 : Number(canvas.dataset.area)
  const area = draft?.areas[index]
  const which = Number(canvas.dataset.side)
  const { canvas: next, ctx } = newCanvas(side)
  if (draft?.areas[0]?.pattern && area && catalog) {
    const { color } = findColor(catalog, draft.base)!
    ctx.fillStyle = '#1f5248'
    ctx.fillRect(0, 0, side, side)
    await paintPlace(ctx, side, color, index)
    await drawItems(ctx, area.items, side)
  } else if (canvas.dataset.thumb) {
    // The turning garment draws over it.
    const thumb = list?.pieces.find(piece => piece.id === canvas.dataset.thumb)?.thumb
    const picture = thumb && await decode(thumb)
    if (picture) ctx.drawImage(picture, 0, 0, side, side)
  } else {
    ctx.fillStyle = canvas.dataset.rgb ?? '#000000'
    ctx.fillRect(0, 0, side, side)
    const picture = area?.mode === 'none' ? null : await guide(canvas.dataset.guide!)
    ctx.globalAlpha = area?.mode === 'picture' ? 0.28 : 1
    if (picture) ctx.drawImage(picture, 0, 0, side, side)
    ctx.globalAlpha = 1
    if (area?.mode === 'picture') await drawItems(ctx, itemsOf(area, which), side)
  }
  if (paints.get(canvas) !== turn) return
  const chosen = area && selected?.area === index && selected.side === which && itemsOf(area, which)[selected.index]
  if (chosen) {
    const points = corners(chosen)
    ctx.beginPath()
    points.forEach(([x, y], i) => i ? ctx.lineTo(x * side, y * side) : ctx.moveTo(x * side, y * side))
    ctx.closePath()
    for (const [color, width] of [['#000000', 4], ['#ffffff', 2]] as const) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.stroke()
    }
    for (const [x, y] of points) {
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = '#000000'
      ctx.beginPath()
      ctx.arc(x * side, y * side, 8, 0, 7)
      ctx.fill()
      ctx.stroke()
    }
  }
  canvas.getContext('2d')!.drawImage(next, 0, 0)
}

const canvasOf = (area: number, side: number) => document.querySelector<HTMLCanvasElement>(`canvas[data-area="${area}"][data-side="${side}"]`)

/** After a change to a print: the picture, its buttons if they are others, and what is still missing. */
function changed(area: number, side: number, tools = true): void {
  const canvas = canvasOf(area, side)
  if (canvas) flats.add(canvas)
  showWorn()
  const host = tools && document.querySelector<HTMLElement>(`[data-tools="${area}-${side}"]`)
  if (host && draft) {
    host.innerHTML = renderTools(itemsOf(draft.areas[area], side), ` data-area="${area}" data-side="${side}"`,
      selected?.area === area && selected.side === side ? selected.index : -1)
  }
  footer()
}

function footer(): void {
  for (const copy of document.querySelectorAll<HTMLButtonElement>('[data-do="copy"]')) {
    const area = draft?.areas[Number(copy.dataset.area)]
    const side = Number(copy.dataset.side)
    if (area) copy.hidden = !itemsOf(area, 1 - side).length || !!itemsOf(area, side).length
  }
  const save = byId<HTMLButtonElement>('clothes-save')
  const text = byId('clothes-missing')
  if (!save || !text || !draft || !catalog) return
  const wrong = missing(catalog, draft)
  if (!desk.busy()) text.textContent = wrong
  save.disabled = !!wrong || desk.busy()
}

function choose(next: Page['selected']): void {
  const before = selected
  selected = next
  if (before && (before.area !== next?.area || before.side !== next.side)) changed(before.area, before.side)
  if (next) changed(next.area, next.side)
  if (next && next.area !== before?.area) void turnTo(next.area)
}

function add(area: number, side: number, item: Item): void {
  const items = draft && itemsOf(draft.areas[area], side)
  if (!items) return
  items.push(item)
  choose({ area, side, index: items.length - 1 })
}

/** The middle and width of the game's print, where the user's goes first. */
function start(area: number, side: number, ratio: number): Pick<Item, 'x' | 'y' | 'w' | 'ratio' | 'turn'> {
  const color = findColor(catalog!, draft!.base)!.color
  const own = lead(color)
  const guide = usable(color)[side ? own === 'm' ? 'f' : 'm' : own]!.areas[area]
  const [left, top, right, bottom] = guide.wide ? [0.05, 0.4, 0.35, 0.7] : guide.box
  const w = Math.max(0.08, Math.min(right - left, (bottom - top) / ratio))
  return { x: (left + right) / 2, y: (top + bottom) / 2, w, ratio, turn: 0 }
}

async function addPicture(file: Blob, area: number, side: number): Promise<void> {
  const picture = await createImageBitmap(file).catch(() => null)
  if (!picture) throw new Error('This picture could not be read. Use a PNG, JPG or WebP file.')
  const scale = Math.min(1, SIDE / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  const pattern = draft?.areas[area]?.pattern
  if (pattern) {
    pattern.src = small(canvas)
    desk.redraw()
    return
  }
  add(area, side, { kind: 'picture', src: small(canvas), ...start(area, side, canvas.height / canvas.width) })
}

/** The flat garment as a picture, to paint in another program. */
async function saveTemplate(): Promise<void> {
  const found = catalog && draft && findColor(catalog, draft.base)
  const pattern = draft?.areas[0].pattern
  const shirt = shirtOf(wearer)
  if (!found || !pattern || !shirt) return
  const canvas = drawTemplate(shirt, await patternSheet(shirt, pattern, found.color, wearer), placesOf(shirt, found.color, wearer), newCanvas)
  const both = shownOn(found.garment, found.color).length > 1
  let to = await files.save({ defaultPath: `${found.garment.name}${both ? wearer === 'm' ? ' - Men' : ' - Women' : ''}.png`, filters: [{ name: 'Picture', extensions: ['png'] }] })
  if (!to) return
  if (!to.toLowerCase().endsWith('.png')) to += '.png'
  await invoke('clothes_template', { to, picture: canvas.toDataURL('image/png').split(',')[1] })
  say(`The template is in ${to}. Paint it, save it as a picture of the same size, and load it here.`)
}

/** A painted template takes the place of the pattern. */
async function loadPainted(file: File): Promise<void> {
  const found = catalog && draft && findColor(catalog, draft.base)
  const pattern = draft?.areas[0].pattern
  if (!found || !pattern) return
  const on = shownOn(found.garment, found.color)
  const named = wearerOf(file.name)
  const who = named && on.includes(named) ? named : wearer
  const shirt = shirtOf(who)
  if (!shirt) return
  const picture = await createImageBitmap(file).catch(() => null)
  if (!picture) throw new Error('This picture could not be read. Use a PNG, JPG or WebP file.')
  if (Math.abs(picture.width / picture.height - 1) > 0.01) throw new Error('A painted template is square. Save it as large as the template was, with nothing cut off.')
  const { canvas, ctx } = newCanvas(SIDE)
  ctx.drawImage(picture, 0, 0, SIDE, SIDE)
  const color = mainColor(paintOf(shirt, picture, SIDE / 4, newCanvas).getContext('2d')!.getImageData(0, 0, SIDE / 4, SIDE / 4).data)
  picture.close()
  if (!color) throw new Error('There is nothing on the cloth in this picture. Paint inside the lines of the template.')
  // The lining gets the color of most of the cloth, unless the user or the other one's template chose it.
  const { sheets } = pattern
  const follows = sheets?.m || sheets?.f ? !!sheets[who]?.color && sheets[who].color === pattern.bands[0].color : true
  if (follows) pattern.bands[0].color = color
  pattern.sheets = { ...sheets, [who]: { src: small(canvas), ...follows ? { color } : {} } }
  pattern.kind = 'sheet'
  wearer = who
  desk.redraw()
  hush()
}

/** Photos are large as PNG. */
function small(canvas: HTMLCanvasElement): string {
  const data = canvas.toDataURL('image/png')
  return data.length < 1.5e6 ? data : canvas.toDataURL('image/webp', 0.95)
}

/** Takes out what is connected to the edge and has its color. */
async function cut(item: Item): Promise<void> {
  if (item.whole) {
    item.src = item.whole
    delete item.whole
    return
  }
  const picture = await decode(item.src!)
  if (!picture) return
  const canvas = document.createElement('canvas')
  const [width, height] = [canvas.width = picture.width, canvas.height = picture.height]
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(picture, 0, 0)
  const image = ctx.getImageData(0, 0, width, height)
  const px = image.data
  const edge: number[] = []
  for (let x = 0; x < width; x++) edge.push(x, x + (height - 1) * width)
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1)
  const solid = edge.filter(i => px[i * 4 + 3] > 200)
  if (solid.length < edge.length / 4) throw new Error('This picture has no background to remove.')
  const middle = [0, 1, 2].map(part => solid.map(i => px[i * 4 + part]).sort((a, b) => a - b)[solid.length >> 1])
  const away = (i: number) => Math.abs(px[i * 4] - middle[0]) + Math.abs(px[i * 4 + 1] - middle[1]) + Math.abs(px[i * 4 + 2] - middle[2])
  const seen = new Uint8Array(width * height)
  const next = edge.filter(i => away(i) < 60 && !seen[i] && (seen[i] = 1))
  while (next.length) {
    const i = next.pop()!
    px[i * 4 + 3] = 0
    const x = i % width
    for (const near of [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width]) {
      if (near < 0 || near >= seen.length || seen[near]) continue
      seen[near] = 1
      const far = away(near)
      if (far < 60) next.push(near)
      // The soft edge is a mix with the background.
      else if (far < 180) px[near * 4 + 3] = Math.round(px[near * 4 + 3] * (far - 60) / 120)
    }
  }
  ctx.putImageData(image, 0, 0)
  item.whole = item.src
  item.src = small(canvas)
}

function wireCanvas(canvas: HTMLCanvasElement): void {
  const area = Number(canvas.dataset.area)
  const side = Number(canvas.dataset.side)
  const items = () => draft?.areas[area]?.mode === 'picture' && !desk.busy() ? itemsOf(draft.areas[area], side) : []
  const at = (event: PointerEvent): [number, number] => {
    const box = canvas.getBoundingClientRect()
    return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height]
  }
  canvas.onpointerdown = event => {
    const all = items()
    if (event.button || !all.length) return
    const [x, y] = at(event)
    const now = selected?.area === area && selected.side === side ? all[selected.index] : undefined
    const sized = now && corners(now).some(([a, b]) => Math.hypot(a - x, b - y) < 0.035)
    const index = sized ? selected!.index : now && inItem(now, x, y) ? selected!.index : all.reduce((top, item, i) => inItem(item, x, y) ? i : top, -1)
    choose(index < 0 ? undefined : { area, side, index })
    const item = all[index]
    if (!item) return
    canvas.setPointerCapture(event.pointerId)
    const from = { ...item }
    const reach = Math.hypot(x - item.x, y - item.y)
    canvas.onpointermove = move => {
      const [a, b] = at(move)
      if (sized) item.w = Math.min(2, Math.max(0.03, from.w * Math.hypot(a - item.x, b - item.y) / Math.max(reach, 0.01)))
      else {
        item.x = Math.min(1, Math.max(0, from.x + a - x))
        item.y = Math.min(1, Math.max(0, from.y + b - y))
        // It holds a little in the middle of the square.
        if (Math.abs(item.x - 0.5) < 0.012) item.x = 0.5
      }
      flats.add(canvas)
      showWorn()
    }
    canvas.onpointerup = canvas.onpointercancel = () => {
      canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null
      changed(area, side)
    }
  }
  canvas.onkeydown = event => {
    const item = selected?.area === area && selected.side === side ? items()[selected.index] : undefined
    const step = event.shiftKey ? 0.05 : 0.005
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key]
    if (!item || (!way && event.key !== 'Delete')) return
    event.preventDefault()
    if (way) {
      item.x = Math.min(1, Math.max(0, item.x + way[0] * step))
      item.y = Math.min(1, Math.max(0, item.y + way[1] * step))
      changed(area, side, false)
    } else {
      items().splice(selected!.index, 1)
      choose(undefined)
      changed(area, side)
    }
  }
}

/** Fields of the page. `done` is the end of an edit. */
function edit(input: HTMLInputElement | HTMLSelectElement, done: boolean): void {
  const { clothes: key, area, side, index } = input.dataset
  if (!key || !catalog) return
  const { value } = input
  moving(input, done)
  if (key === 'type' || key === 'query') {
    if (filter[key] === value) return
    filter = { ...filter, [key]: value }
    shown = BATCH
    drawGarments()
    return
  }
  if (!draft) return
  const pattern = draft.areas[0]?.pattern
  if (pattern && editPattern(pattern, input, key, done)) return
  const part = area === undefined ? undefined : draft.areas[Number(area)]
  const item = part && index !== undefined ? itemsOf(part, Number(side))[Number(index)] : undefined
  const show = (text: string) => { if (input.nextElementSibling instanceof HTMLOutputElement) input.nextElementSibling.textContent = text }
  switch (key) {
    case 'name': draft.name = value; break
    case 'price': draft.price = Number(value); break
    case 'section':
      if (!done) return
      draft.section = value
      desk.redraw()
      return
    case 'where': {
      const section = catalog.sections.find(one => one.id === draft!.section)
      draft.stores = value === 'all' ? null : storesWith(catalog, section, draft.base).slice(0, 1).map(storeId)
      desk.redraw()
      return
    }
    case 'store':
      draft.stores = draft.stores?.filter(id => id !== value) ?? []
      if ((input as HTMLInputElement).checked) draft.stores.push(value)
      break
    case 'split':
      if (!part || !done) return
      part.other = (input as HTMLInputElement).checked ? structuredClone(secondOf(Number(area)) ?? part.items) : null
      if (selected?.area === Number(area)) selected = undefined
      desk.redraw()
      return
    case 'size':
      if (part) part.size = Number(value) / 100
      showWorn()
      show(`${value}%`)
      break
    default:
      if (!item) return
      if (key === 'w') { item.w = Number(value) / 100; show(`${value}%`) }
      else if (key === 'turn') { item.turn = Number(value); show(`${value}°`) }
      else {
        const before = measure(item)
        if (key === 'text') item.text = value
        else if (key === 'font') item.font = value
        else if (key === 'color') item.color = value
        else if (key === 'outline') item.outline = value
        // The letters keep their size, as long as all of them fit.
        const width = measure(item)
        item.w = Math.min(Math.max(1, item.w), item.w * width / before)
        item.ratio = 240 / width
        const size = input.closest('.tools')?.querySelector<HTMLInputElement>('[data-clothes="w"]')
        if (size) {
          size.value = String(Math.round(item.w * 100))
          size.nextElementSibling!.textContent = `${size.value}%`
        }
      }
      // The buttons only change with a new outline. Replacing them would close the color window.
      changed(Number(area), Number(side), key === 'outline' && done)
      return
  }
  footer()
}

/** Fields of the pattern. */
function editPattern(pattern: Pattern, input: HTMLInputElement | HTMLSelectElement, key: string, done: boolean): boolean {
  const { value } = input
  const band = pattern.bands[Number(input.dataset.band)]
  const [group, part] = key.split('-') as [string, 'collar' | 'cuffs' | 'sleeves' | 'seam']
  if (key === 'kind') {
    if (!done) return true
    pattern.kind = value as PatternKind
    desk.redraw()
  } else if (group === 'own') {
    if (!done) return true
    pattern[part] = (input as HTMLInputElement).checked ? pattern.bands[0].color : ''
    desk.redraw()
  } else if (group === 'part') pattern[part] = value
  else if (key === 'band-color' && band) band.color = value
  else if (key === 'band-width' && band) band.width = Number(value)
  else if (key === 'shift') pattern.shift = Number(value)
  else if (key === 'tile-size') pattern.size = Number(value)
  else return false
  if (input.nextElementSibling instanceof HTMLOutputElement) input.nextElementSibling.textContent = `${value} cm`
  patterned()
  return true
}

function secondOf(index: number): Item[] | null {
  const color = findColor(catalog!, draft!.base)!.color
  const own = lead(color)
  const items = usable(color)
  const other = items[own === 'm' ? 'f' : 'm']
  return other ? secondItems(draft!.areas[index], items[own]!.areas[index], other.areas[index]) : null
}

function drawGarments(): void {
  const host = byId('clothes-garments')
  if (!host || !catalog) return
  host.innerHTML = renderGarments(catalog, filter, shown)
  paintAll(host)
}

function paintAll(host: HTMLElement): void {
  for (const canvas of host.querySelectorAll<HTMLCanvasElement>('canvas[data-guide], canvas[data-thumb]')) void paint(canvas)
}

export function mount(): void {
  const page = byId('page')
  if (!page) return
  page.oninput = event => edit(event.target as HTMLInputElement, false)
  page.onchange = event => {
    const input = event.target as HTMLInputElement
    if (input.id !== 'clothes-file') return edit(input, true)
    const file = input.files?.[0]
    input.value = ''
    if (file && draft && !desk.busy()) void (target.painted ? loadPainted(file) : addPicture(file, target.area, target.side)).catch(error => fail(error))
  }
  page.querySelectorAll<HTMLCanvasElement>('canvas[data-area]').forEach(wireCanvas)
  const worn = byId<HTMLCanvasElement>('clothes-worn')
  if (worn) {
    wireTurn(worn, () => turn, way => { turn = way; showWorn(true) })
    showWorn()
  }
  paintAll(page)
  page.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach(wireCard)
  spin()
}

// ---- pieces ----

function wear(garment: Garment, color: GarmentColor): void {
  if (!draft || !catalog) return
  const before = findColor(catalog, draft.base)
  const items = usable(color)
  const own = items[lead(color)]!
  const areas = newAreas(color)
  if (before) {
    const old = usable(before.color)[lead(before.color)]!
    if (before.garment === garment && old.areas.length === areas.length) {
      draft.areas = draft.areas.map((area, i) => ({ ...area, kept: undefined, other: hasBoth(color) ? area.other ?? areas[i].other : null }))
      const { pattern } = draft.areas[0]
      if (pattern?.kind === 'plain' && pattern.bands[0].color === before.color.rgb) pattern.bands[0].color = color.rgb
    } else if (before.garment.shape && garment.shape) {
      // From one blank to another the pattern stays, and each picture whose place is on both.
      const { pattern } = draft.areas[0]
      if (pattern && !(pattern.kind === 'plain' && pattern.bands[0].color === before.color.rgb)) areas[0].pattern = pattern
      if (pattern?.kind === 'sheet') {
        areas[0].pattern = { ...pattern, kind: 'plain', sheets: undefined }
        if (pattern.sheets) say(`Your painted template only fits the ${before.garment.name}, so this one starts in its color.`)
      }
      areas.forEach((area, i) => { if (i) area.items = draft!.areas[old.areas.findIndex(place => place.name === own.areas[i].name)]?.items ?? [] })
      draft.areas = areas
    } else {
      // On a blank the front is the second one.
      const [from, to] = [before.garment.shape ? 1 : 0, garment.shape ? 1 : 0]
      areas[to].items = draft.areas[from]?.items.map(item => moveItem(item, old.areas[from].box, own.areas[to].box)) ?? []
      draft.areas = areas
    }
  } else draft.areas = areas
  draft.base = { m: items.m?.item ?? null, f: items.f?.item ?? null }
  if (!before || before.garment !== garment) startView(garment, color)
  else if (!shownOn(garment, color).includes(wearer)) wearer = shownOn(garment, color)[0] ?? lead(color)
  if (!before || before.garment !== garment) {
    const sections = sectionsFor(catalog, draft.base)
    draft.section = (sections.find(section => section.id === own.section) ?? sections[0])?.id ?? ''
    draft.stores = null
  }
  selected = undefined
  choosing = false
  desk.redraw()
}

/** Who wears it first, and from where the print is seen. */
function startView(garment: Garment, color: GarmentColor): void {
  const on = shownOn(garment, color)
  ;[spot, turn, wearer] = [1, 0, on.includes(lead(color)) ? lead(color) : on[0] ?? lead(color)]
  turnToSpot()
  void turnTo(0)
}

type Design = Pick<DraftArea, 'mode' | 'size' | 'items' | 'other' | 'pattern'>[]
const designOf = async (id: string): Promise<Design> => JSON.parse(await invoke<string>('clothes_design', { config: open.folder, id })).areas

async function openPiece(id: string): Promise<void> {
  const piece = list?.pieces.find(item => item.id === id)
  if (!piece || !catalog) return
  if (draft && draft.id !== id && !await discard()) return
  // Without a design its pictures are still there, only not to change.
  const areas = await designOf(id).catch(() => [])
  draft = {
    ...structuredClone(piece),
    areas: piece.areas.map((area, i) => {
      const next: DraftArea = { mode: areas[0]?.pattern ? 'picture' : area.mode, size: area.size, items: areas[i]?.items ?? [], other: areas[i]?.other ?? null }
      if (areas[i]?.pattern) next.pattern = areas[i].pattern
      if (area.mode !== 'picture' || area.m || area.f) next.kept = { m: area.m, f: area.f, design: design(next) }
      return next
    }),
  }
  selected = undefined
  const found = findColor(catalog, draft.base)
  if (found) startView(found.garment, found.color)
  choosing = !found
  editing = true
  desk.redraw()
  byId('bench')?.scrollTo(0, 0)
}

async function discard(): Promise<boolean> {
  if (draft && !await ask('Discard your draft?', [`${draft.name || 'The new piece'} ${draft.id ? 'stays as it was saved.' : 'is not saved yet.'}`], 'Discard')) return false
  draft = undefined
  editing = false
  return true
}

async function save(): Promise<void> {
  if (!draft || !catalog || missing(catalog, draft) || desk.busy()) return
  const work = draft
  clearTimeout(rest)
  quick = false
  const all = catalog
  const { color } = findColor(all, work.base)!
  const own = lead(color)
  const other: Who = own === 'm' ? 'f' : 'm'
  const guides = usable(color)
  const old = !!work.id
  await desk.run(async () => {
    hush()
    const areas: PieceArea[] = []
    let shop: HTMLCanvasElement | undefined
    const same = work.areas.every(unchanged)
    for (const [i, area] of work.areas.entries()) {
      const guide = guides[own]!.areas[i]
      const size = guide.wide ? 1 : area.size
      if (area.pattern && !unchanged(area)) {
        const print = async (who: Who) => (await patternSheet(shirtOf(who)!, area.pattern!, color, who)).toDataURL('image/png')
        areas.push({ mode: 'picture', size, [own]: await print(own), [other]: guides[other] ? await print(other) : null })
        continue
      }
      if (guide.place && !area.items.length) {
        areas.push({ mode: 'keep', size: 1 })
        continue
      }
      if (area.mode === 'picture' && area.items.length) shop ??= await sheet(area.items, guide.wide)
      if (unchanged(area)) areas.push({ mode: area.mode, size, m: area.kept!.m, f: area.kept!.f })
      else if (area.mode !== 'picture') areas.push({ mode: area.mode, size: 1 })
      else {
        const theirs = guides[other] && secondItems(area, guide, guides[other]!.areas[i])
        areas.push({
          mode: 'picture', size,
          [own]: (await sheet(area.items, guide.wide)).toDataURL('image/png'),
          [other]: theirs ? (await sheet(theirs, guide.wide)).toDataURL('image/png') : null,
        })
      }
    }
    const { canvas: card, ctx } = newCanvas(240)
    const { pattern } = work.areas[0]
    let tile: HTMLCanvasElement
    if (pattern) {
      const shirt = shirtOf(own)!
      const worn = await finishedSheet(shirt, own, work.areas, color)
      // The shop shows a square of the cloth: the chest, or the middle of the first place for pictures.
      const front = shirt.parts.find(part => part.name === 'front')
      const cloth = newCanvas(SIDE)
      if (front) {
        const [left, top, right, bottom] = front.box
        const wide = (right - left) * 0.86
        cloth.ctx.drawImage(worn, ((left + right - wide) / 2) * SIDE, (top + (bottom - top) * 0.13) * SIDE, wide * SIDE, wide * SIDE, 0, 0, SIDE, SIDE)
      } else {
        const [a, b, c, d, e, f] = guides[own]!.areas[1].place!.map((value, k) => (value - (k % 3 === 2 ? 0.5 : 0)) / 0.7 + (k % 3 === 2 ? 0.5 : 0))
        cloth.ctx.fillStyle = insideColor(shirt, pattern)
        cloth.ctx.fillRect(0, 0, SIDE, SIDE)
        cloth.ctx.setTransform(a, d, b, e, c * SIDE, f * SIDE)
        cloth.ctx.drawImage(worn, 0, 0)
      }
      tile = cloth.canvas
      ctx.drawImage(wornPicture(shirt, worn, pattern, 480, 0), 0, 0, 240, 240)
    } else {
      tile = shopPicture(shop ?? newCanvas(SIDE).canvas)
      ctx.fillStyle = color.rgb
      ctx.fillRect(0, 0, 240, 240)
      ctx.drawImage(tile, 20, 20, 200, 200)
    }
    const last = list?.pieces.find(item => item.id === work.id)
    const keep = same && last && last.base.m === (work.base.m ?? null) && last.base.f === (work.base.f ?? null)
    const piece: Piece = {
      id: work.id, name: work.name.trim(), price: work.price, base: work.base, section: work.section, stores: work.stores, areas,
      tile: keep ? last.tile : tile.toDataURL('image/png'), tintedTile: keep ? last.tintedTile : false,
      thumb: keep && last.thumb ? last.thumb : card.toDataURL('image/webp', 0.85),
    }
    const picture = JSON.stringify({ version: 1, areas: work.areas.map(({ mode, size, items, other, pattern }) => ({ mode, size, items, other, pattern })) })
    const saved = await invoke<Piece>('clothes_save', { config: open.folder, piece, design: picture })
    draft = undefined
    editing = false
    bitmaps.clear()
    const section = all.sections.find(item => item.id === saved.section)?.name ?? ''
    say(`${saved.name} is ${old ? 'changed' : 'ready'}. ${list?.shelf ? 'Export it to use it in a game.' : `The next time you play, it is under ${section} at ${storeText(all, saved)}.`}`)
  }, `${old ? 'Changing' : 'Making'} ${work.name.trim()}. This can take a minute.`)
}

async function remove(id: string): Promise<void> {
  const piece = list?.pieces.find(item => item.id === id)
  if (!piece || !await ask(`Remove ${piece.name}?`, list?.shelf ? ['Its design is deleted.']
    : ['It is gone from the shops and the wardrobe the next time you play. Its design is deleted.', 'If someone wears it in your save, let them put on something else and save first.'], 'Remove')) return
  await desk.run(async () => {
    await invoke('clothes_remove', { config: open.folder, id })
    if (draft?.id === id) draft = undefined
    say(`${piece.name} is removed.`)
  }, `Removing ${piece.name}. This can take a minute.`)
}

// ---- pieces as files ----

const FILES = [{ name: 'Custom clothing', extensions: ['clothing', 'asi'] }]

async function askExport(pieces: Piece[], chosen: string[]): Promise<{ ids: string[]; pack: boolean } | null> {
  const ticked = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('[name=piece]:checked')].map(box => box.value)
  const { answer, host } = await put(renderExport(pieces, chosen), dialog => {
    const boxes = [...dialog.querySelectorAll<HTMLInputElement>('[name=piece]')]
    const all = dialog.querySelector<HTMLInputElement>('[name=all]')
    const go = dialog.querySelector<HTMLButtonElement>('[value=export]')!
    pieces.forEach(async ({ thumb }, i) => {
      const canvas = boxes[i].parentElement!.querySelector('canvas')
      const picture = canvas && thumb && await decode(thumb)
      if (picture) canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
    })
    const count = () => {
      const { length } = ticked(dialog)
      if (all) [all.checked, all.indeterminate] = [length === boxes.length, length > 0 && length < boxes.length]
      go.disabled = !length
      go.textContent = length > 1 ? `Export ${length} pieces` : 'Export'
    }
    dialog.onchange = ({ target: box }) => {
      if (all && box === all) for (const one of boxes) one.checked = all.checked
      count()
    }
    count()
  })
  const ids = ticked(host)
  return answer && ids.length ? { ids, pack: !!host.querySelector('[value=asi]:checked') } : null
}

async function bringOut(chosen: string[]): Promise<void> {
  const here = list?.pieces ?? []
  if (!chosen.length || !here.length) return
  const wish = await askExport(here, chosen)
  if (!wish) return
  const { ids, pack } = wish
  const pieces = here.filter(piece => ids.includes(piece.id))
  const one = pieces.length === 1
  const name = one ? pieces[0].name.replace(/[\\/:*?"<>|]+/g, ' ').trim() : 'My clothes'
  const end = pack ? 'asi' : 'clothing'
  // VISE starts plugins by name, and this one has to come before its vise-textures.asi.
  let to = await files.save({ defaultPath: `${pack ? 'Clothes - ' : ''}${name}.${end}`, filters: [{ name: pack ? 'Clothes for the game' : 'Custom clothing', extensions: [end] }] })
  if (!to) return
  if (!to.toLowerCase().endsWith(`.${end}`)) to += `.${end}`
  const what = one ? `${pieces[0].name} is` : `${pieces.length} pieces are`
  if (!pack) {
    await invoke('clothes_export', { config: open.folder, ids, to })
    say(`${what} in ${to}`)
    return
  }
  await desk.run(async () => {
    hush()
    await invoke('clothes_export', { config: open.folder, ids, to })
    say(`${what} in ${to}. Put this file in the plugins folder a game runs with.${list?.shelf ? '' : ` The target you have open does not need it: ${one ? 'the piece is' : 'the pieces are'} there already.`}`)
  }, `Making ${to.split(/[\\/]/).pop()}. This can take a minute.`)
}

/** What to do with pieces that are here already. Empty: nothing. */
async function askSame(names: string[]): Promise<string> {
  const one = names.length === 1
  const { answer } = await put(`<h2 id="question">${one ? 'This piece is here already' : `${names.length} pieces are here already`}</h2><p>${safe(names.join(', '))}</p>
    <p>${one ? 'Replacing it keeps what' : 'Replacing them keeps what'} you bought in your save. As ${one ? 'a new piece, it is' : 'new pieces, they are'} sold beside the ${one ? 'one' : 'ones'} you have.</p>
    <footer><button value="">Cancel</button><button value="both">Keep both</button><button value="replace" class="go" autofocus>Replace</button></footer>`)
  return answer
}

async function bringIn(): Promise<void> {
  const from = await files.open({ multiple: true, filters: FILES })
  if (!from?.length) return
  const found = await invoke<{ id: string; name: string; here: boolean }[]>('clothes_look', { config: open.folder, from })
  const same = found.filter(piece => piece.here)
  const how = same.length ? await askSame(same.map(piece => piece.name)) : 'both'
  if (!how) return
  if (how === 'replace' && same.some(piece => piece.id === draft?.id) && !await discard()) return
  const what = found.length === 1 ? found[0].name : `${found.length} pieces`
  await desk.run(async () => {
    hush()
    const came = await invoke<Piece[]>('clothes_import', { config: open.folder, from, replace: how === 'replace' })
    say(came.length === 1 ? `${came[0].name} is here.` : `${came.length} pieces are here.`)
  }, `Importing ${what}. This can take a minute.`)
}

/** What the buttons do, by the name in their `data-do`. */
export async function act(name: string, from?: HTMLElement): Promise<void> {
  const { id = '', area: areaText, side: sideText, index: indexText } = from?.dataset ?? {}
  const area = Number(areaText ?? 0)
  const side = Number(sideText ?? 0)
  const index = Number(indexText ?? -1)
  if (name === 'reload') return refresh()
  if (desk.busy()) return
  if (name === 'export') return bringOut([id])
  if (name === 'export-all') return bringOut(list?.pieces.map(piece => piece.id) ?? [])
  if (!catalog) return
  const part = draft?.areas[area]
  const items = part ? itemsOf(part, side) : []
  const item = items[index]
  switch (name) {
    case 'new':
      draft ??= { id: '', name: '', price: 45, base: {}, section: '', stores: null, areas: [] }
      choosing = !findColor(catalog, draft.base)
      editing = true
      desk.redraw()
      byId('bench')?.scrollTo(0, 0)
      break
    case 'edit':
      await openPiece(id)
      break
    case 'import':
      await bringIn()
      break
    case 'remove':
      await remove(id)
      break
    case 'back':
      editing = false
      desk.redraw()
      break
    case 'discard':
      if (await discard()) desk.redraw()
      break
    case 'save':
      await save()
      break
    case 'choose':
    case 'chosen':
      choosing = name === 'choose'
      desk.redraw()
      break
    case 'more':
      shown += BATCH
      drawGarments()
      break
    case 'garment': {
      const garment = catalog.garments[Number(id)]
      if (garment) wear(garment, garment.colors[0])
      byId('bench')?.scrollTo(0, 0)
      break
    }
    case 'color': {
      const garment = draft && findColor(catalog, draft.base)?.garment
      const color = garment?.colors[Number(id)]
      if (garment && color) wear(garment, color)
      break
    }
    case 'mode':
      if (!part) break
      part.mode = id as Mode
      selected = undefined
      desk.redraw()
      break
    case 'spot':
      spot = Number(id)
      selected = undefined
      turnToSpot()
      desk.redraw()
      break
    case 'wearer':
      wearer = id as Who
      desk.redraw()
      break
    case 'turn':
      turn = Number(id) * Math.PI / 180
      showWorn(true)
      break
    case 'template':
      await saveTemplate()
      break
    case 'painted':
      target = { area: 0, side: 0, painted: true }
      byId<HTMLInputElement>('clothes-file')?.click()
      break
    case 'tile':
      target = { area: 0, side: 0 }
      byId<HTMLInputElement>('clothes-file')?.click()
      break
    case 'band-add':
    case 'band-drop': {
      const bands = draft?.areas[0]?.pattern?.bands
      if (!bands) break
      if (name === 'band-drop') bands.splice(Number(from?.dataset.band), 1)
      else bands.push({ color: bands.at(-2)?.color ?? '#ffffff', width: bands.at(-1)!.width })
      desk.redraw()
      break
    }
    case 'picture':
      target = { area, side }
      byId<HTMLInputElement>('clothes-file')?.click()
      break
    case 'words': {
      const text: Item = { kind: 'text', text: 'Text', font: fonts[0], color: '#ffffff', outline: '', x: 0, y: 0, w: 0, ratio: 1, turn: 0 }
      const place = start(area, side, 240 / measure(text))
      add(area, side, { ...text, ...place, w: place.w / 2 })
      document.querySelector<HTMLInputElement>(`[data-tools="${area}-${side}"] [data-clothes="text"]`)?.select()
      break
    }
    case 'copy':
      if (!part) break
      if (side) part.other = structuredClone(part.items)
      else part.items = structuredClone(part.other ?? [])
      desk.redraw()
      break
    case 'center':
      if (item) item.x = 0.5
      if (item) item.y = 0.5
      changed(area, side)
      break
    case 'front':
      if (!item) break
      items.push(...items.splice(index, 1))
      choose({ area, side, index: items.length - 1 })
      break
    case 'cut':
      if (item) await cut(item)
      changed(area, side)
      break
    case 'no-outline':
      if (item) item.outline = ''
      changed(area, side)
      break
    case 'drop':
      items.splice(index, 1)
      choose(undefined)
      changed(area, side)
      break
  }
}
