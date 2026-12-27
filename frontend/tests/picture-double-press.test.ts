import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, setStage, settle } from './fake-page.ts'

const SHELL = ({ children }: { children: unknown }) => children
await setStage(
  [
    [/\/Tooltip\.tsx$/, `export const Tooltip = ${SHELL}`],
    [/\/human\.tsx$/, 'export const useHumanTokens = () => ({ take: async () => undefined, widget: null, check: null })'],
    [/\/ComposerSlot\.tsx$/, 'export const ComposerSlot = ({ lead }) => lead']
  ],
  '/',
  /\/(compose|strip|Reorderable|AttachViews)\.tsx$/
)
Object.assign(globalThis, {
  Image: class {
    onerror = () => undefined
    set src(_: string) {
      queueMicrotask(() => this.onerror())
    }
  }
})

const { flushSync } = await import('react-dom')
const { createElement, useState } = await import('react')
const { NewThreadDialog, ReplyComposer } = await import('../src/app/board/compose.tsx')
const { dropDraft, readDrafts } = await import('../src/app/board/drafts.ts')
const { AttachPanel } = await import('../src/shared-components/AttachViews.tsx')
const { queryClient } = await import('../src/infra/query-client.ts')

type Props = Record<string, unknown> & { onClick?: (e: object) => void; onChange?: (e: object) => void }
type Node = Record<string, unknown> & { up?: Node | null }
let nodes: Node[] = []
const make = document.createElement.bind(document) as unknown as (name: string) => Node
Object.assign(document, {
  createElement: (name: string) => {
    const node: Node = make(name)
    const take = (child: Node) => void (child.up = node)
    nodes.push(Object.assign(node, { closest: () => null, appendChild: take, insertBefore: take, removeChild: (child: Node) => void (child.up = null) }))
    return node
  }
})
const onPage = (node: Node | null | undefined): boolean => node === undefined || (node !== null && onPage(node.up))
const live = () => nodes.filter(onPage).map((node) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props)
const pictures = () => live().flatMap((props) => (String(props?.src).startsWith('blob:') ? [props.src] : []))
const crosses = () => live().filter((props) => /^remove( image)?$/.test(String(props?.['aria-label'])))

let at = 1_000
mock.method(performance, 'now', () => at)
const FIRST = { clientX: 300, clientY: 200 }
const NEXT = { clientX: 378, clientY: 200 }
const press = async (which: number, spot: object, detail = 1) => {
  const cross = crosses()[which]
  assert.ok(cross, `no picture ${which + 1}`)
  flushSync(() => cross.onClick!({ stopPropagation: () => undefined, nativeEvent: { ...spot, detail, timeStamp: at } }))
  await settle()
}

const files = () => [1, 2, 3, 4].map((n) => new File([String(n)], `${n}.png`, { type: 'image/png' }))
const pick = async () => {
  const input = live().find((props) => props?.type === 'file')
  assert.ok(input, 'no file box')
  input.onChange!({ target: { files: files(), value: '' } })
  await settle()
}
const Panel = () => {
  const [held, setHeld] = useState(() => files().map((file) => ({ key: file.name, file, previewUrl: URL.createObjectURL(file), status: 'ready' })))
  const images = { pictures: held, video: null, max: 10, input: { current: null }, onRemovePicture: (key: string) => setHeld((prev) => prev.filter((one) => one.key !== key)), onMovePicture: () => undefined }
  return createElement(AttachPanel, { id: 'chat-picture', images } as never)
}
const Thread = () => createElement(NewThreadDialog, { board: 'tech', boardTitle: 'tech', postMax: 2000, initialFile: null, onClose: () => undefined })
const Reply = () => createElement(ReplyComposer, { board: 'tech', slug: 'hi', title: 'hi', reply: null, take: async () => undefined, onTray: () => undefined, onClearReply: () => undefined, onSent: () => undefined } as never)

const PLACES = [
  { what: 'a chat', page: Panel, fill: settle },
  { what: 'a reply', page: Reply, fill: pick },
  { what: 'a new thread', page: Thread, fill: pick }
]

beforeEach(() => {
  nodes = []
  at += 2_000
})
afterEach(() => {
  leave()
  queryClient.clear()
  for (const draft of readDrafts()) dropDraft(draft.id)
})

for (const { what, page, fill } of PLACES) {
  const open = async () => {
    await openPage('/', { '/': page })
    await fill()
    const all = pictures()
    assert.equal(new Set(all).size, 4)
    return all
  }

  for (const gap of [40, 150, 300, 450])
    test(`${what}: a second click ${gap} ms later in the same place leaves the next picture`, async () => {
      const all = await open()
      await press(0, FIRST)
      at += gap
      await press(0, FIRST, 2)
      assert.deepEqual(pictures(), all.slice(1))
    })

  test(`${what}: a click half a second later takes the next picture`, async () => {
    const all = await open()
    await press(0, FIRST)
    at += 500
    await press(0, FIRST)
    assert.deepEqual(pictures(), all.slice(2))
  })

  test(`${what}: quick clicks on two pictures take both`, async () => {
    const all = await open()
    await press(0, FIRST)
    at += 200
    await press(1, NEXT)
    assert.deepEqual(pictures(), [all[1], all[3]])
  })

  test(`${what}: quick key presses take a picture each`, async () => {
    const all = await open()
    await press(0, FIRST, 0)
    at += 60
    await press(0, FIRST, 0)
    assert.deepEqual(pictures(), all.slice(2))
  })
}
