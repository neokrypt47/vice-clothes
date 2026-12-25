// The markup of the design step: what to add on the left, the print in the middle, its layers on the right.
import { fonts, people, type Mode, type Who } from './clothes.ts'
import { choices, safe } from './kit.ts'
import { tall, type Item } from './layers.ts'
import { lengths, type Spot } from './layout.ts'
import { shapeGroups, shapeOf, shapes } from './shapes.ts'
import { textures } from './textures.ts'

export type Tab = 'shapes' | 'letters' | 'textures'
/** What layers are lined up with. */
export type Frame = 'cloth' | 'each' | 'print'
export interface Studio {
  tab: Tab
  query: string
  font: string
  picked: Item[]
  /** Which of the two prints is open, if men and women have their own. */
  side: number
  frame: Frame
  guides: boolean
  hold: boolean
  undo: boolean
  redo: boolean
  /** Something is there to paste. */
  paste: boolean
  /** The usual places on this part of the garment, by the piece of cloth they are on. */
  spots: { name: string; spots: Spot[] }[]
  /** For the numbers of one layer: a unit is this many centimeters, from these places on. Null: percent of the print. */
  scale: { cm: number; high?: number; x: number; y: number } | null
}
/** What the studio needs to know about the open print. */
export interface Print {
  index: number
  items: Item[]
  /** The other places of the garment, to open and to copy to. */
  places: { index: number; name: string; count: number }[]
  blank: boolean
  wide: boolean
  mode: Mode
  size: number
  /** Whose print it is, if there are two. */
  who: Who
  both: boolean
  split: boolean
  /** The other person's print has layers, and this one has none. */
  copy: boolean
  /** One picture for both sides of the garment. */
  pair: boolean
}

const ICONS = {
  undo: 'M7 4 3 8l4 4M3 8h8a5 5 0 0 1 0 10H8', redo: 'm13 4 4 4-4 4M17 8H9a5 5 0 0 0 0 10h3',
  less: 'M4 10h12', more: 'M4 10h12M10 4v12', fit: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4',
  left: 'M3 2v16M6 6h11M6 13h6', center: 'M10 2v16M4 6h12M7 13h6', right: 'M17 2v16M14 6H3M14 13H8',
  top: 'M2 3h16M6 6v11M13 6v6', middle: 'M2 10h16M6 4v12M13 7v6', bottom: 'M2 17h16M6 14V3M13 14V8',
  across: 'M2 3v14M18 3v14M8 6h4v8H8z', down: 'M3 2h14M3 18h14M6 8h8v4H6z',
  flipx: 'M10 2v16M7 5v10H2zM13 5v10h5z', flipy: 'M2 10h16M5 7h10V2zM5 13h10v5z',
  copy: 'M7 7h10v10H7zM4 13H3V3h10v1', drop: 'M4 5h12M8 5V3h4v2M6 5l1 12h6l1-12',
  see: 'M2 10c4-6 12-6 16 0-4 6-12 6-16 0zM10 8a2 2 0 1 1 0 4 2 2 0 0 1 0-4z', hidden: 'M2 10c4-6 12-6 16 0-4 6-12 6-16 0zM4 17 16 3',
  open: 'M4 9h12v8H4zM7 9V6a3 3 0 0 1 5.6-1.5', locked: 'M4 9h12v8H4zM7 9V6a3 3 0 0 1 6 0v3',
  up: 'M10 17V4M5 9l5-5 5 5', below: 'M10 3v13M5 11l5 5 5-5',
}
export const icon = (name: keyof typeof ICONS) => `<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`
/** A button that is only a picture. `l-…` are the actions of studio.ts. */
const sign = (what: string, picture: keyof typeof ICONS, name: string, off = false, more = '') =>
  `<button type="button" class="sign" data-do="l-${what}" title="${safe(name)}" aria-label="${safe(name)}"${more}${off ? ' disabled' : ''}>${icon(picture)}</button>`
const does = (what: string, name: string, more = '', look = '') => `<button type="button" data-do="${what}"${look && ` class="${look}"`}${more}>${safe(name)}</button>`
const oneOf = (what: string, name: string, all: [string, string][], now: string, group = what, more = '') => `<fieldset class="one-of" aria-label="${safe(name)}">
  ${all.map(([value, text]) => `<label><input type="radio" name="${group}" id="clothes-${group}-${value}" data-do="${what}" data-id="${value}"${more}${value === now ? ' checked' : ''}>${safe(text)}</label>`).join('')}</fieldset>`

// ---- what there is to add ----

const SIGNS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789&!?#$%+-.,\'"/*@°№★']

export function renderShapes(query: string): string {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const found = shapes.filter(shape => words.every(word => `${shape.name} ${shape.group}`.toLocaleLowerCase().includes(word)))
  if (!found.length) return '<p class="tip">No shape has this name.</p>'
  return shapeGroups.map(group => {
    const own = found.filter(shape => shape.group === group)
    return own.length ? `<h4>${safe(group)}</h4><div class="shapes">${own.map(({ id, name, path, w, h }) => `<button type="button" data-do="l-shape" data-id="${id}" title="${safe(name)}" aria-label="${safe(name)}">
      <svg viewBox="${-2} ${-2} ${w + 4} ${h + 4}" aria-hidden="true"><path d="${path}"/></svg></button>`).join('')}</div>` : ''
  }).join('')
}

export function renderPalette({ tab, query, font }: Studio): string {
  const inside = tab === 'shapes' ? `<input type="search" id="studio-query" data-layer="query" value="${safe(query)}" placeholder="Search shapes" aria-label="Search shapes" autocomplete="off" spellcheck="false">
      <div class="roll" id="studio-shapes">${renderShapes(query)}</div>`
    : tab === 'letters' ? `<div class="row"><select id="studio-font" data-layer="next-font" aria-label="Font">${choices(fonts.map((name): [string, string] => [name, name]), font)}</select>${does('l-words', 'Add text')}</div>
      <div class="roll"><div class="signs" style="font-family:'${safe(font)}'">${SIGNS.map(text => `<button type="button" data-do="l-letter" data-id="${safe(text)}" aria-label="${safe(`Add ${text}`)}">${safe(text)}</button>`).join('')}</div></div>`
      : `<p class="tip">Fills what is selected. With nothing selected, it adds a square of it.</p>
      <div class="roll"><div class="cloths">${textures.map(([id, name]) => `<button type="button" data-do="l-texture" data-id="${id}"><canvas width="96" height="96" data-texture="${id}" aria-hidden="true"></canvas>${safe(name)}</button>`).join('')}</div></div>`
  return `${does('l-picture', 'Add picture…', '', 'wide')}${oneOf('l-tab', 'What to add', [['shapes', 'Shapes'], ['letters', 'Letters'], ['textures', 'Textures']], tab, 'tab')}${inside}`
}

// ---- around the print ----

export function renderBar({ undo, redo, guides, hold }: Studio): string {
  return `${sign('undo', 'undo', 'Undo (Ctrl+Z)', !undo)}${sign('redo', 'redo', 'Redo (Ctrl+Y)', !redo)}<span class="grow"></span>
    <label class="tick"><input type="checkbox" data-layer="guides"${guides ? ' checked' : ''}><span>Guides</span></label>
    <label class="tick" title="Hold Alt to move freely"><input type="checkbox" data-layer="hold"${hold ? ' checked' : ''}><span>Snap</span></label>
    ${sign('zoom', 'less', 'Zoom out', false, ' data-id="0.8"')}${sign('zoom', 'more', 'Zoom in (Ctrl and the mouse wheel)', false, ' data-id="1.25"')}${sign('zoom', 'fit', 'Show all of it', false, ' data-id="0"')}`
}

/** The usual places of the garment, and how to line things up. */
export function renderAlign(studio: Studio, print: Print): string {
  const { picked, spots, frame } = studio
  const some = print.items.length > 0 && print.mode === 'picture'
  const name = picked.length > 1 ? 'the selected layers' : picked.length ? 'the selected layer' : 'all layers together'
  const targets: [Frame, string][] = [...(spots.length ? [['cloth', 'With the cloth'] as [Frame, string]] : []), ['print', 'With the print'], ...(picked.length > 1 ? [['each', 'With each other'] as [Frame, string]] : [])]
  const at = (how: string, picture: keyof typeof ICONS, name: string) => sign('align', picture, name, !some, ` data-id="${how}"`)
  const others = print.places.filter(place => place.index !== print.index)
  return `${spots.map(({ name: piece, spots: all }, i) => `<div class="row spots">${spots.length > 1 ? `<b>${safe(piece)}</b>` : ''}${all.map(spot =>
    `<button type="button" data-do="l-spot" data-index="${i}" data-id="${spot.id}"${some ? '' : ' disabled'} title="${safe(`Puts ${name} there, as large as it usually is`)}">${safe(spot.name)}</button>`).join('')}</div>`).join('')}
    <div class="row"><select data-layer="frame" aria-label="Line up">${choices(targets, targets.some(([id]) => id === frame) ? frame : targets[0][0])}</select>
      <span class="signs-row">${at('left', 'left', 'To the left edge')}${at('center', 'center', 'To the middle, across')}${at('right', 'right', 'To the right edge')}</span>
      <span class="signs-row">${at('top', 'top', 'To the top')}${at('middle', 'middle', 'To the middle, up and down')}${at('bottom', 'bottom', 'To the bottom')}</span>
      ${picked.length > 2 ? `<span class="signs-row">${sign('spread', 'across', 'The same room between them, across', false, ' data-id="across"')}${sign('spread', 'down', 'The same room between them, up and down', false, ' data-id="down"')}</span>` : ''}
      ${picked.length ? does('l-mirror', 'Mirror to the other side') : ''}
      ${picked.length && others.length ? `<select data-layer="send" aria-label="Copy to another place">${choices([['', 'Copy to…'], ...others.map((place): [string, string] => [String(place.index), place.name])], '')}</select>` : ''}</div>`
}

// ---- the layers ----

export const layerName = (item: Item) => item.kind === 'picture' ? 'Picture' : item.kind === 'text' ? item.text?.trim() || 'Text' : shapeOf(item.shape)?.name ?? 'Shape'

export function renderLayers(items: Item[], picked: Item[]): string {
  if (!items.length) return '<p class="tip">Nothing on it yet. Add a shape, letters or a picture. You can also paste a picture or text, or drop a file here.</p>'
  // What is on top comes first.
  return `<ul class="layers">${items.map((item, i) => {
    const name = layerName(item)
    return `<li data-row="${i}"${picked.includes(item) ? ' class="on"' : ''}><button type="button" class="layer" data-do="l-pick" data-index="${i}" aria-pressed="${picked.includes(item)}">
      <canvas width="56" height="56" data-layer-thumb="${i}" aria-hidden="true"></canvas><span${item.hidden ? ' class="off"' : ''}>${safe(name)}${item.cut ? '<small>cuts out</small>' : ''}${item.group ? `<small>group ${safe(item.group)}</small>` : ''}</span></button>
      ${sign('hide', item.hidden ? 'hidden' : 'see', `${item.hidden ? 'Show' : 'Hide'} ${name}`, false, ` data-index="${i}"`)}${sign('lock', item.locked ? 'locked' : 'open', `${item.locked ? 'Unlock' : 'Lock'} ${name}`, false, ` data-index="${i}"`)}</li>`
  }).reverse().join('')}</ul>`
}

const round = (value: number) => Math.round(value * 10) / 10
/** The numbers of a layer as the page shows them. */
export function numbersOf(item: Item, scale: Studio['scale']): Record<'w' | 'h' | 'x' | 'y' | 'turn', number> {
  const all = scale ?? { cm: 100, x: 0.5, y: 0 }
  const [wide, high] = lengths(all, item.turn)
  return { w: round(item.w * wide), h: round(tall(item) * high), x: round((item.x - all.x) * all.cm), y: round((item.y - all.y) * (all.high ?? all.cm)), turn: round(item.turn) }
}

const slider = (key: string, name: string, value: number, [from, to]: [number, number], unit: string) =>
  `<label class="slider"><span>${name}</span><input type="range" min="${from}" max="${to}" step="1" value="${Math.round(value)}" data-layer="${key}" data-unit="${unit}" aria-label="${name}"><output>${Math.round(value)}${unit}</output></label>`
const color = (key: string, name: string, value: string) => `<label class="color"><input type="color" value="${safe(value)}" data-layer="${key}">${safe(name)}</label>`
const tick = (key: string, name: string, yes: boolean) => `<label class="tick"><input type="checkbox" data-layer="${key}"${yes ? ' checked' : ''}><span>${safe(name)}</span></label>`

function inkPart(item: Item): string {
  const { fill = 'color' } = item
  const outline = tick('outlined', 'Outline', !!item.outline)
  return `<fieldset class="group"><legend>Color</legend>${oneOf('l-fill', 'How it is filled', [['color', 'Plain'], ['fade', 'Fade'], ['glow', 'Glow'], ['texture', 'Texture']], fill, 'fill')}
      <div class="row">${color('color', fill === 'color' ? 'Color' : 'First', item.color ?? '#ffffff')}${fill === 'color' ? '' : color('color2', 'Second', item.color2 ?? '#000000')}</div>
      ${fill !== 'texture' ? '' : `<select data-layer="texture" aria-label="Texture">${choices(textures, item.texture ?? '')}</select>${slider('grain', 'Size', item.grain ?? 40, [4, 200], '%')}${tick('clear', 'Leave the first color out', !!item.clear)}`}
      ${fill === 'fade' || fill === 'texture' ? slider('way', 'Turn', item.way ?? (fill === 'fade' ? 90 : 0), [0, 360], '°') : ''}</fieldset>
    <div class="row">${outline}${item.outline ? color('outline', '', item.outline) : ''}</div>${item.outline ? slider('thick', 'Width', item.thick ?? 12, [1, 60], '%') : ''}`
}

/** What can be changed on the selected layers. */
export function renderTools(studio: Studio, print: Print): string {
  const { picked, scale } = studio
  if (!picked.length) return printPart(print)
  const [item] = picked
  const one = picked.length === 1
  const unit = scale ? 'cm' : '%'
  const numbers = numbersOf(item, scale)
  const number = (key: keyof typeof numbers, name: string, of = unit) => `<label>${name}<span><input type="number" step="${key === 'turn' ? 1 : 0.5}" value="${numbers[key]}" data-layer="${key}">${of}</span></label>`
  const inks = picked.filter(item => item.kind !== 'picture')
  const together = !one && picked.every(other => other.group && other.group === item.group)
  return `<h3>${one ? safe(layerName(item)) : `${picked.length} layers`}</h3>
    ${one && item.kind === 'text' ? `<input type="text" id="studio-text" value="${safe(item.text)}" maxlength="60" data-layer="text" aria-label="Text" autocomplete="off" spellcheck="false">
      <select data-layer="font" aria-label="Font">${choices([...new Set([...fonts, item.font ?? fonts[0]])].map((font): [string, string] => [font, font]), item.font ?? fonts[0])}</select>
      ${slider('space', 'Spacing', item.space ?? 0, [-20, 100], '%')}${slider('bend', 'Bend', item.bend ?? 0, [-100, 100], '%')}` : ''}
    ${inks.length ? inkPart(inks[0]) : ''}
    ${one ? `<div class="numbers">${number('w', 'Width')}${number('h', 'Height')}${number('turn', 'Turned', '°')}${number('x', scale ? 'From the middle' : 'Across')}${number('y', scale ? 'From the top edge' : 'Down')}</div>` : ''}
    ${slider('opacity', 'Opacity', Math.round((item.opacity ?? 1) * 100), [5, 100], '%')}
    ${tick('cut', 'Cut out what is below', !!item.cut)}
    <div class="row signs-row">${sign('flip', 'flipx', 'Flip left and right', false, ' data-id="x"')}${sign('flip', 'flipy', 'Flip up and down', false, ' data-id="y"')}
      ${sign('raise', 'up', 'One layer up ( ] )', false, ' data-id="1"')}${sign('raise', 'below', 'One layer down ( [ )', false, ' data-id="-1"')}
      ${sign('twice', 'copy', 'Duplicate (Ctrl+D)')}${sign('drop', 'drop', 'Remove (Delete)')}</div>
    <div class="row">${one ? '' : does(together ? 'l-apart' : 'l-together', together ? 'Ungroup' : 'Group')}${one && item.kind === 'picture' ? does('l-cutout', item.whole ? 'Put background back' : 'Remove background') : ''}</div>`
}

/** With nothing selected: the print as a whole. */
function printPart({ blank, wide, mode, size, who, both, split, copy, items, pair }: Print): string {
  const theirs = who === 'm' ? 'women' : 'men'
  const parts = [
    items.length ? '<p class="tip">Select a layer to change it. Shift adds more, or drag around them.</p>' : '',
    pair ? '<p class="tip">On this garment both sides share one print, so the other side shows it mirrored.</p>' : '',
    !blank && mode === 'picture' && !wide ? `<label class="slider"><span>Size on the garment</span><input type="range" min="40" max="200" step="1" value="${Math.round(size * 100)}" data-layer="size" data-unit="%" aria-label="Size on the garment"><output>${Math.round(size * 100)}%</output></label>` : '',
    !blank && mode === 'picture' && both ? tick('split', 'Men and women have different prints', split) : '',
    copy ? does('l-copy', `Copy the ${theirs}’s`) : '',
  ]
  return parts.join('')
}

export const placeLabel = ({ name, count }: Print['places'][number]) => `${name}${count ? ` (${count})` : ''}`
const MODES: [Mode, string][] = [['picture', 'Your print'], ['keep', 'The game’s print'], ['none', 'No print']]

export function renderStudio(studio: Studio, print: Print, stage: string, rgb: string): string {
  const { places, index, blank, mode, split, who, wide } = print
  const tabs = places.length > 1 ? oneOf('spot', blank ? 'Where on the garment' : 'Print', places.map((place): [string, string] => [String(place.index), placeLabel(place)]), String(index)) : ''
  return `<div class="studio"><section class="palette" aria-label="Add">${renderPalette(studio)}</section>
    <section class="table" aria-label="Print">
      <div class="row">${tabs}${blank ? '' : oneOf('mode', 'What is printed here', MODES, mode, 'mode', ` data-area="${index}"`)}${split ? oneOf('l-side', 'Whose print', [['m', people.m], ['f', people.f]], who, 'whose') : ''}</div>
      ${blank ? '' : `<p class="tip">${wide ? 'This is the whole garment laid flat. ' : ''}${mode === 'picture' ? 'The faint picture is the game’s print. What you make here is there on the garment.' : 'Add something, and it takes the place of the game’s print.'}</p>`}
      <div class="row bar" id="studio-bar">${renderBar(studio)}</div>
      <div class="mat"><canvas id="studio-print" data-rgb="${safe(rgb)}" width="640" height="640" tabindex="0" aria-label="The print. Move what is selected with the arrow keys."></canvas></div>
      <div id="studio-align">${renderAlign(studio, print)}</div></section>
    <section class="pile" aria-label="Layers">${stage}<div id="studio-layers">${renderLayers(print.items, studio.picked)}</div><div class="tools" id="studio-tools">${renderTools(studio, print)}</div></section></div>`
}
