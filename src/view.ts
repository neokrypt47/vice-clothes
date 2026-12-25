// The markup of the page. What happens in it is in editor.ts.
import {
  findColor, hasBoth, lacking, lead, people, pickGarments, sectionsFor, second, shownOn, storeId, storeName, storesWith, storeText, usable, wearers,
  type Catalog, type ClothesList, type Draft, type Garment, type GarmentColor, type GarmentFilter, type Piece, type Step, type Store, type Who,
} from './clothes.ts'
import { choices, safe } from './kit.ts'
import { renderStudio, type Print, type Studio } from './studio-view.ts'
import { moreBands, ownColors, patternNames, readShirt, type Pattern } from './shirt.ts'

export interface Page {
  list?: ClothesList
  /** The pieces that no game has. */
  library?: ClothesList
  view: 'clothes' | 'library'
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
  step: Step
  /** Who wears it in the preview. */
  wearer: Who
  /** For the design step. */
  studio?: Studio
  print?: Print | null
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

const nameOfShelf = (catalog: Catalog, piece: Piece) => catalog.sections.find(section => section.id === piece.section)?.name ?? ''

function card(piece: Piece, catalog: Catalog, buttons: (about: (verb: string) => string) => string, mark = ''): string {
  const { id, name, price, base } = piece
  const who = !base.m ? people.f : base.f ? 'Men and women' : people.m
  return `<li class="piece">
    <canvas class="mat" width="240" height="240" data-thumb="${safe(id)}" role="img" aria-label="${safe(name)}"></canvas>
    <h2>${safe(name)}</h2><b class="price">$${safe(price.toLocaleString('en-US'))}</b>
    <p>${safe([nameOfShelf(catalog, piece), who].filter(Boolean).join(' · '))}<br>${mark ? `<mark>${safe(mark)}</mark>` : safe(storeText(catalog, piece))}</p>
    <div class="row">${buttons(verb => ` data-id="${safe(id)}" aria-label="${safe(`${verb} ${name}`)}"`)}</div>
  </li>`
}

const headsUp = (text: string | null | undefined) => text ? `<p class="heads-up" role="status">${safe(text)}</p>` : ''

function wardrobe(page: Page, catalog: Catalog, { pieces, problem, note, shelf }: ClothesList): string {
  const locked = page.locked || !!problem
  const buttons = (about: (verb: string) => string) => `${does('edit', 'Edit', about('Edit') + off(locked))}${does('export', 'Export', about('Export') + off(page.locked), 'plain')}
    ${shelf ? '' : does('put-away', 'To library', `${about('Take out of the game and keep in the library:')} title="Takes it out of the game and keeps it in the library"${off(locked)}`, 'plain')}${does('remove', 'Remove', about('Remove') + off(locked), 'plain')}`
  return `<header class="top"><h1>Your clothes</h1>
      ${does('import', 'Import', ` id="clothes-import"${off(locked)}`)}${pieces.length > 1 ? does('export-all', 'Export several', ` id="clothes-export-all"${off(page.locked)}`) : ''}
      <p>${safe((shelf ? 'These pieces are only in this program. Export them to wear them in a game.' : 'What you change here is in the game the next time you play.'))}</p></header>
    ${headsUp(problem || note)}
    ${pieces.length ? `<ul class="pieces">${pieces.map(piece => card(piece, catalog, buttons)).join('')}</ul>`
      : `<div class="mat blank"><p>Nothing on the table yet.</p><p>Take a garment, put your design on it, and ${shelf ? 'export it for a game' : 'buy it in the shops the next time you play'}.</p>
        ${does('new', 'Start a piece', off(locked), 'go')}</div>`}`
}

/** The pieces that came in one file, or are the user's own. */
interface Batch { name: string; pieces: Piece[] }
export function batches({ pieces, from = {} }: ClothesList): Batch[] {
  const made = new Map<string, Piece[]>()
  for (const piece of pieces) {
    const name = Object.hasOwn(from, piece.id) ? from[piece.id] : ''
    made.set(name, [...made.get(name) ?? [], piece])
  }
  return [...made].map(([name, pieces]) => ({ name, pieces })).sort((a, b) => a.name ? b.name ? a.name.localeCompare(b.name) : 1 : -1)
}

function shelves(page: Page, catalog: Catalog, library: ClothesList): string {
  const { list, locked: busy } = page
  // Without a target there is no game to put them in.
  const game = !!list && !list.shelf
  const worn = new Set(game ? list.pieces.map(piece => piece.id) : [])
  const locked = busy || !!library.problem
  const closed = busy || !!list?.problem
  const show = (piece: Piece) => {
    const on = worn.has(piece.id)
    return card(piece, catalog, about => `${!game ? '' : on ? does('put-away', 'Take out', about('Take out of the game:') + off(closed)) : does('put-in', 'Put in the game', about('Put in the game:') + off(closed), 'go')}
      ${on ? '' : does('edit', 'Edit', about('Edit') + off(locked), game ? 'plain' : '')}${does('export', 'Export', about('Export') + off(busy), 'plain')}${does('remove', 'Remove', about('Remove') + off(locked), 'plain')}`, on ? 'In the game' : '')
  }
  const all = batches(library)
  return `<header class="top"><h1>Library</h1>${does('import', 'Add files', ` id="clothes-import"${off(locked)}`)}${library.pieces.length > 1 ? does('export-all', 'Export several', ` id="clothes-export-all"${off(busy)}`) : ''}
      <p>${safe(game ? 'Outfits you have. No game shows them until you put them in.' : 'Outfits you have. To put them in a game, choose its runner as the target on the left.')}</p></header>
    ${headsUp(library.problem)}
    ${all.map(({ name, pieces }, i) => {
      const out = pieces.filter(piece => !worn.has(piece.id)).length
      return `<section class="batch">${all.length > 1 || name ? `<header class="row"><h2 class="grow">${safe(name || 'Yours')} <small>${pieces.length}</small></h2>${game && pieces.length > 1 && out ? does('put-all', out === pieces.length ? 'Put all in the game' : `Put the other ${out === 1 ? 'one' : out} in the game`, ` data-id="${i}"${off(closed)}`) : ''}</header>` : ''}
        <ul class="pieces">${pieces.map(show).join('')}</ul></section>`
    }).join('') || `<div class="mat blank"><p>Your library is empty.</p><p>Add outfits you got as files (.asi or .clothing), or drop the files on this window. They stay here, and no game shows them until you want it.</p>
        ${does('import', 'Add files', off(locked), 'go')}</div>`}`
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

// ---- the garment ----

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

function garmentStep(page: Page, garment: Garment, draft: Draft, now: GarmentColor): string {
  const { m, f } = usable(now)
  const near = m?.near ? `The game has this only for women. Men get the closest one: ${m.near}.`
    : f?.near ? `The game has this only for men. Women get the closest one: ${f.near}.`
      : hasBoth(now) ? '' : `Only ${wearers[lead(now)]} can wear this one.`
  return `<section class="step"><h2>Garment</h2>
    <div class="row"><p class="grow"><b>${safe(garment.name)}</b><br><small>${safe(garment.type)}</small></p>${does('choose', 'Choose another')}</div>
    <div class="swatches" role="group" aria-label="Color">${garment.colors.map((one, i) => `<button type="button" id="clothes-color-${i}" data-do="color" data-id="${i}" aria-pressed="${one === now}" title="${safe(one.name || garment.name)}">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M1 1h18v18H1z" fill="${safe(one.rgb)}"/></svg>${safe(one.name || 'As it is')}</button>`).join('')}</div>
    ${tip(near)}</section>${clothStep(page, garment, draft, now)}`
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

/** On a blank, all of the cloth can be changed. */
function clothStep(page: Page, garment: Garment, draft: Draft, now: GarmentColor): string {
  const { pattern } = draft.areas[0] ?? {}
  const shape = garment.shape?.[page.wearer] ?? garment.shape?.m ?? garment.shape?.f
  return !pattern || !shape ? '' : `<section class="step"><h2>Cloth</h2><div class="part">${patternPart(pattern, ownColors(readShirt(shape)))}</div>
    <div class="part">${paintPart(pattern, shownOn(garment, now), page.wearer)}</div></section>`
}

// ---- the shop ----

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

const STEPS: [Step, string][] = [['garment', 'Garment'], ['design', 'Design'], ['shop', 'In the shop']]

function stage(page: Page, on: Who[]): string {
  return `<aside class="stage"><div class="mat"><canvas width="560" height="560" id="clothes-worn" tabindex="0" aria-label="Your piece. Turn it with the arrow keys or by dragging."></canvas></div>
    <div class="row">${does('turn', 'Front', ' data-id="0"')}${does('turn', 'Back', ' data-id="180"')}
      ${on.length > 1 ? oneOf('wearer', 'Worn by', [['m', people.m], ['f', people.f]], page.wearer) : ''}</div></aside>`
}

/** What is missing, and the way there. */
export function renderMissing(catalog: Catalog, draft: Draft, now: Step): string {
  const [step, text] = lacking(catalog, draft) ?? []
  return !step ? '' : step === now ? safe(text) : `<button type="button" class="plain" data-do="step" data-id="${step}">${safe(text)}</button>`
}

function bench(page: Page, catalog: Catalog, draft: Draft): string {
  const now = findColor(catalog, draft.base)
  const name = draft.id ? draft.name || 'Your piece' : 'New piece'
  if (page.choosing || !now) return `<header class="top"><h1>${safe(name)}</h1></header>${chooser(page, catalog, !!now)}`
  const { garment, color: shade } = now
  const on = shownOn(garment, shade)
  const wrong = !!lacking(catalog, draft)
  const { step, studio, print } = page
  const seen = on.length ? stage(page, on) : ''
  const inside = step === 'design' && studio && print ? renderStudio(studio, print, seen, shade.rgb)
    : `<div class="bench${on.length ? '' : ' bare'}">${seen}<div class="steps">${step === 'shop' ? shopStep(catalog, draft) : garmentStep(page, garment, draft, shade)}</div></div>`
  const shelf = !!page.list?.shelf
  const save = draft.id ? 'Save changes' : shelf ? 'Make it' : 'Put in the game'
  return `<header class="top ways"><h1>${safe(name)}</h1>${oneOf('step', 'What to work on', STEPS, step)}</header>${inside}
    <footer class="finish"><p id="clothes-missing">${page.locked ? '' : renderMissing(catalog, draft, step)}</p>
      ${does('discard', 'Discard', off(page.locked), 'plain')}${draft.id || shelf ? '' : does('save-library', 'Keep in library', ` data-save${off(page.locked || wrong)}`)}${does('save', save, ` id="clothes-save" data-save${off(page.locked || wrong)}`, 'go')}</footer>`
}

export function renderPage(page: Page, editing: boolean): string {
  const { list: here, library, catalog, draft, problem, view } = page
  const title = view === 'library' ? 'Library' : 'Your clothes'
  if (!here || (!catalog && here.ready)) {
    return `<header class="top"><h1>${title}</h1></header><div class="mat blank"><p role="status">${safe(problem || page.status || 'One moment…')}</p>${problem ? does('reload', 'Try again') : ''}</div>`
  }
  const known = catalog ?? { game: '', stores: [], sections: [], garments: [] }
  return `${editing && catalog && draft ? bench(page, catalog, draft) : view === 'library' && library ? shelves(page, known, library) : wardrobe(page, known, here)}
    <input type="file" id="clothes-file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif" hidden>`
}
