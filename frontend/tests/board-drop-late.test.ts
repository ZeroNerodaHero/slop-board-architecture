import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { flushSync } from 'react-dom'

import { go, leave, openPage, pass, says, setStage, settle, stage } from './fake-page.ts'

await setStage(
  [
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => children'],
    [/\/BoardPage\.tsx$/, 'export const BoardColumn = ({ children }) => children'],
    [/\/board\/files\.ts$/, `export const boardKind = () => 'text'; export const refusalOf = () => new Promise((done) => void (globalThis.stage.checked = done))`],
    [/\/board\/failure\.tsx$/, `export const failureOf = () => null; export const BoardError = ({ words }) => shows('refused: ' + words)`],
    [/\/board\/compose\.tsx$/, `export const NewThreadDialog = ({ board, initialFile }) => shows('box ' + board + ' ' + initialFile?.name)`],
    [/\/ThreadSidebar\.tsx$/, `export const ThreadSidebar = ({ board }) => shows('list ' + board.slug)`],
    [/\/ThreadPage\.tsx$/, `export const ThreadPage = () => shows('thread')`],
    [/\/board\/catalog\.tsx$/, `export const threadMatches = () => true; export const useBoardQuery = () => ''`],
    [/\/board\/prefs\.tsx$/, 'const filters = { words: [] }; export const useFilters = () => ({ filters, ready: true })']
  ],
  '/',
  /\/(?:app\/board\/(?:stage|board-drop)|shared-components\/FileDrop)\.tsx$/
)

const { queryClient } = await import('../src/infra/query-client.ts')
const { BoardStage } = await import('../src/app/board/stage.tsx')
const play = stage as typeof stage & { checked: (refusal: string | null) => void }

type Props = { className?: string; onDrop?: (e: object) => void }
const made: Record<string, unknown>[] = []
const create = document.createElement.bind(document) as unknown as (name: string) => Record<string, unknown>
Object.assign(document, {
  createElement: (name: string) => {
    const node = create(name)
    made.push(node)
    return node
  }
})
const drop = async () => {
  const all = made.map((node) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined)
  const take = all.findLast((props) => props?.className === 'contents')?.onDrop
  assert.ok(take)
  const files = [new File(['x'], 'late.txt')]
  flushSync(() => take({ defaultPrevented: false, preventDefault: () => undefined, dataTransfer: { types: ['Files'], files } }))
  await settle()
}
const checked = async (refusal: string | null) => {
  play.checked(refusal)
  await settle()
  await pass(100)
}
const shown = () => [...stage.shown].sort()

const board = { slug: 'tech', title: 'tech', hue: 1, slots: 300, threads: 0, posts: 0, images: 0, archived: 0 }
const art = { ...board, slug: 'art', title: 'art' }
stage.answer = (path) => {
  if (path === '/api/boards') return says(200, { boards: [board, art], totals: {}, at: 1 })
  if (path === '/api/boards/art/threads') return says(200, { board: art, threads: [], next: null })
  if (path === '/api/boards/tech/threads/t') return says(200, { board, thread: { subject: 't', archived: false, closed: false, posts: [], hasMoreAfter: false } })
  return says(200, { board, threads: [], next: null })
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })

beforeEach(async () => {
  made.length = 0
  await openPage('/board/tech', { '/board/:board': BoardStage, '/board/:board/:slug': BoardStage })
  await pass(300)
  assert.deepEqual(shown(), ['list tech'])
})
afterEach(async () => {
  leave()
  await pass(1_000)
  queryClient.clear()
})

test('a dropped file opens the box once it is checked, on the board it was dropped on', async () => {
  await drop()
  assert.deepEqual(shown(), ['list tech'])
  await checked(null)
  assert.deepEqual(shown(), ['box tech late.txt', 'list tech'])
})

for (const [what, to, there] of [
  ['another board', '/board/art', ['list art']],
  ['a thread', '/board/tech/t', ['list tech', 'thread']],
  ['the archive', '/board/tech/archive', ['list tech']]
] as const)
  for (const refusal of [null, 'file too big. 25 mb at most'])
    test(`a dropped file ${refusal ? 'refused' : 'checked'} after you went to ${what} is forgotten`, async () => {
      await drop()
      go(to)
      await pass(300)
      assert.deepEqual(shown(), there)
      await checked(refusal)
      assert.deepEqual(shown(), there)
    })

test('a file dropped after a turn to another board opens the box there', async () => {
  await drop()
  const old = play.checked
  go('/board/art')
  await pass(300)
  await drop()
  old(null)
  await pass(100)
  assert.deepEqual(shown(), ['list art'])
  await checked(null)
  assert.deepEqual(shown(), ['box art late.txt', 'list art'])
})

test('a refused file says so on the page it was dropped on', async () => {
  await drop()
  await checked('file too big. 25 mb at most')
  assert.deepEqual(shown(), ['list tech', 'refused: file too big. 25 mb at most'])
})
