// The markup of the page. What happens in it is in editor.ts.
import {
  findColor, hasBoth, lacking, lead, people, pickGarments, sectionsFor, second, shownOn, slots, slotsOf, storeId, storeName, storesWith, storeText, usable, 
  type Catalog, type ClothesList, type Draft, type Garment, type GarmentColor, type GarmentFilter, type Mod, type Piece, type Step, type Store, type Who,
} from './clothes.ts'
import { choices, safe } from './kit.ts'
import { renderStudio, type Print, type Studio } from './studio-view.ts'
import { textures } from './textures.ts'
import { moreBands, ownColors, patternNames, readShirt, type Pattern } from './shirt.ts'

export interface Page {
  list?: ClothesList
  /** The pieces that no game has. */
  library?: ClothesList
  /** What other mods have in the game, or why that is not known. */
  others?: { mods: Mod[]; problem: string }
  /** How many of their garments are on the page. */
  othersShown: number
  view: 'clothes' | 'library'
  /** The pieces that are selected, by their id. */
  chosen?: ReadonlySet<string>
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
const about = (tip?: string) => tip ? ` title="${safe(tip)}"` : ''
const oneOf = (what: string, name: string, all: [value: string, text: string, tip?: string][], now: string, group = what, more = '') => `<fieldset class="one-of" aria-label="${safe(name)}">
  ${all.map(([value, text, tip]) => `<label${about(tip)}><input type="radio" name="${group}" id="clothes-${group}-${value}" data-do="${what}" data-id="${value}"${more}${value === now ? ' checked' : ''}>${safe(text)}</label>`).join('')}</fieldset>`

const half = (value: number) => Math.round(value * 2) / 2
/** The number behind it has to come right after the slider: it follows it. */
const slider = (key: string, name: string, value: number, [from, to]: [number, number], unit: string, more = '') =>
  `<label class="slider"><span>${name}</span><input type="range" min="${from}" max="${to}" step="${unit === ' cm' ? 0.5 : 1}" value="${half(value)}" data-clothes="${key}"${more} aria-label="${name}"><output>${half(value)}${unit}</output></label>`

const color = (key: string, name: string, value: string, more = '') =>
  `<label class="color"><input type="color" value="${safe(value)}" data-clothes="${key}"${more}>${safe(name)}</label>`

const tick = (key: string, name: string, yes: boolean, more = '', type = 'checkbox', below = '') =>
  `<label class="tick"><input type="${type}" data-clothes="${key}"${more}${yes ? ' checked' : ''}><span>${safe(name)}${below && `<small>${safe(below)}</small>`}</span></label>`

// ---- the pieces that are there ----

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`

/** How full the game is. */
function meter(list: Pick<ClothesList, 'pieces' | 'limit' | 'shelf' | 'taken'>): string {
  if (list.shelf) return ''
  const { used, limit } = slots(list)
  return `<span id="slots" class="tip" title="A piece for men and women uses 2${list.taken ? `. Other mods use ${list.taken}` : ''}">${used}/${limit} slots used</span>`
}
/** Why these do not fit in the game. Empty: they do. */
function tooMany(list: ClothesList | undefined, bases: Piece['base'][], without = ''): string {
  if (!list || list.shelf) return ''
  const { free } = slots(list, without)
  const need = bases.reduce((sum, base) => sum + slotsOf(base), 0)
  return need > free ? `Needs ${count(need, 'slot')}, ${free} free` : ''
}
/** What the draft takes of the game's room, for the foot of the page. */
export function renderSlots(list: ClothesList | undefined, draft: Draft): string {
  if (!list || list.shelf || draft.library || !slotsOf(draft.base)) return ''
  const full = tooMany(list, [draft.base], draft.id)
  return full ? `<b class="bad" title="Take a piece out of the game first, or choose Archive">${full}</b>` : `<span title="Slots this piece uses">${count(slotsOf(draft.base), 'slot')}</span>`
}
/** Whether the draft fits in the game. */
export const fits = (list: ClothesList | undefined, draft: Draft) => !!draft.library || !tooMany(list, [draft.base], draft.id)

const nameOfShelf = (catalog: Catalog, piece: Piece) => catalog.sections.find(section => section.id === piece.section)?.name ?? ''

function card(piece: Piece, catalog: Catalog, { chosen, locked }: Page, buttons: (about: (verb: string) => string) => string, mark = ''): string {
  const { id, name, price, base } = piece
  const who = `${!base.m ? people.f : base.f ? 'Men and women' : people.m}`
  return `<li class="piece"><label class="choose" title="Select"><input type="checkbox" data-choose="${safe(id)}" aria-label="${safe(`Select ${name}`)}"${chosen?.has(id) ? ' checked' : ''}${off(locked)}></label>
    <canvas class="mat" width="240" height="240" data-thumb="${safe(id)}" role="img" aria-label="${safe(name)}"></canvas>
    <h2>${safe(name)}</h2><b class="price">${piece.automatic ? 'Auto-unlock · ' : ''}$${safe(price.toLocaleString('en-US'))}</b>
    <p>${safe([nameOfShelf(catalog, piece), who, count(slotsOf(base), 'slot').replace(' ', '\u00a0')].filter(Boolean).join(' · '))}<br>${mark ? `<mark>${safe(mark)}</mark>` : safe(storeText(catalog, piece))}</p>
    <div class="row">${buttons(verb => ` data-id="${safe(id)}" aria-label="${safe(`${verb} ${name}`)}"`)}</div>
  </li>`
}

const headsUp = (text: string | null | undefined) => text ? `<p class="heads-up" role="status">${safe(text)}</p>` : ''

/** What other mods have in the game. */
function fromOthers({ others, othersShown, locked, list }: Page, catalog: Catalog): string {
  if (!others || list?.shelf) return ''
  const { mods, problem } = others
  const all = mods.flatMap((mod, i) => mod.pieces.map(piece => ({ mod, piece, id: otherId(i, piece.id) })))
  const packs = mods.filter(mod => mod.pack)
  const alone = mods.filter(mod => mod.alone).map(mod => mod.name)
  if (!all.length && !alone.length && !problem) return ''
  return `<section class="others"><h2>From other mods</h2>
    ${problem ? headsUp(`Other mods could not be read: ${problem}`) : ''}
    ${packs.map(({ name, pack, pieces }) => `<p class="heads-up row"><span class="grow"><b>${safe(name)}</b> has ${count(pieces.length, 'piece')} of its own.</span>
      ${does('take', 'Import', ` data-id="${safe(pack!)}" title="Move its pieces here and turn the file off"${off(locked)}`, 'go')}</p>`).join('')}
    <ul class="pieces">${all.slice(0, othersShown).map(({ mod, piece, id }) => {
      const garment = piece.garment && catalog.garments[piece.garment[0]]
      return `<li class="piece"><canvas class="mat" width="240" height="240" data-thumb="${safe(id)}" role="img" aria-label="${safe(piece.name)}"></canvas>
        <h2>${safe(piece.name)}</h2><p>${safe([piece.color, garment ? garment.type : ''].filter(Boolean).join(' · '))}${piece.color || garment ? '<br>' : ''}<mark>${safe(mod.name)}</mark>${piece.automatic ? ' <mark>Auto-unlocked</mark>' : ''}</p>
      </li>`
    }).join('')}</ul>
    ${all.length > othersShown ? does('more-others', 'Show more') : ''}
    ${alone.length ? tip(`Also installed: ${alone.join(', ')}. ${alone.length === 1 ? 'Its' : 'Their'} clothes only show in the game.`) : ''}</section>`
}
/** What a garment of another mod is called on the page. No piece has such a name. */
export const otherId = (mod: number, id: string) => `other:${mod}:${id}`

function wardrobe(page: Page, catalog: Catalog, { pieces, problem, note, shelf, limit, taken }: ClothesList): string {
  const locked = page.locked || !!problem
  const buttons = (about: (verb: string) => string) => `${does('edit', 'Edit', about('Edit') + off(locked))}${does('export', 'Export', `${about('Export')} title="Save as file"${off(page.locked)}`, 'plain')}
    ${shelf ? '' : does('put-away', 'Archive', `${about('Archive')} title="Move to archive"${off(locked)}`, 'plain')}${does('remove', 'Delete', `${about('Delete')} title="Delete piece and design"${off(locked)}`, 'plain')}`
  return `<header class="top"><h1>Your clothes</h1>
      ${does('import', 'Import', ` id="clothes-import" title="Add .clothing or .asi files"${off(locked)}`)}
      <p>${safe((shelf ? 'Not in a game. Export them to use them.' : 'Changes show the next time you play.'))}</p>${meter({ pieces, shelf, limit, taken })}</header>
    ${headsUp(problem || note)}
    ${pieces.length ? `${chosenBar(page)}<ul class="pieces">${pieces.map(piece => card(piece, catalog, page, buttons)).join('')}</ul>`
      : `<div class="mat blank"><p>No clothes yet.</p>
        ${does('new', 'New piece', off(locked), 'go')}</div>`}${fromOthers(page, catalog)}`
}

/** What is selected, and what can be done with it. */
export function renderChosen({ list, library, view, locked, chosen }: Page): string {
  const inLibrary = view === 'library'
  const here = inLibrary ? library : list
  const some = here?.pieces.filter(piece => chosen?.has(piece.id)) ?? []
  const closed = off(locked || !!here?.problem)
  let moves = ''
  if (list && !list.shelf && some.length) {
    const stuck = off(locked || !!library?.problem || !!list.problem)
    const worn = new Set(list.pieces.map(piece => piece.id))
    const fresh = some.filter(piece => !worn.has(piece.id))
    const full = tooMany(list, fresh.map(piece => piece.base))
    moves = !inLibrary ? does('away-some', 'Archive', ` title="Move to archive"${stuck}`)
      : `${fresh.length ? does('in-some', 'Add to game', `${full && ` title="${full}"`}${stuck || off(!!full)}`, 'go') : ''}${fresh.length < some.length ? does('away-some', 'Take out', ` title="Remove from game, keep in archive"${stuck}`) : ''}`
  }
  return `<label class="tick"><input type="checkbox" id="choose-all" data-choose=""${some.length && some.length === here?.pieces.length ? ' checked' : ''}${off(locked)}><span role="status">${some.length ? `${count(some.length, 'piece')} selected` : 'Select all'}</span></label>
    ${some.length ? `${moves}${does('export-some', 'Export', ` title="Save as file"${off(locked)}`)}${does('remove-some', 'Delete', ` title="Delete pieces and designs"${closed}`)}` : ''}`
}
const chosenBar = (page: Page) => `<div id="chosen">${renderChosen(page)}</div>`

function shelves(page: Page, catalog: Catalog, library: ClothesList): string {
  const { list, locked: busy } = page
  // Without a target there is no game to put them in.
  const game = !!list && !list.shelf
  const worn = new Set(game ? list.pieces.map(piece => piece.id) : [])
  const locked = busy || !!library.problem
  const closed = busy || !!list?.problem
  const show = (piece: Piece) => {
    const on = worn.has(piece.id)
    const full = game && !on ? tooMany(list, [piece.base]) : ''
    return card(piece, catalog, page, about => `${!game ? '' : on ? does('put-away', 'Take out', `${about('Take out of the game:')} title="Remove from game, keep in archive"${off(closed)}`) : does('put-in', 'Add to game', `${about('Add to game:')}${full && ` title="${full}"`}${off(closed || !!full)}`, 'go')}
      ${on ? '' : does('edit', 'Edit', about('Edit') + off(locked), game ? 'plain' : '')}${does('export', 'Export', `${about('Export')} title="Save as file"${off(busy)}`, 'plain')}${does('remove', 'Delete', `${about('Delete')} title="Delete piece and design"${off(locked)}`, 'plain')}`, on ? 'In game' : '')
  }
  return `<header class="top"><h1>Archive</h1>${does('import', 'Add files', ` id="clothes-import"${off(locked)}`)}
      <p>${safe(game ? 'Your saved outfits.' : 'Your saved outfits. Choose a target to add them to a game.')}</p></header>
    ${headsUp(library.problem)}
    ${library.pieces.length ? `${chosenBar(page)}<ul class="pieces">${library.pieces.map(show).join('')}</ul>`
      : `<div class="mat blank"><p>The archive is empty.</p><p>Drop .clothing or .asi files here.</p>
        ${does('import', 'Add files', off(locked), 'go')}</div>`}`
}

/** What kind of file the pieces go into. */
export function renderExport(pieces: Piece[], limit = 60): string {
  const option = (kind: string, name: string, below: string, more: string) => `<label class="tick"><input type="radio" name="kind" value="${kind}"${more}><span>${safe(name)}<small>${safe(below)}</small></span></label>`
  // A game would not take it.
  const need = pieces.reduce((sum, piece) => sum + slotsOf(piece.base), 0)
  const full = need > limit
  return `<h2 id="question">${safe(`Export ${pieces.length === 1 ? pieces[0].name : count(pieces.length, 'piece')}`)}</h2>
    <fieldset class="group">
      ${option('asi', 'Standalone mod (.asi)', full ? `Too many pieces: ${need} slots, and a game has ${limit}.` : 'Works without Vice Clothes. Put it in the plugins folder. Needs VISE 0.9.10 or newer.', full ? ' disabled' : ' checked')}
      ${option('clothing', 'Editable file (.clothing)', 'Only opens in Vice Clothes. For backups and other PCs.', full ? ' checked' : '')}</fieldset>
    <footer><button value="" formnovalidate>Cancel</button><button value="export" class="go" autofocus>Export</button></footer>`
}

// ---- the garment ----

export function renderGarments(catalog: Catalog, filter: GarmentFilter, shown: number): string {
  const here = pickGarments(catalog, filter)
  // A name is also found if another type is chosen.
  const others = here.length || filter.type === 'all' || !filter.query.trim() ? [] : pickGarments(catalog, { ...filter, type: 'all' })
  const found = here.length ? here : others
  if (!found.length) return '<p class="mat blank">No garment has this name.</p>'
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
  const near = m?.near ? `Women only. Men get the closest: ${m.near}.`
    : f?.near ? `Men only. Women get the closest: ${f.near}.`
      : hasBoth(now) ? '' : `${people[lead(now)]} only.`
  return `<section class="step"><h2>Garment</h2>
    <div class="row"><p class="grow"><b>${safe(garment.name)}</b><br><small>${safe(garment.type)}</small></p>${does('choose', 'Choose another')}</div>
    <div class="swatches" role="group" aria-label="Color">${garment.colors.map((one, i) => `<button type="button" id="clothes-color-${i}" data-do="color" data-id="${i}" aria-pressed="${one === now}" title="${safe(one.name || garment.name)}">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M1 1h18v18H1z" fill="${safe(one.rgb)}"/></svg>${safe(one.name || 'As it is')}</button>`).join('')}</div>
    ${tip(near)}</section>${clothStep(page, garment, draft, now)}`
}

/** Kinds that need no more than one color. */
const single = ({ kind }: Pattern) => ['plain', 'texture', 'picture', 'sheet'].includes(kind)

function band(pattern: Pattern, index: number): string {
  const { kind, bands } = pattern
  const at = ` data-band="${index}"`
  const name = kind === 'picture' ? 'Behind it' : kind === 'sheet' ? 'Unpainted parts' : `Color ${index + 1}`
  const sized = !single(pattern) && (kind !== 'checks' || !index)
  return `<div class="row">${color('band-color', name, bands[index].color, at)}
    ${sized ? slider('band-width', kind === 'checks' ? 'Size' : 'Width', bands[index].width, [1, 40], ' cm', at) : ''}
    ${!single(pattern) && bands.length > 1 ? does('band-drop', 'Remove', `${at} aria-label="Remove color ${index + 1}"`, 'plain') : ''}</div>`
}

const ONE_COLOR = { collar: 'Collar in one color', cuffs: 'Sleeve ends in one color', sleeves: 'Sleeves in one color', seam: 'Strip behind the sleeves' } as const

function patternPart(pattern: Pattern, can: ReturnType<typeof ownColors>): string {
  const { kind, bands } = pattern
  const count = kind === 'texture' ? 2 : single(pattern) ? 1 : bands.length
  const parts = kind === 'sheet' ? [] : (Object.keys(ONE_COLOR) as (keyof typeof ONE_COLOR)[]).filter(key => can[key])
  return `<h3>Pattern</h3>${list('kind', 'Pattern', kind, Object.entries(patternNames))}
    ${kind === 'picture' ? `<div class="row">${does('tile', pattern.src ? 'Choose another picture' : 'Choose picture')}${tip('Repeats over the garment.')}</div>${slider('tile-size', 'Width', pattern.size, [2, 110], ' cm')}` : ''}
    ${kind === 'texture' ? `${list('texture', 'Texture', pattern.texture ?? '', textures)}${slider('tile-size', 'Size', pattern.size, [2, 110], ' cm')}${slider('way', 'Turn', pattern.way ?? 0, [0, 360], '°')}` : ''}
    ${Array.from({ length: count }, (_, i) => band(pattern, i)).join('')}
    ${count > 1 && !single(pattern) && moreBands(pattern) ? `<div class="row">${does('band-add', 'Add color')}</div>` : ''}
    ${kind === 'plain' || kind === 'texture' || kind === 'sheet' ? '' : slider('shift', 'Move', pattern.shift, [-40, 40], ' cm')}
    ${parts.map(key => `<div class="row">${tick(`own-${key}`, ONE_COLOR[key], !!pattern[key])}${pattern[key] ? `<input type="color" value="${safe(pattern[key])}" data-clothes="part-${key}" aria-label="${ONE_COLOR[key]}">` : ''}</div>`).join('')}`
}

function paintPart({ kind, sheets }: Pattern, on: Who[], who: Who): string {
  const open = kind === 'sheet' && on.length > 1 && (sheets?.m || sheets?.f) && on.find(one => !sheets?.[one])
  const both = on.length < 2 ? '' : open ? `${people[open]} get it where the parts match.`
    : sheets?.m && sheets.f ? 'Men and women have separate templates.'
      : `${people[who]}’s template. ${people[second(who)]} get it where the parts match.`
  return `<h3>Paint it yourself</h3>${tip('Save it flat, paint it in any program, load it back.')}
    <div class="row">${does('template', 'Save template', ' title="Save flat garment as PNG"')}${does('painted', 'Load template', ' title="Load painted PNG"')}</div>${tip(both)}`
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
    ${tick('automatic', 'Unlock automatically in wardrobe', !!draft.automatic, '', 'checkbox', 'Added when you load your save. Price and stores still apply in shops.')}
    <fieldset class="group"><legend>Sold at</legend>${where('all', 'All stores with this category', !stores, usual.map(storeName).join(', '))}${where('some', 'Only these stores', !!stores)}
      ${!stores ? '' : `${boxes(usual)}<details${rest.some(store => stores.includes(storeId(store))) ? ' open' : ''}><summary>Other stores</summary>
        ${tip('These don’t sell this category, so it may not show there.')}${boxes(rest)}</details>`}</fieldset></section>`
}

// ---- all of it ----

const STEPS: [Step, string, string][] = [['garment', 'Garment', 'Choose type, color and pattern'], ['design', 'Design', 'Add pictures, shapes, letters and textures'], ['shop', 'In the shop', 'Set name, price and stores']]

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
  const full = !fits(page.list, draft)
  const save = draft.id ? 'Save' : shelf ? 'Create' : 'Add to game'
  return `<header class="top ways"><h1>${safe(name)}</h1>${oneOf('step', 'What to work on', STEPS, step)}</header>${inside}
    <footer class="finish"><p id="clothes-missing">${page.locked ? '' : renderMissing(catalog, draft, step)}</p><span id="clothes-slots" class="tip">${renderSlots(page.list, draft)}</span>
      ${does('discard', 'Discard', ` title="Discard changes"${off(page.locked)}`, 'plain')}${draft.id || shelf ? '' : does('save-library', 'Archive', ` title="Save without adding to game" data-save${off(page.locked || wrong)}`)}${does('save', save, ` id="clothes-save" data-save${off(page.locked || wrong || full)}`, 'go')}</footer>`
}

export function renderPage(page: Page, editing: boolean): string {
  const { list: here, library, catalog, draft, problem, view } = page
  const title = view === 'library' ? 'Archive' : 'Your clothes'
  if (!here || (!catalog && here.ready)) {
    return `<header class="top"><h1>${title}</h1></header><div class="mat blank"><p role="status">${safe(problem || page.status || 'One moment…')}</p>${problem ? does('reload', 'Try again') : ''}</div>`
  }
  const known = catalog ?? { game: '', stores: [], sections: [], garments: [] }
  return `${editing && catalog && draft ? bench(page, catalog, draft) : view === 'library' && library ? shelves(page, known, library) : wardrobe(page, known, here)}
    <input type="file" id="clothes-file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif" hidden>`
}
