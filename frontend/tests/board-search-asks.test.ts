import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { event, go, leave, link, openPage, pass, says, setStage, stage } from './fake-page.ts'

const hide = (...words: string[]) => Object.assign(globalThis, { hidden: { words } })

await setStage(
  [
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ children }) => children'],
    [/\/board-drop\.tsx$/, 'export const useBoardDrop = () => ({ over: false, handlers: {}, refusal: null })'],
    [/\/ThreadSidebar\.tsx$/, `export const ThreadSidebar = ({ list }) => shows('list ' + list.cards.map((card) => card.slug).join(' '))`],
    [/\/board\/prefs\.tsx$/, 'export const useFilters = () => ({ filters: globalThis.hidden, ready: true })']
  ],
  '/',
  /\/app\/board\/(stage|BoardPage)\.tsx$/
)

let room = 24
let held = 5
const list = () => stage.shown.find((one) => one.startsWith('list '))
const count = () => (list()?.split(' ').filter(Boolean).length ?? 1) - 1
const { createElement } = document
document.createElement = ((name: string) => Object.defineProperties(Object.assign(createElement(name), { clientHeight: 0, offsetHeight: 0, offsetTop: 0 }), { scrollHeight: { get: () => (count() < room ? 0 : 10_000) } })) as typeof createElement

const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { archivePlace, setBoardQuery } = await import('../src/app/board/board-search.ts')
const { BoardStage } = await import('../src/app/board/stage.tsx')

const NOW = 1_800_000_000_000
const PAGE = 20
const board = { slug: 'tech', title: 'tech', hue: 1, slots: 300, threads: 2, posts: 2, images: 0, archived: 2 }
const none = { items: [], more: false }
const words = (long: number) => 'words about the winter and more '.repeat(300).slice(0, long)
const card = (no: number, text: string) => ({
  slug: `t${no}`, board: 'tech', subject: `number ${no}`, opNum: no, createdAt: no, bumpedAt: no, replies: 0, images: 0, views: 0, sticky: false, sunk: false, excerpt: [...text].slice(0, 140).join(''), opText: text, thumb: null, last: []
})
const hit = (no: number, line: string) => ({ board: 'tech', hue: 1, slug: `t${no}`, subject: `number ${no}`, archived: false, at: no, line, excerpt: 'words', text: 'words', no })

let live: ReturnType<typeof card>[] = []
let old: ReturnType<typeof card>[] = []
let lines: (no: number) => string = () => 'the winter'

stage.answer = (path, search) => {
  if (path === '/api/boards') return says(200, { boards: [board], totals: {}, at: 1 })
  if (path === '/api/boards/tech/threads') return says(200, { board, threads: live, next: null })
  if (path === '/api/boards/tech/archive') {
    const from = Number([...search.values()].find((one) => one.startsWith('from'))?.slice(4) ?? 0)
    return says(200, { board, threads: old.slice(from, from + held), next: from + held < old.length ? `from${from + held}` : null })
  }
  if (path === '/api/search/all' && search.get('archived')) {
    const asked = search.get('q')!.split(' ')
    const before = Number(search.get('cursor') ?? Infinity)
    typed.push(`${search.get('q')}${before === Infinity ? '' : ' +'}`)
    const left = old.filter((one) => one.opNum < before && asked.every((word) => one.opText.includes(word)))
    const items = left.slice(0, PAGE).map((one) => ({ ...hit(one.opNum, one.opText), archived: true, archivedAt: one.opNum }))
    return says(200, { boards: none, groups: none, people: none, threads: { items, more: left.length > PAGE, next: `${items.at(-1)?.no}` } })
  }
  if (path === '/api/search/all') {
    const before = Number(search.get('before') ?? Infinity)
    const left = live.filter((one) => one.opNum < before).sort((a, b) => b.opNum - a.opNum)
    return says(200, { boards: none, groups: none, people: none, threads: { items: left.slice(0, PAGE).map((one) => hit(one.opNum, lines(one.opNum))), more: left.length > PAGE } })
  }
  return says(200, {})
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW })
const later = setTimeout
Object.assign(globalThis, { setTimeout: (run: () => void, ms = 0) => later(run, ms), requestAnimationFrame: (draw: () => void) => later(draw, 16), cancelAnimationFrame: clearTimeout })
startEvents()

const BOARD = '/board/tech'
const ARCHIVE = '/board/tech/archive'
const typed: string[] = []
const searches = () => stage.asks.filter((ask) => ask.path === '/api/search/all').length
const visit = async (to: string) => {
  go(to)
  await pass(200)
}
async function search(typed: string) {
  stage.asks.length = 0
  setBoardQuery('tech', typed)
  await pass(1_500)
  return searches()
}
async function posted(no: number, text: string) {
  live = [...live, card(no, text)]
  event({ kind: 'frame', frame: { type: 'board_feed', postId: no, board: 'tech', slug: `t${no}`, subject: `number ${no}`, kind: 'thread', text: [...text].slice(0, 280).join(''), images: [], reply: null, at: no, closed: false, sunk: false } })
  await pass(50)
}

beforeEach(async () => {
  hide()
  room = 24
  held = 5
  typed.length = 0
  old = Array.from({ length: 200 }, (_, i) => card(1000 - i, `the ${i % 3 === 0 ? 'winter' : 'summer'}`))
  lines = () => 'the winter'
  live = Array.from({ length: 150 }, (_, i) => card(i + 1, words(200)))
  await openPage('/', { '/board/:board': BoardStage, '/board/:board/archive': BoardStage })
  link(true)
})

afterEach(async () => {
  setBoardQuery('tech', '')
  setBoardQuery(archivePlace('tech'), '')
  leave()
  link(false)
  await pass(1_000)
  queryClient.clear()
})

for (const long of [279, 280, 281, 8000])
  test(`a board whose oldest first post is ${long} characters long asks the server for nothing`, async () => {
    live[0] = card(1, words(long))
    await visit(BOARD)
    assert.equal(await search('the'), 0)
    assert.equal(list()?.split(' ').length, 151, 'all are found in the page')
    assert.equal(await search('game music'), 0)
    assert.equal(list(), 'list ')
  })

test('a new thread that came live asks the server only when it may be cut', async () => {
  await visit(BOARD)
  const bear = '\u{1f43b}'
  for (const [no, text, asks] of [[201, words(279), 0], [202, bear.repeat(279), 0], [203, words(280), 1]] as const) {
    await posted(no, text)
    assert.equal(await search(`words ${no}`), asks, `number ${no}`)
  }
  await posted(204, words(281))
  assert.equal(await search('about the'), 1)
})

test('a cut new thread is found by the server, and by the page alone once the board came whole', async () => {
  await visit(BOARD)
  await posted(201, `${words(300)} needle`)
  lines = () => 'far down a needle'
  live = live.map((one) => (one.opNum === 201 ? one : { ...one, opText: 'x', subject: 'x' }))
  assert.equal(await search('needle'), 1)
  assert.match(list() ?? '', /^list t201/)
  setBoardQuery('tech', '')
  await visit('/')
  await visit(BOARD)
  assert.equal(await search('needle'), 0, 'the mark went with the whole text')
  assert.equal(list(), 'list t201')
})

test('a reply, a pin and a removed reply keep the mark of a cut thread', async () => {
  await visit(BOARD)
  await posted(201, words(300))
  const frame = { board: 'tech', slug: 't201' }
  event({ kind: 'frame', frame: { ...frame, type: 'board_feed', postId: 202, subject: 'number 201', kind: 'reply', text: 'hello', images: [], reply: null, at: 202, closed: false, sunk: false } })
  event({ kind: 'frame', frame: { ...frame, type: 'board_thread_state', archived: false, closed: false, sunk: false, sticky: true } })
  event({ kind: 'frame', frame: { ...frame, type: 'board_post_removed', postId: 202, images: 0, last: [] } })
  await pass(100)
  assert.equal(await search('winter'), 1)
})

test('a copy kept from an earlier visit never stands in for the list of the board', async () => {
  localStorage.setItem('last:threads', `1 ${NOW} ${JSON.stringify({ tech: [{ ...card(900, words(280)), lastPostAt: 900 }] })}`)
  await visit(BOARD)
  await posted(201, words(100))
  assert.equal(await search('the'), 0)
  assert.doesNotMatch(list() ?? '', /t900/)
})

async function type(words: string, gap: number) {
  for (let i = 1; i <= words.length; i++) {
    setBoardQuery(archivePlace('tech'), words.slice(0, i))
    await pass(gap)
  }
}

test('typing on in the archive loads no more pages for the words before', async () => {
  await visit(ARCHIVE)
  await type('the winter', 110)
  await pass(1_000)
  const before = typed.filter((one) => /^the( \+)?$/.test(one))
  assert.ok(before.length <= 2, `${before.length} searches for "the"`)
  assert.ok(typed.length <= 5, typed.join(', '))
  assert.equal(typed.at(-1)?.replace(' +', ''), 'the winter')
})

test('a longer way down the archive still loads more for the words in the box', async () => {
  await visit(ARCHIVE)
  await type('the winter', 110)
  await pass(1_000)
  assert.ok(count() >= 24 && count() < 67, `${count()} fill the window`)
  room = 1000
  setBoardQuery(archivePlace('tech'), 'the')
  await pass(1_500)
  assert.equal(count(), 200, 'every thread')
})

test('words searched before still load more when they are back in the box', async () => {
  await visit(ARCHIVE)
  for (const words of ['summer', 'winter']) {
    setBoardQuery(archivePlace('tech'), words)
    await pass(1_000)
  }
  typed.length = 0
  room = 1000
  setBoardQuery(archivePlace('tech'), 'summer')
  await pass(1_500)
  assert.equal(count(), 133, 'every summer')
  assert.ok(typed.every((one) => one === 'summer +'), typed.join(', '))
})

test('a page with only threads that the archive holds already is followed by the next one', async () => {
  held = 50
  await visit(ARCHIVE)
  room = 1000
  await type('the', 110)
  await pass(1_500)
  assert.equal(count(), 200, typed.join(', '))
})
