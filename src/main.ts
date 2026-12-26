// The window: on its side the folder, the way around and the tools, and beside it the page from editor.ts.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open as pick } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { act, connect, dropped, forget, leave, menu, mount, now, page, refresh, repair, unsaved } from './editor.ts'
import { closeMenu, explain, openMenu } from './float.ts'
import { ask, byId, choices, fail, hush, put, safe, say, work, type Folder } from './kit.ts'
import './look.css'

interface Places { places: Folder[]; root: string; game: string }
interface Tool {
  id: 'app' | 'vise' | 'vicerpf'; name: string; page: string; have: string | null; latest: string | null
  action: 'Install' | 'Update' | 'Repair' | null; needed: boolean; back: string | null
}
interface Tools { tools: Tool[]; failure: string | null }
/** What the running work does now, and how far it is in percent where that is known. `until`: how far this step goes. */
interface Progress { text: string | null; percent: number | null; until?: number | null }

const OTHER = '?'
let known: Places = { places: [], root: '', game: '' }
let box: Tools = { tools: [], failure: null }
/** What runs. Empty: nothing, and everything can be used. */
let running = 'Starting…'
let asking = false
/** Whether the tools are shown. Undefined: while something is missing. */
let toolsShown: boolean | undefined

const inert = () => running ? ' disabled' : ''
const toolsOpen = () => toolsShown ?? box.tools.some(tool => tool.needed)

// ---- the side ----

/** How someone knows a folder. `app` and `bin` are only the inner part of one. */
function folderName(root: string): string {
  const [last = root, above] = root.split(/[\\/]+/).filter(Boolean).reverse()
  return above && !above.endsWith(':') && /^(app|bin)$/i.test(last) ? above : last
}

function folderChoices(): [string, string][] {
  const names = known.places.map(place => folderName(place.root))
  return [...known.places.map(({ root }, i): [string, string] => [root, names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : root]),
    ['', 'None'], [OTHER, 'Choose another folder…']]
}

function drawSide(): void {
  const { view, pieces, library, ready, draft, editing } = now()
  const on = (yes: boolean) => yes ? ' aria-current="page"' : ''
  const news = box.tools.some(tool => tool.needed) ? 'needed' : box.tools.some(tool => tool.action && tool.id !== 'app') ? 'update' : ''
  const { root, game } = work.folder
  const update = box.tools.find(tool => tool.id === 'app' && tool.action)?.latest
  byId('side')!.innerHTML = `<p class="name"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M14 6 4 12l4 9 5-3v16h14V18l5 3 4-9-10-6c-1 4-11 4-12 0z"/><path d="M20 13v19"/></svg>Vice<br>Clothes</p>
    <nav><button type="button" data-do="back"${on(!editing && view === 'clothes')}>Your clothes<span>${pieces || ''}</span></button>
      <button type="button" data-do="library" title="Show saved outfits"${on(!editing && view === 'library')}>Archive<span>${library || ''}</span></button>
      <button type="button" data-do="new" id="clothes-new"${on(editing)}${ready ? inert() : ' disabled'}>${draft ? 'Your draft' : 'New piece'}</button></nav>
    ${update ? `<button type="button" class="go" id="renew" data-get="app"${inert()}>Update to ${safe(update)}</button>` : ''}
    <label for="place" title="Choose where your clothes go">Target</label><select id="place"${inert()}>${choices(folderChoices(), known.root)}</select>
    <button type="button" class="plain" id="which" title="Find the right folder">Which folder?</button>
    <p id="where" title="${safe(root)}">${safe(root || 'Export only, no game.')}</p>
    ${game ? '' : `<button type="button" id="game"${inert()}>Choose the game’s folder</button>`}
    <button type="button" id="tools" aria-expanded="${toolsOpen()}" aria-controls="tool-list" title="Update required tools">Tools${news && `<mark>${news}</mark>`}</button>`
  drawTools()
}

const PURPOSE: Record<Tool['id'], string> = {
  app: 'This program. Takes only signed updates.',
  vise: 'Loads your clothes in the game.',
  vicerpf: 'Builds the game files.',
}

function condition({ have, latest, action }: Tool): string {
  if (have === null) return 'Not installed'
  const version = have || 'Unknown version'
  switch (action) {
    case 'Repair': return `${version} · files missing`
    case 'Update': return latest ? version : `${version} · too old`
    default: return latest ? `${version} · up to date` : version
  }
}

function drawTools(): void {
  const host = byId('tool-list')!
  host.hidden = !toolsOpen()
  host.innerHTML = host.hidden ? '' : `<h2>Tools</h2><dl>${box.tools.map(tool => `<div><dt title="${safe(tool.page)}">${safe(tool.name)}</dt>
      <dd><b${tool.needed ? ' class="bad"' : ''}>${safe(condition(tool))}</b><br>${PURPOSE[tool.id]}</dd>
      <dd class="row">${tool.back === null ? '' : `<button type="button" id="back-${tool.id}" data-back="${tool.id}"${inert()}>${tool.back ? `Back to ${safe(tool.back)}` : 'Undo'}</button>`}
        ${tool.action ? `<button type="button" class="go" id="get-${tool.id}" data-get="${tool.id}"${inert()}>${tool.action === 'Repair' ? 'Repair' : safe(tool.latest ? `${tool.action}${tool.action === 'Update' ? ' to' : ''} ${tool.latest}` : tool.action)}</button>` : ''}</dd></div>`).join('')}</dl>
    <p class="row"><span class="grow">${asking ? 'Checking for updates…' : safe(box.failure)}</span>${asking ? '' : `<button type="button" id="look"${inert()}>Check for updates</button>`}</p>`
}

let pulling = 0
/** The tape gets longer. Without a number it only shows that something goes on. */
function drawProgress({ text, percent, until }: Progress): void {
  const host = byId('progress')!
  clearInterval(pulling)
  host.hidden = !running
  if (host.hidden) return
  byId('progress-text')!.textContent = running
  byId('progress-step')!.textContent = text === running ? '' : text
  const bar = host.querySelector('progress')!
  let far = percent
  const pull = () => {
    if (far === null) bar.removeAttribute('value')
    else bar.value = far
    host.querySelector('output')!.textContent = far === null ? '' : `${Math.floor(far)}%`
  }
  pull()
  // Within a long step it goes on slower and slower, and never past its end.
  if (far !== null && until && until > far) pulling = window.setInterval(() => { far! += (until - far!) * 0.03; pull() }, 200)
}

// ---- the page ----

function drawPage(): void {
  closeMenu()
  const focused = document.activeElement?.id
  byId('page')!.innerHTML = page(running)
  drawSide()
  mount()
  const again = focused && document.activeElement === document.body ? byId(focused) : null
  again?.focus({ preventScroll: true })
}

/** One thing at a time. Whatever it changed is read again after it. */
async function run(what: () => Promise<unknown>, text: string): Promise<void> {
  if (running) return
  running = text
  drawProgress({ text, percent: null })
  drawPage()
  await what().catch(fail)
  running = ''
  drawProgress({ text: null, percent: null })
  await refresh()
  drawPage()
  await lookAtTools(false).catch(fail)
}

function use(places: Places): void {
  known = places
  work.folder = places.places.find(({ root }) => root === places.root) ?? { root: '', game: places.game }
}

/** Reads the clothes of the game, if that was not done yet or it is another version now. */
async function readGame(): Promise<void> {
  running = 'Looking at the game…'
  drawProgress({ text: running, percent: null })
  drawPage()
  if (await invoke<boolean>('prepare', { config: work.folder })) forget()
}

/** Opens a folder. What is on the page is still that of the one before until the end, so all of it is locked. */
async function openFolder(places: () => Promise<Places>): Promise<void> {
  running ||= 'Opening the folder…'
  toolsShown = false
  drawProgress({ text: running, percent: null })
  drawPage()
  try {
    use(await places())
    box = { tools: [], failure: null }
    await readGame().catch(fail)
    await refresh()
  } finally {
    running = ''
    toolsShown = undefined
    drawProgress({ text: null, percent: null })
  }
  drawPage()
  await repair()
  await lookAtTools(true)
}

/** What the program knows, and how someone recognizes its folder. */
const RUNNERS = [
  ['LarpMoreBetter', 'The folder with <code>lmb.toml</code> and <code>bin</code>'],
  ['VODKA', 'The folder with <code>vodka.exe</code>'],
]

/** Explains the target, and lets someone choose one. Null: they did not. */
async function askFolder(): Promise<string | null> {
  const { answer } = await put(`<h2 id="question">Which folder is the target?</h2>
    <p>The folder of your runner, <b>not of the game</b> (the one with many <code>.rpf</code> files).</p>
    <dl class="runners">${RUNNERS.map(([name, folder]) => `<dt>${name}</dt><dd>${folder}</dd>`).join('')}</dl>
    <p class="tip">“None” is for exporting only.</p>
    <footer><button value="">Close</button><button value="yes" class="go"${running ? ' disabled' : ' autofocus'}>Choose a folder…</button></footer>`)
  return answer ? await pick({ title: 'Choose the folder of your runner', directory: true }) : null
}

async function chooseTarget(root: string): Promise<void> {
  const next = root === OTHER ? await askFolder() : root
  if (next === null || running || next === known.root || !await leave()) return drawSide()
  hush()
  await openFolder(() => invoke<Places>('set_place', { root: next }))
}

async function chooseGame(): Promise<void> {
  const game = await pick({ title: 'Choose the folder of the game: the one with its program and many .rpf files', directory: true })
  if (!game) return
  hush()
  await openFolder(() => invoke<Places>('set_place', { game }))
}

// ---- the tools ----

/** First what is there, then what GitHub has. An answer for another folder comes too late, and is dropped. */
async function lookAtTools(online: boolean): Promise<void> {
  const { folder } = work
  for (const look of online ? [false, true] : [false]) {
    asking = look
    if (look) drawSide()
    try {
      const answer = await invoke<Tools>('tools', { config: folder, look })
      if (folder === work.folder && !running) box = answer
      greet(answer.tools.find(tool => tool.id === 'app')?.have)
    } finally {
      asking = false
      drawSide()
    }
  }
}

/** After an update: which version this is now. */
function greet(version?: string | null): void {
  const before = localStorage.getItem('version')
  if (!version || version === before) return
  localStorage.setItem('version', version)
  if (before && !byId('word')!.textContent) say(`Vice Clothes is updated to ${version}.`)
}

async function changeTool(id: string, back: boolean): Promise<void> {
  const before = box.tools.find(tool => tool.id === id)
  if (!before) return
  const draft = id === 'app' && unsaved()
  if (draft && !await ask('Update without saving?', [`${draft} is not saved yet.`], 'Update')) return
  hush()
  await run(async () => {
    box = await invoke<Tools>(back ? 'tool_back' : 'tool_update', { config: work.folder, id })
    // It closes, and the new version opens.
    if (id === 'app') return
    // The clothes are read with ViceRPF, so with another one they may be others.
    if (id === 'vicerpf') forget()
    const have = box.tools.find(tool => tool.id === id)?.have
    say(!back ? `${before.name} ${have ?? ''} is ready.` : have ? `${before.name} is ${have} again.` : `${before.name} is removed.`)
    toolsShown = true
  }, back ? `Putting ${before.name} back…` : id === 'app' ? `Updating ${before.name}…` : `Getting ${before.name}…`)
}

// ---- what someone does ----

const SIDE: Record<string, () => unknown> = {
  tools() {
    toolsShown = !toolsOpen()
    drawSide()
    byId('tools')?.focus()
    if (toolsShown) byId('bench')!.scrollTo(0, 0)
  },
  game: chooseGame,
  which: () => chooseTarget(OTHER),
  look: () => lookAtTools(true),
}

async function used(target: EventTarget | null): Promise<void> {
  const from = target instanceof Element ? target.closest<HTMLElement>('button, input[type=radio]') : null
  if (!from) return
  const { do: what, get, back } = from.dataset
  if (what) await act(what, from)
  else if (get ?? back) await changeTool((get ?? back)!, !get)
  else await SIDE[from.id]?.()
}

addEventListener('click', ({ target }) => { if (!(target instanceof HTMLInputElement)) used(target).catch(fail) })
addEventListener('change', ({ target }) => {
  if (target instanceof HTMLSelectElement && target.id === 'place') chooseTarget(target.value).catch(error => { fail(error); drawSide() })
  else if (target instanceof HTMLInputElement && target.type === 'radio') used(target).catch(fail)
})
// Something dropped on the window would open in place of the page.
addEventListener('dragover', event => event.preventDefault())
addEventListener('drop', event => event.preventDefault())
addEventListener('contextmenu', event => {
  const target = event.target as Element
  // Text fields have the menu of Windows.
  if (target.matches('input:is([type=text], [type=search], [type=number])')) return
  event.preventDefault()
  if (!target.closest('#menu')) openMenu(event.clientX, event.clientY, menu(event), fail)
})
explain()
// Loading the page again would lose the draft without a question.
addEventListener('keydown', event => { if (event.key === 'F5' || (event.ctrlKey && event.key.toLowerCase() === 'r')) event.preventDefault() })
// After a first start without internet it goes on by itself.
addEventListener('online', () => {
  if (!known.game || box.tools.some(tool => tool.id === 'vicerpf' && tool.have !== null)) return
  void run(async () => {
    hush()
    if (await invoke<boolean>('prepare', { config: work.folder })) forget()
  }, 'Getting ViceRPF…')
})

document.body.innerHTML = `<aside id="side"></aside><main id="bench">
  <div id="progress" hidden><span id="progress-text" role="status"></span><output></output><progress max="100" aria-labelledby="progress-text"></progress><p id="progress-step" class="tip" role="status"></p></div>
  <section id="tool-list" hidden></section><p id="word" role="status"></p><div id="page"></div></main>`
connect({ busy: () => !!running, run, redraw: drawPage, step: text => drawProgress({ text, percent: null }) })
void getCurrentWebview().onDragDropEvent(({ payload }) => {
  document.body.classList.toggle('dropping', payload.type === 'enter' || payload.type === 'over')
  if (payload.type === 'drop' && payload.paths.length) void dropped(payload.paths).catch(fail)
})
void listen<Progress>('step', ({ payload }) => drawProgress(payload))
void getCurrentWindow().onCloseRequested(async event => {
  const name = unsaved()
  if (running || (name && (document.querySelector('dialog') || !await ask('Close without saving?', [`${name} is not saved yet.`], 'Close', 'Stay')))) event.preventDefault()
})
openFolder(() => invoke<Places>('places')).then(async () => {
  // Nothing was found by itself. That is explained once.
  if (known.places.length || localStorage.getItem('explained')) return
  localStorage.setItem('explained', 'yes')
  await chooseTarget(OTHER)
}).catch(fail)
