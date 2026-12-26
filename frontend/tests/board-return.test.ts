import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, go, hold, leave, link, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

const LIST = `const listed = (cards) => 'list ' + cards.map((card) => card.slug + ':' + card.replies).join(' ');`

await setStage(
  [
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => children'],
    [/\/BoardPage\.tsx$/, 'export const BoardColumn = ({ children }) => children'],
    [/\/board-drop\.tsx$/, 'export const useBoardDrop = () => ({ over: false, handlers: {}, refusal: null })'],
    [/\/ThreadSidebar\.tsx$/, `${LIST} export const ThreadSidebar = ({ active }) => shows(listed(active))`],
    [/\/phone-board\.tsx$/, `${LIST} export const PhoneBoard = ({ cards }) => shows(listed(cards))`],
    [/\/board\/skeleton\.tsx$/, `export const BoardSkeleton = () => shows('loading')`],
    [/\/board\/catalog\.tsx$/, `export const threadMatches = () => true; export const useBoardQuery = () => ''`],
    [/\/board\/failure\.tsx$/, `export const failureOf = () => 'failed'; export const BoardError = ({ id }) => shows(id)`],
    [/\/search\/phone-search\.tsx$/, 'export const PhoneBoardUnder = ({ children }) => children'],
    [/\/board\/prefs\.tsx$/, 'const filters = { words: [] }; export const useFilters = () => ({ filters, ready: true })']
  ],
  '/',
  /\/app\/board\/stage\.tsx$/
)

const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { boardKeys, takeOwn } = await import('../src/app/board/data.ts')
const { BoardStage } = await import('../src/app/board/stage.tsx')

interface Row {
  board: string
  slug: string
  ids: number[]
}

let rows: Row[] = []
let broken = false
let base = 0

const board = (slug: string) => ({ slug, title: slug, hue: 1, slots: 300, threads: 2, posts: 2, images: 0, archived: 0 })
const post = (id: number) => ({ id, text: `post ${id}`, at: id, op: false, images: [], audio: null, file: null, reply: null })
const card = ({ board, slug, ids }: Row) => ({
  slug, board, subject: slug, opNum: ids[0], createdAt: ids[0], bumpedAt: ids.at(-1), replies: ids.length - 1, images: 0, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null,
  last: ids.slice(1).slice(-3).map((no) => ({ no, name: null, at: no, text: `post ${no}`, thumb: null }))
})
const cardsOf = (on: string) => rows.filter((row) => row.board === on).map(card).sort((a, b) => b.bumpedAt! - a.bumpedAt!)

stage.answer = (path) => {
  if (path === '/api/boards') return says(200, { boards: ['tech', 'art'].map(board), totals: {}, at: 1 })
  const [, , , on = '', , thread, more] = path.split('/')
  if (!path.startsWith('/api/boards/')) return says(200, {})
  if (broken) return down
  if (more) return says(200, more === 'mine' ? { postIds: [] } : null)
  if (thread) return says(200, { board: board(on), thread: { subject: thread, archived: false, closed: false, posts: [post(base + 1)], hasMoreAfter: false } })
  return says(200, { board: board(on), threads: cardsOf(on), next: null })
}

const asked = () => stage.asks.map((ask) => ask.path).filter((path) => /threads$|^\/api\/(feed|board-threads)/.test(path))
const hear = (frame: object) => event({ kind: 'frame', frame })

function posted(on: string, slug: string, id: number): object {
  const row = rows.find((item) => item.board === on && item.slug === slug)
  if (row) row.ids.push(id)
  else rows.push({ board: on, slug, ids: [id] })
  return { type: 'board_feed', postId: id, board: on, slug, subject: slug, kind: row ? 'reply' : 'thread', text: `post ${id}`, images: [], reply: null, at: id, closed: false, sunk: false }
}

function removed(on: string, slug: string, id: number): object {
  const row = rows.find((item) => item.slug === slug)!
  row.ids = row.ids.filter((item) => item !== id)
  return { type: 'board_post_removed', board: on, slug, postId: id, images: 0, last: card(row).last }
}

async function visit(to: string) {
  stage.asks.length = 0
  go(to)
  await pass(200)
}

const TECH = '/api/boards/tech/threads'

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(false)

beforeEach(async () => {
  base += 1000
  rows = [
    { board: 'tech', slug: 'fan', ids: [base + 1, base + 3] },
    { board: 'art', slug: 'ink', ids: [base + 2] }
  ]
  broken = false
  stage.phone = false
  stage.line = null
  stage.holds = /\/threads$/
  await openPage('/', { '/board/:board': BoardStage, '/board/:board/archive': BoardStage, '/board/:board/:slug': BoardStage })
  await visit('/board/art')
  await visit('/board/tech')
  assert.deepEqual(stage.shown, ['list fan:1'])
  assert.deepEqual(asked(), [TECH], 'the first load is the only ask')
})

afterEach(async () => {
  leave()
  link(false)
  await pass(1_000)
  queryClient.clear()
  stage.asks.length = 0
})

for (const phone of [false, true])
  for (const from of ['/', '/board/tech/fan', '/board/art'])
    test(`with the line down, the board opened from ${from} asks once and shows the new thread, ${phone ? 'phone' : 'desktop'}`, async () => {
      stage.phone = phone
      await visit(from)
      posted('tech', 'late', base + 4)
      const held = hold()
      await visit('/board/tech')
      assert.deepEqual(stage.shown, ['list fan:1'], 'the held list is drawn while it asks')
      await release(held)
      await pass(200)
      assert.deepEqual(stage.shown, ['list late:0 fan:1'])
      await pass(60_000)
      assert.deepEqual(asked(), [TECH])
    })

test('with the line back up, the board shows what the line never told', async () => {
  await visit('/')
  posted('tech', 'late', base + 4)
  link(true)
  await visit('/board/tech')
  assert.deepEqual(stage.shown, ['list late:0 fan:1'])
  assert.deepEqual(asked(), [TECH])
})

test('a failed ask keeps the old list, shows no failure and is not repeated', async () => {
  await visit('/')
  posted('tech', 'late', base + 4)
  broken = true
  await visit('/board/tech')
  await pass(120_000)
  assert.deepEqual(stage.shown, ['list fan:1'])
  assert.deepEqual(asked(), [TECH])
})

test('opening the board again while the ask is on its way does not ask twice', async () => {
  await visit('/')
  posted('tech', 'late', base + 4)
  const held = hold()
  await visit('/board/tech')
  assert.deepEqual(asked(), [TECH])
  await visit('/')
  await visit('/board/tech')
  assert.deepEqual(asked(), [])
  await release(held)
  await pass(200)
  assert.deepEqual(stage.shown, ['list late:0 fan:1'])
  assert.deepEqual(asked(), [])
})

for (const phone of [false, true])
  test(`opening a thread or the archive does not ask for the list, ${phone ? 'phone' : 'desktop'}`, async () => {
    stage.phone = phone
    for (const to of ['/board/tech/fan', '/board/tech/archive', '/', '/board/tech/fan', '/', '/board/tech/archive']) {
      await visit(to)
      assert.deepEqual(asked(), [], to)
    }
  })

test('a board that is not listed is not asked for', async () => {
  queryClient.setQueryData(boardKeys.threads('gone'), [])
  await visit('/board/gone')
  assert.deepEqual(asked(), [])
})

test('a post that lands while the ask is on its way stays, a removed one stays gone', async () => {
  link(true)
  await visit('/')
  posted('tech', 'fan', base + 4)
  const held = hold()
  await visit('/board/tech')
  hear(removed('tech', 'fan', base + 3))
  hear(posted('tech', 'live', base + 5))
  await release(held)
  await pass(200)
  assert.deepEqual(stage.shown, ['list live:0 fan:1'])
})

test('a removed post the answer still has stays gone, also after your own later post', async () => {
  link(true)
  await visit('/board/tech/fan')
  const before = structuredClone(rows)
  hear(removed('tech', 'fan', base + 3))
  await pass(200)
  rows = before
  const held = hold()
  await visit('/board/tech')
  assert.deepEqual(asked(), [TECH])
  assert.deepEqual(stage.shown, ['list fan:0'])
  takeOwn('tech', 'fan', 'fan', post(base + 6))
  takeOwn('tech', 'fan', 'fan', post(base + 3))
  await release(held)
  await pass(200)
  assert.deepEqual(stage.shown, ['list fan:1'])
  assert.deepEqual(queryClient.getQueryData<{ last: { no: number }[] }[]>(boardKeys.threads('tech'))![0]!.last.map((item) => item.no), [base + 6])
})
