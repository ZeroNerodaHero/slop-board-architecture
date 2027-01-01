import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, pass, setStage, stage } from './fake-page.ts'

const PDFJS = `
export const GlobalWorkerOptions = {}
export class ResponseException extends Error { constructor(status) { super('no'); this.status = status } }
export class PDFWorker { static create() { return new PDFWorker() } destroy() {} }
const page = { getViewport: () => ({ width: 200, height: 200 }), render: () => ({ promise: Promise.resolve() }) }
const open = async ({ url }) => {
  const res = await fetch(url)
  if (!res.ok) throw new ResponseException(res.status)
  return { numPages: 2, getPage: async () => page, destroy: async () => {} }
}
export const getDocument = (from) => ({ promise: open(from) })`

registerHooks({
  resolve: (specifier, context, next) => (specifier === 'pdfjs-dist' ? { url: `data:text/javascript,${encodeURIComponent(PDFJS)}`, shortCircuit: true } : next(specifier, context))
})

const code = { here: true }
const windows = globalThis as unknown as { press: (() => void) | null; copies: (e: object) => void; painted: number }

await setStage(
  [
    [/\/MediaGoneNote\.tsx$/, 'export const MediaGoneNote = ({ why }) => shows(why)'],
    [/\/phone-lists\.tsx$/, "export const Failed = ({ words, retry }) => { globalThis.press = retry; return shows(words) }"],
    [/\/Tooltip\.tsx$/, "export const Tooltip = ({ content, open, children }) => { if (content !== 'download') globalThis.copies = children.props.onClick; shows(open ? content : null); return children }"]
  ],
  '/'
)

Object.assign(globalThis, {
  Worker: class extends EventTarget {
    constructor() {
      super()
      setImmediate(() => this.dispatchEvent(new Event(code.here ? 'message' : 'error')))
    }
    terminate() {}
  }
})

const { createElement } = await import('react')
const { FileView } = await import('../src/app/board/FileCard.tsx')

const made = document.createElement.bind(document)
document.createElement = ((name: string) => {
  if (name === 'canvas') windows.painted += 1
  return Object.assign(made(name), { replaceChildren: () => undefined })
}) as typeof document.createElement

const KINDS = ['text', 'pdf'] as const
type Kind = (typeof KINDS)[number]
const cut = (): Response => {
  throw new TypeError('failed to fetch')
}
const status = (code: number) => () => new Response('<h1>no</h1>', { status: code })
const good = () => new Response('one line\ntwo lines')

const open = async (kind: Kind, answer: () => Response) => {
  stage.answer = () => answer
  const file = { kind, name: `plan.${kind}`, size: 9, src: '/api/the-file' }
  await openPage('/', { '/': () => createElement(FileView, { file: file as never, onClose: () => undefined }) })
  await pass(200)
}
const again = async (answer: () => Response) => {
  stage.answer = () => answer
  windows.press?.()
  await pass(200)
}
const asks = () => stage.asks.filter((ask) => ask.path === '/api/the-file').length

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })
  Object.assign(windows, { press: null, painted: 0 })
  code.here = true
  stage.asks.length = 0
})
afterEach(async () => {
  leave()
  await pass(50)
  mock.timers.reset()
})

for (const kind of KINDS) {
  for (const [name, answer] of Object.entries({ 'a 503': status(503), 'a 429': status(429), 'a 502': status(502), 'a cut connection': cut })) {
    test(`a ${kind} file that failed by ${name} can be asked for again and then shows`, async () => {
      await open(kind, answer)
      assert.deepEqual(stage.shown, ['could not load'])
      await again(answer)
      assert.deepEqual(stage.shown, ['could not load'])
      await again(good)
      assert.deepEqual(stage.shown, [])
      assert.equal(asks(), 3)
      assert.equal(windows.painted, kind === 'pdf' ? 2 : 0)
    })
  }
  for (const gone of [404, 410]) {
    test(`a ${kind} file that answers ${gone} is removed`, async () => {
      await open(kind, status(gone))
      assert.deepEqual(stage.shown, ['removed'])
      assert.equal(windows.press, null)
    })
  }
}

test('a pdf whose viewer did not load can be tried again', async () => {
  code.here = false
  await open('pdf', good)
  assert.deepEqual(stage.shown, ['could not load'])
  assert.equal(asks(), 0)
  code.here = true
  await again(good)
  assert.deepEqual(stage.shown, [])
  assert.equal(windows.painted, 2)
})

test('a refused copy says so for a moment and throws nothing', async () => {
  const thrown: unknown[] = []
  const hear = (err: unknown) => void thrown.push(err)
  process.on('unhandledRejection', hear)
  const clipboard = { writeText: () => Promise.reject(new DOMException('refused', 'NotAllowedError')) }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
  await open('text', good)
  windows.copies({ currentTarget: { closest: () => null } })
  await pass(200)
  assert.deepEqual(stage.shown, ['could not copy'])
  await pass(1500)
  assert.deepEqual(stage.shown, [])
  process.off('unhandledRejection', hear)
  assert.deepEqual(thrown.map(String), [])
})
