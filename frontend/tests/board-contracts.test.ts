import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')
await import('./fetch-xhr.ts')

const { acceptAsk, ask, cancelAsk, declineAsk, getAsks, incomingAsks, leftWords, outgoingAsks } = await import('../src/contracts/ask.ts')
const { allows, getFilters, hideWord, NO_FILTERS, readLocalFilters, showWord, subscribeLocalFilters, wordOk, writeLocalFilters } = await import('../src/contracts/board-filters.ts')
const { uploadAudio, uploadFile, uploadImage } = await import('../src/contracts/board-uploads.ts')
const { getBoards } = await import('../src/contracts/get-boards.ts')
const { getFeed } = await import('../src/contracts/get-feed.ts')
const { getSiteNews } = await import('../src/contracts/get-site-news.ts')
const { getMine, getThread } = await import('../src/contracts/get-thread.ts')
const { getArchive, getThreads } = await import('../src/contracts/get-threads.ts')
const { openThread } = await import('../src/contracts/open-thread.ts')
const { postReply } = await import('../src/contracts/post-reply.ts')
const { ApiError } = await import('../src/infra/api.ts')
const { BOARD_ACCEPT, boardKind, refusalOf } = await import('../src/app/board/files.ts')
const { classifiedThreads } = await import('../src/app/home/bulletin-service.ts')

interface Call {
  method: string
  url: string
  headers: Record<string, string>
  body: unknown
}

const calls: Call[] = []
let status = 200
let answer: unknown = null

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const raw = init.body
  calls.push({
    method: init.method ?? 'GET',
    url: String(input),
    headers: { ...(init.headers as Record<string, string>) },
    body: typeof raw === 'string' ? JSON.parse(raw) : raw
  })
  return new Response(answer === null ? null : JSON.stringify(answer), { status })
}) as typeof fetch

function serve(json: unknown, code = 200) {
  answer = json
  status = code
  calls.length = 0
}

function only(): Call {
  assert.equal(calls.length, 1)
  return calls[0]!
}

const BOARD = { slug: 'tech', title: 'tech', hue: 142, slots: 150, threads: 3, posts: 40, images: 9, archived: 2 }
const POST = {
  id: 24011,
  anon: 'a1b2c3d4',
  text: 'hi',
  at: 1_700_000_000_000,
  op: true,
  images: [{ id: 'img-1', src: '/api/chat-images/img-1', aspect: 1.778 }],
  audio: null,
  file: { id: 'f-1', kind: 'pdf', mime: 'application/pdf', name: 'notes.pdf', size: 1140, src: '/api/board-files/f-1', pages: 2 },
  replyTo: null,
  reply: null
}

test('boards: GET /api/boards with totals', async () => {
  serve({ boards: [BOARD], totals: { threads: 3, posts: 40, images: 9, archived: 2 } })
  const got = await getBoards()
  assert.deepEqual(only(), { method: 'GET', url: '/api/boards', headers: {}, body: undefined })
  assert.equal(got.boards[0]!.hue, 142)
  assert.equal(got.boards[0]!.slots, 150)
  assert.deepEqual(got.totals, { threads: 3, posts: 40, images: 9, archived: 2 })
})

test('catalogue and archive page by cursor', async () => {
  const card = { slug: 'linux-fan-k3x9q2', board: 'tech', subject: 'linux fan', opNum: 2401, createdAt: 1, bumpedAt: 1, replies: 4, images: 2, views: 9, archived: false, closed: false, sunk: false, sticky: true, excerpt: 'x', thumb: '/api/chat-images/t' }
  serve({ board: BOARD, threads: [card], next: 'abc' })
  const page = await getThreads('tech', null)
  assert.equal(only().url, '/api/boards/tech/threads')
  assert.equal(page.next, 'abc')
  assert.equal(page.board.slug, 'tech')
  assert.equal(page.threads[0]!.thumb, '/api/chat-images/t')
  assert.equal(page.threads[0]!.opNum, 2401)
  assert.equal(page.threads[0]!.views, 9)
  serve({ board: BOARD, threads: [], next: null })
  await getThreads('tech', 'a/b=')
  assert.equal(only().url, '/api/boards/tech/threads?cursor=a%2Fb%3D')
  await getArchive('tech', 'zz')
  assert.equal(calls[1]!.url, '/api/boards/tech/archive?cursor=zz')
  assert.equal(calls[1]!.method, 'GET')
})

test('thread page pages forward from the op by post id, and asks which posts are mine', async () => {
  const thread = { id: 'u', slug: 'linux-fan-k3x9q2', subject: 'linux fan', bumpedAt: 2, createdAt: 1, archived: false, closed: false, sunk: false, sticky: false, replies: 0, images: 1, continuesFrom: null, continuedIn: [], op: POST, posts: [POST], hasMoreBefore: true, hasMoreAfter: true }
  serve({ board: BOARD, thread })
  const got = await getThread('tech', 'linux-fan-k3x9q2', 0)
  assert.equal(only().url, '/api/boards/tech/threads/linux-fan-k3x9q2?after=0')
  assert.equal(got.thread.hasMoreAfter, true)
  assert.equal(got.board.archived, 2)
  assert.equal(got.thread.posts[0]!.file!.pages, 2)
  serve({ board: BOARD, thread })
  await getThread('tech', 'linux-fan-k3x9q2', 24011)
  assert.equal(only().url, '/api/boards/tech/threads/linux-fan-k3x9q2?after=24011')
  serve({ postIds: [24011] })
  assert.deepEqual((await getMine('tech', 'linux-fan-k3x9q2')).postIds, [24011])
  assert.equal(only().url, '/api/boards/tech/threads/linux-fan-k3x9q2/mine')
})

test('open thread and reply send the WriteBody', async () => {
  serve({ thread: { slug: 'fan-curve-abc123', subject: 'fan curve', posts: [POST] }, post: POST })
  const made = await openThread('tech', { subject: 'fan curve', text: 'hi', imageIds: ['img-1'], fileId: 'f-1', audioId: undefined, asAccount: false, turnstileToken: 'tok' }, 'key-1')
  const call = only()
  assert.equal(call.method, 'POST')
  assert.equal(call.url, '/api/boards/tech/threads')
  assert.equal(call.headers['idempotency-key'], 'key-1')
  assert.equal(call.headers['content-type'], 'application/json')
  assert.deepEqual(call.body, { subject: 'fan curve', text: 'hi', imageIds: ['img-1'], fileId: 'f-1', asAccount: false, turnstileToken: 'tok' })
  assert.equal(made.thread.slug, 'fan-curve-abc123')

  serve({ post: { ...POST, id: 24012, op: false, replyTo: 24011 }, closed: false, sunk: true })
  const sent = await postReply('tech', 'fan-curve-abc123', { text: '>>24011', imageIds: [], replyTo: 24011, audioId: 'a-1' }, 'key-2')
  assert.equal(only().headers['idempotency-key'], 'key-2')
  assert.equal(only().url, '/api/boards/tech/threads/fan-curve-abc123/posts')
  assert.deepEqual(only().body, { text: '>>24011', imageIds: [], replyTo: 24011, audioId: 'a-1' })
  assert.equal(sent.post.id, 24012)
})

test('uploads send raw bytes with the human token header', async () => {
  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
  serve({ id: 'img-1', aspect: 1.5 })
  assert.equal((await uploadImage('random', png, 'tok')).id, 'img-1')
  assert.equal(only().method, 'POST')
  assert.equal(only().url, '/api/board-images?board=random')
  assert.deepEqual(only().headers, { 'content-type': 'image/png', 'x-turnstile-token': 'tok' })
  assert.equal(only().body, png)

  serve({ id: 'img-2' })
  await uploadImage('a/b', png)
  assert.equal(only().url, '/api/board-images?board=a%2Fb')
  assert.deepEqual(only().headers, { 'content-type': 'image/png' })

  const pdf = new File(['%PDF-1.4'], 'my notes é.pdf', { type: 'application/pdf' })
  serve({ id: 'f-1', kind: 'pdf', mime: 'application/pdf', name: 'my notes é.pdf', size: 8, src: '/api/board-files/f-1', pages: 1 })
  const file = await uploadFile('random', pdf, 'tok2')
  assert.equal(only().url, '/api/board-files?name=my%20notes%20%C3%A9.pdf&board=random')
  assert.equal(only().headers['x-turnstile-token'], 'tok2')
  assert.equal(only().headers['x-late-ok'], '1', 'a file may take minutes to convert')
  assert.equal(only().body, pdf)
  assert.equal(file.id, 'f-1')

  const voice = new Blob([new Uint8Array([1, 2])], { type: 'audio/webm' })
  serve({ id: 'a-1', durationMs: 2000 })
  assert.equal((await uploadAudio(voice, undefined)).id, 'a-1')
  assert.equal(only().url, '/api/board-audio')
  assert.equal(only().headers['x-turnstile-token'], undefined)
})

test('feed and news', async () => {
  serve({ posts: [{ postId: 9, board: 'tech', slug: 's', subject: 'x', kind: 'reply', text: 't', images: [], audio: null, file: null, replyTo: 8, reply: null, at: 1, closed: false, sunk: false }], next: 9 })
  const feed = await getFeed()
  assert.equal(only().url, '/api/feed')
  assert.equal(feed.posts[0]!.postId, 9)

  serve({ posts: [{ id: 'n1', slug: 'boards-open', title: 'boards are open', body: 'b', href: null, publishedAt: 5 }] })
  assert.equal((await getSiteNews()).posts[0]!.publishedAt, 5)
  assert.equal(only().url, '/api/news?limit=8')
})

test('account filters use the api shape', async () => {
  const body = { hiddenBoards: ['random'], words: ['spoiler'], hiddenThreads: [{ board: 'tech', slug: 'x' }] }
  serve(body)
  assert.deepEqual(await getFilters(), body)
  assert.equal(only().url, '/api/me/board-filters')
  serve(null, 204)
  await hideWord('spoiler')
  assert.deepEqual(only(), { method: 'POST', url: '/api/me/board-filters/words', headers: { 'content-type': 'application/json' }, body: { word: 'spoiler' } })
  serve(null, 204)
  await showWord('a b')
  assert.deepEqual(only(), { method: 'DELETE', url: '/api/me/board-filters/words/a%20b', headers: {}, body: undefined })
})

test('logged out filters stay in this browser', () => {
  const kept = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value)
  } as Storage
  assert.deepEqual(readLocalFilters(), NO_FILTERS)
  let told = 0
  const off = subscribeLocalFilters(() => told++)
  writeLocalFilters({ words: ['spoiler'] })
  off()
  assert.equal(told, 1)
  assert.deepEqual(readLocalFilters(), { words: ['spoiler'] })
  assert.equal(allows(readLocalFilters(), 'a big SPOILER here'), false)
  assert.equal(allows(readLocalFilters(), 'fine'), true)
})

test('ask posts a friend request and reads what was asked from the api', async () => {
  serve({ id: 'r-1' })
  assert.deepEqual(await ask('tech', 'fan', 24011), { id: 'r-1' })
  assert.deepEqual(only(), { method: 'POST', url: '/api/boards/tech/threads/fan/posts/24011/ask', headers: {}, body: undefined })

  serve({ error: 'already asked', code: 'already_asked' }, 409)
  await assert.rejects(ask('tech', 'fan', 24011), (err: unknown) => err instanceof ApiError && err.status === 409)

  const requests = [
    { id: '1', board: 'tech', slug: 'fan', postId: 24011, status: 'pending', incoming: false, chatId: null, createdAt: 1 },
    { id: '2', board: 'tech', slug: 'fan', postId: 24013, status: 'pending', incoming: true, chatId: null, createdAt: 1 },
    { id: '3', board: 'tech', slug: 'other', postId: 5, status: 'accepted', incoming: false, chatId: 'c', createdAt: 1 }
  ]
  serve({ requests, next: null })
  const asks = await getAsks()
  assert.equal(only().url, '/api/anon-requests')
  assert.equal(asks.requests.length, 3)
  assert.deepEqual(incomingAsks(asks).map((item) => item.id), ['2'])
  assert.deepEqual(outgoingAsks(asks).map((item) => item.id), ['1'])

  serve({ chatId: 'c-2', name: 'bob' })
  assert.deepEqual(await acceptAsk('2'), { chatId: 'c-2', name: 'bob' })
  assert.equal(only().url, '/api/anon-requests/2/accept')
  serve(null, 204)
  await declineAsk('2')
  assert.equal(only().url, '/api/anon-requests/2/decline')
  serve(null, 204)
  await cancelAsk('1')
  assert.equal(only().url, '/api/anon-requests/1/cancel')
})

test('a friend request says how long it has left', () => {
  const now = 1_000_000_000_000
  const hour = 3_600_000
  assert.equal(leftWords(now + 7 * 24 * hour, now), '7d left')
  assert.equal(leftWords(now + 7 * 24 * hour - 1, now), '6d left')
  assert.equal(leftWords(now + 24 * hour, now), '1d left')
  assert.equal(leftWords(now + 24 * hour - 1, now), '23h left')
  assert.equal(leftWords(now + hour - 1, now), '<1h left')
  assert.equal(leftWords(now, now), 'expired')
  assert.equal(leftWords(undefined, now), '')
})

const MB = 1024 * 1024

function sized(name: string, type: string, bytes: number): File {
  const file = new File([], name, { type })
  Object.defineProperty(file, 'size', { value: bytes })
  return file
}

test('only the picture types the api takes count as images', () => {
  for (const [name, type] of [['a.jpg', 'image/jpeg'], ['a.png', 'image/png'], ['a.gif', 'image/gif'], ['a.webp', 'image/webp'], ['a.jpg', '']]) {
    assert.equal(boardKind(sized(name!, type!, 10)), 'image', name)
  }
  for (const [name, type] of [['a.heic', 'image/heic'], ['a.avif', 'image/avif'], ['a.heif', ''], ['a.zip', 'application/zip']]) {
    assert.equal(boardKind(sized(name!, type!, 10)), null, name)
  }
  assert.equal(boardKind(sized('a.png', 'image/png', 0)), null)
  assert.equal(BOARD_ACCEPT, 'image/jpeg,image/png,image/gif,image/webp,video/*,.txt,text/plain,.pdf,application/pdf')
})

test('files over the api limit for their kind are refused in the api words', async () => {
  assert.equal(await refusalOf(sized('a.png', 'image/png', 10 * MB), 'image'), null)
  assert.equal(await refusalOf(sized('a.png', 'image/png', 10 * MB + 1), 'image'), 'picture too big. 10 mb at most')
  assert.equal(await refusalOf(sized('a.txt', 'text/plain', 64 * 1024), 'text'), null)
  assert.equal(await refusalOf(sized('a.txt', 'text/plain', 64 * 1024 + 1), 'text'), 'text too big. 64 kb at most')
  assert.equal(await refusalOf(sized('a.pdf', 'application/pdf', 25 * MB + 1), 'pdf'), 'file too big. 25 mb at most')
  assert.equal(await refusalOf(sized('a.mp4', 'video/mp4', 25 * MB + 1), 'video'), 'video too big. 25 mb at most')
  assert.equal(boardKind(sized('a.mp4', 'video/mp4', 25 * MB + 1)), 'video')
})

test('hide words take what the api takes', () => {
  for (const word of ['spoiler', 'abc123', 'a'.repeat(32)]) assert.equal(wordOk(word), true, word)
  for (const word of ['', 'two words', 'émoji', 'a-b', 'Upper', 'a'.repeat(33)]) assert.equal(wordOk(word), false, word)
})

test('the bulletin ranks threads by replies and keeps image urls as strings', () => {
  const card = (slug: string, replies: number, thumb: string | null) => ({ slug, board: 'tech', subject: slug, opNum: replies, createdAt: 1, bumpedAt: 1, replies, images: 0, views: 0, sticky: false, sunk: false, excerpt: 'body', thumb })
  const items = classifiedThreads([{ color: 'hsl(1 55% 62%)', cards: [card('a', 1, null), card('b', 5, '/api/chat-images/b')] }], [])
  assert.deepEqual(
    items.map((item) => item.slug),
    ['b', 'a']
  )
  assert.equal(items[0]!.image, '/api/chat-images/b')
  assert.equal(items[0]!.color, 'hsl(1 55% 62%)')
})
