import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, leave, link, openPage, pass, says, setStage, stage } from './fake-page.ts'

await setStage([[/ThreadPreviewCard\.tsx$/, `export const ThreadPreviewCard = ({ title }) => shows(title)`]], '/', /(nothing|prefs|boards-feed|feed-tabs)\.tsx$/)

let slides = 0
const make = document.createElement.bind(document)
document.createElement = ((name: string) => {
  const setAttribute = (key: string, value: unknown) => void (key === 'class' && String(value).includes('animate-feed-in') && slides++)
  return Object.assign(make(name), { setAttribute })
}) as typeof document.createElement

const { createElement, useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { accountAtom, meAtom, myIdAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { useArchive, useThreads } = await import('../src/app/board/data.ts')
const { useFilters } = await import('../src/app/board/prefs.tsx')
const { SiteNews } = await import('../src/app/home/boards-feed.tsx')
const { useFeedPosts, useHeldFeed } = await import('../src/app/home/feed-hold.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const FILTERS = '/api/me/board-filters'
const LISTS = ['/api/boards/tech/threads', '/api/boards/tech/archive', '/api/feed']
const board = { slug: 'tech', title: 'tech', hue: 10, slots: 100, threads: 2, posts: 2, images: 0, archived: 0 }
const threads = ['rotten', 'fine'].map((slug, i) => ({ board: 'tech', slug, subject: slug, opNum: i + 1, createdAt: i + 1, bumpedAt: i + 1, replies: 0, images: 0, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null, last: [] }))
const post = (postId: number, subject: string) => ({ postId, board: 'tech', slug: subject, subject, kind: 'thread', text: 'words', images: [], reply: null, at: postId, closed: false, sunk: false })

let away: string[] = []
let late: Record<string, number> = {}
const bodies: Record<string, unknown> = {
  '/api/boards': { boards: [board], totals: { threads: 2, posts: 2, images: 0, archived: 0 }, at: 1 },
  [LISTS[0]!]: { board, threads, next: null },
  [LISTS[1]!]: { board, threads, next: null },
  '/api/feed': { posts: [post(2, 'rotten'), post(1, 'fine')] },
  [FILTERS]: { words: ['rotten'], hiddenBoards: [] }
}
stage.answer = (path) => {
  const answer = away.includes(path) ? down : () => says(200, bodies[path] ?? { posts: [], boards: [] })
  const ms = late[path]
  return ms ? ((() => new Promise((done) => setTimeout(() => done(answer()), ms))) as unknown as () => Response) : answer
}

const looks: string[] = []
const Lists = () => {
  const { filters, ready } = useFilters()
  const sets = [useThreads('tech').cards, useArchive('tech', true).cards, useFeedPosts()]
  useLayoutEffect(() => {
    const look = sets.map((list) => (ready ? list.map(({ subject }) => subject).filter((subject) => !filters.words.includes(subject)) : []).join('+') || '-').join(' ')
    if (look !== looks.at(-1)) looks.push(look)
  })
  return null
}
const Home = () => {
  useHeldFeed()
  return createElement(SiteNews)
}
const ALL = 'rotten+fine rotten+fine rotten+fine'
const CLEAN = 'fine fine fine'
const become = async (name: string | null) => {
  store.set(myIdAtom, name && `id-${name}`)
  store.set(meAtom, name)
  store.set(accountAtom, store.get(accountAtom) + 1)
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } })

beforeEach(async () => {
  away = []
  late = {}
  slides = 0
  await become('ann')
  localStorage.removeItem('boards:filters:seen')
  localStorage.removeItem('last:feed')
  queryClient.clear()
  looks.length = 0
})
afterEach(async () => {
  leave()
  await become(null)
  queryClient.clear()
})

test('new posts wait for the hidden words, then stand there without sliding in', async () => {
  late = { [FILTERS]: 1500 }
  await openPage('/', { '/': Home })
  await pass(1400)
  assert.deepEqual(stage.shown, [])
  await pass(200)
  assert.deepEqual(stage.shown, ['fine'])
  assert.equal(slides, 0)
  event({ kind: 'frame', frame: { ...post(3, 'live'), type: 'board_feed' } })
  await pass(100)
  assert.deepEqual([...stage.shown].sort(), ['fine', 'live'])
  assert.equal(slides, 1)
})

test('new posts show without the hidden words after 3 seconds', async () => {
  late = { [FILTERS]: 9000 }
  await openPage('/', { '/': Home })
  await pass(2800)
  assert.deepEqual(stage.shown, [])
  await pass(400)
  assert.deepEqual([...stage.shown].sort(), ['fine', 'rotten'])
  await pass(7000)
  assert.deepEqual(stage.shown, ['fine'])
  assert.equal(slides, 0)
})

const outage = async (back: Record<string, number>, still: string[] = []) => {
  away = ['/api/boards', FILTERS, ...LISTS]
  await openPage('/', { '/': Lists })
  await pass(12_000)
  assert.deepEqual(looks, ['- - -'])
  away = still
  late = back
  await pass(45_000)
  return looks.slice(1)
}

test('after an outage the threads wait for the hidden words asked for with them', async () => {
  const seen = await outage({ [FILTERS]: 400 })
  assert.equal(seen.at(-1), CLEAN)
  assert.deepEqual(seen.filter((look) => look.includes('rotten')), [])
})

test('after an outage the threads wait no longer than 3 seconds, and not for words that fail', async () => {
  const slow = await outage({ [FILTERS]: 9000 })
  assert.ok(slow.includes(ALL), slow.join(' | '))
  assert.equal(slow.at(-1), CLEAN)
  leave()
  queryClient.clear()
  localStorage.removeItem('boards:filters:seen')
  looks.length = 0
  const failing = await outage({}, [FILTERS])
  assert.equal(failing.at(-1), ALL)
  away = []
  await pass(60_000)
  assert.equal(looks.at(-1), CLEAN)
})

test('threads on the page stand still while the hidden words are asked for again', async () => {
  away = [FILTERS]
  await openPage('/', { '/': Lists })
  await pass(12_000)
  assert.equal(looks.at(-1), ALL)
  const before = looks.length
  late = { [FILTERS]: 2000 }
  await pass(60_000)
  assert.equal(looks.length, before)
  away = []
  await pass(60_000)
  assert.deepEqual(looks.slice(before), [CLEAN])
})
