import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {}, location: new URL('http://local/board/tech') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const port = { onmessage: null as ((e: { data: object }) => void) | null, start() {}, close() {}, postMessage() {} }
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })
Object.assign(globalThis, { SharedWorker: class { port = port } })

const { queryClient } = await import('../src/infra/query-client.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { hideCard, useBoardEvents, useThreadPosts } = await import('../src/app/board/data.ts')
const { cardsChanged } = await import('../src/app/board/patch.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, useLayoutEffect } = await import('react')
const { createRoot } = await import('react-dom/client')

type Stored = { id: number; text: string; card?: object; still?: object; links?: object[] }
const CARD = { url: 'https://news.example.com/story', title: 'a story' }
const STILL = { url: 'https://youtu.be/jNQXAC9IVRw', image: { id: '0c8f1b0e-1111-4222-8333-444455557777', width: 480, height: 360 } }
const PAGE = 200
let slug = ''
let slugs = 0
let stored: Stored[] = []
let hold: Promise<void> | null = null
let refuse = false
const sent: string[] = []
const wire = (post: Stored) => ({ at: post.id, op: false, images: [], audio: null, file: null, reply: null, ...post })

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const url = new URL(path, 'http://local')
  if (init?.method === 'POST') {
    sent.push(url.pathname)
    await hold
    return refuse ? new Response(JSON.stringify({ error: 'admins only' }), { status: 403, headers: { 'content-type': 'application/json' } }) : new Response(null, { status: 204 })
  }
  const left = stored.filter((post) => post.id > Number(url.searchParams.get('after')))
  const thread = { subject: slug, archived: false, closed: false, posts: left.slice(0, PAGE).map(wire), hasMoreAfter: left.length > PAGE, replies: stored.length - 1, images: 0, lastPostAt: stored.at(-1)!.id }
  const body = JSON.stringify({ board: { slug: 'tech', title: 'tech' }, thread })
  await hold
  return new Response(body, { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

let view: ReturnType<typeof useThreadPosts>
function Thread() {
  const posts = useThreadPosts('tech', slug)
  useBoardEvents('tech', slug)
  useLayoutEffect(() => {
    view = posts
  })
  return null
}

const root = createRoot(box as unknown as Element)
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function rest() {
  for (let quiet = 0; quiet < 8; quiet = queryClient.isFetching() ? 0 : quiet + 1) await sleep(4)
}
const draw = (on: boolean) => root.render(createElement(QueryClientProvider, { client: queryClient }, on && createElement(Thread)))
const at = (id: number) => view.thread!.posts.find((post) => post.id === id)
const tell = (postId: number, part: string, card: object | null, over = {}) => hear({ type: 'board_post_card', board: 'tech', slug, postId, part, card, ...over })
function held() {
  let go = () => {}
  hold = new Promise<void>((done) => (go = done))
  return () => {
    hold = null
    go()
  }
}

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
startEvents()
mock.timers.reset()

beforeEach(async () => {
  slug = `cards${++slugs}`
  stored = [1, 2, 3].map((n) => ({ id: slugs * 1000 + n, text: `post ${n}` }))
  refuse = false
  sent.length = 0
  port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
  draw(true)
  await rest()
})

afterEach(async () => {
  hold = null
  draw(false)
  await rest()
  queryClient.clear()
})

test('a card and a still come to an open thread, and to no other', async () => {
  const id = stored[1]!.id
  tell(id, 'card', CARD, { slug: 'another' })
  tell(id, 'card', { url: 'javascript:alert(1)', title: 'no' })
  await rest()
  assert.equal(at(id)?.card ?? null, null)
  tell(id, 'card', CARD)
  tell(id, 'still', STILL)
  await rest()
  assert.deepEqual([at(id)?.card, at(id)?.still], [CARD, STILL])
  assert.equal(at(stored[0]!.id)?.card, undefined)
  tell(id, 'card', null)
  await rest()
  assert.deepEqual([at(id)?.card, at(id)?.still], [null, STILL])
})

test('a card that came while the thread was read again stays', async () => {
  const id = stored[1]!.id
  const go = held()
  const again = queryClient.refetchQueries({ queryKey: ['board', 'tech'] })
  await sleep(10)
  tell(id, 'card', CARD)
  go()
  await again
  await rest()
  assert.deepEqual(at(id)?.card, CARD)
  stored[1] = { ...stored[1]!, card: { ...CARD, title: 'read again' } }
  await queryClient.refetchQueries({ queryKey: ['board', 'tech'] })
  await rest()
  assert.equal(at(id)?.card?.title, 'read again', 'a newer read is believed')
})

test('a card for a post further down is there once the post is', async () => {
  stored = Array.from({ length: PAGE + 5 }, (_, i) => ({ id: slugs * 1000 + i + 1, text: 'long' }))
  await queryClient.refetchQueries({ queryKey: ['board', 'tech'] })
  await rest()
  const id = slugs * 1000 + 900
  hear({ type: 'board_post', board: 'tech', slug, post: wire({ id, text: 'new' }), closed: false })
  tell(id, 'card', CARD)
  await rest()
  assert.equal(Boolean(at(id)), false)
  assert.equal(await view.loadToEnd(), null)
  await rest()
  assert.deepEqual(at(id)?.card, CARD)
})

test('hiding takes the card off at once and a refusal puts it back', async () => {
  const id = stored[1]!.id
  tell(id, 'card', CARD)
  tell(id, 'still', STILL)
  await rest()
  const go = held()
  const hiding = hideCard('tech', slug, at(id)!)
  await sleep(10)
  assert.deepEqual([at(id)?.card, at(id)?.still], [null, STILL])
  assert.deepEqual(sent, [`/api/boards/tech/threads/${slug}/posts/${id}/card/hide`])
  go()
  await hiding
  await rest()
  assert.equal(at(id)?.card, null)

  tell(id, 'card', CARD)
  await rest()
  refuse = true
  await assert.rejects(hideCard('tech', slug, at(id)!), /admins only/)
  await rest()
  assert.deepEqual(at(id)?.card, CARD)
})

const link = (at: number, over = {}) => ({ url: `https://youtu.be/abcdefghi0${at}`, title: `film ${at}`, image: { ...STILL.image, id: STILL.image.id.slice(0, -1) + at }, ...over })
const places = (id: number) => at(id)?.links?.map((one) => `${one.at}${one.hidden ? ' hidden' : ` ${one.title}`}`)

test('the links of a post stand in their order, a late one too', async () => {
  const id = stored[1]!.id
  tell(id, 'link', link(3), { at: 3, url: link(3).url })
  tell(id, 'still', link(0), { at: 0, url: link(0).url })
  tell(id, 'card', CARD, { at: 2, url: CARD.url })
  tell(id, 'link', { url: 'javascript:alert(1)', title: 'no' }, { at: 4, url: 'javascript:alert(1)' })
  tell(id, 'link', null, { at: 5, url: 'javascript:alert(1)' })
  await rest()
  assert.deepEqual(places(id), ['0 film 0', '2 a story', '3 film 3'])
  assert.deepEqual([at(id)?.still, at(id)?.card], [link(0), CARD])
  tell(id, 'link', link(1), { at: 1, url: link(1).url })
  await rest()
  assert.deepEqual(places(id), ['0 film 0', '1 film 1', '2 a story', '3 film 3'])
  assert.deepEqual(at(id)?.links?.[1], { ...link(1), at: 1 })
  assert.equal(at(stored[0]!.id)?.links, undefined)
})

test('a link that came while the thread was read joins the ones of the answer', async () => {
  const id = stored[1]!.id
  stored[1] = { ...stored[1]!, still: link(0), links: [{ ...link(0), at: 0 }, { at: 1, url: link(1).url, hidden: true }, { ...link(2), at: 'x' }, null as never] }
  const go = held()
  const again = queryClient.refetchQueries({ queryKey: ['board', 'tech'] })
  await sleep(10)
  tell(id, 'link', link(2), { at: 2, url: link(2).url })
  go()
  await again
  await rest()
  assert.deepEqual(places(id), ['0 film 0', '1 hidden', '2 film 2'])
})

test('hiding one link leaves the others, and a refusal puts it back in its place', async () => {
  const id = stored[1]!.id
  stored[1] = { ...stored[1]!, still: link(0), card: CARD, links: [{ ...link(0), at: 0 }, { ...CARD, at: 1 }, { ...link(2), at: 2 }] }
  await queryClient.refetchQueries({ queryKey: ['board', 'tech'] })
  await rest()
  await hideCard('tech', slug, at(id)!, link(2).url)
  await rest()
  assert.deepEqual(places(id), ['0 film 0', '1 a story', '2 hidden'])
  await hideCard('tech', slug, at(id)!, 'https://example.com/not-there')
  await hideCard('tech', slug, at(id)!)
  await rest()
  assert.deepEqual([places(id), at(id)?.card], [['0 film 0', '1 hidden', '2 hidden'], null])
  const post = `/api/boards/tech/threads/${slug}/posts/${id}`
  assert.deepEqual(sent, [`${post}/links/hide`, `${post}/card/hide`])
  refuse = true
  await assert.rejects(hideCard('tech', slug, at(id)!, link(0).url), /admins only/)
  await rest()
  assert.deepEqual([places(id), at(id)?.still], [['0 film 0', '1 hidden', '2 hidden'], link(0)])
})

test('only a card that comes or goes on a shown post moves the page', () => {
  const plain = [wire({ id: 1, text: '' }), wire({ id: 2, text: '' })] as never[]
  const carded = [plain[0], wire({ id: 2, text: '', card: CARD })] as never[]
  assert.equal(cardsChanged(plain, carded), true)
  assert.equal(cardsChanged(carded, plain), true)
  assert.equal(cardsChanged(plain, plain), false)
  assert.equal(cardsChanged([plain[0]!], carded), false, 'a new post brings its card along')
  assert.equal(cardsChanged(plain, [plain[0]!, wire({ id: 2, text: '', still: STILL }) as never]), false, 'a still fills a tile that has its size')
})
