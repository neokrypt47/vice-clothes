// What floats over the page: the menu of the right mouse button, and the short explanations.
import { safe } from './kit.ts'

/** A line of the menu. `keys`: what does the same. Null: a gap. */
export type Entry = { name: string; run: () => unknown; keys?: string; off?: boolean; on?: boolean } | null

let shut: (() => void) | undefined
export const closeMenu = () => shut?.()

/** Keeps a box on the screen. */
function place(box: HTMLElement, x: number, y: number): void {
  const { width, height } = box.getBoundingClientRect()
  box.style.left = `${Math.max(6, Math.min(x, innerWidth - width - 6))}px`
  box.style.top = `${Math.max(6, Math.min(y, innerHeight - height - 6))}px`
}

export function openMenu(x: number, y: number, all: Entry[], fail: (error: unknown) => void): void {
  closeMenu()
  hide()
  // No gap at the ends, and none beside another.
  const lines = all.filter((entry, i) => entry || (all.slice(0, i).findLast(() => true) && all.slice(i + 1).some(Boolean)))
  if (!lines.some(Boolean)) return
  const before = document.activeElement as HTMLElement | null
  const box = document.createElement('div')
  box.id = 'menu'
  box.setAttribute('role', 'menu')
  box.innerHTML = lines.map((entry, i) => entry ? `<button type="button" role="${entry.on === undefined ? 'menuitem' : 'menuitemcheckbox'}"${entry.on === undefined ? '' : ` aria-checked="${entry.on}"`} data-line="${i}"${entry.off ? ' disabled' : ''}><span>${safe(entry.name)}</span>${entry.keys ? `<kbd>${safe(entry.keys)}</kbd>` : ''}</button>` : '<hr>').join('')
  document.body.append(box)
  place(box, x, y)
  const buttons = [...box.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const outside = (event: Event) => { if (!box.contains(event.target as Node)) shut?.() }
  const leave = () => shut?.()
  const key = (event: KeyboardEvent) => {
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key]
    if (to !== undefined) buttons.at(to % buttons.length)?.focus()
    else if (event.key === 'Escape' || event.key === 'Tab') shut?.()
    else if (event.key === 'Enter' || event.key === ' ') buttons[at]?.click()
    // Nothing of the page gets a key while this is open.
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  shut = () => {
    shut = undefined
    box.remove()
    removeEventListener('pointerdown', outside, true)
    removeEventListener('wheel', outside, true)
    removeEventListener('keydown', key, true)
    removeEventListener('blur', leave)
    removeEventListener('resize', leave)
    if (before?.isConnected) before.focus({ preventScroll: true })
  }
  box.onclick = event => {
    event.stopPropagation()
    const line = (event.target as Element).closest<HTMLElement>('[data-line]')?.dataset.line
    if (line === undefined) return
    shut?.()
    Promise.resolve().then(() => lines[Number(line)]!.run()).catch(fail)
  }
  addEventListener('pointerdown', outside, true)
  addEventListener('wheel', outside, true)
  addEventListener('keydown', key, true)
  addEventListener('blur', leave)
  addEventListener('resize', leave)
  box.tabIndex = -1
  box.focus({ preventScroll: true })
}

// ---- explanations ----

let note: HTMLElement | undefined
let about: Element | undefined
let wait = 0
/** When the last one went away. The next one comes at once after it. */
let last = 0

function hide(): void {
  clearTimeout(wait)
  if (note?.isConnected) { note.remove(); last = performance.now() }
  about = undefined
}

function show(from: HTMLElement): void {
  const text = from.dataset.tip
  if (!text || !from.isConnected) return
  note ??= Object.assign(document.createElement('div'), { id: 'note' })
  note.setAttribute('role', 'tooltip')
  note.textContent = text
  document.body.append(note)
  const { left, top, bottom, width } = from.getBoundingClientRect()
  const { width: wide, height: high } = note.getBoundingClientRect()
  place(note, left + width / 2 - wide / 2, bottom + 6 + high > innerHeight - 6 ? top - high - 6 : bottom + 6)
}

/** Shows what is in `title` in the look of the program, and sooner than Windows does. */
export function explain(): void {
  const over = (target: EventTarget | null) => {
    const from = target instanceof Element ? target.closest<HTMLElement>('[title], [data-tip]') : null
    if (from === about) return
    hide()
    if (!from) return
    about = from
    if (from.title) { from.dataset.tip = from.title; from.removeAttribute('title') }
    wait = window.setTimeout(() => show(from), performance.now() - last < 250 ? 60 : 450)
  }
  addEventListener('pointerover', event => over(event.target))
  addEventListener('focusin', event => { if (event.target instanceof Element && event.target.matches(':focus-visible')) over(event.target) })
  for (const kind of ['pointerdown', 'keydown', 'wheel', 'focusout', 'blur']) addEventListener(kind, hide, true)
  document.addEventListener('pointerleave', hide)
}
