// The shapes to build a print from. Each is a path in a box, filled as a whole: what runs the other way around is a hole.

export interface Shape { id: string; name: string; group: string; path: string; w: number; h: number }
type Point = [number, number]

const n = (value: number) => String(Math.round(value * 100) / 100)
const poly = (points: Point[]) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`
const around = (count: number, radius: (i: number) => number, from = -90, x = 50, y = 50): Point[] => Array.from({ length: count }, (_, i) => {
  const angle = (from + i * 360 / count) * Math.PI / 180
  return [x + radius(i) * Math.cos(angle), y + radius(i) * Math.sin(angle)]
})
const circle = (x: number, y: number, r: number, ry = r) => `M${n(x - r)} ${n(y)}A${n(r)} ${n(ry)} 0 1 1 ${n(x + r)} ${n(y)}A${n(r)} ${n(ry)} 0 1 1 ${n(x - r)} ${n(y)}Z`
const hole = (x: number, y: number, r: number, ry = r) => `M${n(x - r)} ${n(y)}A${n(r)} ${n(ry)} 0 1 0 ${n(x + r)} ${n(y)}A${n(r)} ${n(ry)} 0 1 0 ${n(x - r)} ${n(y)}Z`
const box = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`
const gap = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}v${n(h)}h${n(w)}v${n(-h)}Z`
/** A line with round ends through these points. `wide` is its width from the start, 0, to the end, 1. */
function line(points: Point[], wide: number | ((t: number) => number)): string {
  const width = typeof wide === 'number' ? () => wide : wide
  const at = (i: number) => width(i / (points.length - 1)) / 2
  return points.map(([x, y], i) => {
    const dot = at(i) > 0.2 ? circle(x, y, at(i)) : ''
    if (!i) return dot
    const [a, b] = points[i - 1]
    const long = Math.hypot(x - a, y - b) || 1
    const [dx, dy] = [(y - b) / long, (a - x) / long]
    return dot + poly([[a + dx * at(i - 1), b + dy * at(i - 1)], [x + dx * at(i), y + dy * at(i)], [x - dx * at(i), y - dy * at(i)], [a - dx * at(i - 1), b - dy * at(i - 1)]])
  }).join('')
}
const curve = ([a, b]: Point, [c, d]: Point, [e, f]: Point, [g, h]: Point, steps = 14): Point[] => Array.from({ length: steps + 1 }, (_, i) => {
  const t = i / steps
  const mix = (p: number, q: number, r: number, s: number) => (1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * q + 3 * (1 - t) * t * t * r + t ** 3 * s
  return [mix(a, c, e, g), mix(b, d, f, h)]
})
const arc = (x: number, y: number, outer: number, inner: number, from: number, to: number) => {
  const [a, b] = [from * Math.PI / 180, to * Math.PI / 180]
  const large = Math.abs(to - from) > 180 ? 1 : 0
  return `M${n(x + outer * Math.cos(a))} ${n(y + outer * Math.sin(a))}A${outer} ${outer} 0 ${large} 1 ${n(x + outer * Math.cos(b))} ${n(y + outer * Math.sin(b))}L${n(x + inner * Math.cos(b))} ${n(y + inner * Math.sin(b))}A${inner} ${inner} 0 ${large} 0 ${n(x + inner * Math.cos(a))} ${n(y + inner * Math.sin(a))}Z`
}
/** Points as large as the box allows. The box gets their proportions. */
function fit(id: string, name: string, points: Point[], inner?: (points: Point[]) => string): [string, string, string, number, number] {
  const [xs, ys] = [points.map(p => p[0]), points.map(p => p[1])]
  const [left, top] = [Math.min(...xs), Math.min(...ys)]
  const [wide, high] = [Math.max(...xs) - left, Math.max(...ys) - top]
  const scale = 100 / Math.max(wide, high)
  const all = points.map(([x, y]): Point => [(x - left) * scale, (y - top) * scale])
  return [id, name, poly(all) + (inner?.(all) ?? ''), wide * scale, high * scale]
}
/** The same outline once more inside, as a hole. */
const inside = (by: number, x = 50, y = 50) => (points: Point[]) => poly(points.map(([a, b]): Point => [x + (a - x) * by, y + (b - y) * by]).reverse())

const spikes = (count: number, inner: number) => around(count * 2, i => i % 2 ? inner : 50)
const SHIELD = 'M50 0C64 9 80 12 95 11C99 52 86 82 50 100C14 82 1 52 5 11C20 12 36 9 50 0Z'
const leaves = (() => {
  let path = line(curve([70, 98], [20, 90], [0, 50], [28, 4]), 3)
  for (const [x, y, way] of [[62, 95, 215], [46, 88, 235], [32, 76, 255], [23, 62, 275], [19, 46, 290], [21, 30, 305], [27, 14, 320]] as const) for (const side of [-42, 42]) {
    const angle = (way + side) * Math.PI / 180
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)]
    path += `M${n(x)} ${n(y)}Q${n(x + dx * 9 - dy * 7)} ${n(y + dy * 9 + dx * 7)} ${n(x + dx * 19)} ${n(y + dy * 19)}Q${n(x + dx * 9 + dy * 7)} ${n(y + dy * 9 - dx * 7)} ${n(x)} ${n(y)}Z`
  }
  return path
})()
const flake = [0, 60, 120].map(way => {
  const at = (along: number, side: number): Point => {
    const angle = way * Math.PI / 180
    return [50 + along * Math.sin(angle) + side * Math.cos(angle), 50 - along * Math.cos(angle) + side * Math.sin(angle)]
  }
  return line([at(-47, 0), at(47, 0)], 6) + [-1, 1].map(end => line([at(43 * end, -13), at(29 * end, 0), at(43 * end, 13)], 5)).join('')
}).join('')
/** Four hearts with their points together, and a stalk. */
const clover = [0, 90, 180, 270].map(way => {
  const [cos, sin] = [Math.cos(way * Math.PI / 180), Math.sin(way * Math.PI / 180)]
  const half = [...curve([0, 0], [-10, -14], [-24, -18], [-22, -34], 8), ...curve([-22, -34], [-20, -48], [-3, -48], [0, -36], 8)]
  return poly([...half, ...half.map(([x, y]): Point => [-x, y]).reverse()].map(([x, y]): Point => [50 + x * cos - y * sin, 47 + x * sin + y * cos]))
}).join('') + line(curve([50, 47], [54, 66], [62, 84], [76, 97]), 5)
const gear = Array.from({ length: 10 }, (_, i): Point[] => ([[-9, 38], [-6.5, 50], [6.5, 50], [9, 38]] as Point[]).map(([across, out]): Point => {
  const angle = i * 36 * Math.PI / 180
  return [50 + across * Math.cos(angle) + out * Math.sin(angle), 50 - out * Math.cos(angle) + across * Math.sin(angle)]
})).flat()

const GROUPS: Record<string, [id: string, name: string, path: string, w?: number, h?: number][]> = {
  Basic: [
    ['square', 'Square', box(0, 0, 100, 100)],
    ['round', 'Rounded square', 'M18 0H82A18 18 0 0 1 100 18V82A18 18 0 0 1 82 100H18A18 18 0 0 1 0 82V18A18 18 0 0 1 18 0Z'],
    ['circle', 'Circle', circle(50, 50, 50)],
    ['pill', 'Pill', 'M20 0H80A20 20 0 0 1 80 40H20A20 20 0 0 1 20 0Z', 100, 40],
    ['half', 'Half circle', 'M0 50A50 50 0 0 1 100 50Z', 100, 50],
    ['quarter', 'Quarter circle', 'M0 100V0A100 100 0 0 1 100 100Z'],
    ['slice', 'Circle with a slice out', 'M50 50V0A50 50 0 1 0 100 50Z'],
    fit('triangle', 'Triangle', around(3, () => 50)),
    ['right-triangle', 'Right triangle', 'M0 0L100 100H0Z'],
    ['diamond', 'Diamond', 'M50 0L100 50L50 100L0 50Z'],
    ['slant', 'Slanted bar', 'M30 0H100L70 60H0Z', 100, 60],
    ['trapezoid', 'Trapezoid', 'M22 0H78L100 60H0Z', 100, 60],
    fit('pentagon', 'Pentagon', around(5, () => 50)),
    fit('hexagon', 'Hexagon', around(6, () => 50)),
    fit('octagon', 'Octagon', around(8, () => 50, -67.5)),
    ['plus', 'Cross', 'M35 0H65V35H100V65H65V100H35V65H0V35H35Z'],
    ['x', 'X', 'M20 0L50 30L80 0L100 20L70 50L100 80L80 100L50 70L20 100L0 80L30 50L0 20Z'],
    ['crescent', 'Crescent', 'M68 2A50 50 0 1 0 68 98A62 62 0 0 1 68 2Z', 70, 100],
    ['drop', 'Drop', 'M35 0C44 22 70 42 70 66A35 34 0 0 1 0 66C0 42 26 22 35 0Z', 70, 100],
    ['leaf', 'Leaf', 'M0 100C-4 40 40 -4 100 0C104 60 60 104 0 100Z'],
    ['heart', 'Heart', 'M50 92C16 66 0 48 0 27C0 10 12 0 26 0C37 0 46 6 50 16C54 6 63 0 74 0C88 0 100 10 100 27C100 48 84 66 50 92Z', 100, 92],
  ],
  Frames: [
    ['ring', 'Ring', circle(50, 50, 50) + hole(50, 50, 40)],
    ['thin-ring', 'Thin ring', circle(50, 50, 50) + hole(50, 50, 46)],
    ['double-ring', 'Double ring', circle(50, 50, 50) + hole(50, 50, 45) + circle(50, 50, 41) + hole(50, 50, 38)],
    ['frame', 'Square frame', box(0, 0, 100, 100) + gap(9, 9, 82, 82)],
    ['diamond-frame', 'Diamond frame', 'M50 0L100 50L50 100L0 50ZM50 14L14 50L50 86L86 50Z'],
    fit('triangle-frame', 'Triangle frame', around(3, () => 50), points => inside(0.62, 50, points[1][1] * 2 / 3)(points)),
    fit('hexagon-frame', 'Hexagon frame', around(6, () => 50), points => inside(0.8, points[1][0] / 2)(points)),
    ['corner', 'Corner', 'M0 0H100V16H16V100H0Z'],
    ['bracket', 'Bracket', 'M0 0H40V12H12V88H40V100H0Z', 40, 100],
    ['arch', 'Arch', arc(50, 50, 50, 34, 180, 360), 100, 50],
    ['quarter-arc', 'Quarter arch', arc(0, 100, 100, 78, 270, 360)],
    ['dashes', 'Dashed ring', Array.from({ length: 12 }, (_, i) => arc(50, 50, 50, 42, i * 30, i * 30 + 19)).join('')],
  ],
  'Lines and arrows': [
    ['line', 'Line', box(0, 0, 100, 6), 100, 6],
    ['round-line', 'Round line', 'M4 0H96A4 4 0 0 1 96 8H4A4 4 0 0 1 4 0Z', 100, 8],
    ['two-lines', 'Two lines', box(0, 0, 100, 6) + box(0, 12, 100, 6), 100, 18],
    ['three-lines', 'Three lines', box(0, 0, 100, 8) + box(0, 16, 100, 8) + box(0, 32, 100, 8), 100, 40],
    ['taper', 'Pointed line', 'M0 5L50 0L100 5L50 10Z', 100, 10],
    ['dashed', 'Dashed line', [0, 22, 44, 66, 88].map(x => box(x, 0, 12, 6)).join(''), 100, 6],
    ['dots', 'Dotted line', [4, 22.4, 40.8, 59.2, 77.6, 96].map(x => circle(x, 4, 4)).join(''), 100, 8],
    ['zigzag', 'Zigzag', 'M0 22L16.7 0L33.3 22L50 0L66.7 22L83.3 0L100 22V34L83.3 12L66.7 34L50 12L33.3 34L16.7 12L0 34Z', 100, 34],
    ['wave-line', 'Wave line', 'M0 14C12 -5 21 -5 33 10S54 25 66 10S88 -5 100 14V26C88 7 79 7 67 22S46 37 34 22S12 7 0 26Z', 100, 32],
    ['speed', 'Speed lines', 'M30 0H100L96 9H26ZM0 16H94L90 25H-4ZM40 32H88L84 41H36Z'.replace('-4', '0'), 100, 41],
    ['stroke', 'Brush stroke', 'M0 16C20 6 52 0 100 2L91 7L97 10L84 13L92 18C60 17 30 21 12 30L19 23L4 25L12 19Z', 100, 30],
    ['arrow', 'Arrow', 'M0 22H58V0L100 35L58 70V48H0Z', 100, 70],
    ['arrow-two', 'Arrow both ways', 'M30 0V20H70V0L100 32L70 64V44H30V64L0 32Z', 100, 64],
    ['arrow-round', 'Round arrow', arc(48, 52, 48, 32, -200, 45) + poly([[89, 93], [58, 98], [63.5, 67.5]])],
    ['chevron', 'Chevron', 'M0 0L50 30L100 0V26L50 56L0 26Z', 100, 56],
    ['chevrons', 'Two chevrons', 'M0 0L50 30L100 0V20L50 50L0 20ZM0 34L50 64L100 34V54L50 84L0 54Z', 100, 84],
  ],
  'Stars and bursts': [
    fit('star', 'Star', spikes(5, 19.1)),
    fit('fat-star', 'Wide star', spikes(5, 27)),
    fit('star-4', 'Four points', spikes(4, 14)),
    fit('star-6', 'Six points', spikes(6, 29)),
    fit('star-8', 'Eight points', spikes(8, 30)),
    ['sparkle', 'Sparkle', 'M50 0C54 34 66 46 100 50C66 54 54 66 50 100C46 66 34 54 0 50C34 46 46 34 50 0Z'],
    fit('star-frame', 'Star frame', spikes(5, 19.1), points => inside(0.62, 50, 52.6)(points)),
    fit('compass', 'Compass star', around(16, i => i % 2 ? 15 : i % 4 ? 30 : 50)),
    fit('burst', 'Burst', spikes(12, 36)),
    fit('burst-fine', 'Fine burst', spikes(24, 41)),
    ['rays', 'Rays', Array.from({ length: 12 }, (_, i) => poly([[50, 50], ...around(24, () => 50, -90 - 7.5 + i * 30).slice(0, 2)])).join('')],
    ['scallop', 'Seal', 'M' + around(16, () => 44, -90 - 11.25).map(([x, y], i) => `${i ? 'A8.6 8.6 0 0 1 ' : ''}${n(x)} ${n(y)}`).join('') + `A8.6 8.6 0 0 1 ${around(16, () => 44, -90 - 11.25)[0].map(n).join(' ')}Z`],
  ],
  Badges: [
    ['shield', 'Shield', SHIELD],
    ['shield-frame', 'Shield frame', `${SHIELD}M50 11C36 19 25 21 14 21C12 53 23 76 50 90C77 76 88 53 86 21C75 21 64 19 50 11Z`],
    ['shield-flat', 'Straight shield', 'M0 0H86V52C86 78 66 92 43 100C20 92 0 78 0 52Z', 86, 100],
    ['shield-half', 'Half shield', 'M50 0V100C16 86 0 70 0 40V0Z', 50, 100],
    ['crest', 'Crest', 'M0 12C14 14 24 8 28 0H62C66 8 76 14 90 12C84 24 84 34 88 46C93 72 70 90 45 100C20 90 -3 72 2 46C6 34 6 24 0 12Z', 90, 100],
    ['ribbon', 'Ribbon', 'M16 0H84V10H100L91 23L100 36H72V28H28V36H0L9 23L0 10H16Z', 100, 36],
    ['ribbon-round', 'Curved ribbon', 'M14 12C36 -4 64 -4 86 12L84 17L100 22L91 32L95 45L76 38L79 34C60 22 40 22 21 34L24 38L5 45L9 32L0 22L16 17Z', 100, 45],
    ['banner', 'Banner', 'M0 0H60V100L30 78L0 100Z', 60, 100],
    ['pennant', 'Pennant', 'M0 0L100 28L0 56Z', 100, 56],
    ['flag', 'Waving flag', box(0, 0, 6, 100) + 'M10 6C32 -6 52 20 90 6V56C52 70 32 44 10 56Z', 90, 100],
    ['plate', 'Name plate', 'M10 0H90A10 10 0 0 0 100 10V30A10 10 0 0 0 90 40H10A10 10 0 0 0 0 30V10A10 10 0 0 0 10 0Z', 100, 40],
    ['ticket', 'Ticket', 'M0 0H100V16A9 9 0 0 0 100 34V50H0V34A9 9 0 0 0 0 16Z', 100, 50],
    ['bookplate', 'Label', 'M20 0H80L100 25L80 50H20L0 25Z', 100, 50],
    ['laurel', 'Laurel', leaves, 74, 102],
    ['medal', 'Medal', 'M14 0H36L46 32H34ZM56 0H34L24 32H36Z' + circle(35, 65, 33) + hole(35, 65, 25) + circle(35, 65, 20), 70, 98],
  ],
  Symbols: [
    ['bolt', 'Lightning', 'M38 0H72L52 36H76L18 100L32 54H6Z', 80, 100],
    ['flame', 'Flame', 'M40 0C44 20 70 34 74 62C77 84 60 100 38 100C16 100 0 86 2 63C3 48 13 40 17 26C24 31 27 38 27 45C38 34 43 18 40 0ZM39 94C50 94 58 86 56 75C54 66 45 62 42 52C39 62 24 68 24 80C24 88 30 94 39 94Z', 76, 100],
    ['crown', 'Crown', 'M4 16L26 38L50 2L74 38L96 16L88 62H12ZM12 68H88V80H12Z' + circle(4, 12, 4) + circle(96, 12, 4), 100, 80],
    ['skull', 'Skull', 'M45 0C70 0 90 18 90 44C90 58 84 66 76 71V86C76 91 73 94 68 94H63V84H57V94H48V84H42V94H33V84H27V94H22C17 94 14 91 14 86V71C6 66 0 58 0 44C0 18 20 0 45 0Z' + hole(26, 47, 12, 13) + hole(64, 47, 12, 13) + 'M45 58L37 71H53Z', 90, 94],
    ['bones', 'Crossed bones', [[[14, 14], [86, 66]], [[86, 14], [14, 66]]].map(([a, b]) => line([a as Point, b as Point], 9)).join('') + [[8, 18], [16, 8], [92, 18], [84, 8], [8, 62], [16, 72], [92, 62], [84, 72]].map(([x, y]) => circle(x, y, 8)).join(''), 100, 80],
    ['anchor', 'Anchor', circle(45, 11, 11) + hole(45, 11, 5) + box(40.5, 21, 9, 74) + box(24, 29, 42, 8) + 'M45 100C20 98 4 84 2 60L-2 66L0 48L16 58L10 60C12 76 24 87 45 90C66 87 78 76 80 60L74 58L90 48L92 66L88 60C86 84 70 98 45 100Z'.replace('-2 66', '0 64').replace('92 66', '90 64'), 90, 100],
    ['sword', 'Sword', 'M15 0L22 12V66H36V74H20V88H10V74H-6V66H8V12Z'.replace('H-6', 'H0').replace('H36', 'H30').replace('H36', 'H30') + circle(15, 93, 6.5), 30, 100],
    ['wing', 'Wing', 'M0 40C6 14 36 0 100 2C92 12 80 16 68 17C80 18 86 17 92 16C84 28 70 31 58 31C68 33 74 32 80 31C72 43 58 45 46 44C54 47 60 46 66 45C56 58 20 64 0 40Z', 100, 58],
    ['feather', 'Feather', 'M2 100L10 76C0 50 14 14 52 0C54 24 50 44 40 56L30 56L37 61C32 70 24 75 14 78L7 100ZM13 69C18 50 28 30 44 12C26 26 14 46 11 62Z', 54, 100],
    ['paw', 'Paw', circle(12, 38, 11, 14) + circle(34, 16, 12, 16) + circle(64, 16, 12, 16) + circle(86, 38, 11, 14) + 'M49 40C64 40 82 62 82 76C82 88 72 92 64 90C58 88 54 86 49 86C44 86 40 88 34 90C26 92 16 88 16 76C16 62 34 40 49 40Z', 98, 91],
    ['claw', 'Claw marks', ['M20 0C22 30 16 62 0 90C4 60 6 30 20 0Z', 'M46 0C49 34 41 70 20 100C27 66 30 34 46 0Z', 'M72 0C75 34 67 70 46 100C53 66 56 34 72 0Z', 'M94 6C96 36 90 64 74 90C78 60 82 34 94 6Z'].join(''), 96, 100],
    ['target', 'Target', circle(50, 50, 42) + hole(50, 50, 35) + box(47, 0, 6, 32) + box(47, 68, 6, 32) + box(0, 47, 32, 6) + box(68, 47, 32, 6) + circle(50, 50, 5)],
    ['sun', 'Sun', circle(50, 50, 24) + Array.from({ length: 12 }, (_, i) => poly([around(12, () => 50, -90 + i * 30)[0], ...around(36, () => 30, -90 + i * 30 - 10).slice(0, 3).filter((_, k) => k !== 1).reverse()])).join('')],
    ['setting-sun', 'Setting sun', 'M0 50A50 50 0 0 1 100 50ZM3 55H97L93 64H7ZM10 70H90L82 78H18ZM24 84H76L58 91H42Z', 100, 91],
    ['cloud', 'Cloud', 'M22 60A20 20 0 0 1 20 20A26 26 0 0 1 68 14A18 18 0 0 1 82 24A18 18 0 0 1 82 60Z', 100, 60],
    ['palm', 'Palm', line(curve([44, 100], [44, 76], [50, 56], [54, 34]), t => 9 - 4 * t) + ['M54 36C40 20 20 18 2 34C22 28 40 30 54 36Z', 'M54 36C44 12 28 2 10 6C30 12 44 22 54 36Z', 'M54 36C56 14 70 2 90 4C70 12 60 22 54 36Z', 'M54 36C68 20 86 20 100 38C82 28 68 30 54 36Z', 'M54 36C40 36 26 44 20 62C32 48 42 40 54 36Z', 'M54 36C68 38 80 48 84 66C74 50 64 42 54 36Z'].join(''), 100, 100],
    ['wave', 'Wave', 'M0 60C10 58 18 48 24 34C32 14 50 0 70 4C84 7 92 18 90 30C84 20 72 18 64 26C54 36 62 52 78 52C86 52 94 50 100 46V70H0Z', 100, 70],
    ['mountain', 'Mountains', 'M0 62L34 8L50 33L60 18L100 62ZM34 20L24 36L31 33L36 39L42 33Z', 100, 62],
    ['tree', 'Fir tree', 'M35 0L56 28H46L64 54H50L70 82H40V100H30V82H0L20 54H6L24 28H14Z', 70, 100],
    ['rose', 'Flower', around(6, () => 31).map(([x, y]) => circle(x, y, 18.5)).join('') + circle(50, 50, 9)],
    ['snowflake', 'Snowflake', flake],
    ['gear', 'Gear', poly(gear) + hole(50, 50, 17)],
    ['eye', 'Eye', 'M0 30C22 6 38 0 50 0S78 6 100 30C78 54 62 60 50 60S22 54 0 30Z' + hole(50, 30, 21) + circle(50, 30, 12), 100, 60],
    ['peace', 'Peace', circle(50, 50, 50) + hole(50, 50, 41) + box(45.5, 5, 9, 90) + line([[50, 50], [20, 80]], 9) + line([[50, 50], [80, 80]], 9)],
    ['yin-yang', 'Yin and yang', 'M50 0A50 50 0 0 1 50 100A25 25 0 0 1 50 50A25 25 0 0 0 50 0Z' + hole(50, 75, 8) + 'M50 0A50 50 0 0 0 50 100V96A46 46 0 0 1 50 4Z' + circle(50, 25, 8)],
    ['smile', 'Smile', circle(50, 50, 50) + hole(34, 38, 6, 9) + hole(66, 38, 6, 9) + 'M22 58C28 90 72 90 78 58C70 74 30 74 22 58Z'],
    ['note', 'Note', circle(17, 82, 17, 14) + circle(67, 70, 17, 14) + 'M26 14L84 0V70H76V22L34 32V82H26Z', 84, 96],
    ['spade', 'Spade', 'M45 0C60 22 90 36 90 60C90 76 72 84 55 72C55 84 60 92 68 98H22C30 92 35 84 35 72C18 84 0 76 0 60C0 36 30 22 45 0Z', 90, 98],
    ['club', 'Club', circle(47, 23, 23) + circle(23, 57, 23) + circle(71, 57, 23) + 'M40 40H54C52 72 58 90 68 98H26C36 90 42 72 40 40Z', 94, 98],
    ['suit-diamond', 'Card diamond', 'M35 0C42 20 56 38 70 50C56 62 42 80 35 100C28 80 14 62 0 50C14 38 28 20 35 0Z', 70, 100],
    ['clover', 'Clover', clover, 100, 100],
    ['butterfly', 'Butterfly', 'M50 26C58 4 78 -4 96 4C102 22 94 40 74 46C86 52 88 66 78 78C66 84 56 70 53 54L50 82L47 54C44 70 34 84 22 78C12 66 14 52 26 46C6 40 -2 22 4 4C22 -4 42 4 50 26Z', 100, 82],
    ['fish', 'Fish', 'M0 8C10 14 18 20 24 26C40 4 72 -2 100 30C72 62 40 56 24 34C18 40 10 46 0 52C6 38 6 22 0 8Z' + hole(82, 25, 3.5), 100, 58],
    ['bird', 'Bird', 'M0 22C18 4 36 6 50 26C64 6 82 4 100 22C84 18 66 22 50 44C34 22 16 18 0 22Z', 100, 44],
    ['cherry', 'Cherries', circle(22, 76, 22) + circle(72, 72, 22) + line(curve([22, 58], [26, 38], [38, 18], [58, 6]), 4) + line(curve([72, 54], [74, 36], [68, 18], [58, 6]), 4) + 'M58 6C68 -4 86 -2 96 10C82 20 66 18 58 6Z', 98, 98],
    ['basketball', 'Basketball', circle(50, 50, 50) + gap(47.5, 3, 5, 94) + gap(3, 47.5, 44.5, 5) + gap(52.5, 47.5, 44.5, 5) + 'M19 12C36 34 36 66 19 88L23 91C42 68 42 32 23 9ZM81 12L77 9C58 32 58 68 77 91L81 88C64 66 64 34 81 12Z'],
    ['controller', 'Game pad', 'M26 0H74C90 0 100 34 100 52C100 66 86 68 78 58L70 47H30L22 58C14 68 0 66 0 52C0 34 10 0 26 0Z' + 'M24 12V19H17V27H24V34H32V27H39V19H32V12Z' + hole(70, 16, 5) + hole(80, 27, 5), 100, 65],
    ['dice', 'Die', 'M14 0H86A14 14 0 0 1 100 14V86A14 14 0 0 1 86 100H14A14 14 0 0 1 0 86V14A14 14 0 0 1 14 0Z' + [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]].map(([x, y]) => hole(x, y, 9)).join('')],
  ],
}

export const shapeGroups = Object.keys(GROUPS)
export const shapes: Shape[] = Object.entries(GROUPS).flatMap(([group, all]) => all.map(([id, name, path, w = 100, h = 100]) => ({ id, name, group, path, w, h })))
const byName = new Map(shapes.map(shape => [shape.id, shape]))
/** Undefined for one that only a newer version has. */
export const shapeOf = (id: string | undefined) => byName.get(id ?? '')
