import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { flushSync } from 'react-dom'

import { hold, leave, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => children'],
    [/\/BoardPage\.tsx$/, 'export const BoardColumn = ({ children }) => children'],
    [
      /\/board-drop\.tsx$/,
      `import { createElement, useState } from 'react'; const Refusal = () => shows('refused'); export const useBoardDrop = (_, onFile) => { const [refused, setRefused] = useState(false); Object.assign(globalThis.stage, { refuse: () => setRefused(true) }); return { over: false, handlers: { onDrop: onFile }, refusal: refused && createElement(Refusal) } }`
    ],
    [/\/board\/compose\.tsx$/, `export const NewThreadDialog = ({ initialFile }) => shows('box ' + initialFile?.name)`],
    [/\/ThreadSidebar\.tsx$/, `export const ThreadSidebar = () => shows('list')`],
    [/\/ThreadPage\.tsx$/, `export const ThreadPage = () => shows('thread')`],
    [/\/board\/skeleton\.tsx$/, `export const TitleBone = () => null; export const BoardBones = () => shows('loading')`],
    [/\/board\/catalog\.tsx$/, `export const threadMatches = () => true; export const useBoardQuery = () => ''`],
    [/\/board\/prefs\.tsx$/, 'const filters = { words: [] }; export const useFilters = () => ({ filters, ready: true })']
  ],
  '/',
  /\/app\/board\/stage\.tsx$/
)

const { queryClient } = await import('../src/infra/query-client.ts')
const { BoardStage } = await import('../src/app/board/stage.tsx')
const play = stage as typeof stage & { refuse: () => void }

type Props = { className?: string; onDrop?: (file: File) => void }
const made: Record<string, unknown>[] = []
const create = document.createElement.bind(document) as unknown as (name: string) => Record<string, unknown>
Object.assign(document, {
  createElement: (name: string) => {
    const node = create(name)
    made.push(node)
    return node
  }
})
const pageDrop = () => {
  const all = made.map((node) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined)
  const page = all.findLast((props) => props?.className === 'contents')
  assert.ok(page)
  return page.onDrop
}

const board = { slug: 'tech', title: 'tech', hue: 1, slots: 300, threads: 0, posts: 0, images: 0, archived: 0 }
stage.answer = (path) => {
  if (path === '/api/boards') return says(200, { boards: [board], totals: {}, at: 1 })
  if (path === '/api/boards/tech/threads') return says(200, { board, threads: [], next: null })
  if (path === '/api/boards/tech/threads/t') return says(200, { board, thread: { subject: 't', archived: false, closed: false, posts: [], hasMoreAfter: false } })
  return says(200, {})
}
const open = async (at: string, holds: RegExp) => {
  stage.holds = holds
  const held = hold()
  await openPage(at, { '/board/:board': BoardStage, '/board/:board/:slug': BoardStage })
  await pass(200)
  return held
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })

beforeEach(() => {
  made.length = 0
})
afterEach(async () => {
  leave()
  stage.line = null
  await pass(1_000)
  queryClient.clear()
})

test('a file dropped while the thread list loads opens the box and stays there', async () => {
  const held = await open('/board/tech', /\/threads$/)
  assert.deepEqual(stage.shown, ['loading'])
  const take = pageDrop()
  assert.ok(take)
  flushSync(() => take(new File(['x'], 'one.png')))
  await pass(50)
  assert.deepEqual([...stage.shown].sort(), ['box one.png', 'loading'])
  await release(held)
  await pass(200)
  assert.deepEqual([...stage.shown].sort(), ['box one.png', 'list'])
  assert.ok(pageDrop())
})

test('a file refused while the thread list loads says so', async () => {
  await open('/board/tech', /\/threads$/)
  flushSync(() => play.refuse())
  await pass(50)
  assert.deepEqual([...stage.shown].sort(), ['loading', 'refused'])
})

test('a board that is not known yet takes no drop', async () => {
  await open('/board/tech', /./)
  flushSync(() => play.refuse())
  await pass(50)
  assert.deepEqual(stage.shown, ['loading'])
  assert.equal(pageDrop(), undefined)
})

test('a thread takes no drop on the whole page, loading or not', async () => {
  const held = await open('/board/tech/t', /./)
  assert.deepEqual(stage.shown, ['loading'])
  assert.equal(pageDrop(), undefined)
  await release(held)
  await pass(200)
  assert.ok(stage.shown.includes('thread'))
  assert.equal(pageDrop(), undefined)
})
