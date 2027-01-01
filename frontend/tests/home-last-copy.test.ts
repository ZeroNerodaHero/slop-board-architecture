import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

await import('./alias.ts')

const texts = new Map<string, string>()
const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const localStorage = { getItem: (key: string) => texts.get(key) ?? null, setItem: (key: string, text: string) => void texts.set(key, text), removeItem: (key: string) => void texts.delete(key) }
Object.assign(globalThis, { localStorage, window: globalThis, document: page, location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const NOW = Date.now()
const POSTS = 60
const LONG = 'a long first post '.repeat(400)
const card = (board: string, i: number) => ({
  slug: `t${i}`, board, subject: `thread ${i}`, opNum: 100 + i, createdAt: NOW - i * 1000, bumpedAt: NOW - i, lastPostAt: NOW - i, replies: 200 - i, images: 1, views: 5, sticky: false, sunk: false, excerpt: 'words', opText: LONG, opName: null, thumb: `/img/${i}`, video: false,
  last: [{ no: 100 + i, name: null, at: NOW - i, text: 'last words', thumb: null }], archived: false
})
const post = (id: number) => ({ postId: id, board: 'tech', slug: 't0', subject: 'thread 0', kind: 'reply', text: `post ${id}`, images: [1, 2].map((n) => ({ id: `${id}-${n}`, src: `/img/${id}-${n}`, aspect: 1 })), audio: null, file: null, reply: null, at: id, closed: false, sunk: false, author: { name: 'ann' } })
const board = (slug: string) => ({ slug, title: slug, hue: 10, slots: 300, threads: 9, posts: 20, images: 3, archived: 0, category: 'other' })
const lists = { tech: Array.from({ length: 70 }, (_, i) => card('tech', i)), art: Array.from({ length: 70 }, (_, i) => card('art', i)) }
const copyText = (data: unknown) => `1 ${NOW - 1000} ${JSON.stringify(data)}`

texts.set('last:boards', copyText({ boards: [board('tech'), board('art')], totals: {}, at: 1 }))
texts.set('last:threads', copyText({ tech: [card('tech', 1), card('tech', 2)], art: [] }))
texts.set('last:feed', copyText({ posts: [post(9), post(8)] }))

const { queryClient } = await import('../src/infra/query-client.ts')
const { boardKeys, removedFrame, takeOwn } = await import('../src/app/board/data.ts')
const { boardsCopy, feedCopy, pickCards, threadsCopy } = await import('../src/app/board/last-lists.ts')
const { groupsCopy } = await import('../src/infra/last-groups.ts')
const { newsCopy } = await import('../src/app/home/last-news.ts')
const { hasPasswordAtom, forgetMe, loadMe, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
await import('../src/infra/atoms/home-atoms.ts')
const { exploreViewer, leftServer } = await import('../src/infra/atoms/groups-atoms.ts')
const { lastWho, tellWho } = await import('../src/infra/last-who.ts')
const { store } = await import('../src/infra/store.ts')
await import('../src/infra/favorites.ts')

const slugs = (cards: { slug: string }[] | undefined) => cards?.map(({ slug }) => slug)
const kept = (name: string) => JSON.parse(texts.get(`last:${name}`)!.replace(/^\d+ \d+ /, ''))
const hide = () => {
  page.visibilityState = 'hidden'
  page.dispatchEvent(new Event('visibilitychange'))
  page.visibilityState = 'visible'
}

test('what the live line says about the copy is written into it, and a removed post never comes back', () => {
  removedFrame({ type: 'board_post_removed', board: 'tech', slug: 't1', postId: 555 } as Parameters<typeof removedFrame>[0])
  removedFrame({ type: 'board_post_removed', board: 'tech', slug: 't0', postId: 9 } as Parameters<typeof removedFrame>[0])
  assert.deepEqual(threadsCopy.read()?.tech?.map((one) => one.replies), [198, 198])
  assert.deepEqual(feedCopy.read()?.posts.map((one) => one.postId), [8])
  takeOwn('tech', 't2', 'thread 2', { ...post(300), id: 300, op: false } as unknown as Parameters<typeof takeOwn>[3])
  assert.equal(feedCopy.read()?.posts[0]?.postId, 300)
  hide()
  assert.deepEqual(kept('threads').tech.map((one: { slug: string; replies: number }) => `${one.slug} ${one.replies}`), ['t1 198', 't2 199'])
  assert.deepEqual(kept('feed').posts.map((one: { postId: number }) => one.postId), [300, 8])
  assert.equal(queryClient.getQueryData(boardKeys.feed), undefined)
})

test('the copy keeps what the first screen needs and no more', () => {
  queryClient.setQueryData(boardKeys.boards, { boards: [board('tech'), board('art'), board('unread')], totals: {}, at: 1 })
  for (const [name, cards] of Object.entries(lists)) queryClient.setQueryData(boardKeys.threads(name), cards)
  queryClient.setQueryData(boardKeys.feed, { posts: Array.from({ length: POSTS }, (_, i) => post(900 - i)) })
  queryClient.setQueryData(['site-news'], { posts: Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, slug: `n${i}`, title: 'news', body: LONG, publishedAt: NOW })) })
  const group = (i: number) => ({ name: `g${i}`, slug: `g${i}`, title: 'group', tag: 1, badge: 'club', color: '#fff', text_color: null, about: 'about', icon: null, banner: 3, public: i !== 2, members: 3, mine: i === 1, score: 1, owner: i === 1 })
  queryClient.setQueryData(['trending'], { updated_at: 1, groups: Array.from({ length: 90 }, (_, i) => group(i)) })
  hide()
  const threads = Object.values(kept('threads')).flat() as { opText: string; last?: unknown }[]
  assert.ok(threads.length >= 24 && threads.length <= 72, `${threads.length} threads`)
  assert.ok(threads.every((one) => one.last === undefined && one.opText.length <= 1600))
  assert.deepEqual(Object.keys(kept('threads')), ['tech', 'art'])
  assert.equal(kept('feed').posts.length, 40)
  assert.ok(kept('feed').posts.every((one: { images: unknown[]; author?: unknown }) => one.images.length === 1 && one.author === undefined))
  assert.equal(kept('news').posts.length, 8)
  assert.ok(kept('groups').groups.length <= 40)
  assert.ok(kept('groups').groups.every((one: { name: string; mine: boolean; owner?: boolean }) => !one.mine && one.owner === undefined && one.name !== 'g2'))
  const size = [...texts].filter(([key]) => key.startsWith('last:')).reduce((sum, [, text]) => sum + text.length, 0)
  assert.ok(size < 200_000, `${size} letters`)
  for (const copy of [boardsCopy, threadsCopy, feedCopy, newsCopy, groupsCopy]) assert.ok(copy.read() !== null)
})

test('the copy of the news keeps its pictures, fewer when there are many, and never costs the words', () => {
  const picture = (i: number) => ({ id: `0193c5a2-7c1e-7d10-9f2e-00000000000${i}`, src: `/api/chat-images/0193c5a2-7c1e-7d10-9f2e-00000000000${i}`, width: 1600, height: 900 })
  const news = (count: number, body: string) => Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, slug: `n${i}`, title: 'news', body, publishedAt: NOW, ...(i % 2 ? { images: Array.from({ length: count }, (_, at) => picture(at)) } : {}) }))
  const pictures = () => kept('news').posts.map((one: { images?: unknown[] }) => one.images?.length)
  queryClient.setQueryData(['site-news'], { posts: news(3, 'short') })
  hide()
  assert.deepEqual(pictures(), [undefined, 3, undefined, 3, undefined, 3, undefined, 3])
  queryClient.setQueryData(['site-news'], { posts: news(10, LONG) })
  hide()
  const [none, some] = pictures()
  assert.ok(none === undefined && some > 0 && some < 10, `${some} pictures`)
  assert.equal(kept('news').posts.length, 8)
  assert.ok(kept('news').posts.every((one: { body: string }) => one.body.length === 300))
})

test('every board keeps its newest thread, its last spoken one and pictures, also a quiet board', () => {
  const quiet = [card('quiet', 5), card('quiet', 1)].map((one) => ({ ...one, replies: 0 }))
  const picked = pickCards({ tech: lists.tech, quiet } as unknown as Parameters<typeof pickCards>[0], 20)
  assert.deepEqual(slugs(picked.quiet), ['t5', 't1'])
  assert.equal(Object.values(picked).flat().length, 20)
})

const answer = (id: string | null, name: string | null) => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ id, name, renamed_at: null, has_password: true, held: [] }))) as typeof fetch
}

beforeEach(() => store.set(hasPasswordAtom, true))
afterEach(() => forgetMe())
after(() => queryClient.clear())

test('who was here is kept for the same log in only, and leaves with the account', async () => {
  tellLogin('in')
  store.set(meAtom, undefined)
  answer('id-1', 'ann')
  await loadMe()
  tellWho({ avatar: 7, joined: ['g1'] })
  hide()
  assert.deepEqual({ ...kept('who'), login: '' }, { login: '', id: 'id-1', name: 'ann', avatar: 7, joined: ['g1'] })
  tellLogin('out')
  assert.equal(lastWho(), undefined)
  forgetMe()
  assert.equal(texts.has('last:who'), false)
  hide()
  assert.equal(texts.has('last:who'), false)
  answer(null, null)
  store.set(meAtom, undefined)
  await loadMe()
  hide()
  assert.deepEqual({ ...kept('who'), login: '' }, { login: '', id: null, name: null, avatar: null, joined: [] })
})

test('favorites are kept with the account, the long tail only by place, and leave with it', async () => {
  tellLogin('in')
  store.set(meAtom, undefined)
  answer('id-1', 'ann')
  await loadMe()
  const star = (i: number) => ({ board: 'tech', hue: 1, slug: `s${i}`, subject: 'kept', archived: false, excerpt: null, text: LONG.slice(0, 300), at: NOW - i, unread: i })
  queryClient.setQueryData(['favorites', 'bob'], { watches: [star(99)], away: [] })
  queryClient.setQueryData(['favorites', 'ann'], { watches: Array.from({ length: 40 }, (_, i) => star(i)), away: ['art/x'] })
  hide()
  const { stars } = kept('who')
  assert.deepEqual([stars.watches.length, stars.watches[0].slug, stars.watches[0].unread], [24, 's0', 0])
  assert.deepEqual([stars.away.length, stars.away[0], stars.away.at(-1)], [17, 'tech/s24', 'art/x'])
  tellLogin('out')
  forgetMe()
  hide()
  assert.equal(texts.has('last:who'), false)
})

test('your groups are kept with the account, slim and private ones too, and leave with it', async () => {
  tellLogin('in')
  store.set(meAtom, undefined)
  answer('id-1', 'ann')
  await loadMe()
  const own = (i: number) => ({ name: `g${i}`, slug: `g${i}`, title: 'group', tag: 1, badge: 'club', color: '#fff', text_color: null, about: 'about', icon: null, banner: 3, public: i !== 1, members: 3, mine: true, owner: i === 0, favorite: i === 2, channels: [{ name: 'general' }], muted: ['general'] })
  queryClient.setQueryData(['explore'], { yours: Array.from({ length: 60 }, (_, i) => own(i)), discover: [], groups_per_owner: 2, whose: exploreViewer() })
  hide()
  const mine = kept('who').own
  assert.deepEqual([mine.yours.length, mine.cap, mine.yours[0].owner, mine.yours[1].public, mine.yours[2].favorite], [40, 2, true, false, true])
  assert.ok(mine.yours.every((one: Record<string, unknown>) => one.channels === undefined && one.muted === undefined && one.mine === true))
  leftServer('g1')
  assert.equal(lastWho()?.own?.yours.some((one) => one.name === 'g1') ?? false, false)
  hide()
  assert.deepEqual(kept('who').own.yours.slice(0, 2).map((one: { name: string }) => one.name), ['g0', 'g2'])
  queryClient.removeQueries({ queryKey: ['explore'] })
  tellLogin('out')
  forgetMe()
  hide()
  assert.equal(texts.has('last:who'), false)
  assert.equal(lastWho(), undefined)
})

test('a question that failed never turns the kept account into a guest', async () => {
  tellLogin('in')
  store.set(meAtom, undefined)
  const before = texts.get('last:who')
  globalThis.fetch = (async () => new Response('{"error":"down"}', { status: 503 })) as typeof fetch
  await loadMe()
  assert.equal(store.get(meAtom), null)
  hide()
  assert.equal(texts.get('last:who'), before)
})
