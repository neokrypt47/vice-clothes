// Textures for shapes and letters: a small tile that repeats, drawn in two colors.

type Ctx = CanvasRenderingContext2D
/** Tiles are this large. What goes over one side comes in on the other. */
const TILE = 256

/** The same numbers each time, so that the same design is the same picture. */
function chance(seed: number): () => number {
  let state = seed
  return () => {
    state = state + 0x6d2b79f5 | 0
    let mixed = Math.imul(state ^ state >>> 15, 1 | state)
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed
    return ((mixed ^ mixed >>> 14) >>> 0) / 4294967296
  }
}
/** Draws something at all the places where it is seen in this tile. */
function wrapped(x: number, y: number, reach: number, draw: (x: number, y: number) => void): void {
  for (const across of [-TILE, 0, TILE]) for (const down of [-TILE, 0, TILE]) {
    if (x + across > -reach && x + across < TILE + reach && y + down > -reach && y + down < TILE + reach) draw(x + across, y + down)
  }
}
function blob(ctx: Ctx, random: () => number, x: number, y: number, size: number, corners = 9): void {
  const points = Array.from({ length: corners }, (_, i) => {
    const [angle, far] = [i / corners * Math.PI * 2, size * (0.55 + random() * 0.75)]
    return [Math.cos(angle) * far * 1.3, Math.sin(angle) * far]
  })
  wrapped(x, y, size * 1.8, (x, y) => {
    ctx.beginPath()
    points.forEach(([a, b], i) => {
      const [c, d] = points[(i + 1) % corners]
      const [e, f] = [x + (a + c) / 2, y + (b + d) / 2]
      if (!i) { const [g, h] = points[corners - 1]; ctx.moveTo(x + (a + g) / 2, y + (b + h) / 2) }
      ctx.quadraticCurveTo(x + a, y + b, e, f)
    })
    ctx.fill()
  })
}
const dot = (ctx: Ctx, x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill() }
const path = (ctx: Ctx, points: number[][], close = false) => {
  ctx.beginPath()
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
  if (close) ctx.closePath()
}
const steps = (count: number) => Array.from({ length: count }, (_, i) => i)

/** Only what is in the second color. */
const TEXTURES: Record<string, [name: string, draw: (ctx: Ctx) => void]> = {
  stripes: ['Stripes', ctx => steps(4).forEach(i => ctx.fillRect(i * 64, 0, 32, TILE))],
  pinstripes: ['Pinstripes', ctx => steps(4).forEach(i => ctx.fillRect(i * 64, 0, 8, TILE))],
  diagonal: ['Diagonal', ctx => { ctx.lineWidth = 45.25; steps(7).forEach(i => { path(ctx, [[i * 128 - 320, 320], [i * 128 + 64, -64]]); ctx.stroke() }) }],
  checks: ['Checks', ctx => steps(16).forEach(i => { if ((i + (i >> 2)) % 2) ctx.fillRect(i % 4 * 64, (i >> 2) * 64, 64, 64) })],
  plaid: ['Plaid', ctx => {
    ctx.globalAlpha = 0.45
    for (const [at, wide] of [[0, 64], [88, 12], [152, 40], [216, 12]]) { ctx.fillRect(at, 0, wide, TILE); ctx.fillRect(0, at, TILE, wide) }
  }],
  dots: ['Dots', ctx => steps(4).forEach(i => steps(4).forEach(k => wrapped(i * 64 + (k % 2 ? 32 : 0), k * 64, 20, (x, y) => dot(ctx, x, y, 18))))],
  halftone: ['Halftone', ctx => steps(8).forEach(i => steps(9).forEach(k => dot(ctx, i * 32 + (k % 2 ? 24 : 8), k * 32, 3 + 12 * Math.sin(k / 8 * Math.PI) ** 1.4)))],
  zigzag: ['Zigzag', ctx => { ctx.lineWidth = 24; steps(5).forEach(k => { path(ctx, steps(11).map(i => [i * 32 - 32, k * 64 + (i % 2 ? 32 : 0)])); ctx.stroke() }) }],
  waves: ['Waves', ctx => { ctx.lineWidth = 16; steps(6).forEach(k => { path(ctx, steps(71).map(i => [i * 4 - 12, k * 51.2 + Math.sin((i * 4 - 12) / 64 * Math.PI) * 14])); ctx.stroke() }) }],
  hexagons: ['Honeycomb', ctx => {
    ctx.lineWidth = 9
    const [w, h] = [64, TILE / 4]
    steps(5).forEach(i => steps(6).forEach(k => { const [x, y] = [i * w + (k % 2 ? w / 2 : 0), k * h]; path(ctx, [[0, -1], [0.5, -1 / 3], [0.5, 1 / 3], [0, 1], [-0.5, 1 / 3], [-0.5, -1 / 3]].map(([a, b]) => [x + a * w, y + b * h / 4 * 8 / 3]), true); ctx.stroke() }))
  }],
  scales: ['Scales', ctx => { ctx.lineWidth = 9; for (let k = 9; k >= 0; k--) steps(6).forEach(i => { ctx.beginPath(); ctx.arc(i * 64 - (k % 2 ? 32 : 0), k * 32 - 32, 32, 0, Math.PI); ctx.stroke() }) }],
  carbon: ['Carbon', ctx => steps(8).forEach(k => steps(8).forEach(i => {
    if ((i + k) % 4 > 1) return
    const shade = ctx.createLinearGradient(0, k * 32, 0, k * 32 + 32)
    shade.addColorStop(0, `${ctx.fillStyle as string}20`); shade.addColorStop(0.5, ctx.fillStyle as string); shade.addColorStop(1, `${ctx.fillStyle as string}20`)
    ctx.save(); ctx.fillStyle = shade; ctx.fillRect(i * 32 + 1, k * 32, 30, 32); ctx.restore()
  }))],
  mesh: ['Mesh', ctx => steps(8).forEach(i => steps(8).forEach(k => wrapped(i * 32 + (k % 2 ? 16 : 0), k * 32, 14, (x, y) => { ctx.beginPath(); ctx.ellipse(x, y, 7, 11, 0, 0, 7); ctx.fill() })))],
  knit: ['Knit', ctx => { ctx.lineWidth = 9; ctx.lineCap = 'round'; steps(8).forEach(i => steps(9).forEach(k => { for (const way of [-1, 1]) { path(ctx, [[i * 32 + 16 + way * 3, k * 32 + 8], [i * 32 + 16 + way * 11, k * 32 - 14]]); ctx.stroke() } })) }],
  camo: ['Camouflage', ctx => {
    const random = chance(7)
    steps(9).forEach(() => blob(ctx, random, random() * TILE, random() * TILE, 26 + random() * 30))
    ctx.globalAlpha = 0.5
    steps(9).forEach(() => blob(ctx, random, random() * TILE, random() * TILE, 18 + random() * 26))
  }],
  spots: ['Leopard', ctx => {
    const random = chance(11)
    ctx.lineWidth = 11
    ctx.lineCap = 'round'
    steps(6).forEach(k => steps(5).forEach(i => {
      const [x, y, r, turn] = [i * 51.2 + (k % 2 ? 26 : 0) + random() * 14, k * 42.7 + random() * 12, 12 + random() * 5, random() * 6]
      wrapped(x, y, 26, (x, y) => { for (const [from, to] of [[0, 2.2], [2.9, 5.4]]) { ctx.beginPath(); ctx.ellipse(x, y, r * 1.2, r, 0.4, turn + from, turn + to); ctx.stroke() } })
    }))
  }],
  tiger: ['Tiger', ctx => {
    const random = chance(5)
    steps(12).forEach(i => {
      const [x, y, long, thick] = [i % 2 ? 190 + random() * 60 : random() * 60, i * 21.3 + random() * 6, 95 + random() * 60, 8 + random() * 7]
      wrapped(x, y, 190, (x, y) => { ctx.beginPath(); ctx.moveTo(x - long, y - 14); ctx.quadraticCurveTo(x - long / 3, y + thick, x + long, y - 8); ctx.quadraticCurveTo(x, y - thick * 0.6, x - long, y - 14); ctx.fill() })
    })
  }],
  bricks: ['Bricks', ctx => steps(4).forEach(k => { ctx.fillRect(0, k * 64, TILE, 7); steps(2).forEach(i => ctx.fillRect(i * 128 + (k % 2 ? 64 : 0), k * 64, 7, 64)) })],
  stars: ['Stars', ctx => steps(8).forEach(k => wrapped((k >> 1) * 64 + (k % 2 ? 32 : 0) * 1, (k % 2) * 128 + (k >> 1) % 2 * 64, 30, (x, y) => {
    path(ctx, steps(10).map(i => { const [a, r] = [(-90 + i * 36) * Math.PI / 180, i % 2 ? 9.5 : 25]; return [x + Math.cos(a) * r, y + Math.sin(a) * r] }), true); ctx.fill()
  }))],
  splatter: ['Paint splatter', ctx => {
    const random = chance(23)
    steps(7).forEach(() => {
      const [x, y, size] = [random() * TILE, random() * TILE, 10 + random() * 18]
      blob(ctx, random, x, y, size, 12)
      steps(14).forEach(() => { const [a, far, r] = [random() * 7, size * (1.3 + random() * 2), 1 + random() * 4]; wrapped(x + Math.cos(a) * far, y + Math.sin(a) * far, 6, (x, y) => dot(ctx, x, y, r)) })
    })
  }],
  worn: ['Worn', ctx => {
    const random = chance(31)
    steps(900).forEach(() => { const r = random() ** 5 * 7 + 0.7; const [x, y] = [random() * TILE, random() * TILE]; wrapped(x, y, 9, (x, y) => dot(ctx, x, y, r)) })
    ctx.lineCap = 'round'
    steps(26).forEach(() => { const [x, y, a, long] = [random() * TILE, random() * TILE, random() * 7, 12 + random() * 46]; ctx.lineWidth = 0.6 + random() * 2; wrapped(x, y, 60, (x, y) => { path(ctx, [[x, y], [x + Math.cos(a) * long, y + Math.sin(a) * long]]); ctx.stroke() }) })
  }],
  noise: ['Grain', ctx => { const random = chance(3); steps(4096).forEach(i => { ctx.globalAlpha = random() ** 2; ctx.fillRect(i % 64 * 4, (i >> 6) * 4, 4, 4) }) }],
  marble: ['Marble', ctx => {
    const random = chance(17)
    steps(9).forEach(k => {
      const [from, phase, size] = [k * 28.4 + random() * 14, random() * 7, 8 + random() * 14]
      ctx.lineWidth = 1.5 + random() * 7
      ctx.globalAlpha = 0.35 + random() * 0.6
      for (const down of [-TILE, 0, TILE]) { path(ctx, steps(67).map(i => [i * 4 - 4, from + down + Math.sin((i * 4 - 4) / TILE * Math.PI * 2 + phase) * size * 1.6 + Math.sin((i * 4 - 4) / TILE * Math.PI * 6 + phase * 2) * size * 0.5])); ctx.stroke() }
    })
  }],
}
export const textures = Object.entries(TEXTURES).map(([id, [name]]): [string, string] => [id, name])
export const isTexture = (id: string | undefined): id is string => !!id && Object.hasOwn(TEXTURES, id)

const made = new Map<string, HTMLCanvasElement>()
/** One tile. `color` empty: only the second color is there, and the rest is clear. */
export function textureTile(id: string, color: string, second: string): HTMLCanvasElement {
  const key = `${id} ${color} ${second}`
  let canvas = made.get(key)
  if (!canvas) {
    canvas = document.createElement('canvas')
    canvas.width = canvas.height = TILE
    const ctx = canvas.getContext('2d')!
    if (color) {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, TILE, TILE)
    }
    ctx.fillStyle = ctx.strokeStyle = second
    TEXTURES[id][1](ctx)
    if (made.size > 60) made.delete(made.keys().next().value!)
    made.set(key, canvas)
  }
  return canvas
}
