// What every part of the window needs: finding things in it, saying something, asking something.

const SIGNS: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', '\'': '#39' }
/** Text for the page. Nothing in it is read as markup. */
export const safe = (text: unknown): string => `${text ?? ''}`.replace(/[&<>"']/g, sign => `&${SIGNS[sign]};`)

export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null

/** The choices of a list. Each is what it stands for, and how it is called. */
export const choices = (all: [string, string][], now: string) =>
  all.map(([value, name]) => `<option value="${safe(value)}"${value === now ? ' selected' : ''}>${safe(name)}</option>`).join('')

/** The folder all work is for, and the game it is made from. */
export interface Folder { root: string; game: string }
export const work: { folder: Folder } = { folder: { root: '', game: '' } }

// ---- one line above the page ----

function word(text: string, bad: boolean): void {
  const line = byId('word')
  if (!line) return
  line.className = bad ? 'bad' : ''
  line.replaceChildren(...text ? [text, Object.assign(document.createElement('button'), { type: 'button', textContent: 'OK', onclick: hush })] : [])
}
export const say = (text: string) => word(text, false)
export const hush = () => word('', false)
/** Something went wrong: the sentence of an error, without the name of its kind. */
export const fail = (error: unknown) => word(error instanceof Error ? error.message : String(error), true)

// ---- questions ----

/**
 * Shows a sheet over the page until one of its buttons is used. `answer` is the value of that button, and empty after Esc.
 * The content begins with a heading that has the id `question`.
 */
export async function put(content: string, prepare?: (host: HTMLDialogElement) => void): Promise<{ answer: string; host: HTMLDialogElement }> {
  const host = document.createElement('dialog')
  host.innerHTML = `<form method="dialog">${content}</form>`
  host.setAttribute('aria-labelledby', 'question')
  // The key that opened it can still be down, and is no answer.
  host.addEventListener('keydown', event => { if (event.repeat && event.key !== 'Tab') event.preventDefault() })
  prepare?.(host)
  document.body.append(host)
  const closed = new Promise(done => host.addEventListener('close', done, { once: true }))
  host.showModal()
  await closed
  host.remove()
  return { answer: host.returnValue, host }
}

export async function ask(question: string, lines: string[], yes: string, no = 'Cancel'): Promise<boolean> {
  const { answer } = await put(`<h2 id="question">${safe(question)}</h2>${lines.map(line => `<p>${safe(line)}</p>`).join('')}
    <footer><button value="" autofocus>${safe(no)}</button><button value="yes" class="go">${safe(yes)}</button></footer>`)
  return answer === 'yes'
}
