// The markup of the page. What happens in it is in editor.ts.
import {
  findColor, fonts, hasBoth, lead, missing, people, pickGarments, sectionsFor, second, shownOn, storeId, storeName, storesWith, storeText, usable, wearers,
  type Catalog, type ClothesList, type Draft, type Garment, type GarmentColor, type GarmentFilter, type Item, type Mode, type Piece, type Store, type Who,
} from './clothes.ts'
import { choices, safe } from './kit.ts'
import { moreBands, ownColors, patternNames, readShirt, type Pattern } from './shirt.ts'

export interface Page {
  list?: ClothesList
  catalog?: Catalog
  problem: string
  /** What runs, while there is nothing else to show. */
  status: string
  locked: boolean
  draft?: Draft
  /** The garments are shown to choose from. */
  choosing: boolean
  filter: GarmentFilter
  shown: number
  /** The picture or text that is selected, by print and person. */
  selected?: { area: number; side: number; index: number }
  /** The place of the blank that is open, and who wears it in the preview. */
  spot: number
  wearer: Who
}

const off = (yes: boolean) => yes ? ' disabled' : ''
const tip = (text: string) => text && `<p class="tip">${safe(text)}</p>`

/** A button that does `what`, see `act` in editor.ts. */
const does = (what: string, name: string, more = '', look = '') => `<button type="button" data-do="${what}"${look && ` class="${look}"`}${more}>${safe(name)}</button>`

const list = (key: string, name: string, now: string, all: [string, string][], more = '') =>
  `<select id="clothes-${key}" data-clothes="${key}" aria-label="${safe(name)}"${more}>${choices(all, now)}</select>`

/** A few choices side by side, of which one is taken. */
const oneOf = (what: string, name: string, all: [string, string][], now: string, group = what, more = '') => `<fieldset class="one-of" aria-label="${safe(name)}">
  ${all.map(([value, text]) => `<label><input type="radio" name="${group}" id="clothes-${group}-${value}" data-do="${what}" data-id="${value}"${more}${value === now ? ' checked' : ''}>${safe(text)}</label>`).join('')}</fieldset>`

const half = (value: number) => Math.round(value * 2) / 2
/** The number behind it has to come right after the slider: it follows it. */
const slider = (key: string, name: string, value: number, [from, to]: [number, number], unit: string, more = '') =>
  `<label class="slider"><span>${name}</span><input type="range" min="${from}" max="${to}" step="${unit === ' cm' ? 0.5 : 1}" value="${half(value)}" data-clothes="${key}"${more} aria-label="${name}"><output>${half(value)}${unit}</output></label>`

const color = (key: string, name: string, value: string, more = '') =>
  `<label class="color"><input type="color" value="${safe(value)}" data-clothes="${key}"${more}>${safe(name)}</label>`

const tick = (key: string, name: string, yes: boolean, more = '', type = 'checkbox', below = '') =>
  `<label class="tick"><input type="${type}" data-clothes="${key}"${more}${yes ? ' checked' : ''}><span>${safe(name)}${below && `<small>${safe(below)}</small>`}</span></label>`

// ---- the pieces that are there ----

function card(piece: Piece, catalog: Catalog, locked: boolean, busy: boolean): string {
  const { id, name, price, base } = piece
  const shelf = catalog.sections.find(section => section.id === piece.section)?.name ?? ''
  const who = !base.m ? people.f : base.f ? 'Men and women' : people.m
  const about = (verb: string) => ` data-id="${safe(id)}" aria-label="${safe(`${verb} ${name}`)}"`
  return `<li class="piece">
    <canvas class="mat" width="240" height="240" data-thumb="${safe(id)}" role="img" aria-label="${safe(name)}"></canvas>
    <h2>${safe(name)}</h2><b class="price">$${safe(price.toLocaleString('en-US'))}</b>
    <p>${safe([shelf, who].filter(Boolean).join(' · '))}<br>${safe(storeText(catalog, piece))}</p>
    <div class="row">${does('edit', 'Edit', about('Edit') + off(locked))}${does('export', 'Export', about('Export') + off(busy), 'plain')}${does('remove', 'Remove', about('Remove') + off(locked), 'plain')}</div>
  </li>`
}

function wardrobe(page: Page, catalog: Catalog, { pieces, problem, note, shelf }: ClothesList): string {
  const locked = page.locked || !!problem
  return `<header class="top"><h1>Your clothes</h1>
      ${does('import', 'Import', ` id="clothes-import"${off(locked)}`)}${pieces.length > 1 ? does('export-all', 'Export several', ` id="clothes-export-all"${off(page.locked)}`) : ''}
      <p>${safe((shelf ? 'These pieces are only in this program. Export them to wear them in a game.' : 'What you change here is in the game the next time you play.'))}</p></header>
    ${problem || note ? `<p class="heads-up" role="status">${safe(problem || note)}</p>` : ''}
    ${pieces.length ? `<ul class="pieces">${pieces.map(piece => card(piece, catalog, locked, page.locked)).join('')}</ul>`
      : `<div class="mat blank"><p>Nothing on the table yet.</p><p>Take a garment, put your design on it, and ${shelf ? 'export it for a game' : 'buy it in the shops the next time you play'}.</p>
        ${does('new', 'Start a piece', off(locked), 'go')}</div>`}`
}

/** Which pieces go into one file, and what kind of file it is. */
export function renderExport(pieces: Piece[], chosen: string[]): string {
  const option = (input: string, name: string, below = '', before = '') => `<label class="tick"><input ${input}>${before}<span>${safe(name)}${below && `<small>${safe(below)}</small>`}</span></label>`
  return `<h2 id="question">Export</h2>
    <fieldset class="group"><legend>Pieces</legend>
      ${pieces.length > 1 ? option(`type="checkbox" name="all"${chosen.length === pieces.length ? ' checked' : ''}`, `All ${pieces.length}`) : ''}
      <div class="roll">${pieces.map(({ id, name, thumb }) => option(`type="checkbox" name="piece" value="${safe(id)}"${chosen.includes(id) ? ' checked' : ''}`, name, '',
        thumb ? '<canvas class="mat" width="80" height="80" aria-hidden="true"></canvas>' : '')).join('')}</div></fieldset>
    <fieldset class="group"><legend>File</legend>
      ${option('type="radio" name="kind" value="asi" checked', 'For playing (.asi)', 'One file with everything in it, for the plugins folder. VISE 0.9.10 or newer has to be there.')}
      ${option('type="radio" name="kind" value="clothing"', 'For changing (.clothing)', 'To import the pieces in Vice Clothes on another PC.')}</fieldset>
    <footer><button value="" formnovalidate>Cancel</button><button value="export" class="go" autofocus>Export</button></footer>`
}

// ---- 1: the garment ----

export function renderGarments(catalog: Catalog, filter: GarmentFilter, shown: number): string {
  const here = pickGarments(catalog, filter)
  // A name is also found if another type is chosen.
  const others = here.length || filter.type === 'all' || !filter.query.trim() ? [] : pickGarments(catalog, { ...filter, type: 'all' })
  const found = here.length ? here : others
  if (!found.length) return '<p class="mat blank">No garment has this name.</p>'
  const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`
  return `<p class="tip">${count(found.length, 'garment')}${others.length ? ' of other types' : ''}</p>
    <div class="garments">${found.slice(0, shown).map(garment => {
      const [first] = garment.colors
      const { picture } = usable(first)[lead(first)]!.areas[0]
      return `<button type="button" data-do="garment" data-id="${catalog.garments.indexOf(garment)}">
        <canvas width="200" height="200" data-guide="${safe(picture)}" data-rgb="${safe(garment.shape ? '#1f5248' : first.rgb)}" aria-hidden="true"></canvas>
        <b>${safe(garment.name)}</b><small>${count(garment.colors.length, 'color')}</small></button>`
    }).join('')}</div>
    ${found.length > shown ? does('more', 'Show more') : ''}`
}

function chooser(page: Page, catalog: Catalog, back: boolean): string {
  const types = [...new Set(catalog.garments.map(garment => garment.type))].sort()
  return `<section class="step"><h2>Choose a garment</h2>
    <div class="row">${list('type', 'Type of clothing', page.filter.type, [['all', 'All types'], ...types.map((type): [string, string] => [type, type])])}
      <input type="search" id="clothes-search" data-clothes="query" value="${safe(page.filter.query)}" placeholder="Search by name or color" aria-label="Search garments" autocomplete="off" spellcheck="false">
      ${back ? does('chosen', 'Keep the one I have', '', 'plain') : ''}</div>
    <div id="clothes-garments">${renderGarments(catalog, page.filter, page.shown)}</div></section>`
}

function garmentStep(garment: Garment, now: GarmentColor): string {
  const { m, f } = usable(now)
  const near = m?.near ? `The game has this only for women. Men get the closest one: ${m.near}.`
    : f?.near ? `The game has this only for men. Women get the closest one: ${f.near}.`
      : hasBoth(now) ? '' : `Only ${wearers[lead(now)]} can wear this one.`
  return `<section class="step"><h2>Garment</h2>
    <div class="row"><p class="grow"><b>${safe(garment.name)}</b><br><small>${safe(garment.type)}</small></p>${does('choose', 'Choose another')}</div>
    <div class="swatches" role="group" aria-label="Color">${garment.colors.map((one, i) => `<button type="button" id="clothes-color-${i}" data-do="color" data-id="${i}" aria-pressed="${one === now}" title="${safe(one.name || garment.name)}">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M1 1h18v18H1z" fill="${safe(one.rgb)}"/></svg>${safe(one.name || 'As it is')}</button>`).join('')}</div>
    ${tip(near)}</section>`
}

// ---- 2: the print ----

/** What can be done with the selected picture or text. */
export function renderTools(items: Item[], at: string, index: number): string {
  const item = items[index]
  if (!item) return tip(items.length ? 'Click a picture or text to change it.' : 'Add a picture or text, or paste one with Ctrl+V.')
  const own = `${at} data-index="${index}"`
  return `${item.kind !== 'text' ? '' : `<div class="row"><input type="text" value="${safe(item.text)}" maxlength="60" data-clothes="text"${own} aria-label="Text" autocomplete="off" spellcheck="false">
      ${list('font', 'Font', item.font ?? fonts[0], fonts.map((font): [string, string] => [font, font]), own)}</div>
      <div class="row">${color('color', 'Color', item.color ?? '#ffffff', own)}${color('outline', 'Outline', item.outline || '#000000', own)}${item.outline ? does('no-outline', 'No outline', own, 'plain') : ''}</div>`}
    ${slider('w', 'Size', Math.round(item.w * 100), [3, 200], '%', own)}${slider('turn', 'Turn', Math.round(item.turn), [-180, 180], '°', own)}
    <div class="row">${does('center', 'Center', own)}${items.length > 1 ? does('front', 'To the front', own) : ''}
      ${item.kind === 'picture' ? does('cut', item.whole ? 'Put background back' : 'Remove background', own) : ''}${does('drop', 'Remove', own, 'plain')}</div>`
}

function flat(page: Page, draft: Draft, now: GarmentColor, index: number, side: number): string {
  const area = draft.areas[index]
  const mine = area.mode === 'picture'
  const who = side ? second(lead(now)) : lead(now)
  const [items, theirs] = side ? [area.other!, area.items] : [area.items, area.other]
  const { selected } = page
  const at = ` data-area="${index}" data-side="${side}"`
  const says = `Print ${index + 1}${area.other ? ` for ${wearers[who]}` : ''}. Move the selected picture with the arrow keys.`
  return `<div class="flat">${area.other ? `<h4>${people[who]}</h4>` : ''}
    <canvas width="640" height="640" data-guide="${safe(usable(now)[who]!.areas[index].picture)}" data-rgb="${safe(now.rgb)}"${at} tabindex="${mine ? 0 : -1}" aria-label="${safe(says)}"></canvas>
    ${!mine ? '' : `<div class="row">${does('picture', 'Add picture', at)}${does('words', 'Add text', at)}
      ${theirs ? does('copy', `Copy the ${wearers[second(who)]}’s`, `${at}${theirs.length && !items.length ? '' : ' hidden'}`) : ''}</div>
      <div class="tools" data-tools="${index}-${side}">${renderTools(items, at, selected?.area === index && selected.side === side ? selected.index : -1)}</div>`}</div>`
}

/** Kinds that need no more than one color. */
const single = ({ kind }: Pattern) => ['plain', 'picture', 'sheet'].includes(kind)

function band(pattern: Pattern, index: number): string {
  const { kind, bands } = pattern
  const at = ` data-band="${index}"`
  const name = kind === 'picture' ? 'Behind it' : kind === 'sheet' ? 'Inside and where nothing is painted' : `Color ${index + 1}`
  const sized = !single(pattern) && (kind !== 'checks' || !index)
  return `<div class="row">${color('band-color', name, bands[index].color, at)}
    ${sized ? slider('band-width', kind === 'checks' ? 'Size' : 'Width', bands[index].width, [1, 40], ' cm', at) : ''}
    ${!single(pattern) && bands.length > 1 ? does('band-drop', 'Remove', `${at} aria-label="Remove color ${index + 1}"`, 'plain') : ''}</div>`
}

const ONE_COLOR = { collar: 'Collar in one color', cuffs: 'Sleeve ends in one color', sleeves: 'Sleeves in one color', seam: 'Strip behind the sleeves' } as const

function patternPart(pattern: Pattern, can: ReturnType<typeof ownColors>): string {
  const { kind, bands } = pattern
  const count = single(pattern) ? 1 : bands.length
  const parts = kind === 'sheet' ? [] : (Object.keys(ONE_COLOR) as (keyof typeof ONE_COLOR)[]).filter(key => can[key])
  return `<h3>Pattern</h3>${list('kind', 'Pattern', kind, Object.entries(patternNames))}
    ${kind === 'picture' ? `<div class="row">${does('tile', pattern.src ? 'Choose another picture' : 'Choose picture')}${tip('It repeats over the whole garment.')}</div>${slider('tile-size', 'Width', pattern.size, [2, 110], ' cm')}` : ''}
    ${Array.from({ length: count }, (_, i) => band(pattern, i)).join('')}
    ${count > 1 && moreBands(pattern) ? `<div class="row">${does('band-add', 'Add color')}</div>` : ''}
    ${kind === 'plain' || kind === 'sheet' ? '' : slider('shift', 'Move', pattern.shift, [-40, 40], ' cm')}
    ${parts.map(key => `<div class="row">${tick(`own-${key}`, ONE_COLOR[key], !!pattern[key])}${pattern[key] ? `<input type="color" value="${safe(pattern[key])}" data-clothes="part-${key}" aria-label="${ONE_COLOR[key]}">` : ''}</div>`).join('')}`
}

function paintPart({ kind, sheets }: Pattern, on: Who[], who: Who): string {
  const open = kind === 'sheet' && on.length > 1 && (sheets?.m || sheets?.f) && on.find(one => !sheets?.[one])
  const other = wearers[second(who)]
  const both = on.length < 2 ? '' : open ? `The ${wearers[open]}’s garment is cut differently. It gets your paint on the pieces that both have, and the color above on the rest. To paint it as well, choose ${people[open]} below the preview and save that template.`
    : sheets?.m && sheets.f ? 'Men and women each have their own painted template.'
      : `This is the template for ${wearers[who]}. The ${other}’s garment is cut differently and gets your paint on the pieces that both have.`
  return `<h3>Paint it yourself</h3>${tip('Save the garment laid flat, paint it in any program, and load it here again. Lines and names are outside of the cloth and do not show.')}
    <div class="row">${does('template', 'Save template')}${does('painted', 'Load painted template')}</div>${tip(both)}`
}

function blankPrint(page: Page, garment: Garment, draft: Draft, now: GarmentColor): string {
  const shape = (garment.shape?.[page.wearer] ?? garment.shape?.m ?? garment.shape?.f)!
  const pattern = draft.areas[0].pattern!
  const places = usable(now)[lead(now)]!.areas.map((area, i): [string, string] => {
    const { length } = draft.areas[i].items
    return [String(i), `${area.name}${length ? ` (${length})` : ''}`]
  }).slice(1)
  return `<div class="part">${patternPart(pattern, ownColors(readShirt(shape)))}</div>
    <div class="part">${paintPart(pattern, shownOn(garment, now), page.wearer)}</div>
    <div class="part"><h3>Pictures and text</h3>${oneOf('spot', 'Where on the garment', places, String(page.spot))}
      ${tip(`Left and right are those of the person who wears it.${shape.pair ? ' On this garment both sides share one print, so the other side shows it mirrored.' : ''}`)}
      <div class="flats">${flat(page, draft, now, page.spot, 0)}</div></div>`
}

const MODES: [Mode, string][] = [['picture', 'Your print'], ['keep', 'The game’s print'], ['none', 'No print']]

function gamePrints(page: Page, draft: Draft, now: GarmentColor): string {
  const guides = usable(now)[lead(now)]!.areas
  return draft.areas.map((area, i) => {
    const [mine, { wide }] = [area.mode === 'picture', guides[i]]
    return `<div class="part">${draft.areas.length > 1 ? `<h3>Print ${i + 1}</h3>` : ''}${oneOf('mode', `Print ${i + 1}`, MODES, area.mode, `mode-${i}`, ` data-area="${i}"`)}
      ${mine ? tip(`${wide ? 'This is the whole garment laid flat. ' : ''}The faint picture is the game’s print. What you put in its place is there on the garment.`) : ''}
      <div class="flats">${flat(page, draft, now, i, 0)}${area.other && mine ? flat(page, draft, now, i, 1) : ''}</div>
      ${mine && !wide ? slider('size', 'Size on the garment', Math.round(area.size * 100), [40, 200], '%', ` data-area="${i}"`) : ''}
      ${mine && hasBoth(now) ? tick('split', `The ${wearers[second(lead(now))]}’s one has a different print`, !!area.other, ` data-area="${i}"`) : ''}</div>`
  }).join('')
}

// ---- 3: the shop ----

function shopStep(catalog: Catalog, draft: Draft): string {
  const { base, stores } = draft
  const shelves = sectionsFor(catalog, base)
  const usual = storesWith(catalog, shelves.find(shelf => shelf.id === draft.section), base)
  const rest = catalog.stores.filter(store => !usual.includes(store) && (['m', 'f'] as const).some(who => base[who] && store.keys[who]))
  const boxes = (some: Store[]) => `<div class="stores">${some.map(store => tick('store', storeName(store), !!stores?.includes(storeId(store)), ` value="${safe(storeId(store))}"`)).join('')}</div>`
  const where = (value: string, name: string, yes: boolean, below = '') => tick('where', name, yes, ` name="clothes-where" value="${value}"`, 'radio', below)
  return `<section class="step"><h2>In the shop</h2>
    <div class="fields"><label>Name<input type="text" id="clothes-name" data-clothes="name" maxlength="60" value="${safe(draft.name)}" autocomplete="off" spellcheck="false"></label>
      <label>Price in $<input type="number" id="clothes-price" data-clothes="price" min="1" max="1000000" step="1" value="${safe(draft.price)}"></label>
      <label>Category${list('section', 'Category in the shop', draft.section, shelves.map((shelf): [string, string] => [shelf.id, shelf.name]))}</label></div>
    <fieldset class="group"><legend>Sold at</legend>${where('all', 'Every store with this category', !stores, usual.map(storeName).join(', '))}${where('some', 'Only the stores I choose', !!stores)}
      ${!stores ? '' : `${boxes(usual)}<details${rest.some(store => stores.includes(storeId(store))) ? ' open' : ''}><summary>Other stores</summary>
        ${tip('These do not have this category, so the game may not show the piece there.')}${boxes(rest)}</details>`}</fieldset></section>`
}

// ---- all of it ----

function stage(page: Page, on: Who[]): string {
  return `<aside class="stage"><div class="mat"><canvas width="560" height="560" id="clothes-worn" tabindex="0" aria-label="Your piece. Turn it with the arrow keys or by dragging."></canvas></div>
    <div class="row">${does('turn', 'Front', ' data-id="0"')}${does('turn', 'Back', ' data-id="180"')}
      ${on.length > 1 ? oneOf('wearer', 'Worn by', [['m', people.m], ['f', people.f]], page.wearer) : ''}</div></aside>`
}

function bench(page: Page, catalog: Catalog, draft: Draft): string {
  const now = findColor(catalog, draft.base)
  const head = `<header class="top"><h1>${safe(draft.id ? draft.name || 'Your piece' : 'New piece')}</h1></header>`
  if (page.choosing || !now) return head + chooser(page, catalog, !!now)
  const { garment, color: shade } = now
  const on = shownOn(garment, shade)
  const wrong = missing(catalog, draft)
  return `${head}<div class="bench${on.length ? '' : ' bare'}">${on.length ? stage(page, on) : ''}<div class="steps">${garmentStep(garment, shade)}
      <section class="step"><h2>Print</h2>${draft.areas[0].pattern ? blankPrint(page, garment, draft, shade) : gamePrints(page, draft, shade)}</section>${shopStep(catalog, draft)}</div></div>
    <footer class="finish"><p id="clothes-missing">${safe(page.locked ? '' : wrong)}</p>
      ${does('discard', 'Discard', off(page.locked), 'plain')}${does('save', draft.id ? 'Save changes' : 'Make it', ` id="clothes-save"${off(page.locked || !!wrong)}`, 'go')}</footer>`
}

export function renderPage(page: Page, editing: boolean): string {
  const { list: here, catalog, draft, problem } = page
  if (!here || (!catalog && here.ready)) {
    return `<header class="top"><h1>Your clothes</h1></header><div class="mat blank"><p role="status">${safe(problem || page.status || 'One moment…')}</p>${problem ? does('reload', 'Try again') : ''}</div>`
  }
  return `${editing && catalog && draft ? bench(page, catalog, draft) : wardrobe(page, catalog ?? { game: '', stores: [], sections: [], garments: [] }, here)}
    <input type="file" id="clothes-file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif" hidden>`
}
