// Garments, pieces and drafts: what is what, what fits what, and what is still missing.
import type { Item } from './layers.ts'
import { newPattern, type Pattern, type ShirtData } from './shirt.ts'

/** Every garment is two in the game, one for men and one for women. */
export type Who = 'm' | 'f'
export type Pair<T> = { m?: T | null; f?: T | null }
/** Left, top, right, bottom, from 0 to 1. */
export type Box = [number, number, number, number]

/** A print of a garment. `wide` is a sheet for the whole garment, not one decal on it. */
export interface GuideArea {
  layers: number[]
  picture: string
  box: Box
  wide?: boolean
  /** A place on a blank: its name, the part it is on (its number, or its name in older data), and how the sheet's places are the picture's. */
  name?: string
  part?: string | number
  place?: number[]
  /** Where the print is on the garment's model, once or more. See WornPrint. */
  at?: number[][]
}
/** `near`: the game has no such garment for this person. This is the closest one. */
export interface BaseItem { item: string; preset: string; section: string; areas: GuideArea[]; near?: string; model?: string }
export interface GarmentColor extends Pair<BaseItem> { name: string; rgb: string }
/** `shape`: it is a blank. Its first print is a pattern for everything, the others are places for pictures. */
export interface Garment { name: string; type: string; colors: GarmentColor[]; shape?: Pair<ShirtData> }
export interface Store { name: string; places: string[]; keys: Pair<string>; sells: { m: number; f: number } }
export interface Section { id: string; name: string; like: Pair<string>; stores: { m: number[]; f: number[] } }
export interface Catalog { game: string; stores: Store[]; sections: Section[]; garments: Garment[] }

export type Mode = 'picture' | 'keep' | 'none'
export interface PieceArea { mode: Mode; size: number; m?: string | null; f?: string | null }
export interface Piece {
  id: string
  name: string
  price: number
  base: Pair<string>
  section: string
  stores: string[] | null
  areas: PieceArea[]
  tile: string | null
  tintedTile?: boolean
  thumb?: string | null
}
/** `limit`: how many items one game can have. */
export interface ClothesList { ready: boolean; limit?: number; outdated?: boolean; problem: string | null; note?: string | null; shelf?: boolean; pieces: Piece[]; catalog: Catalog | null }

export interface DraftArea {
  mode: Mode
  size: number
  items: Item[]
  /** The second person's own print, if it is not the same. */
  other: Item[] | null
  pattern?: Pattern
  /** What the saved piece has, and the design that made it. Unchanged prints are not made again. */
  kept?: { m?: string | null; f?: string | null; design: string }
}
export interface Draft {
  id: string
  /** It is a piece of the library. */
  library?: boolean
  name: string
  price: number
  base: Pair<string>
  section: string
  stores: string[] | null
  areas: DraftArea[]
  tile?: string | null
  tintedTile?: boolean
}

export const fonts = ['Arial Black', 'Impact', 'Bahnschrift', 'Segoe UI Black', 'Georgia', 'Times New Roman', 'Courier New', 'Comic Sans MS', 'Segoe Script', 'Ink Free', 'Franklin Gothic Medium', 'Trebuchet MS', 'Palatino Linotype', 'Consolas', 'Segoe Print', 'MV Boli', 'Gabriola']
export const people = { m: 'Men', f: 'Women' }
export const wearers = { m: 'men', f: 'women' }

export function findColor(catalog: Catalog, base: Pair<string>): { garment: Garment; color: GarmentColor } | undefined {
  for (const garment of catalog.garments) {
    for (const color of garment.colors) {
      if ((base.m ?? base.f) && (base.m ?? null) === (usable(color).m?.item ?? null) && (base.f ?? null) === (usable(color).f?.item ?? null)) return { garment, color }
    }
  }
}

/** Both items have to have the same prints. In a few garments they do not, and then it is one person's. */
export function usable(color: GarmentColor): Pair<BaseItem> {
  const { m, f } = color
  if (m && f && m.areas.length !== f.areas.length) return m.near ? { f } : { m }
  return { m, f }
}

/** Whose print is on the page: that of the garment itself, not of the closest match. */
export function lead(color: GarmentColor): Who {
  const { m, f } = usable(color)
  return m && !(m.near && f) ? 'm' : 'f'
}
export const second = (who: Who): Who => who === 'm' ? 'f' : 'm'
export const hasBoth = (color: GarmentColor) => !!(usable(color).m && usable(color).f)

/** The people the preview can show this garment on. */
export function shownOn(garment: Garment, color: GarmentColor): Who[] {
  const items = usable(color)
  return (['m', 'f'] as const).filter(who => items[who] && (garment.shape?.[who] || items[who]!.model))
}

export function sameLayout(a: GuideArea, b: GuideArea): boolean {
  return a.picture === b.picture || a.box.reduce((sum, value, i) => sum + Math.abs(value - b.box[i]), 0) <= 0.03
}

/** Puts a picture where the other garment has its print, as large as it fits there. */
export function moveItem(item: Item, from: Box, to: Box): Item {
  if (item.base) return { ...item }
  const scale = Math.min((to[2] - to[0]) / (from[2] - from[0]), (to[3] - to[1]) / (from[3] - from[1]))
  const place = (value: number, i: 0 | 1) => (to[i] + to[i + 2]) / 2 + (value - (from[i] + from[i + 2]) / 2) * scale
  return { ...item, x: place(item.x, 0), y: place(item.y, 1), w: item.w * scale }
}

/** What the second person's print shows. `null` if it is the same picture. */
export function secondItems(area: DraftArea, a: GuideArea, b: GuideArea): Item[] | null {
  if (area.other) return area.other
  if (sameLayout(a, b) || a.wide || b.wide) return null
  return area.items.map(item => moveItem(item, a.box, b.box))
}

/** How many of the game's places it takes: one for each person it is for. */
export const slotsOf = (base: Pair<string>) => (base.m ? 1 : 0) + (base.f ? 1 : 0)
/** The places of a game. `without`: a piece that does not count, because it is saved again. */
export function slots({ pieces, limit = 60 }: Pick<ClothesList, 'pieces' | 'limit'>, without = ''): { used: number; free: number; limit: number } {
  const used = pieces.reduce((sum, piece) => sum + (piece.id === without ? 0 : slotsOf(piece.base)), 0)
  return { used, free: Math.max(0, limit - used), limit }
}

/** Whether anything of it is seen. */
export const shows = (items: Item[]) => items.some(item => !item.hidden && !item.cut)

export const design = (area: DraftArea) => JSON.stringify([area.mode, area.mode === 'picture' ? area.items : [], area.mode === 'picture' ? area.other : null, ...(area.pattern ? [area.pattern] : [])])
export const unchanged = (area: DraftArea) => !!area.kept && area.kept.design === design(area)

export function newAreas(color: GarmentColor): DraftArea[] {
  const items = usable(color)
  const own = items[lead(color)]!
  const theirs = items[second(lead(color))]
  if (own.areas.some(area => area.place)) {
    return own.areas.map((_, i) => ({ mode: 'picture', size: 1, items: [], other: null, ...(i ? {} : { pattern: newPattern(color.rgb) }) }))
  }
  return own.areas.map((area, i) => ({
    // A sheet with only the colored trim is a part of the garment.
    mode: i === 0 ? 'picture' : area.wide ? 'keep' : 'none',
    size: 1, items: [],
    // There is no way to tell how one sheet fits the other. So these start with two.
    other: theirs && area.wide && !sameLayout(area, theirs.areas[i]) ? [] : null,
  }))
}

/** The categories that everyone this garment is for has. */
export function sectionsFor(catalog: Catalog, base: Pair<string>): Section[] {
  return catalog.sections.filter(section => (!base.m || section.like.m) && (!base.f || section.like.f))
}

const has = (section: Section, index: number, base: Pair<string>) =>
  (!!base.m && section.stores.m.includes(index)) || (!!base.f && section.stores.f.includes(index))

export function storesWith(catalog: Catalog, section: Section | undefined, base: Pair<string>): Store[] {
  return section ? catalog.stores.filter((_, i) => has(section, i, base)) : []
}

export const storeId = (store: Store) => (store.keys.m ?? store.keys.f)!
export const storeName = (store: Store) => store.places.length && store.places.length < 5 ? `${store.name} (${store.places.join(', ')})` : store.name

export function storeText(catalog: Catalog, piece: { section: string; stores: string[] | null; base: Pair<string> }): string {
  const section = catalog.sections.find(item => item.id === piece.section)
  const { stores } = piece
  const names = [...new Set((stores ? catalog.stores.filter(store => stores.includes(storeId(store)) || stores.includes(store.keys.f ?? '')) : storesWith(catalog, section, piece.base)).map(store => store.name))]
  return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')
}

export type Step = 'garment' | 'design' | 'shop'
/** What is still missing, and the step of the page where it is. */
export function lacking(catalog: Catalog, draft: Draft): [Step, string] | null {
  const found = findColor(catalog, draft.base)
  if (!found) return ['garment', 'Choose a garment.']
  const pattern = draft.areas[0]?.pattern
  if (pattern?.kind === 'picture' && !pattern.src) return ['garment', 'Choose the picture for your pattern.']
  if (pattern?.kind === 'sheet' && !pattern.sheets?.m && !pattern.sheets?.f) return ['garment', 'Load your painted template.']
  const empty = found.garment.shape ? -1 : draft.areas.findIndex(area => area.mode === 'picture' && !unchanged(area) && !shows(area.items) && !shows(area.other ?? []))
  if (empty >= 0) return ['design', draft.areas.length > 1 ? `Print ${empty + 1} is empty.` : 'Add a shape, letters or a picture.']
  const half = draft.areas.findIndex(area => area.mode === 'picture' && !unchanged(area) && area.other && (!shows(area.other) || !shows(area.items)))
  if (half >= 0) return ['design', 'One of the two prints is empty. “Copy” fills it.']
  if (draft.areas.every(area => area.mode === 'keep')) return ['design', 'Change at least one print.']
  if (!draft.name.trim()) return ['shop', 'Give it a name.']
  if (draft.name.includes('~')) return ['shop', 'The name can’t have a ~.']
  if (!Number.isInteger(draft.price) || draft.price < 1 || draft.price > 1000000) return ['shop', 'Price: $1 to $1,000,000.']
  if (!sectionsFor(catalog, draft.base).some(section => section.id === draft.section)) return ['shop', 'Choose a category.']
  if (draft.stores && !draft.stores.length) return ['shop', 'Choose a store.']
  const lists = draft.stores && catalog.stores.filter(store => draft.stores!.includes(storeId(store)))
  for (const who of ['m', 'f'] as const) {
    if (draft.base[who] && lists && !lists.some(store => store.keys[who])) return ['shop', `None of these stores sells clothes for ${wearers[who]}.`]
  }
  return null
}

export const missing = (catalog: Catalog, draft: Draft) => lacking(catalog, draft)?.[1] ?? ''

export interface GarmentFilter { type: string; query: string }
export function pickGarments(catalog: Catalog, { type, query }: GarmentFilter): Garment[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const found = catalog.garments.filter(garment => {
    const text = `${garment.name} ${garment.type} ${garment.colors.map(color => color.name).join(' ')}`.toLocaleLowerCase()
    return (type === 'all' || garment.type === type) && words.every(word => text.includes(word))
  })
  // Each type begins with its blanks. With all types together, so does the list.
  return [...found.filter(garment => garment.shape), ...found.filter(garment => !garment.shape)]
}
