// What the page does: the pieces of the open folder, the draft someone works on, and the pictures drawn for both.
import { invoke } from '@tauri-apps/api/core'
import * as files from '@tauri-apps/plugin-dialog'
import {
  design, draftOf, findColor, hasBoth, isNew, lead, missing, moveItem, newAreas, second, secondItems, sectionsFor, shows, shownOn, storesWith, storeId, storeText, unchanged, usable, wearerOfOther, withFabrics,
  type Catalog, type ClothesList, type Draft, type DraftArea, type Garment, type GarmentColor, type Mod, type Mode, type Other, type Piece, type PieceArea, type Step, type Who,
} from './clothes.ts'
import { drawOnCard, dropPrints } from './card.ts'
import type { Entry } from './float.ts'
import { ask, byId, fail, hush, safe, put, say, work as open } from './kit.ts'
import { drawItems as drawLayers, loose, tidy, type Item } from './layers.ts'
import { fieldsOf } from './layout.ts'
import { drawFills, drawSheet, drawWorn, facing, insideColor, printSide, QUICK, readShirt, shapeOn, tidyPattern, toSheet, WHOLE, type PartFill, type Pattern, type PatternKind, type Shirt, type ShirtData, type WornPrint } from './shirt.ts'
import * as studio from './studio.ts'
import type { Print } from './studio-view.ts'
import { drawPainted, drawTemplate, mainColor, paintOf, refit, wearerOf, type TemplatePlace } from './template.ts'
import { fits, otherId, renderChosen, renderExport, renderGarments, renderMissing, renderPage, renderSlots, type Page } from './view.ts'

/** What the window has for the page. */
export interface Window {
  /** Something runs, and nothing may be changed. */
  busy(): boolean
  /** Runs this alone, and shows the text meanwhile. */
  run(what: () => Promise<unknown>, text: string): Promise<void>
  /** What it does now, below that text. */
  step(text: string): void
  redraw(): void
}

const BATCH = 24
/** The game's prints are this large, too. */
const SIDE = 1024
/** Clear edge of a decal. The game repeats its last pixels outside of it. */
const EDGE = 4
let desk: Window
let list: ClothesList | undefined
let library: ClothesList | undefined
let others: { mods: Mod[]; problem: string } | undefined
let othersShown = BATCH
let view: 'clothes' | 'library' = 'clothes'
/** The pieces that are selected on the page, by their id. */
const chosen = new Set<string>()
let step: Step = 'design'
let catalog: Catalog | undefined
let stock: Catalog | undefined
let problem = ''
let request = 0
let received = ''
let paused = false
let draft: Draft | undefined
let editing = false
let choosing = false
let filter = { type: 'T-shirts', query: '' }
let shown = BATCH
/** Where the file dialog's picture goes. */
let target: 'print' | 'tile' | 'painted' = 'print'
/** The print that is open, and which one of the two if both have their own. */
let spot = 1
let side = 0
let wearer: Who = 'm'
/** How far the garment in the preview is turned. */
let turn = 0

/** The pieces that are on the page, and the folder they are in. */
const shownList = () => view === 'library' ? library : list
const folderOf = (inLibrary = view === 'library') => ({ ...open.folder, library: inLibrary })

export function connect(window: Window): void {
  desk = window
  for (const name of ['focus', 'visibilitychange']) addEventListener(name, spin, true)
  studio.connect({
    busy: () => desk.busy(),
    areas: () => draft?.areas,
    open: () => ({ index: spot, side }),
    show(index, which) {
      if (index !== spot) { spot = index; studio.leave(); void turnTo(index) }
      side = draft?.areas[index]?.other ? which : 0
    },
    print: printNow, cloth: clothBelow, theirs: index => secondOf(index) ?? draft?.areas[index].items ?? [], below,
    ink: inkFor,
    ground: () => draft?.areas[0]?.pattern?.bands[0].color ?? foundNow()?.color.rgb ?? '#ffffff',
    fillAll(texture) {
      const pattern = draft?.areas[0]?.pattern
      if (!pattern) return
      if (pattern.kind !== 'texture') {
        // The cloth keeps its color, and the texture is seen on it.
        const [first] = pattern.bands
        pattern.bands = [first, { color: inkFor(), width: first.width }]
        Object.assign(pattern, { size: 24, way: 0, shift: 0 })
      }
      Object.assign(pattern, { kind: 'texture', texture })
      for (const area of draft!.areas) area.items = loose(area.items)
      desk.redraw()
    },
    box: () => {
      const guide = guideNow()
      return !guide || guide.wide ? [0.05, 0.4, 0.35, 0.7] : guide.box
    },
    look() { flat = true; showWorn(true) },
    changed(soon) {
      dragging = soon
      flat = true
      showWorn()
      footer()
    },
    redraw: () => desk.redraw(),
    choosePicture() { target = 'print'; byId<HTMLInputElement>('clothes-file')?.click() },
    paste: pasteNow,
    decode,
  })
  document.addEventListener('paste', event => {
    const { target, clipboardData } = event
    const text = clipboardData?.getData('text/plain') ?? ''
    const file = [...clipboardData?.files ?? []].find(item => item.type.startsWith('image/'))
    // A picture is never meant for a text field.
    const field = target instanceof HTMLInputElement && ['text', 'search', 'number'].includes(target.type)
    if ((field && (text || !file)) || !usePasted(text, file)) return
    event.preventDefault()
  })
}

/** On the other steps, a picture opens the design, or is the one that repeats over the garment. */
function usePasted(text: string, file: Blob | undefined): boolean {
  if (!editing || !draft || choosing || desk.busy() || document.querySelector('dialog[open]')) return false
  const add = (picture: Blob) => void addPicture(picture).catch(fail)
  if (step === 'design') return studio.paste(text, file, add)
  if (!file) return false
  if (step === 'garment' && draft.areas[0]?.pattern?.kind === 'picture') void addPicture(file, true).catch(fail)
  else {
    step = 'design'
    desk.redraw()
    add(file)
  }
  return true
}
/** For the button and the menu. */
async function pasteNow(): Promise<boolean> {
  // A picture that was copied. A copied file only comes with the keys.
  const all = await navigator.clipboard.read().catch(() => [])
  for (const item of all) {
    const type = item.types.find(type => type.startsWith('image/'))
    if (type) return usePasted('', await item.getType(type))
  }
  // Copied layers leave a mark there. No other text is used.
  return studio.copied() && usePasted(await navigator.clipboard.readText().catch(() => ''), undefined)
}

/** What the right mouse button offers at this place. */
export function menu(event: MouseEvent): Entry[] {
  const target = event.target as Element
  if (desk.busy()) return []
  // The same as the buttons below a piece, or those for all that are selected.
  const card = target.closest('.piece')
  if (card) return [...(chosen.size > 1 && card.querySelector('.choose :checked') ? byId('chosen')! : card).querySelectorAll<HTMLButtonElement>('button')].map(button => ({ name: button.textContent!, run: () => button.click(), off: button.disabled }))
  if (target.closest('.stage')) return (['Front', 'Back'] as const).map((name, i) => ({ name, run: () => { turn = i * Math.PI; showWorn(true) } }))
  return studio.menu(event)
}

/** The pieces of another folder come next. False: the user wants to stay with the open one. */
export async function leave(): Promise<boolean> {
  // A new draft fits any folder. One of a piece that is only here does not.
  if (draft?.id && !await discard()) return false
  editing &&= !!draft
  request++
  chosen.clear()
  list = library = undefined
  received = ''
  worn.clear()
  turns.clear()
  return true
}

/** What is not saved yet. */
export const unsaved = () => draft?.name || (draft ? 'The new piece' : '')

/** For the side of the window. */
export const now = () => ({ view, pieces: list?.pieces.length ?? 0, library: library?.pieces.length ?? 0, ready: !!catalog && !!list && !list.problem, draft: !!draft, editing: editing && !!draft && !!catalog })

export function page(status: string): string {
  paused = desk.busy()
  const here = shownList()?.pieces
  if (here) for (const id of chosen) if (!here.some(piece => piece.id === id)) chosen.delete(id)
  return renderPage(pageNow(status), editing)
}

function pageNow(status = ''): Page {
  const print = step === 'design' && editing ? printNow() : null
  return { list, library, others, othersShown, view, chosen, catalog, problem, status, locked: paused, draft, choosing, filter, shown, step, wearer, print, studio: print ? studio.state() : undefined }
}

/** A box on a piece was ticked, or the one for all of them. */
function choose(box: HTMLInputElement): void {
  const ids = box.dataset.choose ? [box.dataset.choose] : shownList()?.pieces.map(piece => piece.id) ?? []
  for (const id of ids) box.checked ? chosen.add(id) : chosen.delete(id)
  drawChosen()
}
function drawChosen(): void {
  const bar = byId('chosen')
  if (!bar) return
  const focused = document.activeElement?.id
  bar.innerHTML = renderChosen(pageNow())
  if (focused === 'choose-all') byId(focused)?.focus()
  const { length } = shownList()?.pieces ?? []
  byId<HTMLInputElement>('choose-all')!.indeterminate = chosen.size > 0 && chosen.size < length!
  for (const box of document.querySelectorAll<HTMLInputElement>('.choose input')) box.checked = chosen.has(box.dataset.choose!)
}

/** The game’s clothes were read again, so everything from before is old. */
export function forget(): void {
  stock = catalog = undefined
  list = library = others = undefined
  othersShown = BATCH
  guides.clear()
  otherGuides.clear()
  models.clear()
  worn.clear()
}

export async function refresh(): Promise<void> {
  const current = ++request
  let [next, kept] = [list, library]
  let failure = ''
  await Promise.all([
    invoke<ClothesList>('clothes_list', { config: folderOf(false), catalog: !catalog }).then(found => { next = found }),
    invoke<ClothesList>('clothes_list', { config: folderOf(true), catalog: false }).then(found => { kept = found }),
  ]).catch(error => { failure = String(error) })
  if (current !== request) return
  if (next?.catalog) stock = catalog = next.catalog
  list = next && { ...next, catalog: null }
  // Earlier versions kept an archive copy after installation. Hide those
  // duplicates for this runner without deleting older designs.
  const installed = new Set(list?.shelf ? [] : list?.pieces.map(piece => piece.id))
  library = kept && { ...kept, catalog: null, pieces: kept.pieces.filter(piece => !installed.has(piece.id)) }
  const text = JSON.stringify([list, library, failure])
  const same = text === received && !paused
  received = text
  problem = failure
  if (failure && list) fail(failure)
  if (!same) desk.redraw()
  if (!failure) void lookAtOthers(current)
}

/** What other mods had when the user's clothes could not be put on top of it. */
let failed = ''
/** What other mods have in the game. The first look at a folder takes some seconds, so the page does not wait for it. */
async function lookAtOthers(current: number): Promise<void> {
  if (list?.shelf || !list?.ready) { others = undefined; catalog = stock; return }
  let [mods, stale, text]: [Mod[], boolean, string] = [[], false, '']
  await invoke<{ mods: Mod[]; stale: boolean }>('clothes_others', { config: folderOf(false) }).then(found => { ({ mods, stale } = found) }, error => { text = String(error) })
  if (current !== request) return
  const next = { mods, problem: text }
  if (JSON.stringify(next) !== JSON.stringify(others ?? { mods: [], problem: '' })) {
    others = next
    if (stock) catalog = withFabrics(stock, mods)
    worn.clear()
    otherGuides.clear()
    if (!editing) desk.redraw()
  }
  // Another mod came, changed or went. What does not work is not tried again and again.
  const now = JSON.stringify([open.folder, mods])
  if (!stale || desk.busy() || failed === now || list?.problem) return
  failed = now
  await desk.run(async () => {
    await invoke('clothes_remove', { config: folderOf(false), ids: [] })
    failed = ''
    say('Your clothes now match your other mods. Restart the game if it is open.')
  }, 'Matching your clothes to your other mods…')
}
const otherOf = (id = ''): Other | undefined => {
  for (const [i, mod] of others?.mods.entries() ?? []) for (const piece of mod.pieces) if (otherId(i, piece.id) === id) return piece
}

/** What an earlier version made wrong for the game is made again, without a question. */
export async function repair(): Promise<void> {
  if (!list?.outdated) return
  await desk.run(async () => {
    await invoke('clothes_remove', { config: folderOf(false), ids: [] })
    say('Your clothes are fixed. Restart the game if it is open.')
  }, 'Fixing your clothes…')
}

// ---- pictures ----

/** The ones that were used last. */
const bitmaps = new Map<string, Promise<ImageBitmap | null>>()
const MOST_BITMAPS = 150

/** PNG data as a picture. The page may not load it from an address, so it is decoded here. */
function decode(data: string): Promise<ImageBitmap | null> {
  let picture = bitmaps.get(data)
  if (!picture) {
    const [head, body] = data.split(',', 2)
    const bytes = Uint8Array.from(atob(body), char => char.charCodeAt(0))
    picture = createImageBitmap(new Blob([bytes], { type: /^data:([^;]+)/.exec(head)?.[1] })).catch(() => null)
    if (bitmaps.size >= MOST_BITMAPS) bitmaps.delete(bitmaps.keys().next().value!)
  } else bitmaps.delete(data)
  bitmaps.set(data, picture)
  return picture
}

const guides = new Map<string, Promise<ImageBitmap | null>>()

/** Asks for pictures by their names, all that one drawing needs at once. */
function gather(ask: (names: string[]) => Promise<(string | null)[]>, most: number): (name: string) => Promise<string | null> {
  let wanted: { name: string; done: (data: string | null) => void; failed: (error: unknown) => void }[] = []
  return name => new Promise((done, failed) => {
    if (!wanted.length) queueMicrotask(() => {
      const all = wanted
      wanted = []
      for (let i = 0; i < all.length; i += most) {
        const some = all.slice(i, i + most)
        ask(some.map(item => item.name)).then(found => some.forEach((item, j) => item.done(found[j])), error => some.forEach(item => item.failed(error)))
      }
    })
    wanted.push({ name, done, failed })
  })
}
const printData = gather(names => invoke('clothes_pictures', { config: open.folder, names }), 64)
/** As they are with the mods of the folder: small ones, or as they are for a copy. */
const otherData = gather(names => invoke('clothes_others_pictures', { config: folderOf(false), names, whole: false }), 16)
const wholeData = gather(names => invoke('clothes_others_pictures', { config: folderOf(false), names, whole: true }), 8)
const otherGuides = new Map<string, Promise<string | null>>()
function otherGuide(name: string): Promise<string | null> {
  let picture = otherGuides.get(name)
  if (!picture) {
    picture = otherData(name).catch(() => { otherGuides.delete(name); return null })
    otherGuides.set(name, picture)
  }
  return picture
}

/** One of the game's prints. */
function guide(name: string): Promise<ImageBitmap | null> {
  let picture = guides.get(name)
  if (!picture && name.startsWith('whole-')) guides.set(name, picture = examplePicture(name))
  if (!picture) {
    picture = printData(name).then(data => data ? decode(data) : null, () => { guides.delete(name); return null })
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

const drawItems = (ctx: CanvasRenderingContext2D, items: Item[], side: number) => drawLayers(ctx, items, side, decode)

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
function patternSheet(shirt: Shirt, pattern: Pattern, color: GarmentColor, who: Who, side = SIDE, fills: PartFill[] = []): Promise<HTMLCanvasElement> {
  if (!numbers.has(shirt)) numbers.set(shirt, ++shapes)
  const key = `${numbers.get(shirt)} ${side} ${JSON.stringify(pattern, short)}${fills.length ? JSON.stringify(fills) : ''}`
  let made = sheets.get(key)
  if (!made) {
    made = fills.length ? patternSheet(shirt, pattern, color, who, side).then(plain => {
      const { canvas, ctx } = canvases(side)(side)
      ctx.drawImage(plain, 0, 0)
      drawFills(ctx, shirt, pattern, fills, side, canvases(side))
      return canvas
    }) : (async () => (pattern.kind === 'sheet' && await paintedSheet(shirt, pattern, color, who, side)) || drawSheet(shirt, pattern, pattern.kind === 'picture' && pattern.src ? await decode(pattern.src) : null, side, canvases(side)))()
    if (sheets.size > 9) sheets.delete(sheets.keys().next().value!)
    sheets.set(key, made)
  }
  return made
}

/** The fills of a blank. They are a part of its cloth, and not of the prints on it. */
function fillsOf(shirt: Shirt, areas: Pick<DraftArea, 'items'>[], color: GarmentColor, who: Who): PartFill[] {
  const places = placesOf(shirt, color, who)
  return areas.flatMap(({ items }, i) => {
    const item = items.find(item => item.base && !item.hidden)
    const own = item && places.find(({ place }) => place === color[who]?.areas[i]?.place)
    return own ? [{ part: own.part, item, place: own.place, others: places.filter(other => other !== own && other.part === own.part).map(({ place }) => place) }] : []
  })
}

/** With the pictures, as the game puts them on. */
async function finishedSheet(shirt: Shirt, who: Who, areas: DraftArea[], color: GarmentColor, side = SIDE): Promise<HTMLCanvasElement> {
  const flat = await patternSheet(shirt, areas[0].pattern!, color, who, side, fillsOf(shirt, areas, color, who))
  const { canvas, ctx } = newCanvas(side)
  ctx.drawImage(flat, 0, 0)
  for (const [i, area] of areas.entries()) {
    const place = color[who]!.areas[i].place
    const items = loose(area.items)
    if (!place || !items.length) continue
    ctx.setTransform(...toSheet(place, side))
    ctx.scale(1 / SIDE, 1 / SIDE)
    // What is outside of the square is not on the shirt.
    ctx.save()
    ctx.beginPath()
    ctx.rect(EDGE, EDGE, SIDE - 2 * EDGE, SIDE - 2 * EDGE)
    ctx.clip()
    await drawItems(ctx, items, SIDE)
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
/** What the preview showed last. */
let before: Worn | null = null
let edits = 0
let showing = false
let again = false
/** The print is drawn next, together with the preview. */
let flat = false
/** A layer moves. The preview is drawn small until it rests. */
let dragging = false
/** A color or a slider moves: all is drawn small until it rests. */
let quick = false
let rest = 0

function moving(input: Element, done: boolean): void {
  if (!input.matches('[type=color], [type=range]')) return
  clearTimeout(rest)
  quick = !done
  if (quick) rest = window.setTimeout(() => {
    quick = false
    flat = true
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
      if (flat) {
        flat = false
        await studio.paint()
        await breathe()
      }
      const canvas = byId<HTMLCanvasElement>('clothes-worn')
      if (!canvas || !draft) return
      const now = edits
      const garment = dressed ?? await dressDraft(draft)
      if (now === edits) dressed = garment
      if (garment) drawInto(canvas, garment, turn)
      if (garment !== before) {
        if (before) dropPrints(before.prints)
        before = garment
      }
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
    return shirt ? { shirt, prints: [printOf(await finishedSheet(shirt, wearer, draft.areas, color, quick || dragging ? QUICK : SIDE), WHOLE)], base: insideOf(shirt, pattern) } : null
  }
  const own = lead(color)
  const guides = usable(color)
  return dress(garment, color, wearer, draft.areas.map((area, i) => ({
    ...area, items: wearer !== own && guides[own] && guides[wearer] ? secondItems(area, guides[own]!.areas[i], guides[wearer]!.areas[i]) ?? area.items : area.items,
  })))
}

/** True: the graphics card did it, so it can be done for each picture of the screen. */
function drawInto(canvas: HTMLCanvasElement, { shirt, prints, base }: Worn, way: number): boolean {
  const ctx = canvas.getContext('2d')!
  if (drawOnCard(ctx, shirt, prints, base, way)) return true
  const image = ctx.createImageData(canvas.width, canvas.height)
  drawWorn(shirt, prints, base, way, image)
  ctx.putImageData(image, 0, 0)
  return false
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
  flat = true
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
  const flat = await patternSheet(shirt, pattern, color, own, quick ? QUICK : SIDE, fillsOf(shirt, draft!.areas, color, own))
  const [a, b, c, d, e, f] = place
  ctx.save()
  ctx.transform(a * side / SIDE, d * side / SIDE, b * side / SIDE, e * side / SIDE, c * side, f * side)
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
/** Of the whole cloth of a garment on a card. */
const CARD_SHEET = 1024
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

const resized = (at: number[], size: number) => at.map((value, k) => k > 5 ? value : (value - (k % 3 === 2 ? 0.5 : 0)) / size + (k % 3 === 2 ? 0.5 : 0))

type Look = Pick<DraftArea, 'mode' | 'size' | 'items' | 'pattern'>

/** A garment on its model with these prints, or null if it has no model. */
async function dress(garment: Garment, color: GarmentColor, who: Who, looks: Look[], side = SIDE): Promise<Worn | null> {
  const shirt = await shapeOf(garment, color, who)
  if (!shirt) return null
  const pattern = looks[0]?.pattern
  const prints: { layer: number; print: WornPrint }[] = []
  for (const [i, area] of color[who]!.areas.entries()) {
    const { mode, size, items: all } = looks[i] ?? { mode: 'keep', size: 1, items: [] }
    const items = area.place ? loose(all) : all
    const layer = area.layers[0]
    if (pattern && !i) {
      prints.push({ layer, print: printOf(await patternSheet(shirt, pattern, color, who, side, fillsOf(shirt, looks, color, who)), WHOLE) })
      continue
    }
    if (mode === 'none' || (mode === 'picture' && !items.length) || (area.place && !items.length)) continue
    const picture = mode === 'keep' ? await guide(area.picture) : null
    if (mode === 'keep' && !picture) continue
    for (const place of area.place ? [area.place] : area.at ?? []) {
      // A larger print has smaller numbers, around the middle of the picture.
      const at = resized(place, area.wide ? 1 : size)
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
async function wear3d(piece: Piece, inLibrary: boolean): Promise<Worn | null> {
  const found = catalog && findColor(catalog, piece.base)
  if (!found) return null
  // Without its design there is nothing to draw, only the game's own files.
  const design = piece.areas.every(area => area.mode !== 'picture') ? [] : await designOf(piece.id, inLibrary).catch(() => null)
  if (!design || piece.areas.some((area, i) => area.mode === 'picture' && !design[i]?.items.length && !design[i]?.pattern)) return null
  return dress(found.garment, found.color, lead(found.color), piece.areas.map((area, i) => ({ ...area, items: design[i]?.items ?? [], pattern: design[i]?.pattern })), CARD_SHEET)
}

/** The same for a garment of another mod. */
async function wearOther(other: Other): Promise<Worn | null> {
  const garment = other.garment && catalog?.garments[other.garment[0]]
  const color = other.garment && garment?.colors[other.garment[1]]
  if (!garment || !color) return null
  const who = wearerOfOther(other, color)
  const pictures = await Promise.all((color[who]?.areas ?? []).map((_, i) => other.areas[i]?.[who] ? otherGuide(other.areas[i][who]!) : null))
  const wearer = color[who]!
  const areas = wearer.areas.map((area, i) => {
    const at = other.at?.[i]
    return at?.length ? { ...area, place: undefined, at } : area
  })
  return dress(garment, { ...color, rgb: other.rgb, [who]: { ...wearer, areas } }, who, pictures.map(src => src
    ? { mode: 'picture', size: 1, items: [{ kind: 'picture', x: 0.5, y: 0.5, w: 1, ratio: 1, turn: 0, src } as Item] } : { mode: isNew(other) ? 'none' : 'keep', size: 1, items: [] }), CARD_SHEET)
}

/** A piece can be in the library and in the game, and not be the same in both. */
const keyOf = (canvas: HTMLCanvasElement) => `${view} ${canvas.dataset.thumb}`
/** Loads the garment of a card, once until the piece changes. */
function wireCard(canvas: HTMLCanvasElement): void {
  const other = otherOf(canvas.dataset.thumb)
  const piece = other ?? shownList()?.pieces.find(item => item.id === canvas.dataset.thumb)
  if (!piece || !catalog) return
  const key = keyOf(canvas)
  const made = JSON.stringify([other ? other.garment : (piece as Piece).base, other?.rgb, other?.at, piece.areas, piece.thumb?.length])
  let own = worn.get(key)
  if (own?.made !== made) own = { made, garment: (other ? wearOther(other) : wear3d(piece as Piece, view === 'library')).catch(() => null) }
  // The one that was seen last is the last to go.
  worn.delete(key)
  worn.set(key, own)
  const mine = own
  void mine.garment.then(garment => {
    if (worn.get(key) !== mine) return
    mine.ready = garment
    if (!garment || !canvas.isConnected) return
    canvas.tabIndex = 0
    canvas.setAttribute('aria-label', `${piece.name}. Turn it with the arrow keys or by dragging.`)
    wireTurn(canvas, () => turns.get(key) ?? 0, way => {
      turns.set(key, way)
      const now = worn.get(key)?.ready
      if (now) drawCard(canvas, now)
    })
    paints.set(canvas, (paints.get(canvas) ?? 0) + 1)
    drawCard(canvas, garment)
    spin()
  })
}

/** How large the page makes a card at first. */
const STILL = 240
/** Garments that stay loaded. Each takes several megabytes, and the archive can have any number of them. */
const KEPT = 24
let sight: IntersectionObserver | undefined
/** Loads the garments of the cards that are on the screen or close to it, and lets go of others. */
function watchCards(page: HTMLElement): void {
  sight?.disconnect()
  const near = new Set<string>()
  const cards = [...page.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]')]
  sight = new IntersectionObserver(found => {
    for (const { target, isIntersecting } of found) {
      const canvas = target as HTMLCanvasElement
      if (isIntersecting) { near.add(keyOf(canvas)); wireCard(canvas) } else near.delete(keyOf(canvas))
    }
    for (const [key, old] of worn) {
      if (worn.size <= KEPT) break
      if (near.has(key)) continue
      worn.delete(key)
      dropPrints(old.ready?.prints ?? [])
      old.ready = undefined
      old.garment = Promise.resolve(null)
      // Its small still picture is enough until it is seen again.
      const card = cards.find(canvas => keyOf(canvas) === key)
      if (card) { card.width = card.height = STILL; void paint(card) }
    }
  }, { root: byId('bench'), rootMargin: '300px 0px' })
  for (const canvas of cards) sight.observe(canvas)
}

function drawCard(canvas: HTMLCanvasElement, garment: Worn): boolean {
  const side = Math.min(CARD, Math.round(canvas.clientWidth * devicePixelRatio)) || canvas.width
  if (canvas.width !== side) canvas.width = canvas.height = side
  return drawInto(canvas, garment, turns.get(keyOf(canvas)) ?? 0)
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
      : [...document.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]')].filter(canvas => worn.get(keyOf(canvas))?.ready)
    if (!cards.length) { spinning = false; return }
    const now = performance.now()
    const by = Math.min(0.2, (now - last) / 1000) / ROUND * Math.PI * 2
    last = now
    let smooth = true
    for (const canvas of cards) {
      const { top, bottom } = canvas.getBoundingClientRect()
      // It holds while someone looks closer.
      if (bottom < 0 || top > innerHeight || canvas.matches(':hover, :focus-visible, :active')) continue
      turns.set(keyOf(canvas), (turns.get(keyOf(canvas)) ?? 0) + by)
      smooth = drawCard(canvas, worn.get(keyOf(canvas))!.ready!) && smooth
    }
    // Without a graphics card, drawing takes at most a third of the time.
    if (smooth) requestAnimationFrame(step)
    else setTimeout(() => requestAnimationFrame(step), Math.max(25, (performance.now() - now) * 2))
  }
  requestAnimationFrame(step)
}

// ---- the prints on the page ----

const foundNow = () => catalog && draft && findColor(catalog, draft.base)
/** Whose print is open. */
const whoNow = (color: GarmentColor, which = side): Who => which ? second(lead(color)) : lead(color)
const guideNow = () => {
  const found = foundNow()
  return found && usable(found.color)[whoNow(found.color)]?.areas[spot]
}

function printNow(): Print | null {
  const found = foundNow()
  const area = draft?.areas[spot]
  const guide = guideNow()
  if (!found || !draft || !area || !guide) return null
  const { garment, color } = found
  const { shape } = garment
  const [mine, others] = side ? [area.other ?? [], area.items] : [area.items, area.other ?? []]
  return {
    index: spot, items: mine, blank: !!shape, wide: !!guide.wide, mode: area.mode, size: area.size, who: whoNow(color),
    places: draft.areas.flatMap((one, index) => shape && !index ? [] : [{ index, name: usable(color)[lead(color)]!.areas[index].name ?? `Print ${index + 1}`, count: one.mode === 'picture' ? one.items.length : 0 }]),
    both: hasBoth(color), split: !!area.other, copy: !!area.other && !mine.length && others.length > 0, pair: !!(shape?.m ?? shape?.f)?.pair, cloth: draft.areas[0].pattern,
  }
}
async function clothBelow(index: number, which: number): Promise<studio.Cloth | null> {
  const found = foundNow()
  if (!found || !draft) return null
  const { garment, color } = found
  const who = whoNow(color, which)
  const area = usable(color)[who]?.areas[index]
  const { size = 1 } = draft.areas[index] ?? {}
  const shirt = area && await shapeOf(garment, color, who)
  if (!shirt) return null
  if (area.place) {
    const fields = fieldsOf(shirt, area.place, placesOf(shirt, color, who).find(({ place }) => place === area.place)?.part)
    return fields.length ? { fields, all: fields, type: garment.type, name: area.name, blank: true } : null
  }
  const all = (area.at ?? []).map(at => fieldsOf(shirt, resized(at, area.wide ? 1 : size)))
  // A whole garment has a few large pieces of cloth. A print is on one, and a few threads of others.
  const fields = area.wide ? all[0]?.filter(field => field.share > 0.02).slice(0, 6) : all[0]?.slice(0, 1)
  return fields?.length ? { fields, all: all.flat(), type: garment.type, blank: false } : null
}
/** What is below the layers of the open print. */
async function below(ctx: CanvasRenderingContext2D, size: number): Promise<void> {
  const found = foundNow()
  const guide = guideNow()
  if (!found || !guide || !draft) return
  if (guide.place) return paintPlace(ctx, size, found.color, spot)
  const { mode } = draft.areas[spot]
  ctx.fillStyle = found.color.rgb
  ctx.fillRect(0, 0, size, size)
  const picture = mode === 'none' ? null : await printOfGame(guide.picture)
  ctx.globalAlpha = mode === 'picture' ? 0.28 : 1
  if (picture) ctx.drawImage(picture, 0, 0, size, size)
  ctx.globalAlpha = 1
}
const printOfGame = (name: string) => guide(name)
/** White on dark cloth, and dark on light cloth. */
function inkFor(): string {
  const [r, g, b] = colorOf(draft?.areas[0]?.pattern?.bands[0].color ?? foundNow()?.color.rgb ?? '#000000')
  return r * 0.3 + g * 0.6 + b * 0.1 > 130 ? '#141414' : '#ffffff'
}

const paints = new WeakMap<HTMLCanvasElement, number>()

/** The still pictures: garments to choose from, and pieces until they turn. */
async function paint(canvas: HTMLCanvasElement): Promise<void> {
  const turn = (paints.get(canvas) ?? 0) + 1
  paints.set(canvas, turn)
  const side = canvas.width
  const { canvas: next, ctx } = newCanvas(side)
  const other = otherOf(canvas.dataset.thumb)
  if (other && !other.thumb) {
    // Until it turns, or if it has no model: its first print on its color.
    ctx.fillStyle = other.rgb
    ctx.fillRect(0, 0, side, side)
    const name = other.areas.map(area => area.m ?? area.f).find(Boolean)
    const data = name && await otherGuide(name)
    const picture = data && await decode(data)
    if (picture) ctx.drawImage(picture, 0, 0, side, side)
  } else if (canvas.dataset.thumb) {
    // The turning garment draws over it.
    const thumb = (other ?? shownList()?.pieces.find(piece => piece.id === canvas.dataset.thumb))?.thumb
    const picture = thumb && await decode(thumb)
    if (picture) ctx.drawImage(picture, 0, 0, side, side)
  } else {
    ctx.fillStyle = canvas.dataset.rgb ?? '#000000'
    ctx.fillRect(0, 0, side, side)
    const picture = await guide(canvas.dataset.guide!)
    if (picture) ctx.drawImage(picture, 0, 0, side, side)
  }
  if (paints.get(canvas) === turn) canvas.getContext('2d')!.drawImage(next, 0, 0)
}

function footer(): void {
  const text = byId('clothes-missing')
  if (!text || !draft || !catalog) return
  const wrong = missing(catalog, draft)
  if (!desk.busy()) text.innerHTML = renderMissing(catalog, draft, step)
  const room = byId('clothes-slots')
  if (room) room.innerHTML = renderSlots(list, draft)
  document.querySelectorAll<HTMLButtonElement>('[data-save]').forEach(save => { save.disabled = !!wrong || desk.busy() || (save.id === 'clothes-save' && !fits(list, draft!)) })
}

async function addPicture(file: Blob, tile = false): Promise<void> {
  const picture = await createImageBitmap(file).catch(() => null)
  if (!picture) throw new Error('Can’t read this picture. Use PNG, JPG or WebP.')
  const scale = Math.min(1, SIDE / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  hush()
  const pattern = tile && draft?.areas[0]?.pattern
  if (pattern) {
    studio.remember()
    pattern.src = studio.small(canvas)
    desk.redraw()
  } else studio.addPicture(studio.small(canvas), canvas.height / canvas.width)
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
  say(`Saved: ${to}. Keep the picture’s size when you paint it.`)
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
  if (!picture) throw new Error('Can’t read this picture. Use PNG, JPG or WebP.')
  if (Math.abs(picture.width / picture.height - 1) > 0.01) throw new Error('The template has to stay square. Save it in its original size.')
  const { canvas, ctx } = newCanvas(SIDE)
  ctx.drawImage(picture, 0, 0, SIDE, SIDE)
  const color = mainColor(paintOf(shirt, picture, SIDE / 4, newCanvas).getContext('2d')!.getImageData(0, 0, SIDE / 4, SIDE / 4).data)
  picture.close()
  if (!color) throw new Error('Nothing is painted inside the lines.')
  studio.remember()
  // The lining gets the color of most of the cloth, unless the user or the other one's template chose it.
  const { sheets } = pattern
  const follows = sheets?.m || sheets?.f ? !!sheets[who]?.color && sheets[who].color === pattern.bands[0].color : true
  if (follows) pattern.bands[0].color = color
  pattern.sheets = { ...sheets, [who]: { src: studio.small(canvas), ...follows ? { color } : {} } }
  pattern.kind = 'sheet'
  wearer = who
  desk.redraw()
  hush()
}

/** Fields of the page. `done` is the end of an edit. */
function edit(input: HTMLInputElement | HTMLSelectElement, done: boolean): void {
  moving(input, done)
  if (studio.edit(input, done)) return
  const { clothes: key } = input.dataset
  if (!key || !catalog) return
  const { value } = input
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
  switch (key) {
    case 'name': draft.name = value; break
    case 'price': draft.price = Number(value); break
    case 'automatic': draft.automatic = (input as HTMLInputElement).checked; break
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
  }
  footer()
}

/** Fields of the pattern. */
function editPattern(pattern: Pattern, input: HTMLInputElement | HTMLSelectElement, key: string, done: boolean): boolean {
  const { value } = input
  const band = pattern.bands[Number(input.dataset.band)]
  studio.remember(`${key} ${input.dataset.band}`)
  if (done) studio.settled()
  const [group, part] = key.split('-') as [string, 'collar' | 'cuffs' | 'sleeves' | 'seam']
  if (key === 'kind') {
    if (!done) return true
    pattern.kind = value as PatternKind
    if (value === 'texture') {
      pattern.texture ??= 'camo'
      pattern.size = Math.max(pattern.size, 24)
      // It has two colors, and stripes can have one.
      pattern.bands[1] ??= { color: inkFor(), width: pattern.bands[0].width }
    }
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
  else if (key === 'way') pattern.way = Number(value)
  else if (key === 'texture') pattern.texture = value
  else return false
  if (input.nextElementSibling instanceof HTMLOutputElement) input.nextElementSibling.textContent = `${value}${key === 'way' ? '°' : ' cm'}`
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
  page.oninput = event => { if ((event.target as HTMLElement).dataset.choose === undefined) edit(event.target as HTMLInputElement, false) }
  page.onchange = event => {
    const input = event.target as HTMLInputElement
    if (input.dataset.choose !== undefined) return choose(input)
    if (input.id !== 'clothes-file') return edit(input, true)
    const file = input.files?.[0]
    input.value = ''
    if (file && draft && !desk.busy()) void (target === 'painted' ? loadPainted(file) : addPicture(file, target === 'tile')).catch(error => fail(error))
  }
  drawChosen()
  studio.mount()
  flat = true
  const worn = byId<HTMLCanvasElement>('clothes-worn')
  if (worn) {
    wireTurn(worn, () => turn, way => { turn = way; showWorn(true) })
  }
  showWorn()
  paintAll(page)
  watchCards(page)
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
        if (pattern.sheets) say(`Your template only fits the ${before.garment.name}.`)
      }
      areas.forEach((area, i) => { if (i) area.items = draft!.areas[old.areas.findIndex(place => place.name === own.areas[i].name)]?.items ?? [] })
      draft.areas = areas
    } else {
      // On a blank the front is the second one.
      const [from, to] = [before.garment.shape ? 1 : 0, garment.shape ? 1 : 0]
      areas[to].items = loose(draft.areas[from]?.items ?? []).map(item => moveItem(item, old.areas[from].box, own.areas[to].box))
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
  if (!before || before.garment !== garment) { studio.forget(); step = 'design' }
  studio.leave()
  if (!draft.areas[spot]?.other) side = 0
  choosing = false
  desk.redraw()
}

/** Who wears it first, and from where the print is seen. */
function startView(garment: Garment, color: GarmentColor): void {
  const on = shownOn(garment, color)
  ;[spot, side, turn, wearer] = [garment.shape ? 1 : 0, 0, 0, on.includes(lead(color)) ? lead(color) : on[0] ?? lead(color)]
  turnToSpot()
  void turnTo(0)
}

type Design = Pick<DraftArea, 'mode' | 'size' | 'items' | 'other' | 'pattern'>[]
async function designOf(id: string, inLibrary: boolean): Promise<Design> {
  const { areas } = JSON.parse(await invoke<string>('clothes_design', { config: folderOf(inLibrary), id })) as { areas: Design }
  return areas.map(area => ({ ...area, items: tidy(area.items), other: area.other && tidy(area.other), pattern: tidyPattern(area.pattern) }))
}

async function openPiece(id: string): Promise<void> {
  const inLibrary = view === 'library'
  const piece = shownList()?.pieces.find(item => item.id === id)
  if (!piece || !catalog) return
  if (draft && (draft.id !== id || !!draft.library !== inLibrary) && !await discard()) return
  // Without a design its pictures are still there, only not to change.
  const areas = await designOf(id, inLibrary).catch(() => [])
  draft = {
    ...structuredClone(piece), library: inLibrary,
    areas: piece.areas.map((area, i) => {
      const next: DraftArea = { mode: areas[0]?.pattern ? 'picture' : area.mode, size: area.size, items: areas[i]?.items ?? [], other: areas[i]?.other ?? null }
      if (areas[i]?.pattern) next.pattern = areas[i].pattern
      if (area.mode !== 'picture' || area.m || area.f) next.kept = { m: area.m, f: area.f, design: design(next) }
      return next
    }),
  }
  studio.forget()
  step = 'design'
  const found = findColor(catalog, draft.base)
  if (found) startView(found.garment, found.color)
  choosing = !found
  editing = true
  desk.redraw()
  byId('bench')?.scrollTo(0, 0)
}

/** A garment of another mod becomes the start of an own piece. */
async function copy(id: string): Promise<void> {
  const other = otherOf(id)
  const garment = other?.garment && catalog?.garments[other.garment[0]]
  const color = other?.garment && garment?.colors[other.garment[1]]
  if (!garment || !color || (draft && !await discard())) return
  const names = [...new Set(other.areas.flatMap(area => [area.m, area.f]).filter((name): name is string => !!name))]
  await desk.run(async () => {
    hush()
    const data = await Promise.all(names.map(wholeData))
    if (!data.some(Boolean)) throw new Error('Its prints are packed in a way this program does not know yet.')
    draft = draftOf(other, color, new Map(names.map((name, i) => [name, data[i]])))
    studio.forget()
    step = 'design'
    startView(garment, color)
    choosing = false
    editing = true
  }, `Copying ${other.name}…`)
  byId('bench')?.scrollTo(0, 0)
}

/** The pieces of another file with clothes come here, and that file is turned off. */
async function take(pack: string): Promise<void> {
  await desk.run(async () => {
    hush()
    const came = await invoke<Piece[]>('clothes_take', { config: folderOf(false), name: pack })
    say(`${came.length === 1 ? `${came[0].name} is` : `${came.length} pieces are`} here now. ${pack} is in plugins\\.disabled.`)
  }, `Importing ${pack}…`)
}

async function discard(): Promise<boolean> {
  if (draft && !await ask('Discard your draft?', [`${draft.name || 'The new piece'} ${draft.id ? 'keeps its last saved version.' : 'is not saved.'}`], 'Discard')) return false
  draft = undefined
  editing = false
  studio.forget()
  return true
}

async function save(toLibrary = false): Promise<void> {
  if (!draft || !catalog || missing(catalog, draft) || desk.busy()) return
  const work = draft
  const inLibrary = toLibrary || !!work.library
  clearTimeout(rest)
  quick = dragging = false
  const all = catalog
  const { color } = findColor(all, work.base)!
  const own = lead(color)
  const other: Who = own === 'm' ? 'f' : 'm'
  const guides = usable(color)
  const old = !!work.id
  // The fills are in the picture of the cloth, so a change to one of them is a change to that.
  const refilled = work.areas.some(area => !unchanged(area) && (area.items.some(item => item.base) || !!area.kept?.design.includes('"base":true')))
  await desk.run(async () => {
    hush()
    desk.step('Drawing your prints…')
    const areas: PieceArea[] = []
    let shop: HTMLCanvasElement | undefined
    const same = work.areas.every(unchanged)
    for (const [i, area] of work.areas.entries()) {
      const guide = guides[own]!.areas[i]
      const size = guide.wide ? 1 : area.size
      if (area.pattern && (refilled || !unchanged(area))) {
        const print = async (who: Who) => (await patternSheet(shirtOf(who)!, area.pattern!, color, who, SIDE, fillsOf(shirtOf(who)!, work.areas, color, who))).toDataURL('image/png')
        areas.push({ mode: 'picture', size, [own]: await print(own), [other]: guides[other] ? await print(other) : null })
        continue
      }
      const items = guide.place ? loose(area.items) : area.items
      if (guide.place && !shows(items)) {
        areas.push({ mode: 'keep', size: 1 })
        continue
      }
      if (area.mode === 'picture' && items.length) shop ??= await sheet(items, guide.wide)
      if (unchanged(area)) areas.push({ mode: area.mode, size, m: area.kept!.m, f: area.kept!.f })
      else if (area.mode !== 'picture') areas.push({ mode: area.mode, size: 1 })
      else {
        const theirs = guides[other] && secondItems({ ...area, items }, guide, guides[other]!.areas[i])
        areas.push({
          mode: 'picture', size,
          [own]: (await sheet(items, guide.wide)).toDataURL('image/png'),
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
    const last = (inLibrary ? library : list)?.pieces.find(item => item.id === work.id)
    const keep = same && last && last.base.m === (work.base.m ?? null) && last.base.f === (work.base.f ?? null)
    const piece: Piece = {
      id: work.id, name: work.name.trim(), price: work.price, automatic: !!work.automatic, base: work.base, section: work.section, stores: work.stores, areas,
      tile: keep ? last.tile : tile.toDataURL('image/png'), tintedTile: keep ? last.tintedTile : false,
      thumb: keep && last.thumb ? last.thumb : card.toDataURL('image/webp', 0.85),
    }
    const picture = JSON.stringify({ version: 1, areas: work.areas.map(({ mode, size, items, other, pattern }) => ({ mode, size, items, other, pattern })) })
    const saved = await invoke<Piece>('clothes_save', { config: folderOf(inLibrary), piece, design: picture })
    draft = undefined
    editing = false
    view = inLibrary ? 'library' : 'clothes'
    studio.forget()
    bitmaps.clear()
    const section = all.sections.find(item => item.id === saved.section)?.name ?? ''
    say(inLibrary ? `${saved.name} is in the archive.` : list?.shelf ? `${saved.name} is ready to export.` : `${saved.name} is in the game the next time you play: ${section}, ${storeText(all, saved)}.${saved.automatic ? ' Unlocks automatically in your wardrobe.' : ''}`)
  }, `${old ? 'Changing' : 'Making'} ${work.name.trim()}…`)
}

const IN_USE = 'If a character is wearing it, change their clothes and save first.'

async function remove(ids: string[]): Promise<void> {
  const inLibrary = view === 'library'
  const pieces = shownList()?.pieces.filter(piece => ids.includes(piece.id)) ?? []
  if (!pieces.length) return
  const one = pieces.length === 1
  const what = one ? pieces[0].name : `${pieces.length} pieces`
  const inGame = inLibrary && !list?.shelf ? pieces.filter(piece => list?.pieces.some(({ id }) => id === piece.id)).length : 0
  const lines = inGame < pieces.length ? [`This deletes the design${one ? '' : 's'}, too.`] : []
  if (inGame) lines.push(one ? 'It stays in the game.' : inGame < pieces.length ? `The ${inGame} in the game ${inGame === 1 ? 'stays' : 'stay'} there.` : 'They stay in the game.')
  if (!inLibrary && !list?.shelf) lines.push(IN_USE)
  if (!await ask(`Delete ${what}${inLibrary ? ' from the archive' : ''}?`, lines, 'Delete')) return
  await desk.run(async () => {
    await invoke('clothes_remove', { config: folderOf(inLibrary), ids: pieces.map(piece => piece.id) })
    if (draft?.id && ids.includes(draft.id) && !!draft.library === inLibrary) draft = undefined
    say(`${what} ${one ? 'is' : 'are'} deleted.`)
  }, `Deleting ${what}…`)
}

/** From the library into the game, or `back`. */
async function move(ids: string[], back: boolean): Promise<void> {
  const pieces = (back ? list : library)?.pieces.filter(piece => ids.includes(piece.id)) ?? []
  if (!pieces.length || !list || list.shelf) return
  const one = pieces.length === 1
  const what = one ? pieces[0].name : `${pieces.length} pieces`
  if (back && !await ask(`Take ${what} out of the game?`, [`${one ? 'It stays' : 'They stay'} in the archive.`, IN_USE], 'Take out')) return
  // An open draft of one of them would be saved to where it no longer is.
  if (draft?.id && pieces.some(piece => piece.id === draft?.id) && !await discard()) return
  await desk.run(async () => {
    hush()
    await invoke('clothes_move', { config: open.folder, ids: pieces.map(piece => piece.id), back })
    for (const { id } of pieces) chosen.delete(id)
    say(back ? `${what} ${one ? 'is' : 'are'} in the archive.` : `${what} ${one ? 'is' : 'are'} in the game the next time you play.`)
  }, back ? `Taking out ${what}…` : `Adding ${what} to the game…`)
}

// ---- pieces as files ----

const FILES = [{ name: 'Custom clothing', extensions: ['clothing', 'asi'] }]

async function bringOut(ids: string[]): Promise<void> {
  const [config, inGame] = [folderOf(), view === 'clothes' && !list?.shelf]
  const pieces = shownList()?.pieces.filter(piece => ids.includes(piece.id)) ?? []
  if (!pieces.length) return
  const { answer, host } = await put(renderExport(pieces, list?.limit))
  if (!answer) return
  const pack = !!host.querySelector('[value=asi]:checked')
  const one = pieces.length === 1
  const name = one && pieces[0].name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'My clothes'
  const end = pack ? 'asi' : 'clothing'
  // VISE starts plugins by name, and this one has to come before its vise-textures.asi.
  let to = await files.save({ defaultPath: `${pack ? 'Clothes - ' : ''}${name}.${end}`, filters: [{ name: pack ? 'Clothes for the game' : 'Custom clothing', extensions: [end] }] })
  if (!to) return
  if (!to.toLowerCase().endsWith(`.${end}`)) to += `.${end}`
  if (!pack) {
    await invoke('clothes_export', { config, ids: pieces.map(piece => piece.id), to })
    say(`Saved: ${to}`)
    return
  }
  await desk.run(async () => {
    hush()
    await invoke('clothes_export', { config, ids: pieces.map(piece => piece.id), to })
    say(`Saved: ${to}. It goes in the runner’s plugins folder${inGame ? ', but not in this target: its clothes are there already' : ''}.`)
  }, `Making ${to.split(/[\\/]/).pop()}…`)
}

/** What to do with pieces that are here already. Empty: nothing. */
async function askSame(names: string[]): Promise<string> {
  const one = names.length === 1
  const { answer } = await put(`<h2 id="question">${one ? 'This piece is here already' : `${names.length} pieces are here already`}</h2><p>${safe(names.length > 6 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', '))}</p>
    <p>Replace keeps what you bought in your save.</p>
    <footer><button value="">Cancel</button><button value="both">Keep both</button><button value="replace" class="go" autofocus>Replace</button></footer>`)
  return answer
}

async function bringIn(some?: string[]): Promise<void> {
  const from = some ?? await files.open({ multiple: true, filters: FILES })
  if (!from?.length) return
  const [config, inLibrary] = [folderOf(), view === 'library']
  const found = await invoke<{ id: string; name: string; here: boolean }[]>('clothes_look', { config, from })
  const same = found.filter(piece => piece.here)
  const how = same.length ? await askSame(same.map(piece => piece.name)) : 'both'
  if (!how) return
  if (how === 'replace' && !!draft?.library === inLibrary && same.some(piece => piece.id === draft?.id) && !await discard()) return
  const what = found.length === 1 ? found[0].name : `${found.length} pieces`
  await desk.run(async () => {
    hush()
    const came = await invoke<Piece[]>('clothes_import', { config, from, replace: how === 'replace' })
    say(`${came.length === 1 ? `${came[0].name} is` : `${came.length} pieces are`} ${inLibrary ? 'in the archive' : 'here'}.`)
  }, `Importing ${what}…`)
}

/** Files that were dropped on the window. */
export async function dropped(from: string[]): Promise<void> {
  if (desk.busy() || !catalog || document.querySelector('dialog[open]')) return
  const packs = from.filter(path => /\.(clothing|asi)$/i.test(path))
  if (studio.active() && !packs.length) {
    const data = await invoke<string>('clothes_dropped', { from: from[0] })
    const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0))
    return addPicture(new Blob([bytes], { type: /^data:([^;]+)/.exec(data)?.[1] }))
  }
  if (!packs.length) throw new Error('Drop .clothing or .asi files here. Pictures go in the Design step.')
  if (editing) throw new Error('Go to Your clothes or Archive first.')
  await bringIn(packs)
}

/** What the buttons do, by the name in their `data-do`. */
export async function act(name: string, from?: HTMLElement): Promise<void> {
  const { id = '' } = from?.dataset ?? {}
  const area = Number(from?.dataset.area ?? 0)
  if (name === 'reload') return refresh()
  if (desk.busy()) return
  if (name === 'export') return bringOut([id])
  if (name === 'export-some') return bringOut([...chosen])
  if (name === 'back' || name === 'library') {
    editing = false
    const next = name === 'library' ? 'library' : 'clothes'
    if (next !== view) chosen.clear()
    view = next
    desk.redraw()
    byId('bench')?.scrollTo(0, 0)
    return
  }
  if (!catalog) return
  if (name.startsWith('l-')) return studio.act(name.slice(2), from)
  const part = draft?.areas[area]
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
    case 'copy':
      await copy(id)
      break
    case 'take':
      await take(id)
      break
    case 'more-others':
      othersShown += BATCH
      desk.redraw()
      break
    case 'remove':
      await remove([id])
      break
    case 'remove-some':
      await remove([...chosen])
      break
    case 'put-in':
      await move([id], false)
      break
    case 'in-some': {
      const there = new Set(list?.pieces.map(piece => piece.id))
      await move([...chosen].filter(id => !there.has(id)), false)
      break
    }
    case 'put-away':
      await move([id], true)
      break
    case 'away-some':
      await move([...chosen], true)
      break
    case 'step':
      step = id as Step
      desk.redraw()
      byId('bench')?.scrollTo(0, 0)
      break
    case 'discard':
      if (await discard()) desk.redraw()
      break
    case 'save':
      await save()
      break
    case 'save-library':
      await save(true)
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
      studio.remember()
      part.mode = id as Mode
      desk.redraw()
      break
    case 'spot':
      spot = Number(id)
      side = 0
      studio.leave()
      turnToSpot()
      void turnTo(spot)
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
    case 'cloth-plain': {
      const pattern = draft?.areas[0]?.pattern
      if (!pattern) break
      studio.remember()
      pattern.kind = 'plain'
      desk.redraw()
      break
    }
    case 'template':
      await saveTemplate()
      break
    case 'painted':
      target = 'painted'
      byId<HTMLInputElement>('clothes-file')?.click()
      break
    case 'tile':
      target = 'tile'
      byId<HTMLInputElement>('clothes-file')?.click()
      break
    case 'band-add':
    case 'band-drop': {
      const bands = draft?.areas[0]?.pattern?.bands
      if (!bands) break
      studio.remember()
      if (name === 'band-drop') bands.splice(Number(from?.dataset.band), 1)
      else bands.push({ color: bands.at(-2)?.color ?? '#ffffff', width: bands.at(-1)!.width })
      desk.redraw()
      break
    }
  }
}
