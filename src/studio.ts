// The design step: layers on a print, chosen and moved with the mouse, the keys and the panels around it.
import {
  align, corners, covers, edgesOf, fitInto, holdAt, middleOf, mirror, moveBy, scaleTo, sized, spread, turnTo, within, type Align, type Edges, type Hold, type Point,
} from './arrange.ts'
import { fonts, type DraftArea } from './clothes.ts'
import type { Entry } from './float.ts'
import { byId, fail } from './kit.ts'
import { drawItems, lay, loose, measure, measured, tall, type Decode, type Fill, type Item } from './layers.ts'
import { edgesAt, isCloth, lengths, pullOf, spotsOn, zoneOf, type Field, type Spot } from './layout.ts'
import { shapeOf } from './shapes.ts'
import { numbersOf, placeLabel, renderAlign, renderBar, renderLayers, renderPalette, renderShapes, renderTools, type Frame, type Print, type Reach, type Studio, type Tab } from './studio-view.ts'
import { textureTile } from './textures.ts'

/** The garment below a print. */
export interface Cloth {
  /** What the usual places are for, the largest first. */
  fields: Field[]
  /** All cloth that has this print. */
  all: Field[]
  type: string
  /** The name of the place, on a blank. */
  name?: string
  /** On a blank, the background shows where there is cloth. */
  blank: boolean
}
/** What the studio needs from the page. `index` and `side` are the open print. */
export interface Host {
  busy(): boolean
  areas(): DraftArea[] | undefined
  open(): { index: number; side: number }
  show(index: number, side: number): void
  print(): Print | null
  cloth(index: number, side: number): Promise<Cloth | null>
  /** The second person's print to begin with, if it is to be another one. */
  theirs(index: number): Item[]
  /** Draws what is below the layers on a square. */
  below(ctx: CanvasRenderingContext2D, side: number): Promise<void>
  /** A color that is seen on this garment. */
  ink(): string
  /** The color of the cloth. */
  ground(): string
  /** Fills all of a blank with a texture. */
  fillAll(texture: string): void
  /** Where a new layer goes if the garment has no model. */
  box(): Edges
  /** Only what is around the layers is others now. */
  look(): void
  /** Something was changed. `soon`: more of it comes. */
  changed(soon: boolean): void
  redraw(): void
  choosePicture(): void
  /** Pastes what Windows has. False: there was nothing. */
  paste(): Promise<boolean>
  decode: Decode
}

let host: Host
const setting = (name: string, usual: boolean) => (localStorage.getItem(name) ?? (usual ? 'yes' : 'no')) === 'yes'
let tab: Tab = 'shapes'
let query = ''
let font = fonts[0]
/** The color that was chosen last. */
let ink = ''
let picked: Item[] = []
/** What the next texture fills. Empty: what fits the selection. */
let reach: Reach | '' = ''
let frame: Frame = 'cloth'
let guides = true
let hold = true
let cloth: Cloth | null = null
/** For which print that is. */
let clothOf = ''
/** What of the print is on the screen: its upper left corner, and how much larger than all of it. */
let view = { x: 0, y: 0, zoom: 1 }
let hint: Spot | null = null
let lines: { x: number | null; y: number | null } = { x: null, y: null }
/** The frame someone drags around layers. */
let net: Edges | null = null

export function connect(to: Host): void {
  host = to
  guides = setting('guides', true)
  hold = setting('snap', true)
  document.addEventListener('keydown', event => { if (pressed(event)) event.preventDefault() })
  for (const kind of ['copy', 'cut'] as const) document.addEventListener(kind, event => {
    if (!active() || typing(event.target) || !picked.length) return
    clip = { items: picked.map(copyOf), mark: `Vice Clothes ${Date.now()}`, at: place() }
    event.clipboardData?.setData('text/plain', clip.mark)
    event.preventDefault()
    if (kind === 'cut') drop()
    panels()
  })
}

const items = (): Item[] => {
  const area = host.areas()?.[host.open().index]
  return area ? (host.open().side ? area.other : area.items) ?? [] : []
}
const place = () => `${host.open().index} ${host.open().side}`
const canvas = () => byId<HTMLCanvasElement>('studio-print')
/** The design step is on the page, and nothing is in front of it. */
export const active = () => !!canvas() && !host.busy() && !document.querySelector('dialog[open]')
const typing = (target: EventTarget | null) => target instanceof HTMLInputElement ? ['text', 'search', 'number'].includes(target.type) : false
const free = () => picked.filter(item => !item.locked)
/** Those of them that have a place. */
const movable = () => loose(free())
const reachNow = (): Reach => reach || (free().some(item => item.kind !== 'picture') ? 'layer' : 'section')
const copyOf = (item: Item): Item => ({ ...item })

// ---- undo ----

interface Before { areas: DraftArea[]; index: number; side: number; picked: number[] }
let past: Before[] = []
let future: Before[] = []
/** What the last step was for, so that one slider is one step. */
let doing = ''

function snapshot(): Before {
  const { index, side } = host.open()
  const areas = (host.areas() ?? []).map(area => ({ ...area, items: area.items.map(copyOf), other: area.other && area.other.map(copyOf), ...area.pattern && { pattern: structuredClone(area.pattern) } }))
  return { areas, index, side, picked: picked.map(item => items().indexOf(item)) }
}
/** Has to come before each change. Changes with the same name that follow each other are one. */
export function remember(what = ''): void {
  if (what && what === doing) return
  doing = what
  past.push(snapshot())
  if (past.length > 100) past.shift()
  future = []
}
export const settled = () => { doing = '' }
export function forget(): void {
  past = []
  future = []
  picked = []
  doing = ''
  view = { x: 0, y: 0, zoom: 1 }
}
function travel(from: Before[], to: Before[]): void {
  const areas = host.areas()
  const next = from.pop()
  if (!next || !areas) return
  to.push(snapshot())
  // What is saved of a print stays with it: it depends on the garment, not on the layers.
  next.areas.forEach((area, i) => { if (areas[i]) areas[i] = { ...area, kept: areas[i].kept } })
  doing = ''
  host.show(next.index, next.side)
  picked = next.picked.flatMap(i => items()[i] ?? [])
  host.redraw()
}

// ---- the panels ----

const zoneNames = { front: 'Front', back: 'Back', half: 'Front half', sleeve: 'Sleeve', leg: 'Leg', cap: 'Front', side: 'Side', shoe: 'Side', head: 'Mask', other: 'Garment' }
const here = () => clothOf === place() ? cloth : null
function spotGroups(): { name: string; spots: Spot[]; field: Field }[] {
  const now = here()
  if (!now) return []
  const all = now.fields.map(field => ({ name: zoneNames[zoneOf(now.type, now.name, field)], spots: spotsOn(field, zoneOf(now.type, now.name, field)), field })).filter(group => group.spots.length)
  return all.map((group, i) => {
    const same = all.filter(other => other.name === group.name)
    return same.length > 1 ? { ...group, name: `${group.name} ${all.slice(0, i + 1).filter(other => other.name === group.name).length}` } : group
  })
}
/** The piece of cloth that the selection is on. */
function fieldNow(at?: Point): Field | undefined {
  const { fields = [] } = here() ?? {}
  const [x, y] = at ?? (loose(picked).length ? middleOf(edgesOf(loose(picked))) : [0.5, 0.5])
  return fields.find(field => isCloth(field, x, y)) ?? fields[0]
}
export function state(): Studio {
  const field = fieldNow()
  return {
    tab, query, font, picked, reach: reachNow(), side: host.open().side, frame, guides, hold, undo: past.length > 0, redo: future.length > 0, paste: !!clip,
    spots: spotGroups(), scale: field ? { cm: field.cm, high: field.high, x: field.middle, y: Math.max(0, field.top) } : null,
  }
}
const fill = (id: string, content: string) => {
  const box = byId(id)
  if (!box) return
  // The place in a list, and the field in use, stay.
  const focused = box.contains(document.activeElement) ? document.activeElement as HTMLElement : null
  const again = focused && (focused.dataset.layer ? `[data-layer="${focused.dataset.layer}"]` : focused.dataset.do ? `[data-do="${focused.dataset.do}"]${focused.dataset.id ? `[data-id="${CSS.escape(focused.dataset.id)}"]` : ''}${focused.dataset.index ? `[data-index="${focused.dataset.index}"]` : ''}` : '')
  const top = box.querySelector('.layers')?.scrollTop ?? 0
  box.innerHTML = content
  const list = box.querySelector('.layers')
  if (list) list.scrollTop = top
  if (again) box.querySelector<HTMLElement>(again)?.focus({ preventScroll: true })
}
/** Draws all panels again. `tools` no: the fields someone uses stay as they are. */
function panels(tools = true): void {
  const print = host.print()
  if (!print) return
  const now = state()
  fill('studio-bar', renderBar(now))
  fill('studio-align', renderAlign(now, print))
  fill('studio-layers', renderLayers(items(), picked))
  if (tools) fill('studio-tools', renderTools(now, print))
  for (const one of print.places) {
    const label = byId(`clothes-spot-${one.index}`)?.parentElement?.querySelector('span')
    if (label) label.innerHTML = placeLabel(one)
  }
  const goal = byId<HTMLInputElement>(`clothes-reach-${now.reach}`)
  if (goal) goal.checked = true
  thumbs()
  wireRows()
  wireSpots()
}
function thumbs(): void {
  const all = items()
  document.querySelectorAll<HTMLCanvasElement>('canvas[data-layer-thumb]').forEach(small => {
    const item = all[Number(small.dataset.layerThumb)]
    if (!item) return
    const flat = { ...item, x: 0.5, y: 0.5, turn: 0, opacity: 1, cut: false, hidden: false, w: 0.86 / Math.max(1, tall(item) / item.w) }
    const next = document.createElement('canvas')
    next.width = next.height = small.width
    void drawItems(next.getContext('2d')!, [flat], small.width, host.decode).then(() => {
      const ctx = small.getContext('2d')!
      ctx.clearRect(0, 0, small.width, small.height)
      ctx.drawImage(next, 0, 0)
    })
  })
}
function swatches(): void {
  document.querySelectorAll<HTMLCanvasElement>('canvas[data-texture]').forEach(small => {
    const ctx = small.getContext('2d')!
    ctx.drawImage(textureTile(small.dataset.texture!, '#e8eeec', '#1f5248'), 0, 0, small.width, small.height)
  })
}
/** After each change: all that shows it. */
function changed(tools = true, soon = false): void {
  const area = host.areas()?.[host.open().index]
  if (area && area.mode !== 'picture' && items().length) {
    area.mode = 'picture'
    host.redraw()
    return
  }
  if (!soon) panels(tools)
  else numbers()
  host.changed(soon)
}
/** The numbers follow while something moves. */
function numbers(): void {
  if (picked.length !== 1) return
  const now = numbersOf(picked[0], state().scale)
  for (const [key, value] of Object.entries(now)) {
    const input = document.querySelector<HTMLInputElement>(`#studio-tools input[data-layer="${key}"]`)
    if (input && input !== document.activeElement) input.value = String(value)
  }
}
function choose(next: Item[], add = false): void {
  // Who is in a group brings all of it.
  const groups = new Set(next.flatMap(item => item.group ?? []))
  const all = items().filter(item => next.includes(item) || (item.group && groups.has(item.group)))
  picked = add ? all.every(item => picked.includes(item)) ? picked.filter(item => !all.includes(item)) : items().filter(item => picked.includes(item) || all.includes(item)) : all
  reach = ''
  settled()
  panels()
  host.look()
}

// ---- adding ----

function add(item: Item, share = 1): void {
  const area = host.areas()?.[host.open().index]
  if (!area || host.busy()) return
  remember()
  const [spot] = spotGroups()[0]?.spots ?? []
  const [left, top, right, bottom] = host.box()
  const room = spot && !spot.turn ? spot : { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top }
  const pull = pullOf(fieldNow([room.x, room.y]))
  const w = sized(Math.max(0.04, Math.min(room.w, room.h / item.ratio / pull) * share))
  const next = { ...item, x: Math.min(1, Math.max(0, room.x)), y: Math.min(1, Math.max(0, room.y)), w, stretch: pull }
  const all = items()
  all.push(next)
  picked = [next]
  reach = ''
  changed()
}
export function addPicture(src: string, ratio: number): void {
  add({ kind: 'picture', src, x: 0, y: 0, w: 0, ratio, turn: 0 })
}
const newText = (text: string): Item => measured({ kind: 'text', text, font, color: ink || host.ink(), outline: '', x: 0, y: 0, w: 0, ratio: 1, turn: 0 })
export function addText(text: string): void {
  add(newText(text), 0.7)
  const field = byId<HTMLInputElement>('studio-text')
  field?.focus({ preventScroll: true })
  field?.select()
}
function addShape(id: string, more: Partial<Item> = {}): void {
  const shape = shapeOf(id)
  if (shape) add({ kind: 'shape', shape: id, color: ink || host.ink(), x: 0, y: 0, w: 0, ratio: shape.h / shape.w, turn: 0, ...more }, 0.6)
}
/** Under all layers, on this whole part of the garment. */
function fillSection(id: string): void {
  if (!host.areas()?.[host.open().index]) return
  remember()
  const all = items()
  const old = all.find(item => item.base)
  if (old) Object.assign(old, { fill: 'texture', texture: id, hidden: undefined, color2: old.color2 ?? host.ink() })
  else lay(all, [{ kind: 'shape', shape: 'square', base: true, fill: 'texture', texture: id, color: host.ground(), color2: host.ink(), x: 0.5, y: 0.5, w: 1, ratio: 1, turn: 0 }])
  picked = all.filter(item => item.base)
  reach = 'section'
  changed()
}
function useTexture(id: string, to = reachNow()): void {
  if (to === 'section') return fillSection(id)
  if (to === 'garment') {
    if (!host.areas()) return
    remember()
    picked = []
    reach = 'garment'
    return host.fillAll(id)
  }
  const inks = free().filter(item => item.kind !== 'picture')
  if (!inks.length) {
    const color = ink || host.ink()
    addShape('square', { fill: 'texture', texture: id, color, color2: other(color) })
    return
  }
  remember()
  for (const item of inks) {
    item.color2 ??= other(item.color ?? '#ffffff')
    Object.assign(item, { fill: 'texture', texture: id })
  }
  changed()
}
/** Dark for a light color, and light for a dark one. */
function other(color: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16))
  return r * 0.3 + g * 0.6 + b * 0.1 > 110 ? '#141414' : '#ffffff'
}

/** Turns `item`, and keeps the shape and the size that `start` had on the garment, where a print can be pulled in one direction. */
function reshape(item: Item, start: Item, turn: number, from?: Field, to?: Field): void {
  item.turn = turn
  if (!from || !to) return
  const pull = (start.stretch ?? 1) * pullOf(to, turn) / pullOf(from, start.turn)
  item.stretch = Math.abs(pull - 1) < 0.001 ? undefined : pull
  if (from === to) item.w = sized(start.w * lengths(from, start.turn)[0] / lengths(to, turn)[0])
}

// ---- what is done with the selection ----

let clip: { items: Item[]; mark: string; at: string } | null = null

/** Layers with new group numbers, so that they are no part of the old ones. */
function fresh(some: Item[]): Item[] {
  let next = Math.max(0, ...items().map(item => item.group ?? 0))
  const known = new Map<number, number>()
  return some.map(item => {
    if (!item.group) return copyOf(item)
    if (!known.has(item.group)) known.set(item.group, ++next)
    return { ...item, group: known.get(item.group) }
  })
}
function put(some: Item[], by = 0): void {
  if (!some.length) return
  remember()
  const next = fresh(some)
  if (by) moveBy(loose(next), by, by)
  lay(items(), next)
  picked = next
  reach = ''
  changed()
}
/** Whether layers were copied here. */
export const copied = () => !!clip
/** The copied layers, or a picture from another program. */
export function paste(text: string, file: Blob | undefined, usePicture: (file: Blob) => void): boolean {
  if (!active()) return false
  if (clip && text === clip.mark) put(clip.items, clip.at === place() ? 0.03 : 0)
  else if (file) usePicture(file)
  else return false
  return true
}
function drop(): void {
  const gone = new Set(free())
  if (!gone.size) return
  remember()
  const all = items()
  all.splice(0, all.length, ...all.filter(item => !gone.has(item)))
  picked = []
  changed()
}
/** Moves the selection up or down among the layers. */
function raise(way: number, all = false): void {
  const list = items()
  const some = list.filter(item => picked.includes(item))
  if (!some.length) return
  const rest = list.filter(item => !picked.includes(item))
  const edge = way > 0 ? list.indexOf(some.at(-1)!) : list.indexOf(some[0])
  const passed = way > 0 ? list.slice(edge + 1).find(item => !picked.includes(item)) : list.slice(0, edge).findLast(item => !picked.includes(item))
  if (!passed && !all) return
  const at = all ? way > 0 ? rest.length : 0 : rest.indexOf(passed!) + (way > 0 ? 1 : 0)
  remember(all ? '' : 'raise')
  list.splice(0, list.length, ...rest.slice(0, at), ...some, ...rest.slice(at))
  lay(list, [])
  changed()
}
/** Groups count as one, so that what is in them stays together. */
function units(some: Item[]): Item[][] {
  const made = new Map<unknown, Item[]>()
  for (const item of some) {
    const key = item.group ?? item
    made.set(key, [...made.get(key) ?? [], item])
  }
  return [...made.values()]
}
/** The selection, or without one all that is seen. */
const meant = () => picked.length ? movable() : loose(items()).filter(item => !item.locked && !item.hidden)

function clothFrame(some: Item[]): { frame: Edges; center: Point } {
  const [x, y] = middleOf(edgesOf(some))
  const field = fieldNow([x, y])
  if (!field) return { frame: [0, 0, 1, 1], center: [0.5, 0.5] }
  const [left, right] = edgesAt(field, y) ?? [field.middle - field.width / 2, field.middle + field.width / 2]
  const inside = (value: number) => Math.min(1, Math.max(0, value))
  const [top, bottom] = [inside(field.top), inside(field.bottom)]
  return { frame: [inside(left), top, inside(right), bottom], center: [field.middle, (top + bottom) / 2] }
}
function lineUp(how: Align): void {
  const some = meant()
  if (!some.length) return
  remember()
  const each = some.length > 1 && picked.length > 1 && frame === 'each'
  if (each) align(units(some), how, edgesOf(some))
  else {
    const { frame: edges, center } = frame !== 'print' && here() ? clothFrame(some) : { frame: [0, 0, 1, 1] as Edges, center: [0.5, 0.5] as Point }
    align([some], how, edges, center)
  }
  changed()
}
/** To another part of the garment, as large as it is here: to the same place where that part is like this one, else to its usual one. */
async function send(to: number): Promise<void> {
  const areas = host.areas()
  const [fills, some] = [picked.filter(item => item.base).map(copyOf), loose(picked).map(copyOf)]
  if (!areas?.[to] || !(some.length + fills.length)) return
  const [from, names, own] = [fieldNow(), host.print()?.places ?? [], here()]
  const next = await host.cloth(to, 0)
  const goal = next?.fields[0]
  remember()
  if (from && goal && own && some.length) {
    const kind = (cloth: Cloth, field: Field) => { const zone = zoneOf(cloth.type, cloth.name, field); return zone === 'back' ? 'front' : zone }
    const start = some.map(copyOf)
    const center = middleOf(edgesOf(some))
    scaleTo(some, start, center, from.cm / goal.cm)
    some.forEach((item, i) => reshape(item, start[i], item.turn, from, goal))
    if (kind(own, from) === kind(next, goal)) {
      const scale = from.cm / goal.cm
      some.forEach((item, i) => {
        item.x = goal.middle + (start[i].x - from.middle) * scale
        item.y = goal.top + (start[i].y - from.top) * from.high / goal.high
      })
      const side = (index: number) => /^(left|right)\b/i.exec(names.find(place => place.index === index)?.name ?? '')?.[0].toLowerCase()
      const [a, b] = [side(host.open().index), side(to)]
      if (a && b && a !== b) mirror(some, goal.middle)
      for (const item of some) [item.x, item.y] = [Math.min(1, Math.max(0, item.x)), Math.min(1, Math.max(0, item.y))]
    } else {
      const [spot] = spotsOn(goal, zoneOf(next.type, next.name, goal))
      const [left, top, right, bottom] = edgesOf(some)
      if (spot && (right - left > spot.w || bottom - top > spot.h)) fitInto(some, spot)
      else if (spot) moveBy(some, spot.x - (left + right) / 2, spot.y - (top + bottom) / 2)
    }
  }
  areas[to].mode = 'picture'
  host.show(to, 0)
  const made = fresh([...fills, ...some])
  lay(items(), made)
  picked = made
  host.redraw()
}

// ---- fields ----

/** A field of the panels. False: it is not one of these. `done` is the end of an edit. */
export function edit(input: HTMLInputElement | HTMLSelectElement, done: boolean): boolean {
  const { layer: key, unit } = input.dataset
  if (!key) return false
  const { value } = input
  const yes = input instanceof HTMLInputElement && input.checked
  const area = host.areas()?.[host.open().index]
  if (!area || host.busy()) return true
  if (unit && input.nextElementSibling) input.nextElementSibling.textContent = `${value}${unit}`
  switch (key) {
    case 'query':
      query = value
      if (byId('studio-shapes')) byId('studio-shapes')!.innerHTML = renderShapes(query)
      return true
    case 'next-font':
      font = value
      palette()
      return true
    case 'guides':
    case 'hold':
      if (key === 'guides') guides = yes
      else hold = yes
      localStorage.setItem(key === 'hold' ? 'snap' : key, yes ? 'yes' : 'no')
      host.look()
      return true
    case 'frame': frame = value as Frame; return true
    case 'send': if (done && value) void send(Number(value)).catch(fail); return true
    case 'size':
      remember('size')
      area.size = Number(value) / 100
      clothOf = ''
      if (done) { settled(); void findCloth() }
      host.changed(!done)
      return true
    case 'split':
      if (!done) return true
      remember()
      area.other = yes ? host.theirs(host.open().index).map(copyOf) : null
      if (!yes) host.show(host.open().index, 0)
      picked = []
      host.redraw()
      return true
  }
  const some = free()
  if (!some.length) { panels(); return true }
  const same = JSON.stringify(some.map(item => read(item, key)))
  const old = some.map(copyOf)
  for (const item of some) write(item, key, value, yes)
  // Nothing was changed: the end of an edit says the same once more.
  if (JSON.stringify(some.map(item => read(item, key))) !== same) {
    const now = some.map(copyOf)
    some.forEach((item, i) => put_back(item, old[i]))
    remember(`${key} ${place()}`)
    some.forEach((item, i) => put_back(item, now[i]))
    if (key === 'color') ink = value
  } else if (!done) return true
  if (done) settled()
  // Replacing the fields would close the window with the colors.
  const open = input.matches('[type=color], [type=text], [type=number], [type=range]')
  if (done && !open) changed()
  else {
    changed(false, !done)
    numbers()
    if (!done && key === 'text') { fill('studio-layers', renderLayers(items(), picked)); thumbs(); wireRows() }
  }
  return true
}
function put_back(item: Item, as: Item): void {
  for (const key of Object.keys(item)) if (!(key in as)) delete item[key as keyof Item]
  Object.assign(item, as)
}
const read = (item: Item, key: string) => JSON.stringify(['w', 'h', 'x', 'y', 'turn'].includes(key) ? [item.w, item.stretch, item.x, item.y, item.turn] : { ...item, src: 0, whole: 0 })

function write(item: Item, key: string, value: string, yes: boolean): void {
  const number = Number(value)
  const scale: NonNullable<Studio['scale']> = state().scale ?? { cm: 100, x: 0.5, y: 0 }
  const { cm, high = cm, x, y } = scale
  const [wide, long] = lengths(scale, item.turn)
  if (item.kind === 'text' && ['text', 'font', 'space', 'bend'].includes(key)) {
    const before = measure(item)
    Object.assign(item, key === 'text' || key === 'font' ? { [key]: value } : { [key]: number || undefined })
    Object.assign(item, measured(item, before))
    return
  }
  const inks = item.kind !== 'picture'
  switch (key) {
    case 'w': if (number > 0) item.w = sized(number / wide); break
    case 'h': if (number > 0) item.stretch = Math.min(20, Math.max(0.05, number / long / (item.w * item.ratio))); break
    case 'x': if (value) item.x = Math.min(1, Math.max(0, number / cm + x)); break
    case 'y': if (value) item.y = Math.min(1, Math.max(0, number / high + y)); break
    case 'turn': reshape(item, { ...item }, number, fieldNow(), fieldNow()); break
    case 'opacity': item.opacity = number >= 100 ? undefined : number / 100; break
    case 'cut': item.cut = yes || undefined; break
    case 'color': case 'color2': case 'texture': if (inks) item[key] = value; break
    case 'way': case 'grain': case 'thick': if (inks) item[key] = number; break
    case 'clear': if (inks) item.clear = yes || undefined; break
    case 'outlined': if (inks) item.outline = yes ? other(item.color ?? '#ffffff') : ''; break
    case 'outline': if (inks && item.outline) item.outline = value; break
  }
}

/** What the buttons do, by the name behind `l-`. */
export function act(name: string, from?: HTMLElement): void {
  const { id = '', index = '' } = from?.dataset ?? {}
  if (host.busy()) return
  const all = items()
  const item = all[Number(index)]
  switch (name) {
    case 'tab': tab = id as Tab; palette(); break
    case 'picture': host.choosePicture(); break
    case 'shape': addShape(id); break
    case 'letter': add(newText(id), 0.6); break
    case 'words': addText('Text'); break
    case 'texture': useTexture(id); break
    case 'reach': reach = id as Reach; break
    case 'paste': void pasteNow().catch(fail); break
    case 'clear': remember(); items().length = 0; picked = []; changed(); break
    case 'side': {
      const print = host.print()
      if (print && print.who !== id) { picked = []; host.show(host.open().index, 1 - host.open().side); host.redraw() }
      break
    }
    case 'undo': travel(past, future); break
    case 'redo': travel(future, past); break
    case 'zoom': zoomTo(Number(id) ? view.zoom * Number(id) : 1); break
    case 'spot': {
      const group = spotGroups()[Number(index)]
      const spot = group?.spots.find(spot => spot.id === id)
      const some = meant()
      if (!spot || !some.length) break
      remember()
      const now = fieldNow()
      for (const one of some) reshape(one, { ...one }, some.length === 1 ? spot.turn ?? 0 : one.turn, now, group.field)
      fitInto(some, spot)
      changed()
      break
    }
    case 'align': lineUp(id as Align); break
    case 'spread': remember(); spread(units(movable()), id === 'down'); changed(); break
    case 'mirror': {
      const field = fieldNow()
      const next = fresh(loose(picked))
      if (!next.length) break
      mirror(next, field?.middle ?? 0.5)
      // On the middle itself it would lie on the first one.
      put(next)
      break
    }
    case 'pick': if (item) { if (item.group && picked.includes(item) && picked.length > 1) { picked = [item]; panels(); host.look() } else choose([item], keys.shift || keys.ctrl) } break
    case 'hide': case 'lock':
      if (!item) break
      remember()
      if (name === 'hide') item.hidden = !item.hidden || undefined
      else item.locked = !item.locked || undefined
      changed()
      break
    case 'fill': {
      remember()
      for (const one of free()) {
        if (one.kind === 'picture') continue
        one.fill = id === 'color' ? undefined : id as Fill
        if (one.fill) one.color2 ??= other(one.color ?? '#ffffff')
        if (one.fill === 'texture') one.texture ??= 'stripes'
      }
      changed()
      break
    }
    case 'flip': {
      const some = movable()
      if (!some.length) break
      remember()
      const [x, y] = middleOf(edgesOf(some))
      if (some.length === 1) id === 'x' ? some[0].flipX = !some[0].flipX || undefined : some[0].flipY = !some[0].flipY || undefined
      else mirror(some, id === 'x' ? x : null, id === 'y' ? y : null)
      changed()
      break
    }
    case 'raise': raise(Number(id)); break
    case 'twice': put(loose(picked), 0.03); break
    case 'drop': drop(); break
    case 'together': case 'apart': {
      if (picked.length < 2 && name === 'together') break
      remember()
      const group = name === 'together' ? Math.max(0, ...all.map(item => item.group ?? 0)) + 1 : undefined
      for (const one of loose(picked)) one.group = group
      changed()
      break
    }
    case 'cutout': {
      const [one] = picked
      if (one?.kind !== 'picture') break
      const before = copyOf(one)
      void cutOut(one).then(() => {
        const after = copyOf(one)
        put_back(one, before)
        remember()
        put_back(one, after)
        changed()
      }).catch(fail)
      break
    }
    case 'copy': {
      const area = host.areas()?.[host.open().index]
      if (!area) break
      remember()
      if (host.open().side) area.other = area.items.map(copyOf)
      else area.items = (area.other ?? []).map(copyOf)
      changed()
      break
    }
  }
}
function palette(): void {
  const box = document.querySelector('.palette')
  if (!box) return
  box.innerHTML = renderPalette(state(), host.print()?.blank)
  swatches()
}

/** Takes out what is connected to the edge and has its color, or puts it back. */
async function cutOut(item: Item): Promise<void> {
  if (item.whole) {
    item.src = item.whole
    delete item.whole
    return
  }
  const picture = await host.decode(item.src!)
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
/** Photos are large as PNG. */
export function small(canvas: HTMLCanvasElement): string {
  const data = canvas.toDataURL('image/png')
  return data.length < 1.5e6 ? data : canvas.toDataURL('image/webp', 0.95)
}

// ---- keys ----

const keys = { shift: false, ctrl: false }
addEventListener('pointerdown', event => { keys.shift = event.shiftKey; keys.ctrl = event.ctrlKey }, true)
const WAYS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

function pressed(event: KeyboardEvent): boolean {
  keys.shift = event.shiftKey
  keys.ctrl = event.ctrlKey
  if (!active() || typing(event.target)) return false
  const key = event.key.toLowerCase()
  if (event.ctrlKey && !event.altKey) {
    if (key === 'z') act(event.shiftKey ? 'redo' : 'undo')
    else if (key === 'y') act('redo')
    else if (key === 'd') act('twice')
    else if (key === 'g') act(event.shiftKey ? 'apart' : 'together')
    else if (key === 'a') choose(loose(items()).filter(item => !item.locked && !item.hidden))
    else return false
    return true
  }
  if (event.altKey) return false
  if (key === '[' || key === ']') { raise(key === ']' ? 1 : -1); return true }
  if (key === '{' || key === '}') { raise(key === '}' ? 1 : -1, true); return true }
  if ((key === 'delete' || key === 'backspace') && picked.length) { drop(); return true }
  if (key === 'escape' && picked.length) { choose([]); return true }
  const way = WAYS[event.key]
  // Other fields use the arrows themselves.
  if (!way || !movable().length || (event.target instanceof Element && event.target.matches('input, select, #clothes-worn'))) return false
  remember('arrows')
  // Half a centimeter with Shift, else a millimeter.
  const step = (event.shiftKey ? 5 : 1) / (fieldNow()?.cm ?? 50) * 0.2
  moveBy(movable(), way[0] * step, way[1] * step)
  changed()
  return true
}

// ---- the print ----

/** Room around the print for the tapes and for handles that are outside of it, as a part of the canvas. */
const MARGIN = 0.055
const HANDLE = 6
const span = () => 1 / (1 - 2 * MARGIN) / view.zoom
/** Where the canvas begins, in parts of the print. */
const origin = () => [view.x - MARGIN * span(), view.y - MARGIN * span()]

function zoomTo(zoom: number, [x, y]: Point = [0.5, 0.5], at: Point = [0.5, 0.5]): void {
  view.zoom = Math.min(10, Math.max(1, zoom))
  // What is below the pointer stays there.
  view.x = x - at[0] * span() + MARGIN * span()
  view.y = y - at[1] * span() + MARGIN * span()
  keepView()
  host.look()
}
function keepView(): void {
  const most = 1 - (1 - 2 * MARGIN) * span()
  view.x = Math.min(Math.max(0, most), Math.max(0, view.x))
  view.y = Math.min(Math.max(0, most), Math.max(0, view.y))
}

let painting = 0
export async function paint(): Promise<void> {
  const box = canvas()
  if (!box || !host.print()) return
  const turn = ++painting
  const dots = devicePixelRatio
  const px = Math.min(1600, Math.round(box.clientWidth * dots)) || 640
  const unit = px / span()
  const [left, top] = origin()
  const next = document.createElement('canvas')
  next.width = next.height = px
  const ctx = next.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(-left * unit, -top * unit)
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, unit, unit)
  ctx.clip()
  await host.below(ctx, unit)
  shade(ctx, unit)
  const print = host.print()
  // On a blank, a fill is a part of the cloth.
  await drawItems(ctx, print?.mode === 'picture' ? print.blank ? loose(items()) : items() : [], unit, host.decode)
  ctx.restore()
  if (turn !== painting) return
  marks(ctx, unit, dots)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (guides) tapes(ctx, px, unit, dots)
  if (box.width !== px) box.width = box.height = px
  const to = box.getContext('2d')!
  to.clearRect(0, 0, px, px)
  to.drawImage(next, 0, 0)
}

const shades = new WeakMap<Field, HTMLCanvasElement>()
/** Darkens what is not on the garment. */
function shade(ctx: CanvasRenderingContext2D, unit: number): void {
  const now = here()
  if (!now || now.blank || !now.all.length) return
  const [first] = now.all
  let made = shades.get(first)
  if (!made) {
    const cells = Math.sqrt(first.cloth.length) / 3
    made = document.createElement('canvas')
    made.width = made.height = cells
    const image = new ImageData(cells, cells)
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      const at = (y + cells) * cells * 3 + x + cells
      image.data.set([6, 19, 15, now.all.some(field => field.cloth[at]) ? 0 : 190], (y * cells + x) * 4)
    }
    made.getContext('2d')!.putImageData(image, 0, 0)
    shades.set(first, made)
  }
  ctx.drawImage(made, 0, 0, unit, unit)
}

function marks(ctx: CanvasRenderingContext2D, unit: number, dots: number): void {
  const path = (points: Point[], close = true) => {
    ctx.beginPath()
    points.forEach(([x, y], i) => i ? ctx.lineTo(x * unit, y * unit) : ctx.moveTo(x * unit, y * unit))
    if (close) ctx.closePath()
  }
  const stroke = (color: string, width: number, dash: number[] = []) => {
    ctx.setLineDash(dash.map(long => long * dots))
    ctx.strokeStyle = color
    ctx.lineWidth = width * dots
    ctx.stroke()
  }
  const both = (color: string, dash?: number[]) => { stroke('#0009', 3); stroke(color, 1.4, dash) }
  path([[0, 0], [1, 0], [1, 1], [0, 1]])
  stroke('#ffffff59', 1)
  const field = fieldNow()
  if (guides && field) {
    path([[field.middle, Math.max(0, field.top)], [field.middle, Math.min(1, field.bottom)]], false)
    stroke('#0006', 2.4)
    stroke('#f3c62f', 1, [6, 5])
  }
  if (hint) {
    const { x, y, w, h, turn = 0 } = hint
    path(corners({ kind: 'shape', x, y, w, ratio: h / w, turn }))
    both('#f3c62f', [5, 4])
  }
  for (const [x, y] of [[lines.x, null], [null, lines.y]] as const) {
    if (x === null && y === null) continue
    path(x !== null ? [[x, 0], [x, 1]] : [[0, y!], [1, y!]], false)
    both('#ff5fa2')
  }
  if (net) {
    path([[net[0], net[1]], [net[2], net[1]], [net[2], net[3]], [net[0], net[3]]])
    both('#ffffff', [4, 3])
  }
  const some = loose(picked)
  if (!some.length) return
  if (some.length > 1) for (const item of some) { path(corners(item)); stroke('#ffffffa6', 1) }
  const shape = outlineOf()
  path(shape)
  both('#ffffff', free().length ? [] : [3, 4])
  for (const { at: [x, y], kind } of handles(unit / dots)) {
    ctx.setLineDash([])
    ctx.beginPath()
    if (kind === 'turn') {
      const [[a, b], [c, d]] = shape
      ctx.moveTo((a + c) / 2 * unit, (b + d) / 2 * unit)
      ctx.lineTo(x * unit, y * unit)
      stroke('#ffffff', 1.4)
      ctx.beginPath()
    }
    ctx.arc(x * unit, y * unit, (kind === 'side-x' || kind === 'side-y' ? HANDLE - 1.5 : HANDLE) * dots, 0, 7)
    ctx.fillStyle = kind === 'turn' ? '#f3c62f' : '#ffffff'
    ctx.fill()
    stroke('#14211e', 1.4)
  }
}
/** The corners of the selection. That of one layer is turned with it. */
function outlineOf(): Point[] {
  const some = loose(picked)
  if (some.length === 1) return corners(some[0])
  const [left, top, right, bottom] = edgesOf(some)
  return [[left, top], [right, top], [right, bottom], [left, bottom]]
}
interface Handle { at: Point; kind: 'corner' | 'side-x' | 'side-y' | 'turn' }
/** `unit`: how many pixels the print is wide on the screen. */
function handles(unit: number): Handle[] {
  const some = loose(picked)
  if (!some.length || free().length < picked.length) return []
  const all = outlineOf()
  const middle = (i: number, k: number): Point => [(all[i][0] + all[k][0]) / 2, (all[i][1] + all[k][1]) / 2]
  const long = (i: number, k: number) => Math.hypot(all[i][0] - all[k][0], all[i][1] - all[k][1]) * unit
  const [top, bottom] = [middle(0, 1), middle(2, 3)]
  const away = Math.hypot(top[0] - bottom[0], top[1] - bottom[1]) || 1
  const angle = some.length === 1 ? (some[0].turn - 90) * Math.PI / 180 : -Math.PI / 2
  const out = 26 / unit
  let knob: Point = [top[0] + Math.cos(angle) * out, top[1] + Math.sin(angle) * out]
  const [left, over] = origin()
  // At the edge of the canvas it would be out of reach, so it goes inside.
  if (knob[0] < left || knob[1] < over || knob[0] > left + span() || knob[1] > over + span()) knob = [top[0] - (top[0] - bottom[0]) / away * -out, top[1] - (top[1] - bottom[1]) / away * out]
  const one = some.length === 1
  return [
    ...all.map((at): Handle => ({ at, kind: 'corner' })),
    ...one && long(0, 1) > 46 ? [{ at: top, kind: 'side-y' as const }, { at: bottom, kind: 'side-y' as const }] : [],
    ...one && long(1, 2) > 46 ? [{ at: middle(1, 2), kind: 'side-x' as const }, { at: middle(3, 0), kind: 'side-x' as const }] : [],
    { at: knob, kind: 'turn' },
  ]
}

/** Two measuring tapes: across from the middle of the garment, and down from its upper edge. */
function tapes(ctx: CanvasRenderingContext2D, px: number, unit: number, dots: number): void {
  const field = fieldNow()
  if (!field) return
  const wide = 15 * dots
  const [left, top] = origin()
  const zero = [(field.middle - left) * unit, (Math.max(0, field.top) - top) * unit]
  ctx.font = `600 ${9.5 * dots}px Bahnschrift, 'Segoe UI', sans-serif`
  ctx.textBaseline = 'middle'
  for (const down of [false, true]) {
    const cm = unit / (down ? field.high : field.cm)
    const step = [1, 2, 5, 10, 20].find(step => step * cm > 5 * dots) ?? 50
    const name = [1, 2, 5, 10, 20, 50].find(name => name >= step && name * cm > 30 * dots && name % step === 0) ?? step * 5
    ctx.save()
    if (down) ctx.transform(0, 1, 1, 0, 0, 0)
    ctx.fillStyle = '#f3c62f'
    ctx.fillRect(0, 0, px, wide)
    ctx.fillStyle = '#211a00'
    const from = zero[down ? 1 : 0]
    for (let i = Math.ceil((wide - from) / cm / step); from + i * step * cm < px; i++) {
      const at = from + i * step * cm
      const named = i * step % name === 0
      ctx.fillRect(at, 0, dots, named ? wide : wide * 0.35)
      if (!named) continue
      ctx.save()
      ctx.translate(at + 3 * dots, wide * 0.6)
      // Along the side the numbers would be mirrored.
      if (down) { ctx.translate(ctx.measureText(String(Math.abs(i * step))).width / 2 + dots, 0); ctx.transform(0, 1, 1, 0, 0, 0); ctx.textAlign = 'center'; ctx.scale(0.86, 0.86) }
      ctx.fillText(String(Math.abs(i * step)), 0, 0)
      ctx.restore()
    }
    ctx.restore()
  }
  ctx.fillStyle = '#f3c62f'
  ctx.fillRect(0, 0, wide, wide)
  ctx.fillStyle = '#211a00'
  ctx.textAlign = 'center'
  ctx.fillText('cm', wide / 2, wide / 2)
}

/** The lines that a layer holds at: the middle and the edges of the cloth, and the other layers. */
function linesFor(some: Item[], [x, y]: Point): { across: number[]; down: number[] } {
  const field = fieldNow([x, y])
  const across = field ? [field.middle, ...edgesAt(field, y) ?? []] : [0.5]
  const down = field ? [field.top, field.bottom, (field.top + field.bottom) / 2] : [0.5]
  for (const item of items()) {
    if (some.includes(item) || item.hidden || item.base) continue
    const [left, top, right, bottom] = edgesOf([item])
    across.push((left + right) / 2, left, right)
    down.push((top + bottom) / 2, top, bottom)
  }
  const inside = (value: number) => value > 0.001 && value < 0.999
  return { across: across.filter(inside), down: down.filter(inside) }
}

function wire(box: HTMLCanvasElement): void {
  const at = (event: MouseEvent): Point => {
    const { left, top, width } = box.getBoundingClientRect()
    const [x, y] = origin()
    return [x + (event.clientX - left) / width * span(), y + (event.clientY - top) / width * span()]
  }
  const unit = () => box.clientWidth / span()
  const under = ([x, y]: Point) => loose(items()).findLast(item => !item.hidden && !item.locked && covers(item, x, y))
  const handleAt = ([x, y]: Point) => handles(unit()).findLast(handle => Math.hypot(handle.at[0] - x, handle.at[1] - y) * unit() < HANDLE + 4)
  const cursor = (event: PointerEvent) => {
    const point = at(event)
    const handle = handleAt(point)
    if (!handle) return under(point) ? 'move' : 'default'
    if (handle.kind === 'turn') return 'grab'
    const [x, y] = middleOf(edgesOf(loose(picked)))
    const angle = ((Math.atan2(handle.at[1] - y, handle.at[0] - x) * 180 / Math.PI + 360) % 180 + 22.5) % 180
    return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.floor(angle / 45)]
  }
  /** Follows the pointer until the button is up. `end` gets whether it moved at all. */
  const follow = (event: PointerEvent, move: (event: PointerEvent) => void, end: (moved: boolean) => void) => {
    box.setPointerCapture(event.pointerId)
    let moved = false
    box.onpointermove = next => {
      if (!moved && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 3) return
      moved = true
      move(next)
    }
    box.onpointerup = box.onpointercancel = () => {
      box.onpointerup = box.onpointercancel = null
      box.onpointermove = hover
      lines = { x: null, y: null }
      net = null
      settled()
      end(moved)
    }
  }
  const hover = (event: PointerEvent) => { box.style.cursor = cursor(event) }
  box.onpointermove = hover
  box.onpointerdown = event => {
    if (host.busy()) return
    const start = at(event)
    const [startX, startY] = start
    if (event.button === 1) {
      event.preventDefault()
      const from = { ...view }
      follow(event, move => {
        view.x = from.x - (move.clientX - event.clientX) / unit()
        view.y = from.y - (move.clientY - event.clientY) / unit()
        keepView()
        host.look()
      }, () => host.look())
      return
    }
    if (event.button || host.print()?.mode !== 'picture') return
    const handle = handleAt(start)
    if (handle) {
      const some = movable()
      const from = some.map(copyOf)
      const center: Point = some.length === 1 ? [some[0].x, some[0].y] : middleOf(edgesOf(some))
      const reach = Math.max(0.004, Math.hypot(startX - center[0], startY - center[1]))
      const angle = Math.atan2(startY - center[1], startX - center[0])
      follow(event, move => {
        remember('handle')
        const [x, y] = at(move)
        if (handle.kind === 'corner') scaleTo(some, from, center, Math.hypot(x - center[0], y - center[1]) / reach)
        else if (handle.kind === 'turn') {
          let by = (Math.atan2(y - center[1], x - center[0]) - angle) * 180 / Math.PI
          const first = from[0].turn
          const step = move.shiftKey ? 15 : 45
          const near = Math.round((first + by) / step) * step - first
          if (move.shiftKey || (hold && !move.altKey && Math.abs(near - by) < 3)) by = near
          turnTo(some, from, center, by)
          const field = fieldNow(center)
          some.forEach((item, i) => reshape(item, from[i], item.turn, field, field))
        } else {
          const [item] = some
          const [a, b] = within(from[0], x, y)
          const high = tall(from[0])
          if (handle.kind === 'side-x') {
            item.w = sized(Math.abs(a) * 2)
            item.stretch = Math.min(50, Math.max(0.02, high / (item.w * item.ratio)))
          } else item.stretch = Math.min(50, Math.max(0.02, Math.abs(b) * 2 / (item.w * item.ratio)))
        }
        changed(false, true)
      }, moved => moved && changed())
      return
    }
    const inside = picked.length > 0 && movable().some(item => covers(item, startX, startY))
    const top = under(start)
    const more = event.shiftKey || event.ctrlKey
    if (more && top) { choose([top], true); return }
    if (!inside && !top) {
      const before = more ? picked : []
      if (!more && picked.length) choose([])
      follow(event, move => {
        const [x, y] = at(move)
        net = [Math.min(startX, x), Math.min(startY, y), Math.max(startX, x), Math.max(startY, y)]
        const caught = loose(items()).filter(item => {
          const [left, up, right, bottom] = edgesOf([item])
          return !item.hidden && !item.locked && left < net![2] && right > net![0] && up < net![3] && bottom > net![1]
        })
        picked = items().filter(item => before.includes(item) || caught.includes(item) || caught.some(other => other.group && other.group === item.group))
        host.look()
      }, () => { panels(); host.look() })
      return
    }
    if (!inside) choose([top!])
    const some = movable()
    const from = some.map(copyOf)
    const [left, up, right, bottom] = edgesOf(some)
    follow(event, move => {
      remember('drag')
      let [dx, dy] = [at(move)[0] - startX, at(move)[1] - startY]
      // With Shift it goes straight.
      if (move.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0
      let [x, y]: [Hold | null, Hold | null] = [null, null]
      if (hold && !move.altKey) {
        const near = linesFor(some, [(left + right) / 2 + dx, (up + bottom) / 2 + dy])
        const reach = 7 / unit()
        x = holdAt(left + dx, right + dx, near.across, reach)
        y = holdAt(up + dy, bottom + dy, near.down, reach)
      }
      lines = { x: x && x.line, y: y && y.line }
      some.forEach((item, i) => { [item.x, item.y] = [from[i].x, from[i].y] })
      moveBy(some, dx + (x?.by ?? 0), dy + (y?.by ?? 0))
      changed(false, true)
    }, moved => {
      if (moved) changed()
      // A click on what lies above the selection chooses that.
      else if (inside && top && !picked.includes(top)) choose([top])
      else host.look()
    })
  }
  box.onauxclick = event => event.preventDefault()
  box.ondblclick = event => {
    const item = under(at(event))
    if (item?.kind !== 'text') return
    const field = byId<HTMLInputElement>('studio-text')
    field?.focus()
    field?.select()
  }
  box.onwheel = event => {
    if (event.ctrlKey) {
      event.preventDefault()
      const { left, top, width } = box.getBoundingClientRect()
      zoomTo(view.zoom * Math.exp(-event.deltaY / 500), at(event), [(event.clientX - left) / width, (event.clientY - top) / width])
    } else if (view.zoom > 1) {
      event.preventDefault()
      const [x, y] = event.shiftKey ? [event.deltaY, 0] : [event.deltaX, event.deltaY]
      view.x += x / unit()
      view.y += y / unit()
      keepView()
      host.look()
    }
  }
}

/** Asks Windows for what was copied, as Ctrl+V does. */
async function pasteNow(): Promise<void> {
  if (await host.paste()) return
  throw new Error('No picture to paste. For a copied file, press Ctrl+V.')
}
/** What the right mouse button offers here. */
export function menu(event: MouseEvent): Entry[] {
  const target = event.target as Element
  if (!active()) return []
  const cloth = target.closest<HTMLElement>('[data-do="l-texture"]')?.dataset.id
  if (cloth) {
    return [
      { name: 'Fill layer', run: () => useTexture(cloth, 'layer'), off: !free().some(item => item.kind !== 'picture') },
      { name: host.print()?.blank ? 'Fill section' : 'Fill print', run: () => useTexture(cloth, 'section') },
      ...host.print()?.blank ? [{ name: 'Fill garment', run: () => useTexture(cloth, 'garment') }] : [],
    ]
  }
  const row = target.closest<HTMLElement>('#studio-layers [data-row]')
  const box = canvas()!
  if (!row && target !== box) return target.closest('.mat, .pile, .table') ? nothing() : []
  let item = row ? items()[Number(row.dataset.row)] : undefined
  if (!row && host.print()?.mode === 'picture') {
    const { left, top, width } = box.getBoundingClientRect()
    const [x, y] = origin()
    const [atX, atY] = [x + (event.clientX - left) / width * span(), y + (event.clientY - top) / width * span()]
    // From the keyboard it is for the selection.
    item = event.detail === 0 && event.button !== 2 ? picked[0] : loose(items()).findLast(item => !item.hidden && covers(item, atX, atY))
  }
  if (!item) { if (picked.length) choose([]); return nothing() }
  if (!picked.includes(item)) choose([item])
  const all = [...picked]
  const some = loose(all)
  const every = (key: 'cut' | 'locked' | 'hidden') => all.every(one => one[key])
  const flag = (key: 'cut' | 'locked' | 'hidden') => () => {
    const on = !every(key) || undefined
    remember()
    for (const one of all) one[key] = on
    changed()
  }
  const none = !some.length
  const stuck = !free().length
  const own = [
    { name: 'Lock', run: flag('locked'), on: every('locked') },
    { name: 'Hide', run: flag('hidden'), on: every('hidden') },
    null,
    { name: 'Delete', run: drop, keys: 'Del', off: stuck },
  ]
  if (none) return own
  const together = some.length > 1 && some.every(one => one.group && one.group === some[0].group)
  return [
    { name: 'Copy', run: () => document.execCommand('copy'), keys: 'Ctrl+C' },
    { name: 'Paste', run: pasteNow, keys: 'Ctrl+V' },
    { name: 'Duplicate', run: () => act('twice'), keys: 'Ctrl+D' },
    null,
    { name: 'Bring to front', run: () => raise(1, true), keys: 'Shift+]' },
    { name: 'Bring forward', run: () => raise(1), keys: ']' },
    { name: 'Send backward', run: () => raise(-1), keys: '[' },
    { name: 'Send to back', run: () => raise(-1, true), keys: 'Shift+[' },
    null,
    ...some.length > 1 ? [together ? { name: 'Ungroup', run: () => act('apart'), keys: 'Ctrl+Shift+G' } : { name: 'Group', run: () => act('together'), keys: 'Ctrl+G' }] : [],
    { name: 'Mirror to other side', run: () => act('mirror') },
    ...all.length === 1 && item.kind === 'picture' ? [{ name: item.whole ? 'Restore background' : 'Remove background', run: () => act('cutout'), off: stuck }] : [],
    { name: 'Cut layer', run: flag('cut'), on: every('cut'), off: stuck },
    ...own,
  ]
}
const nothing = (): Entry[] => [
  { name: 'Paste', run: pasteNow, keys: 'Ctrl+V' },
  { name: 'Add picture…', run: () => host.choosePicture() },
  null,
  { name: 'Undo', run: () => act('undo'), keys: 'Ctrl+Z', off: !past.length },
  { name: 'Redo', run: () => act('redo'), keys: 'Ctrl+Y', off: !future.length },
  null,
  { name: 'Select all', run: () => choose(loose(items()).filter(item => !item.locked && !item.hidden)), keys: 'Ctrl+A', off: !loose(items()).length },
  { name: 'Remove all', run: () => act('clear'), off: !items().length },
]

/** The rows of the layers are dragged to another place among them. */
function wireRows(): void {
  const list = document.querySelector<HTMLElement>('#studio-layers .layers')
  if (!list) return
  const rows = [...list.querySelectorAll<HTMLElement>('[data-row]')]
  rows.forEach((row, from) => {
    const grip = row.querySelector<HTMLElement>('.layer')!
    grip.onpointerdown = event => {
      if (event.button || host.busy()) return
      let to = -1
      const move = (next: PointerEvent) => {
        if (to < 0 && Math.abs(next.clientY - event.clientY) < 5) return
        if (to < 0) { grip.setPointerCapture(event.pointerId); row.classList.add('held') }
        to = rows.filter(other => { const { top, height } = other.getBoundingClientRect(); return next.clientY > top + height / 2 }).length
        rows.forEach((other, i) => { other.classList.toggle('before', i === to); other.classList.toggle('after', to === rows.length && i === to - 1) })
        const { top, bottom } = list.getBoundingClientRect()
        if (next.clientY < top + 18) list.scrollTop -= 8
        if (next.clientY > bottom - 18) list.scrollTop += 8
      }
      grip.onpointermove = move
      grip.onpointerup = grip.onpointercancel = () => {
        grip.onpointermove = grip.onpointerup = grip.onpointercancel = null
        if (to < 0) return
        // The click after it does not choose.
        grip.addEventListener('click', event => event.stopPropagation(), { once: true, capture: true })
        const all = items()
        const item = all[Number(row.dataset.row)]
        const goal = to === rows.length ? 0 : Number(rows[to].dataset.row) + 1
        if (!item || to === from || to === from + 1) return panels()
        remember()
        const at = all.indexOf(item)
        all.splice(at, 1)
        all.splice(goal > at ? goal - 1 : goal, 0, item)
        lay(all, [])
        changed()
      }
    }
  })
}
/** Shows where a button would put it. */
function wireSpots(): void {
  document.querySelectorAll<HTMLElement>('[data-do="l-spot"]').forEach(button => {
    const spot = spotGroups()[Number(button.dataset.index)]?.spots.find(spot => spot.id === button.dataset.id) ?? null
    button.onpointerenter = button.onfocus = () => { hint = spot; host.look() }
    button.onpointerleave = button.onblur = () => { hint = null; host.look() }
  })
}

async function findCloth(): Promise<void> {
  const { index, side } = host.open()
  const own = place()
  const found = await host.cloth(index, side).catch(() => null)
  if (own !== place()) return
  cloth = found
  clothOf = own
  if (!canvas()) return
  panels()
  host.look()
}

/** After the page was drawn. */
export function mount(): void {
  const box = canvas()
  hint = null
  if (!box) return
  picked = picked.filter(item => items().includes(item))
  wire(box)
  swatches()
  thumbs()
  wireRows()
  wireSpots()
  void findCloth()
}
/** Another print or garment is opened. */
export function leave(): void {
  picked = []
  reach = ''
  clothOf = ''
  view = { x: 0, y: 0, zoom: 1 }
}
