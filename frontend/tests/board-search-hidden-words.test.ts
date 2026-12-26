import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { event, go, leave, link, openPage, pass, says, setStage, stage } from './fake-page.ts'

const hide = (...words: string[]) => Object.assign(globalThis, { hidden: { words } })

await setStage(
  [
    [/\/PageFrame\.tsx$/, `import { createElement, Fragment } from 'react'; export const PageFrame = ({ aside, children }) => createElement(Fragment, null, aside, children)`],
    [/\/BoardPage\.tsx$/, 'export const BoardColumn = ({ children }) => children'],
    [/\/board-drop\.tsx$/, 'export const useBoardDrop = () => ({ over: false, handlers: {}, refusal: null })'],
    [/\/view-menu\.tsx$/, `export const ViewMenu = ({ shown }) => shows('count ' + shown)`],
    [/\/ThreadSidebar\.tsx$/, `export const ThreadSidebar = ({ list }) => shows('list ' + list.cards.map((card) => card.slug).join(' '))`],
    [/\/board\/prefs\.tsx$/, 'export const useFilters = () => ({ filters: globalThis.hidden, ready: true })']
  ],
  '/',
  /\/app\/board\/stage\.tsx$/
)

const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { archivePlace, setBoardQuery } = await import('../src/app/board/board-search.ts')
const { setView } = await import('../src/app/board/view-prefs.ts')
const { BoardStage } = await import('../src/app/board/stage.tsx')

const START = 'some plain words '.repeat(25)
const board = { slug: 'tech', title: 'tech', hue: 1, slots: 300, threads: 2, posts: 2, images: 0, archived: 2 }
const none = { items: [], more: false }
const card = (slug: string, no: number, text: string, more: object = {}) => ({
  slug, board: 'tech', subject: slug, opNum: no, createdAt: no, bumpedAt: no, replies: 0, images: 0, views: 0, sticky: false, sunk: false, excerpt: text.slice(0, 140), opText: text, thumb: null, ...more
})
const hit = (slug: string, no: number, line: string | null, more: object = {}) => ({ board: 'tech', hue: 1, slug, subject: slug, archived: true, archivedAt: no, at: no, line, excerpt: null, text: START.slice(0, 300), no, ...more })

let live: object[] = []
let old: object[] = []
let next: string | null = null
let hits: object[] = []

stage.answer = (path) => {
  if (path === '/api/boards') return says(200, { boards: [board], totals: {}, at: 1 })
  if (path === '/api/boards/tech/threads') return says(200, { board, threads: live, next: null })
  if (path === '/api/boards/tech/archive') return says(200, { board, threads: old, next })
  if (path === '/api/search/all') return says(200, { boards: none, groups: none, people: none, threads: { items: hits, more: false } })
  if (path.startsWith('/api/boards/tech/threads/')) return says(200, { board, thread: { subject: 'bad', archived: false, closed: false, posts: [{ id: 1, text: 'post', at: 1, op: true, images: [], audio: null, file: null, reply: null }], hasMoreAfter: false } })
  return says(200, {})
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()

const BOARD = '/board/tech'
const ARCHIVE = '/board/tech/archive'

async function search(to: string, words: string) {
  go(to)
  await pass(200)
  setBoardQuery(to === ARCHIVE ? archivePlace('tech') : 'tech', words)
  await pass(1_000)
  return [...stage.shown].sort()
}

async function comeLive(...cards: ReturnType<typeof card>[]) {
  live = []
  go(BOARD)
  await pass(200)
  for (const { slug, opNum, opText } of cards) event({ kind: 'frame', frame: { type: 'board_feed', postId: opNum, board: 'tech', slug, subject: slug, kind: 'thread', text: opText, images: [], reply: null, at: opNum, closed: false, sunk: false } })
  await pass(50)
}

beforeEach(async () => {
  stage.asks.length = 0
  hide('rotten')
  live = [card('good', 3, `${START}and then a fresh apple at the end`), card('bad', 2, `${START}and then a rotten apple at the end`)]
  old = []
  next = null
  hits = []
  setView('catalog')
  await openPage('/', { '/board/:board': BoardStage, '/board/:board/archive': BoardStage, '/board/:board/:slug': BoardStage })
  link(true)
})

afterEach(async () => {
  leave()
  link(false)
  await pass(1_000)
  queryClient.clear()
})

for (const view of ['catalog', 'list'] as const)
  test(`a thread whose found line has a hidden word is not in the board's search, ${view}`, async () => {
    setView(view)
    assert.deepEqual(await search(BOARD, ''), ['count 2', 'list good bad'], 'the board itself has both')
    assert.deepEqual(await search(BOARD, 'apple'), ['count 1', 'list good'])
    hide()
    assert.deepEqual(await search(BOARD, 'apple'), ['count 2', 'list good bad'], 'nothing is hidden without hidden words')
  })

test('nothing is left when the only thread found is a hidden one', async () => {
  live = live.slice(1)
  assert.deepEqual(await search(BOARD, 'apple'), ['count 0', 'list '])
})

test('a hidden word far from the found line does not count', async () => {
  live = [card('good', 1, `${START}an apple ${START}and something rotten`)]
  assert.deepEqual(await search(BOARD, 'apple'), ['count 1', 'list good'])
})

test('the open thread stays in the list beside it', async () => {
  assert.deepEqual(await search('/board/tech/bad', 'apple'), ['list good bad'])
})

test('a cut first post that the server finds by a line with a hidden word is left out', async () => {
  const cut = 'x '.repeat(140)
  await comeLive(card('good', 3, cut), card('bad', 2, cut))
  hits = [hit('good', 3, '…a fresh apple', { archived: false, excerpt: cut.slice(0, 140) }), hit('bad', 2, '…a rotten apple', { archived: false, excerpt: cut.slice(0, 140) })]
  assert.deepEqual(await search(BOARD, 'apple'), ['count 1', 'list good'])
})

test('a cut first post is judged by the line that is drawn too, not only by the one of the server', async () => {
  const cut = `${START.slice(0, 200)}a rotten apple ${START}`.slice(0, 280)
  await comeLive(card('bad', 2, cut))
  hits = [hit('bad', 2, '…the plain truth', { archived: false, excerpt: cut.slice(0, 140) })]
  assert.deepEqual(await search(BOARD, 'apple truth'), ['count 0', 'list '])
  hide()
  assert.deepEqual(await search(BOARD, 'apple truth'), ['count 1', 'list bad'])
})

test('a whole first post of 280 characters is judged by the page alone', async () => {
  const whole = `${START.slice(0, 200)}a rotten apple ${START}`.slice(0, 280)
  live = [card('good', 3, whole.replace('rotten', 'fresher')), card('bad', 2, whole)]
  assert.deepEqual(await search(BOARD, 'apple'), ['count 1', 'list good'])
  assert.ok(!stage.asks.some((ask) => ask.path === '/api/search/all'), 'the server is not asked')
})

test('a thread is judged by the line around the word that its start does not show', async () => {
  const text = `plum ${START}a rotten apple`
  live = [card('bad', 2, text)]
  hits = [hit('bad', 2, 'plum some plain words', { archived: false, excerpt: text.slice(0, 140) })]
  assert.deepEqual(await search(BOARD, 'plum apple'), ['count 0', 'list '])
})

test('the archive leaves out a loaded thread and one of the server by their found lines', async () => {
  old = live
  next = 'more'
  hits = [hit('older', 1, '…and then a fresh apple'), hit('worse', 0, '…and then a rotten apple')]
  assert.deepEqual(await search(ARCHIVE, 'apple'), ['count 2', 'list good older'])
  hide()
  assert.deepEqual(await search(ARCHIVE, 'apple'), ['count 4', 'list good bad older worse'])
})
