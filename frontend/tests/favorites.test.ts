import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, pass, says, see, setStage, settle } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

const { useLayoutEffect } = await import('react')
const { focusManager } = await import('@tanstack/react-query')
const { accountAtom, authDialogAtom, closeAuthDialog, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { clearFavoriteFailure, setFavorite, starredOf, useFavoriteFailure, useFavorites, useSeenFavorite, withWishes } = await import('../src/infra/favorites.ts')
const { placeOf } = await import('../src/infra/my-threads.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

type List = Parameters<typeof withWishes>[0]
type Thread = Parameters<typeof setFavorite>[0]

const thread = (slug: string, board = 'tech'): Thread => ({ board, hue: 10, slug, subject: slug, archived: false, excerpt: null })
const starred = (slug: string, at: number, unread = 0) => ({ ...thread(slug), at, unread })
const wish = (slug: string, on: boolean, at = 99): [string, { thread: Thread; on: boolean; at: number }] => [`tech/${slug}`, { thread: thread(slug), on, at }]

let saved: List = { watches: [], away: [] }
let sent: string[] = []
let refuse: ((ask: string) => Response | null) | null = null
let line: (() => void)[] | null = null
let seenPost: number | undefined
const now = { has: (place: string) => place === '', slugs: '', unread: 0, failure: null as string | null }

const answer = (method: string, path: string): Response => {
  const refused = refuse?.(`${method} ${path}`)
  if (refused) return refused
  if (method === 'GET') return says(200, saved)
  const place = path.replace('/api/me/watches/', '').replace(/\/seen$/, '')
  const rest = saved.watches.filter((one) => placeOf(one) !== place)
  const one = saved.watches.find((each) => placeOf(each) === place)
  if (method === 'DELETE') saved = { ...saved, watches: rest }
  if (method === 'PUT' && !one) saved = { ...saved, watches: [starred(place.split('/')[1]!, 50), ...rest] }
  if (method === 'POST' && one) saved = { ...saved, watches: saved.watches.map((each) => (each === one ? { ...one, unread: 0 } : each)) }
  return new Response(null, { status: 204 })
}
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const { pathname } = new URL(String(input), 'http://local/')
  const method = init?.method ?? 'GET'
  if (!pathname.startsWith('/api/me/watches')) return says(200, {})
  sent.push(`${method} ${pathname.replace('/api/me/watches', '')}`.trim())
  const held = method === 'GET' ? null : line
  if (held) await new Promise<void>((done) => held.push(done))
  return answer(method, pathname)
}) as typeof fetch

const go = async () => {
  const held = line ?? []
  line = null
  for (const next of held) next()
  await settle()
}
const Page = () => {
  const { threads, has, saved: kept } = useFavorites()
  useSeenFavorite('tech/a', kept('tech/a'), seenPost)
  const failure = useFavoriteFailure()
  useLayoutEffect(() => void Object.assign(now, { has, slugs: threads.map(({ slug }) => slug).join(' '), unread: threads.reduce((sum, one) => sum + one.unread, 0), failure }))
  return null
}
const open = async (me: string | null = 'ann') => {
  store.set(meAtom, me)
  await openPage('/', { '/': Page })
}
const writes = () => sent.filter((ask) => !ask.startsWith('GET')).join(', ')

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  saved = { watches: [starred('b', 2), starred('a', 1, 3)], away: ['soc/hidden'] }
  sent = []
  refuse = null
  line = null
  seenPost = undefined
})
afterEach(async () => {
  leave()
  clearFavoriteFailure()
  store.set(meAtom, null)
  store.set(accountAtom, store.get(accountAtom) + 1)
  queryClient.clear()
  closeAuthDialog()
  await settle()
  mock.timers.reset()
})

test('a wish goes over the saved list: a new star first, a second star in its place, none twice', () => {
  const list: List = { watches: [starred('b', 2), starred('a', 1)], away: ['tech/far'] }
  const slugs = (wishes: ReturnType<typeof wish>[]) => withWishes(list, new Map(wishes)).watches.map(({ slug }) => slug).join(' ')
  assert.equal(slugs([wish('c', true)]), 'c b a')
  assert.equal(slugs([wish('a', true)]), 'b a')
  assert.equal(slugs([wish('b', false)]), 'a')
  assert.equal(slugs([wish('far', true)]), 'b a')
  assert.deepEqual(withWishes(list, new Map([wish('far', false)])).away, [])
})

test('the star answers before the api does, and stays after it', async () => {
  await open()
  assert.equal(now.slugs, 'b a')
  assert.ok(now.has('soc/hidden') && !now.has('tech/c'))
  line = []
  setFavorite(thread('c'), true)
  await settle()
  assert.equal(now.slugs, 'c b a')
  assert.equal(writes(), 'PUT /tech/c')
  await go()
  assert.equal(now.slugs, 'c b a')
  assert.equal(now.failure, null)
})

test('a star that is not saved goes back with the words of the api', async () => {
  await open()
  refuse = (ask) => (ask.startsWith('PUT') ? says(409, { error: '100 favorites at most', code: 'watch_limit' }) : null)
  setFavorite(thread('c'), true)
  await settle()
  assert.equal(now.slugs, 'b a')
  assert.equal(now.failure, '100 favorites at most')
  clearFavoriteFailure()
  refuse = (ask) => {
    if (ask.startsWith('DELETE')) throw new TypeError('failed to fetch')
    return null
  }
  setFavorite(thread('b'), false)
  await settle()
  assert.equal(now.slugs, 'b a')
  assert.equal(now.failure, 'could not reach the server')
})

test('fast presses end on the last one, one request at a time', async () => {
  await open()
  line = []
  setFavorite(thread('c'), true)
  await settle()
  setFavorite(thread('c'), false)
  setFavorite(thread('c'), true)
  setFavorite(thread('c'), false)
  await settle()
  assert.equal(writes(), 'PUT /tech/c')
  assert.ok(!now.has('tech/c'))
  await go()
  assert.equal(writes(), 'PUT /tech/c, DELETE /tech/c')
  assert.ok(!now.has('tech/c'))
  assert.equal(saved.watches.length, 2)
})

test('an answer that was on its way does not take a new star back', async () => {
  await open()
  const before = saved
  let late: (() => void) | null = null
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') !== 'GET' || late) return real(input, init)
    await new Promise<void>((done) => (late = done))
    return says(200, before)
  }) as typeof fetch
  void queryClient.refetchQueries({ queryKey: ['favorites'] })
  await settle()
  setFavorite(thread('c'), true)
  await settle()
  ;(late as (() => void) | null)?.()
  globalThis.fetch = real
  await settle()
  assert.equal(now.slugs, 'c b a')
})

test('a visitor is asked to sign in, and the thread is starred after it', async () => {
  await open(null)
  setFavorite(thread('c'), true)
  assert.equal(store.get(authDialogAtom), 'login')
  assert.equal(writes(), '')
  store.set(meAtom, 'ann')
  closeAuthDialog()
  await settle()
  assert.equal(writes(), 'PUT /tech/c')
  assert.equal(now.slugs, 'c b a')
})

test('closing the sign in window forgets the star', async () => {
  await open(null)
  setFavorite(thread('c'), true)
  closeAuthDialog()
  store.set(meAtom, 'ann')
  await settle()
  assert.equal(writes(), '')
  assert.ok(!now.has('tech/c'))
})

test('another account gets nothing of the last one', async () => {
  await open()
  line = []
  setFavorite(thread('c'), true)
  await settle()
  saved = { watches: [], away: [] }
  store.set(meAtom, 'bob')
  store.set(accountAtom, store.get(accountAtom) + 1)
  refuse = (ask) => (ask.startsWith('PUT') ? says(409, { error: 'full' }) : null)
  await go()
  assert.equal(now.slugs, '')
  assert.ok(!now.has('tech/c'))
  assert.equal(now.failure, null)
})

test('coming back to a tab asks again', async () => {
  await open()
  saved = { watches: [starred('new', 9), ...saved.watches], away: [] }
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  focusManager.setFocused(undefined)
  await pass(100)
  assert.equal(now.slugs, 'new b a')
})

test('an open favorite is told as seen once, and again only for a newer post', async () => {
  seenPost = 7
  await open()
  await pass(100)
  assert.equal(writes(), 'POST /tech/a/seen')
  assert.equal(now.unread, 0)
  await see('hidden')
  seenPost = 9
  setFavorite(thread('c'), true)
  await pass(5000)
  assert.equal(writes(), 'POST /tech/a/seen, PUT /tech/c')
  await see('visible')
  await pass(5000)
  assert.equal(writes(), 'POST /tech/a/seen, PUT /tech/c, POST /tech/a/seen')
})

test('a thread that is no favorite is told to nobody', async () => {
  saved = { watches: [starred('b', 2)], away: [] }
  seenPost = 7
  await open()
  await pass(100)
  assert.equal(writes(), '')
})

test('a star keeps what a tile shows of the thread', () => {
  const place = { board: 'tech', hue: 10, slug: 'x', subject: 'x', archived: false }
  assert.deepEqual(starredOf({ ...place, first: { text: 'words '.repeat(100), thumb: '/api/chat-images/1', video: true, no: 5 } }), { ...place, excerpt: null, text: 'words '.repeat(50), thumb: '/api/chat-images/1', video: true, no: 5 })
  assert.deepEqual(starredOf({ ...place, first: null }), { ...place, excerpt: null, text: '', thumb: null, video: false, no: null })
})
