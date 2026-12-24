import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, link, pass, setStage, stage } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)
const plain = globalThis.fetch
const sent: { path: string; cache: RequestCache | undefined }[] = []
globalThis.fetch = ((input: string, init?: RequestInit) => {
  sent.push({ path: new URL(input, 'http://local/').pathname, cache: init?.cache })
  return plain(input, init)
}) as typeof fetch

const { QueryObserver } = await import('@tanstack/react-query')
const { startEvents } = await import('../src/infra/events.ts')
const { api } = await import('../src/infra/api.ts')
const { askUntilAnswered } = await import('../src/infra/ask-until-answered.ts')
const { loadOptions, comesBack } = await import('../src/infra/first-load.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { groupsAtom, loadGroups } = await import('../src/infra/atoms/groups-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { loadMyProfile, profileBioAtom } = await import('../src/infra/atoms/profile-atoms.ts')
const { getThread } = await import('../src/contracts/get-thread.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const PIECES = 8
let away = false
let every = 5_000
let cuts = 0
let body: unknown = {}
const inPieces = () => {
  const signal = stage.asks.at(-1)!.signal
  const text = new TextEncoder().encode(JSON.stringify(body))
  const size = Math.ceil(text.length / PIECES)
  let at = 0
  let timer: ReturnType<typeof setTimeout>
  const stream = new ReadableStream<Uint8Array>({
    start(line) {
      const next = () => {
        if (at >= text.length) return line.close()
        line.enqueue(text.slice(at, (at += size)))
        timer = setTimeout(next, every)
      }
      next()
      signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        cuts += 1
        line.error(signal.reason)
      })
    }
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
}
stage.answer = () => (away ? down() : inPieces())
const asked = (path: string) => sent.filter((ask) => ask.path === path)

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  away = true
  every = 5_000
  cuts = 0
  store.set(meAtom, 'ann')
})
afterEach(async () => {
  store.set(meAtom, null)
  forgetNotifications()
  queryClient.clear()
  await pass(5_000)
  sent.length = 0
})

const thread = { board: { slug: 'tech' }, thread: { subject: 'long', posts: [{ id: 1, text: 'words '.repeat(200) }], hasMoreAfter: false } }
const page = { blocks: [], cols: 12, words: 'words '.repeat(200) }

const watchThread = () => {
  const queryKey = ['board', 'tech', 'thread', 'long']
  const watch = new QueryObserver(queryClient, { queryKey, queryFn: () => getThread('tech', 'long', 0, 0, loadOptions(queryKey)), retry: false, meta: comesBack() })
  return { stop: watch.subscribe(() => undefined), data: () => queryClient.getQueryData(queryKey) }
}

test('a long thread asked for again on a slow line is waited for', async () => {
  body = thread
  const watch = watchThread()
  await pass(400)
  away = false
  await pass(50_000)
  assert.equal(cuts, 0)
  assert.deepEqual(watch.data(), thread)
  watch.stop()
})

test('a big profile asked for again on a slow line is waited for', async () => {
  body = page
  let shown: unknown
  const stop = askUntilAnswered((options) => api.aboutBlocks('cat', options), (answer) => (shown = answer), () => undefined)
  await pass(400)
  away = false
  await pass(50_000)
  assert.equal(cuts, 0)
  assert.equal((shown as typeof page | undefined)?.words, page.words)
  stop()
})

test('the lists beside the page asked for again on a slow line are waited for', async () => {
  body = [{ name: 'club', slug: 'club', title: 'club', about: 'words '.repeat(200), mine: true, public: true }]
  void loadGroups(true)
  await pass(400)
  away = false
  await pass(60_000)
  assert.equal(cuts, 0)
  assert.equal(store.get(groupsAtom).length, 1)
})

test('the bell and my own line asked for again on a slow line are waited for', async () => {
  body = { settings: {}, items: [{ id: 1, kind: 'follow', name: 'cat', actor: 'c', read: false, at: 1, text: '', session: null, channel: null }], bio: 'my line', avatar: null, custom_avatar: null }
  void loadNotifications()
  void loadMyProfile()
  await pass(400)
  away = false
  await pass(100_000)
  assert.equal(cuts, 0)
  assert.equal(store.get(notificationsAtom)?.length, 1)
  assert.equal(store.get(profileBioAtom), 'my line')
})

test('a second ask that goes silent is cut after 30 seconds and made again', async () => {
  body = thread
  every = 31_000
  const watch = watchThread()
  await pass(400)
  away = false
  await pass(29_000)
  assert.equal(cuts, 0)
  await pass(5_000)
  assert.equal(cuts, 1)
  every = 1_000
  await pass(45_000)
  assert.deepEqual(watch.data(), thread)
  watch.stop()
})

test('group lines asked for again pass the browser cache, the first ask does not', async () => {
  away = false
  every = 1
  body = { general: [] }
  const lines = [api.groupMessages('club', 40), api.groupMessages('club', 40, true)]
  await pass(1_000)
  await Promise.all(lines)
  assert.deepEqual(asked('/api/groups/club/messages').map((ask) => ask.cache), [undefined, 'no-store'])
})
