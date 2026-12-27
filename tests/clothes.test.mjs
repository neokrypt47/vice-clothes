import assert from 'node:assert/strict'
import test from 'node:test'

const {
  design, draftOf, findColor, hasBoth, lead, missing, moveItem, newAreas, pickGarments, sameLayout, secondItems, sectionsFor, shownOn, slots, slotsOf, storeText, unchanged, usable, wearerOfOther, withFabrics,
} = await import('../src/clothes.ts')
const { fits, renderChosen, renderExport, renderGarments, renderPage, renderSlots } = await import('../src/view.ts')
const { lay, loose } = await import('../src/layers.ts')

const area = (picture, box, more = {}) => ({ layers: [0], picture, box, ...more })
const base = (item, areas, more = {}) => ({ item, preset: '0x1', section: 'tees', areas, ...more })
const middle = [0.2, 0.2, 0.8, 0.8]
const tee = { name: 'White', rgb: '#ffffff', m: base('0x0A', [area('a', middle)]), f: base('0x0B', [area('a', middle)]) }
const cap = { name: '<Red>', rgb: '#ff0000', m: base('0x0C', [area('b', middle)], { section: 'caps', near: 'Other Cap' }), f: base('0x0D', [area('c', [0, 0.4, 0.6, 0.6])], { section: 'caps' }) }
const jersey = { name: 'Blue', rgb: '#0000ff', m: base('0x0E', [area('d', middle, { wide: true }), area('t', middle, { wide: true })]), f: base('0x0F', [area('e', [0, 0, 1, 1], { wide: true }), area('t', middle, { wide: true })]) }
const odd = { name: '', rgb: '#000000', m: base('0x10', [area('a', middle)]), f: base('0x11', [area('a', middle), area('b', middle)]) }
const catalog = {
  game: '1', stores: [
    { name: 'One', places: ['North'], keys: { m: '0x1', f: '0x2' }, sells: { m: 1, f: 1 } },
    { name: 'His', places: [], keys: { m: '0x3', f: null }, sells: { m: 1, f: 0 } },
    { name: 'Hers', places: [], keys: { m: null, f: '0x4' }, sells: { m: 0, f: 1 } },
  ],
  sections: [
    { id: 'tees', name: 'T-Shirts', like: { m: '0x0A', f: '0x0B' }, stores: { m: [0, 1], f: [0] } },
    { id: 'caps', name: 'Caps', like: { f: '0x0D' }, stores: { m: [], f: [0, 2] } },
  ],
  garments: [{ name: 'Tee', type: 'T-shirts', colors: [tee] }, { name: 'Cap', type: 'Caps & hats', colors: [cap] }, { name: 'Jersey', type: 'Jerseys', colors: [jersey, odd] }],
}
const picture = (more = {}) => ({ kind: 'picture', src: 'data:image/png;base64,AA==', x: 0.5, y: 0.5, w: 0.6, ratio: 1, turn: 0, ...more })
const draft = (color, more = {}) => {
  const items = usable(color)
  const areas = newAreas(color)
  areas[0].items = [picture()]
  return { id: '', name: 'Mine', price: 20, base: { m: items.m?.item ?? null, f: items.f?.item ?? null }, section: 'tees', stores: null, areas, ...more }
}
const page = (more = {}, editing = true) => renderPage({
  list: { ready: true, problem: null, pieces: [], catalog: null }, view: 'clothes', step: 'garment', catalog, problem: '', status: '', locked: false, choosing: false, filter: { type: 'all', query: '' }, shown: 24, ...more,
}, editing)
const studio = (more = {}) => ({ tab: 'shapes', query: '', font: 'Impact', picked: [], side: 0, frame: 'cloth', guides: true, hold: true, undo: false, redo: false, paste: false, spots: [], scale: null, ...more })
const print = (more = {}) => ({ index: 0, items: [], places: [{ index: 0, name: 'Print 1', count: 0 }], blank: false, wide: false, mode: 'picture', size: 1, who: 'm', both: true, split: false, copy: false, pair: false, ...more })

test('a garment is found by its item numbers, also one with a different number of prints', () => {
  assert.equal(findColor(catalog, { m: '0x0A', f: '0x0B' })?.garment.name, 'Tee')
  assert.equal(findColor(catalog, { m: '0x0A', f: '0x0D' }), undefined)
  assert.equal(findColor(catalog, {}), undefined)
  assert.equal(hasBoth(odd), false)
  assert.equal(findColor(catalog, { m: '0x10', f: null })?.color, odd)
  assert.deepEqual([tee, cap, jersey, odd].map(lead), ['m', 'f', 'm', 'm'])
})

test('the closest garment of the other person gets the picture where its own print is', () => {
  const moved = moveItem(picture({ x: 0.3, y: 0.5, w: 0.6 }), [0, 0.4, 0.6, 0.6], middle)
  assert.ok(Math.abs(moved.x - 0.5) < 1e-9 && Math.abs(moved.y - 0.5) < 1e-9 && Math.abs(moved.w - 0.6) < 1e-9)
  const [caps, wide] = [draft(cap).areas[0], newAreas(jersey)[0]]
  assert.equal(secondItems(draft(tee).areas[0], tee.m.areas[0], tee.f.areas[0]), null)
  assert.equal(secondItems(caps, cap.f.areas[0], cap.m.areas[0]).length, 1)
  // Two different sheets cannot be matched, so both are shown from the start.
  assert.deepEqual(wide.other, [])
  assert.equal(sameLayout(jersey.m.areas[1], jersey.f.areas[1]), true)
})

test('trim stays, and other decals go unless the user says so', () => {
  assert.deepEqual(newAreas(jersey).map(item => item.mode), ['picture', 'keep'])
  assert.deepEqual(newAreas({ ...tee, f: undefined, m: base('0x1', [area('a', middle), area('b', middle)]) }).map(item => item.mode), ['picture', 'none'])
})

test('it says what is missing before anything is made', () => {
  const wrong = (color, more) => missing(catalog, draft(color, more))
  assert.equal(wrong(tee), '')
  assert.match(wrong(tee, { base: {} }), /garment/)
  assert.match(wrong(tee, { name: ' ' }), /name/)
  assert.match(wrong(tee, { name: 'a~b' }), /~/)
  for (const price of [0, 1.5, NaN, 1000001]) assert.match(wrong(tee, { price }), /Price/)
  assert.match(wrong(tee, { section: 'caps' }), /category/)
  assert.match(wrong(tee, { stores: [] }), /store/)
  assert.match(wrong(tee, { stores: ['0x3'] }), /for women/)
  assert.equal(wrong(tee, { stores: ['0x3', '0x4'] }), '')
  assert.match(wrong(jersey), /One of the two/)
  assert.match(wrong(tee, { areas: [{ mode: 'picture', size: 1, items: [], other: null }] }), /Add a shape/)
  assert.match(wrong(tee, { areas: [{ mode: 'keep', size: 1, items: [], other: null }] }), /at least one/)
})

test('a print is only made again after a change to it', () => {
  const one = draft(tee).areas[0]
  one.kept = { m: 'x', f: null, design: design(one) }
  assert.equal(unchanged(one), true)
  one.size = 1.5
  assert.equal(unchanged(one), true)
  one.items[0].x = 0.4
  assert.equal(unchanged(one), false)
  const bare = { mode: 'picture', size: 1, items: [], other: null }
  bare.kept = { m: 'x', f: 'y', design: design(bare) }
  assert.equal(missing(catalog, draft(tee, { areas: [bare] })), '')
})

test('garments, categories and stores fit the choice', () => {
  assert.deepEqual(pickGarments(catalog, { type: 'all', query: ' blue JERS' }).map(item => item.name), ['Jersey'])
  assert.deepEqual(pickGarments(catalog, { type: 'T-shirts', query: '' }).map(item => item.name), ['Tee'])
  assert.deepEqual(sectionsFor(catalog, { m: '0x0A', f: '0x0B' }).map(item => item.id), ['tees'])
  assert.deepEqual(sectionsFor(catalog, { f: '0x0B' }).map(item => item.id), ['tees', 'caps'])
  assert.equal(storeText(catalog, { section: 'tees', stores: null, base: { m: '0x0A', f: '0x0B' } }), 'One, His')
  assert.equal(storeText(catalog, { section: 'tees', stores: ['0x4'], base: { m: '0x0A', f: '0x0B' } }), 'Hers')
})

test('the page shows the steps, keeps names as text and stops while something runs', () => {
  assert.match(page({ draft: draft(tee, { areas: [], base: {} }), choosing: true }), /data-do="garment"/)
  const html = page({ draft: draft(cap, { name: '"><img src=x>', section: 'tees' }) })
  assert.doesNotMatch(html, /<img|<Red>/)
  assert.match(html, /Men get the closest: Other Cap/)
  assert.match(html, /id="clothes-save" data-save>/)
  assert.match(page({ draft: draft(tee), locked: true }), /id="clothes-save" data-save disabled/)
  const design = more => page({ draft: draft(jersey), step: 'design', studio: studio(), print: print(more) })
  assert.match(design({ copy: true, who: 'f', split: true }), /data-do="l-copy">Copy the men’s/)
  assert.match(design({}), /data-layer="split">/)
  assert.doesNotMatch(design({ both: false }), /data-layer="split"/)
  // What is missing leads to its step.
  assert.match(page({ draft: draft(tee, { name: '' }) }), /data-do="step" data-id="shop">Give it a name/)
  assert.match(page({ draft: draft(tee, { name: '' }), step: 'shop' }), /id="clothes-missing">Give it a name/)
  const piece = { id: 'a_1', name: '<b>', price: 1500, base: { m: '0x0A', f: null }, section: 'tees', stores: null, areas: [], tile: null }
  const list = page({ list: { ready: true, problem: null, pieces: [piece], catalog: null } }, false)
  assert.match(list, /&lt;b&gt;/)
  assert.match(list, /<b class="price">\$1,500<\/b>\s*<p>T-Shirts · Men · 1\u00a0slot</)
  assert.match(list, /<canvas[^>]*data-thumb="[^"]+" role="img" aria-label="[^"]+">/)
  assert.match(page({ list: { ready: false, problem: 'Gone.', pieces: [], catalog: null }, catalog: undefined }, false), /Gone\.[^]*No clothes yet/)
  assert.match(page({ list: undefined, problem: 'Bad' }, false), /data-do="reload"/)
})

const { bandsIn, cuffsOf, drawWorn, facing, joins, lastStripe, liningOf, newPattern, outline, printSide, readShirt, toSheet, WHOLE } = await import('../src/shirt.ts')
const place = (name, layer) => area('', middle, { layers: [layer], name, part: 0, place: [2, 0, 0, 0, 2, -1] })
const whole = who => base(`whole-${who}`, [area('whole-shirt', [0, 0, 1, 1], { wide: true }), place('Front', 1), place('Back', 2)])
const allOver = { name: 'Black', rgb: '#000000', m: whole('m'), f: whole('f') }
const b64 = array => Buffer.from(array.buffer).toString('base64')
// Two triangles that face the viewer, and one behind them that is not on the sheet.
const shape = {
  points: b64(new Int16Array([[-5000, -5000, 0, 0, 16384], [5000, -5000, 0, 16384, 16384], [5000, 5000, 0, 16384, 0], [-5000, 5000, 0, 0, 0], [-5000, -5000, -900, -99, 0], [5000, -5000, -900, -99, 0], [0, 5000, -900, -99, 0]].flat())),
  faces: b64(new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6])), part: b64(new Uint8Array([0, 0, 255])), parts: [{ name: 'front', flat: [1, 0, -0.5, 0, 1, 0], box: [0, 0, 1, 1] }],
}

const blank = { name: 'Blank T-shirt', type: 'T-shirts', colors: [allOver], shape: { m: shape, f: shape } }

test('a blank starts in its color and needs no picture', () => {
  const shirts = { ...catalog, garments: [...catalog.garments, blank] }
  const mine = { ...draft(allOver), areas: newAreas(allOver) }
  assert.deepEqual(mine.areas.map(one => [one.mode, !!one.pattern, one.other]), [['picture', true, null], ['picture', false, null], ['picture', false, null]])
  assert.deepEqual([mine.areas[0].pattern.kind, mine.areas[0].pattern.bands[0].color], ['plain', '#000000'])
  assert.equal(missing(shirts, mine), '')
  mine.areas[0].pattern.kind = 'picture'
  assert.match(missing(shirts, mine), /picture for your pattern/)
  mine.areas[0].kept = { m: 'a', f: 'b', design: design(mine.areas[0]) }
  assert.ok(unchanged(mine.areas[0]))
  mine.areas[0].pattern.shift = 3
  assert.ok(!unchanged(mine.areas[0]), 'a pattern is a part of the design')
  // Both wear the same pictures, each at their own place.
  assert.equal(secondItems(draft(allOver).areas[1], allOver.m.areas[1], allOver.f.areas[1]), null)
  const striped = newAreas(allOver)
  striped[0].pattern.kind = 'stripes'
  const html = page({ catalog: shirts, draft: { ...mine, areas: striped }, wearer: 'f' })
  assert.match(html, /id="clothes-worn"/)
  assert.match(html, /id="clothes-wearer-f"[^>]* checked>/)
  assert.equal(html.match(/data-clothes="band-color"/g).length, 2)
  assert.ok(!html.includes('The game’s print'), 'there is no print of the game to keep')
  // This one has no sleeves and no collar, so there is nothing to color there.
  assert.ok(!/data-clothes="own-/.test(html))
  const pair = { ...blank, shape: { m: { ...shape, pair: true, parts: [...shape.parts, { name: 'left', flat: [1, 0, 0, 0, 1, 0], box: [0, 0, 1, 1] }] } } }
  const other = page({ catalog: { ...catalog, garments: [pair] }, draft: { ...mine, areas: striped }, wearer: 'm' })
  assert.deepEqual([...other.matchAll(/data-clothes="own-(\w+)"/g)].map(found => found[1]), ['cuffs', 'sleeves'])
})

test('blanks come first', () => {
  const all = { ...catalog, garments: [...catalog.garments, blank] }
  const names = filter => pickGarments(all, { type: 'all', query: '', ...filter }).map(garment => garment.name)
  assert.equal(names({})[0], 'Blank T-shirt')
  assert.equal(names({}).length, all.garments.length)
  assert.equal(names({ type: 'T-shirts' })[0], 'Blank T-shirt')
  assert.deepEqual(names({ query: 'blank' }), ['Blank T-shirt'])
})

test('stripes repeat without gaps, from the middle on', () => {
  const bands = [{ color: '#a', width: 2 }, { color: '#b', width: 3 }]
  assert.deepEqual(bandsIn(bands, 0, -5, 6).map(([from, to, i]) => [from, to, i]), [[-5, -3, 0], [-3, 0, 1], [0, 2, 0], [2, 5, 1], [5, 7, 0]])
  assert.deepEqual(bandsIn(bands, 1, 0, 3).map(([from, to, i]) => [from, to, i]), [[-2, 1, 1], [1, 3, 0]])
  assert.deepEqual(bandsIn([{ color: '#a', width: 0 }], 0, 0, 5), [])
  assert.equal(newPattern().bands.length, 2)
})

test('a place in a picture is found again on the sheet, also turned and mirrored', () => {
  for (const matrix of [[2, 0, 0.1, 0, 2, -1], [0, -5, 1.4, 5, 0, -0.1], [0, 5, -0.4, 5, 0, -3]]) {
    const [a, b, c, d, e, f] = toSheet(matrix, 1)
    const [x, y] = [0.3, 0.8]
    const [u, v] = [a * x + c * y + e, b * x + d * y + f]
    assert.ok(Math.abs(matrix[0] * u + matrix[1] * v + matrix[2] - x) < 1e-9 && Math.abs(matrix[3] * u + matrix[4] * v + matrix[5] - y) < 1e-9)
  }
})

test('the preview shows the sheet on the front and the cloth behind it', () => {
  const shirt = readShirt(shape)
  assert.deepEqual([shirt.at.length, shirt.normal[2], Math.round(shirt.at[0] * 10)], [21, 1, -5])
  // Left red, right blue.
  const sheet = { width: 2, height: 2, at: WHOLE, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255]) }
  const draw = turn => { const out = { width: 40, height: 40, data: new Uint8ClampedArray(6400) }; drawWorn(shirt, [sheet], [0, 255, 0], turn, out); return (x, y) => [...out.data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4)].map(value => value > 60 ? 1 : 0) }
  assert.deepEqual([draw(0)(8, 20), draw(0)(32, 20), draw(0)(0, 0)], [[1, 0, 0, 1], [0, 0, 1, 1], [0, 0, 0, 0]])
  assert.deepEqual(draw(Math.PI)(20, 30), [0, 1, 0, 1])
})

test('a print is where the model has it, on the cloth in its color', () => {
  // The chest is the middle of the front, seen twice as large.
  const chest = b64(new Int16Array([[-8192, 24576], [24576, 24576], [24576, -8192], [-8192, -8192], [0, 0], [16384, 0], [8192, 16384]].flat()))
  const shirt = readShirt({ ...shape, chest })
  const red = at => ({ width: 1, height: 1, at, data: new Uint8ClampedArray([255, 0, 0, 255]) })
  const draw = (prints, turn = 0) => { const out = { width: 40, height: 40, data: new Uint8ClampedArray(6400) }; drawWorn(shirt, prints, [0, 0, 255], turn, out); return (x, y) => [...out.data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4)].map(value => value > 60 ? 1 : 0) }
  const [cloth, print] = [[0, 0, 1, 1], [1, 0, 0, 1]]
  assert.deepEqual([draw([red(WHOLE)])(6, 20), draw([red(WHOLE)])(20, 20)], [print, print])
  assert.deepEqual([draw([red([...WHOLE, 1])])(6, 20), draw([red([...WHOLE, 1])])(20, 20)], [cloth, print])
  // Its right half only.
  assert.deepEqual([draw([red([2, 0, -1, 0, 1, 0])])(12, 20), draw([red([2, 0, -1, 0, 1, 0])])(28, 20)], [cloth, print])
  assert.deepEqual(draw([red(WHOLE), { ...red(WHOLE), data: new Uint8ClampedArray([0, 0, 255, 255]) }])(20, 20), cloth, 'the last one is on top')
  assert.deepEqual(draw([{ ...red(WHOLE), data: new Uint8ClampedArray([255, 0, 0, 0]) }])(20, 20), cloth, 'a clear pixel shows the cloth')
  assert.deepEqual(draw([red(WHOLE)], Math.PI)(20, 30), cloth, 'no print on the inside')
  const [all, half] = [printSide(shirt, WHOLE, 40, 40), printSide(shirt, [2, 0, 0, 0, 2, 0], 40, 40)]
  assert.ok(all > 30 && all < 40 && Math.abs(all / half - 2) < 1e-6)
})

test('the preview turns to where the print is', () => {
  // A sheet of cloth with two sides: the left half of the picture is in front, the right half behind.
  const points = [[-5000, -5000, 500, 0, 16384], [5000, -5000, 500, 8192, 16384], [5000, 5000, 500, 8192, 0], [-5000, 5000, 500, 0, 0],
    [-5000, -5000, -500, 16384, 16384], [5000, -5000, -500, 8192, 16384], [5000, 5000, -500, 8192, 0], [-5000, 5000, -500, 16384, 0]]
  const shirt = readShirt({ ...shape, points: b64(new Int16Array(points.flat())), faces: b64(new Uint16Array([0, 1, 2, 0, 2, 3, 5, 4, 7, 5, 7, 6])), part: b64(new Uint8Array(4)) })
  assert.equal(facing(shirt, [2, 0, 0, 0, 1, 0]), 0)
  assert.equal(facing(shirt, [2, 0, -1, 0, 1, 0]), Math.PI)
  assert.equal(facing(shirt, WHOLE), 0, 'from the front, if enough is there')
})

test('only people with a model are in the preview', () => {
  const garment = more => ({ name: 'Tee', type: 'T-shirts', colors: [], ...more })
  const modeled = { ...tee, m: { ...tee.m, model: 'x' } }
  assert.deepEqual([shownOn(garment(), tee), shownOn(garment(), modeled), shownOn(garment({ shape: { m: shape, f: shape } }), allOver)], [[], ['m'], ['m', 'f']])
  assert.doesNotMatch(page({ draft: draft(tee) }), /clothes-worn/)
  const colors = [modeled]
  const html = page({ catalog: { ...catalog, garments: [garment({ colors })] }, draft: draft(modeled) })
  assert.match(html, /id="clothes-worn"/)
  assert.doesNotMatch(html, /clothes-wearer/)
})

test('pieces can go out as files even if none can be made here', () => {
  const piece = { id: 'a_1', name: 'A', price: 15, base: { m: '0x0A', f: null }, section: 'tees', stores: null, areas: [], tile: null }
  const list = (more, pieces = [piece, { ...piece, id: 'b_1' }], locked = false) => page({ list: { ready: true, problem: null, pieces, catalog: null, ...more }, locked }, false)
  assert.match(list({ problem: 'No game.' }), /clothes-import"[^>]* disabled/)
  assert.doesNotMatch(list({ problem: 'No game.' }), /data-do="export[^>]* disabled/)
  assert.match(list({}, undefined, true), /data-do="export"[^>]* data-id="a_1"[^>]* disabled/)
  assert.match(list({ note: 'It adds <x>.' }), /class="heads-up"[^>]*>It adds &lt;x&gt;\./)
})

test('the export says which file goes without this program', () => {
  const pieces = [{ id: 'a_1', name: '<A>', base: { m: '0x0A', f: '0x0B' } }, { id: 'b_1', name: 'B', base: { m: '0x0A', f: null } }]
  const html = renderExport(pieces, 3)
  assert.match(html, /Export 2 pieces/)
  assert.match(html, /value="asi" checked/)
  assert.match(html, /Standalone mod \(\.asi\)<small>Works without Vice Clothes\./)
  assert.match(renderExport(pieces.slice(0, 1)), /Export &lt;A&gt;</)
  // More than a game takes only goes into a file to edit.
  const much = renderExport(pieces, 2)
  assert.match(much, /value="asi" disabled/)
  assert.match(much, /3 slots, and a game has 2/)
  assert.match(much, /value="clothing" checked/)
})

test('pieces can be selected, and what is offered fits all of them', () => {
  const piece = (id, base = { m: '0x0A', f: null }) => ({ id, name: id, price: 15, base, section: 'tees', stores: null, areas: [], tile: null })
  const all = { ready: true, problem: null, catalog: null, limit: 2, pieces: [piece('a'), piece('b'), piece('c', { m: '0x0A', f: '0x0B' })] }
  const mine = { ...all, pieces: [piece('b')] }
  const show = (view, ids, more = {}) => renderChosen({ view, list: view === 'library' ? mine : all, library: all, locked: false, chosen: new Set(ids), ...more })
  assert.match(show('clothes', []), /id="choose-all" data-choose=""><span[^>]*>Select all</)
  assert.doesNotMatch(show('clothes', []), /<button/)
  assert.match(show('clothes', ['a']), />1 piece selected</)
  assert.match(show('clothes', ['a', 'b', 'c']), /id="choose-all" data-choose="" checked><span[^>]*>3 pieces selected</)
  const names = html => [...html.matchAll(/data-do="([^"]+)"/g)].map(([, name]) => name)
  assert.deepEqual(names(show('clothes', ['a', 'b'])), ['away-some', 'export-some', 'remove-some'])
  assert.deepEqual(names(show('clothes', ['a'], { list: { ...all, shelf: true } })), ['export-some', 'remove-some'])
  assert.deepEqual(names(show('library', ['a'])), ['in-some', 'export-some', 'remove-some'])
  assert.deepEqual(names(show('library', ['b'])), ['away-some', 'export-some', 'remove-some'])
  assert.deepEqual(names(show('library', ['a', 'b'])), ['in-some', 'away-some', 'export-some', 'remove-some'])
  assert.match(show('library', ['a', 'c']), /data-do="in-some" class="go" title="Needs 3 slots, 1 free" disabled/)
  assert.match(page({ list: all, chosen: new Set(['b']) }, false), /data-choose="b" aria-label="Select b" checked/)
})

test('no sliver of the next stripe shows at the shoulder', () => {
  const bands = ['#a', '#b', '#c'].map(color => ({ color, width: 4 }))
  // From the middle: a 0-4, b 4-8, c 8-12. To the other side: c, b, a.
  assert.deepEqual([lastStripe(bands, 0, 9), lastStripe(bands, 0, 11), lastStripe(bands, 0, -9), lastStripe(bands, 0, -5)],
    [{ edge: 8, color: '#b' }, null, { edge: -8, color: '#b' }, { edge: -4, color: '#c' }])
  assert.deepEqual([lastStripe(bands, 0, 1), lastStripe(bands.slice(1), 0, 9)], [null, { edge: 8, color: '#c' }])
})

test('the edges of a sleeve and the side are found where the parts meet', () => {
  // A sleeve, the front and the back as strips that share points; the shoulder seam is 2 cm off the middle of the sleeve.
  const at = [[0.2, 0.4, 0], [0.2, 0.3, 0.1], [0.2, 0.2, 0.1], [0.2, 0.1, 0], [0.2, 0.3, -0.1], [0.2, 0.2, -0.1], [0.2, -0.3, 0], [0, 0, 0.1], [0, 0, -0.1], [0.5, 0.2, 0]]
  const spot = [[0.02, 0], [0.12, 0.03], [0.2, 0.05], [0.3, 0.06], [-0.1, 0.03], [-0.2, 0.05], [0, 0], [0, 0], [0, 0], [0, 0.3]]
  const points = [], faces = [], part = []
  const point = (i, u, v) => points.push(...at[i].map(x => Math.round(x * 10000)), Math.round(u * 16384), Math.round(v * 16384)) / 5 - 1
  const strip = (name, middle, line, flat) => line.slice(1).forEach((to, i) => { faces.push(...[line[i], to, middle].map(n => point(n, ...flat(n)))); part.push(name) })
  const body = n => [0.5 + at[n][0], 0.5 - at[n][1]]
  strip(0, 7, [0, 1, 2, 3, 6], body)
  strip(1, 8, [0, 4, 5, 3, 6], body)
  strip(2, 9, [3, 2, 1, 0, 4, 5, 3], n => [0.5 + spot[n][0], 0.1 + spot[n][1]])
  const flat = [1, 0, -0.5, 0, 1, -0.5]
  const sewn = joins(readShirt({ points: b64(new Int16Array(points)), faces: b64(new Uint16Array(faces)), part: b64(new Uint8Array(part)),
    parts: [{ name: 'front', flat, box: [0, 0, 1, 1] }, { name: 'back', flat, box: [0, 0, 1, 1] }, { name: 'left', flat: [1, 0, -0.5, 0, 1, -0.1], box: [0, 0, 1, 1] }] }))
  const round = list => list.map(([x, y]) => [Math.round(x * 100), Math.round(y * 100)])
  assert.equal(Math.round(sewn[2].middle * 100), 2)
  assert.deepEqual([round(sewn[1].arms[0].arm), round(sewn[1].arms[0].side)], [[[20, -40], [20, -30], [20, -20], [20, -10]], [[20, -10], [20, 30]]])
  assert.deepEqual(joins(readShirt(shape)), [{ middle: 0, arms: [] }])
})

test('a name is also found when another type is chosen', () => {
  const other = renderGarments(catalog, { type: 'T-shirts', query: 'jersey' }, 24)
  assert.match(other, /1 garment of other types/)
  assert.match(other, /<b>Jersey<\/b>/)
  assert.doesNotMatch(renderGarments(catalog, { type: 'T-shirts', query: 'tee' }, 24), /other types/)
  assert.match(renderGarments(catalog, { type: 'T-shirts', query: 'boat' }, 24), /No garment has this name/)
})

test('left and right on the same place of the sheet do not cancel out, and the readable one is shown', () => {
  const side = x => [[x, -5000, 5000, 0, 16384], [x, -5000, -5000, 16384, 16384], [x, 5000, -5000, 16384, 0], [x, 5000, 5000, 0, 0]]
  const shirt = readShirt({
    points: b64(new Int16Array([...side(3000), ...side(-3000)].flat())), faces: b64(new Uint16Array([0, 1, 2, 0, 2, 3, 6, 5, 4, 7, 6, 4])),
    part: b64(new Uint8Array(4)), parts: [{ name: 'other', flat: WHOLE, box: [0, 0, 1, 1] }], pair: true,
  })
  const faces = []
  const ctx = { beginPath() {}, moveTo: (x, y) => faces.push([[x, y]]), lineTo: (x, y) => faces.at(-1).push([x, y]), closePath() {} }
  outline(ctx, shirt, 0, 100)
  const ways = faces.map(([a, b, c]) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])))
  assert.deepEqual(ways, [1, 1, 1, 1])
  assert.ok(Math.abs(facing(shirt, WHOLE) + Math.PI / 2) < 1e-6)
  assert.equal(cuffsOf(shirt).size, 0)
})

test('a cuff that is sewn on belongs to its sleeve', () => {
  // The sleeve from 2000 to 4000, the cuff up to 5000, and a loose piece at the neck.
  const strip = (from, to) => [[from, 0, 0, 0, 0], [from, 1000, 0, 0, 99], [from, 2000, 0, 0, 199], [to, 0, 0, 99, 0], [to, 1000, 0, 99, 99], [to, 2000, 0, 99, 199]]
  const quads = from => [0, 3, 1, 1, 3, 4, 1, 4, 2, 2, 4, 5].map(i => i + from)
  const shirt = readShirt({
    points: b64(new Int16Array([...strip(2000, 4000), ...strip(4000, 5000), ...strip(5000, 5500), ...strip(0, 500), ...strip(-5500, -5400)].flat())),
    faces: b64(new Uint16Array([0, 6, 12, 18, 24].flatMap(quads))), part: b64(new Uint8Array([0, 254, 254, 1, 254].flatMap(part => [part, part, part, part]))),
    parts: ['left', 'other'].map(name => ({ name, flat: WHOLE, box: [0, 0, 1, 1] })),
  })
  assert.deepEqual([...cuffsOf(shirt)], [[0, [4, 5, 6, 7, 8, 9, 10, 11]]])
})

test('a lining that lies on one dot of the sheet keeps the color of the inside', () => {
  const at = (x, u, v) => [[x, 0, 0, u, v], [x, 1000, 0, u, v], [x, 0, 1000, u, v]]
  const shirt = readShirt({
    points: b64(new Int16Array([[0, 0, 0, 0, 0], [1000, 0, 0, 8192, 0], [0, 1000, 0, 0, 8192], ...at(1, 12288, 12288), ...at(2, 1638, 1638), ...at(3, 100, -100)].flat())),
    faces: b64(new Uint16Array([...Array(12).keys()])), part: b64(new Uint8Array([0, 254, 254, 255])), parts: [{ name: 'other', flat: WHOLE, box: [0, 0, 1, 1] }],
  })
  assert.deepEqual(liningOf(shirt), [[0.75, 0.75]])
})

const { awayFrom, freePlace, mainColor, wearerOf } = await import('../src/template.ts')

test('a painted template replaces the pattern, and one is enough for both', () => {
  const painted = newAreas(allOver)
  Object.assign(painted[0].pattern, { kind: 'sheet' })
  const mine = { ...draft(allOver), areas: painted }
  const shirts = { ...catalog, garments: [...catalog.garments, blank] }
  const show = who => page({ catalog: shirts, draft: mine, spot: 1, wearer: who })
  assert.match(missing(shirts, mine), /painted template/)
  painted[0].pattern.sheets = { m: { src: 'data:image/png;base64,AA==' } }
  assert.equal(missing(shirts, mine), '')
  assert.match(show('f'), /Load template/)
  assert.match(show('f'), /where the parts match/)
  painted[0].pattern.sheets.f = painted[0].pattern.sheets.m
  assert.match(show('f'), /separate templates/)
  assert.equal([...show('m').matchAll(/data-clothes="band-color"/g)].length, 1)
  assert.ok(!/data-clothes="(shift|own-)/.test(show('m')))
})

test('a name goes to the nearest place without cloth', () => {
  const taken = new Uint8Array(100)
  for (let y = 0; y < 10; y++) for (let x = 0; x < 6; x++) taken[y * 10 + x] = 1
  // The piece is at the top, another one below it.
  const own = taken.map((on, i) => i < 30 ? on : 0)
  const away = awayFrom(own, taken, 10)
  assert.deepEqual([away[6], away[9], away[95], away[96]], [1, 4, Infinity, 8])
  const place = freePlace(taken, 10, 3, 2, away)
  assert.deepEqual([place.x, place.y < 3, place.far], [6, true, 1])
  assert.equal(freePlace(taken, 10, 5, 2, away), null)
})

test('the lining gets the color of most of the cloth, and the file name says whose template it is', () => {
  const px = (n, ...color) => Array(n).fill(color).flat()
  assert.equal(mainColor(new Uint8ClampedArray([...px(3, 200, 16, 32, 255), ...px(2, 0, 0, 255, 255), ...px(9, 0, 255, 0, 0)])), '#c81020')
  assert.equal(mainColor(new Uint8ClampedArray(px(4, 9, 9, 9, 0))), null)
  assert.deepEqual(['Blank hoodie - Women.png', 'blank hoodie - men (2).png', 'ornament.png'].map(wearerOf), ['f', 'm', null])
})

const { align, corners, edgesOf, fitInto, holdAt, mirror, moveBy, scaleTo, spread, turnTo } = await import('../src/arrange.ts')
const { tidy } = await import('../src/layers.ts')
const { edgesAt, fieldsOf, isCloth, lengths, pullOf, spotsOn, zoneOf } = await import('../src/layout.ts')
const { shapeOf, shapes } = await import('../src/shapes.ts')
const { numbersOf, renderLayers, renderShapes, renderStudio } = await import('../src/studio-view.ts')
const layer = (more = {}) => ({ kind: 'shape', shape: 'star', color: '#ffffff', x: 0.5, y: 0.5, w: 0.2, ratio: 1, turn: 0, ...more })
const near = (a, b, about) => assert.ok(a.every((value, i) => Math.abs(value - b[i]) < 1e-6), `${about ?? ''} ${a} is not ${b}`)

test('each shape has a name of its own and fits in its box', () => {
  assert.equal(new Set(shapes.map(shape => shape.id)).size, shapes.length)
  assert.equal(shapeOf('toString'), undefined)
  for (const { id, path, w, h } of shapes) {
    assert.match(path, /^M[-\d. MLHVCSQAZhvlcaz]+$/, id)
    assert.ok(w > 0 && w < 100.1 && h > 0 && h <= 102, id)
  }
  assert.match(renderShapes('star'), /data-id="star"/)
  assert.doesNotMatch(renderShapes('star'), /data-id="anchor"/)
  assert.match(renderShapes('no such'), /No shape has this name/)
})

test('layers are moved, sized and turned together', () => {
  const pair = [layer({ x: 0.3 }), layer({ x: 0.7, turn: 90 })]
  const from = pair.map(item => ({ ...item }))
  near(edgesOf(pair), [0.2, 0.4, 0.8, 0.6])
  scaleTo(pair, from, [0.5, 0.5], 1.5)
  near([pair[0].x, pair[0].w, pair[1].x], [0.2, 0.3, 0.8])
  turnTo(pair, from, [0.5, 0.5], 90)
  near([pair[0].x, pair[0].y, pair[0].turn, pair[1].y, pair[1].turn], [0.5, 0.3, 90, 0.7, -180])
  // Together they stop where the first one is at the edge.
  moveBy(pair, 0, 0.9)
  near(pair.map(item => item.y), [0.6, 1])
  const tall = layer({ stretch: 2, turn: 90 })
  near(edgesOf([tall]), [0.3, 0.4, 0.7, 0.6], 'pulled and turned')
  near(corners(tall)[0], [0.7, 0.4])
})

test('layers line up with the cloth, with each other and at the same distance', () => {
  const three = [layer({ x: 0.2 }), layer({ x: 0.3, w: 0.1 }), layer({ x: 0.8 })]
  spread(three.map(item => [item]), false)
  near(three.map(item => item.x), [0.2, 0.5, 0.8])
  align(three.map(item => [item]), 'top', edgesOf(three))
  near(three.map(item => item.y), [0.5, 0.45, 0.5])
  align([three], 'center', [0, 0, 1, 1], [0.45, 0.5])
  near(three.map(item => item.x), [0.15, 0.45, 0.75])
  const one = layer({ ratio: 0.5, turn: 30 })
  fitInto([one], { x: 0.4, y: 0.3, w: 0.6, h: 0.2 })
  near([one.x, one.y, one.w, one.turn], [0.4, 0.3, 0.4, 0])
  fitInto([one], { x: 0.5, y: 0.5, w: 0.6, h: 0.2, turn: 90 })
  near(edgesOf([one]), [0.4, 0.3, 0.6, 0.7], 'down the sleeve')
  const words = [{ ...layer({ x: 0.2, turn: 10 }), kind: 'text', text: 'A' }, layer({ x: 0.3 })]
  mirror(words, 0.5)
  near([words[0].x, words[0].turn, words[1].x], [0.8, -10, 0.7])
  assert.deepEqual([words[0].flipX, words[1].flipX], [undefined, true], 'letters stay readable')
  assert.deepEqual(holdAt(0.1, 0.3, [0.21, 0.31], 0.02).line, 0.21)
  assert.equal(holdAt(0.1, 0.3, [0.25], 0.02), null)
})

test('the garment tells where the middle, the edges and the usual places are', () => {
  // A front, one meter wide and high on the picture. The person's middle is left of the picture's.
  const shirt = readShirt({ ...shape, points: b64(new Int16Array([[-4000, -5000, 0, 0, 16384], [6000, -5000, 0, 16384, 16384], [6000, 5000, 0, 16384, 0], [-4000, 5000, 0, 0, 0]].flat())), faces: b64(new Uint16Array([0, 1, 2, 0, 2, 3])), part: b64(new Uint8Array(2)) })
  const [field] = fieldsOf(shirt, [2, 0, -0.5, 0, 2, -0.5], 0)
  assert.ok(Math.abs(field.cm - 50) < 0.5, `${field.cm} cm`)
  assert.deepEqual([field.toes === 0, Math.round(field.up), field.front > 0.9, field.share], [true, 0, true, 1])
  assert.ok(isCloth(field, 0.5, 0.5) && isCloth(field, -0.4, 0.5) && !isCloth(field, -0.6, 0.5))
  assert.ok(Math.abs(field.top + 0.5) < 0.03 && Math.abs(field.bottom - 1.5) < 0.03)
  assert.equal(zoneOf('T-shirts', 'Back', field), 'back')
  assert.equal(zoneOf('T-shirts', 'Left sleeve', field), 'sleeve')
  assert.equal(zoneOf('Pants & shorts', undefined, field), 'leg')
  assert.ok(edgesAt(field, 0.5)[0] < 0.01)
  // Here the print is as wide as it is high. Where it is pulled, a layer is made higher or lower for it.
  assert.ok(Math.abs(pullOf(field) - 1) < 0.01)
  const pulled = { ...field, cm: 80, high: 40 }
  near([pullOf(pulled), pullOf(pulled, 90), pullOf(undefined)], [2, 0.5, 1])
  near(lengths(pulled, 90), [40, 80])
  assert.deepEqual(numbersOf(layer({ stretch: 2 }), { cm: 80, high: 40, x: 0.5, y: 0 }), { w: 16, h: 16, x: 0, y: 20, turn: 0 })
  const spots = spotsOn({ ...field, top: 0, bottom: 1, width: 1, middle: 0.5 }, 'front')
  const [left, right] = ['chest-left', 'chest-right'].map(id => spots.find(spot => spot.id === id))
  assert.ok(left.x > 0.5 && right.x < 0.5 && left.y === right.y, 'left and right are those of the wearer')
  assert.equal(spotsOn(field, 'front').some(spot => spot.y < 0), false, 'only what the print reaches')
  assert.equal(fieldsOf(shirt, [2, 0, -9, 0, 2, -9]).length, 0)
})

test('only layers that can be drawn are taken from a file', () => {
  const good = [layer(), picture(), { ...layer(), kind: 'text', text: 'A', font: 'Impact' }]
  assert.deepEqual(tidy(good), good)
  assert.deepEqual(tidy([layer({ kind: 'script' }), layer({ x: '0' }), layer({ ratio: 0 }), layer({ w: NaN }), layer({ color: 7 }), layer({ stretch: 'a' }), null, 4]), [])
  assert.deepEqual(tidy('x'), [])
})

test('the design step shows the layers from the top down, and names stay text', () => {
  const items = [layer({ hidden: true }), layer({ kind: 'text', text: '<b>', font: '"><img>', group: 2 })]
  const list = renderLayers(items, [items[1]])
  assert.ok(list.indexOf('&lt;b&gt;') < list.indexOf('Star'))
  assert.match(list, /data-row="1" class="on"/)
  assert.match(list, /Show Star/)
  const html = renderStudio(studio({ picked: [items[1]], spots: [{ name: 'Front', spots: [{ id: 'chest', name: 'Chest' }] }], scale: { cm: 50, x: 0.4, y: 0.1 } }), print({ items, blank: true, places: [{ index: 1, name: 'Front', count: 2 }, { index: 2, name: 'Back', count: 0 }], index: 1 }), '', '#123456')
  assert.doesNotMatch(html, /<img|<b>[<]/)
  assert.match(html, /id="clothes-spot-1"[^>]* checked><span>Front<mark[^>]*>2</)
  assert.match(html, /data-do="l-spot" data-index="0" data-id="chest"/)
  assert.match(html, /<option value="2">Back/)
  assert.ok(!html.includes('The game’s print'), 'there is no print of the game on a blank')
  assert.deepEqual(numbersOf(layer({ stretch: 2 }), { cm: 50, x: 0.4, y: 0.1 }), { w: 10, h: 20, x: 5, y: 20, turn: 0 })
  assert.match(renderStudio(studio(), print({ blank: true, pair: true }), '', '#123456'), /shows it mirrored/)
})

test('the archive is one gallery and shows which pieces are in the game', () => {
  const piece = (id, name) => ({ id, name, price: 15, base: { m: '0x0A', f: null }, section: 'tees', stores: null, areas: [], tile: null })
  const library = { ready: true, problem: null, catalog: null, pieces: [piece('a_1', 'A'), piece('b_1', 'B'), piece('c_1', '<C>')] }
  const show = (list = {}, more = {}) => page({ view: 'library', library, list: { ready: true, problem: null, pieces: [piece('b_1', 'B')], catalog: null, ...list }, ...more }, false)
  const html = show()
  assert.match(html, /<h1>Archive/)
  assert.match(html, /data-do="put-away"[^>]* data-id="b_1"/)
  assert.match(html, /data-do="put-in" class="go" data-id="c_1"/)
  assert.equal(html.match(/<ul class="pieces"/g).length, 1)
  assert.doesNotMatch(html, /data-do="edit" data-id="b_1"|<C>/, 'what is in the game is changed there')
  assert.doesNotMatch(show({ shelf: true }), /put-in|put-away|In the game/, 'without a target there is no game')
  assert.match(show({}, { library: { ...library, pieces: [] } }), /The archive is empty/)
  const mine = page({ list: { ready: true, problem: null, pieces: [piece('b_1', 'B')], catalog: null } }, false)
  assert.match(mine, /data-do="put-away"[^>]* data-id="b_1"/)
  assert.match(page({ draft: draft(tee) }), /data-do="save-library"/)
  assert.doesNotMatch(page({ draft: draft(tee), list: { ready: true, problem: null, pieces: [], catalog: null, shelf: true } }), /save-library/)
})

test('the places of a game are counted, and a piece that does not fit cannot be added', () => {
  const piece = (id, base, more = {}) => ({ id, name: id, price: 5, base, section: 'tees', stores: null, areas: [], thumb: null, ...more })
  const both = { m: '0x0A', f: '0x0B' }
  const full = { ready: true, problem: null, catalog: null, limit: 4, pieces: [piece('a', both), piece('b', { m: '0x0A', f: null })] }
  assert.equal(slotsOf(both), 2)
  assert.deepEqual(slots(full), { used: 3, free: 1, limit: 4 })
  // What is saved again has its place already.
  assert.deepEqual(slots(full, 'a'), { used: 1, free: 3, limit: 4 })
  assert.match(page({ list: full }, false), />3\/4 slots used</)
  assert.doesNotMatch(page({ list: full }, false), /role="meter"| free</)
  assert.doesNotMatch(page({ list: { ...full, shelf: true } }, false), /slots used/)
  assert.equal(fits(full, draft(tee)), false)
  assert.equal(fits(full, draft(tee, { id: 'a' })), true)
  assert.equal(fits(full, draft(tee, { library: true })), true)
  assert.match(renderSlots(full, draft(tee)), /Needs 2 slots, 1 free/)
  assert.match(renderSlots(full, draft(tee, { id: 'a' })), />2 slots</)
})

test('a fill stays below the other layers, one for each part', () => {
  const fill = texture => ({ kind: 'shape', shape: 'square', base: true, fill: 'texture', texture, color: '#fff', x: 0.2, y: 0.2, w: 0.3, ratio: 1, turn: 20 })
  const list = [picture(), picture()]
  lay(list, [picture({ w: 0.1 }), fill('camo')])
  assert.deepEqual(list.map(item => !!item.base), [true, false, false, false])
  assert.deepEqual([list[0].x, list[0].w, list[0].turn], [0.5, 1, 0])
  lay(list, [fill('dots')])
  assert.deepEqual([list.length, list[0].texture], [4, 'dots'])
  // Moved up by hand, it goes back down.
  list.push(list.shift())
  lay(list, [])
  assert.equal(list[0].texture, 'dots')
  assert.equal(loose(list).length, 3)
  assert.equal(moveItem(list[0], [0, 0, 0.5, 0.5], [0, 0, 1, 1]).w, 1)
})

test('a pattern from a file gets what it lacks', async () => {
  const { tidyPattern } = await import('../src/shirt.ts')
  const one = { color: '#ff0000', width: 5 }
  // A texture has two colors. Stripes may have one.
  assert.equal(tidyPattern({ ...newPattern(), kind: 'texture', texture: 'camo', bands: [one] }).bands.length, 2)
  assert.deepEqual(tidyPattern({ ...newPattern(), kind: 'stripes', bands: [one] }).bands, [one])
  const whole = { ...newPattern('#123456'), kind: 'checks', collar: '#000000' }
  assert.deepEqual(tidyPattern(whole), whole)
  for (const bad of [{}, { bands: [] }, { bands: 'x', size: null, shift: 'a', kind: 'toString' }, { bands: [null, {}, 3] }]) {
    const pattern = tidyPattern(bad)
    assert.ok(pattern.bands.length && pattern.kind === 'plain' && Number.isFinite(pattern.size) && Number.isFinite(pattern.shift))
  }
  assert.equal(tidyPattern(undefined), undefined)
})

test('what another mod has can be the start of a piece', () => {
  const src = 'data:image/png;base64,AA'
  const sources = new Map([['x', src], ['y', 'data:image/png;base64,BB'], ['none', null]])
  const other = (areas, id = '0x5') => ({ id, name: 'Theirs', color: '', rgb: '#123456', garment: [0, 0], areas })
  const one = draftOf(other([{ m: 'x' }]), tee, sources)
  assert.deepEqual([one.id, one.base, one.section, one.areas[0].mode, one.areas[0].items[0].src, one.areas[0].other], ['', { m: '0x0A', f: '0x0B' }, 'tees', 'picture', src, null])
  assert.equal(draftOf(other([{ m: 'x', f: 'y' }]), tee, sources).areas[0].other[0].src, sources.get('y'))
  // Only hers: both get it. The same for both is one picture.
  assert.equal(draftOf(other([{ f: 'y' }]), tee, sources).areas[0].items[0].src, sources.get('y'))
  assert.equal(draftOf(other([{ m: 'x', f: 'x' }]), tee, sources).areas[0].other, null)
  // The rest of a garment of the game stays, a new one does not have it.
  assert.deepEqual(['0-0', '0x5'].map(id => draftOf(other([{ m: 'x' }, {}], id), jersey, sources).areas[1].mode), ['keep', 'none'])
  assert.equal(draftOf(other([{ m: 'none' }]), tee, sources).areas[0].mode, 'none')
  assert.deepEqual([wearerOfOther(other([{ f: 'y' }]), tee), wearerOfOther(other([{ m: 'x', f: 'y' }]), tee), wearerOfOther(other([]), tee)], ['f', 'm', 'm'])
})

test('clothes of other mods are listed, and take their places', () => {
  const list = { ready: true, problem: null, limit: 5, taken: 2, pieces: [{ id: 'a', name: 'A', price: 1, base: { m: '0x0A', f: '0x0B' }, section: 'tees', stores: null, areas: [] }] }
  assert.deepEqual(slots(list), { used: 4, free: 1, limit: 5 })
  const piece = { id: '0x5', name: '<Theirs>', color: 'Red', rgb: '#123456', garment: [0, 0], areas: [{ m: 'x' }] }
  const mods = [{ name: 'M&M', pieces: [piece, { ...piece, id: '0x6', garment: null }], pack: null, alone: false }, { name: 'Pack', pieces: [piece], pack: 'Pack.asi', alone: false }, { name: 'Far', pieces: [], pack: null, alone: true }]
  const show = (more = {}) => renderPage({ list, view: 'clothes', catalog, problem: '', status: '', locked: false, choosing: false, filter: { type: 'all', query: '' }, shown: 24, othersShown: 24, step: 'design', wearer: 'm', others: { mods, problem: '' }, ...more }, false)
  const html = show()
  assert.match(html, /From other mods/)
  assert.match(html, /Other mods use 2/)
  assert.match(html, /&lt;Theirs&gt;/)
  assert.match(html, /M&amp;M/)
  assert.doesNotMatch(html, /data-do="copy"|Copy to edit/)
  assert.equal(html.match(/data-do="take"[^>]* data-id="Pack.asi"/g).length, 1)
  assert.match(html, /Also installed: Far/)
  assert.match(show({ othersShown: 1 }), /data-do="more-others"/)
  assert.doesNotMatch(show({ others: undefined }) + show({ others: { mods: [], problem: '' } }) + show({ list: { ...list, shelf: true } }), /From other mods/)
  assert.match(show({ others: { mods: [], problem: 'bad' } }), /could not be read: bad/)
})

test('a copied kit keeps its full shirt layout only for the modded wearer', () => {
  const catalog = { garments: [{ colors: [tee] }] }
  const at = [[[1, 0, 0, 0, 1, 0]]]
  const kit = { id: '0-0-m', name: 'Kit', garment: [0, 0], rgb: tee.rgb, areas: [{ m: 'kit' }], at }
  const active = withFabrics(catalog, [{ pieces: [kit] }])
  const draft = draftOf(kit, active.garments[0].colors[0], new Map([['kit', 'image']]))
  const { color } = findColor(active, draft.base)
  assert.deepEqual(color.m.areas[0].at, at[0])
  assert.equal(color.m.areas[0].wide, true)
  assert.equal(color.f, tee.f)
  assert.notEqual(tee.m.areas[0].wide, true)
})

test('the studio uses replacement cloth without changing the original or a new garment’s parent', () => {
  const piece = { id: '2-0', garment: [2, 0], rgb: '#9a1a31' }
  const active = withFabrics(catalog, [{ pieces: [piece, { ...piece, id: '0x00001234', rgb: '#ffffff' }] }])
  assert.equal(active.garments[2].colors[0].rgb, '#9a1a31')
  assert.equal(active.garments[2].colors[1], odd)
  assert.equal(active.garments[0], catalog.garments[0])
  assert.equal(withFabrics(catalog, []).garments[2].colors[0].rgb, '#0000ff')
  assert.equal(jersey.rgb, '#0000ff')
})
