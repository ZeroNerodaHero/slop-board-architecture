import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const GONE = new TypeError('Failed to fetch dynamically imported module: http://localhost/assets/Notifications-old.js')
const WORDS = 'half written words'

let who: string | null = 'ann'
let whoFails = false
let isPublic = true
let shield: object | null = null
let server = ''
let made = 0
let reloads = 0

class Socket {
  readyState = 0
  close() {}
  send() {}
}

const storage = () => {
  const data = new Map<string, string>()
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key), key: (i: number) => [...data.keys()][i] ?? null, get length() { return data.size } }
}
const [tab, device] = [storage(), storage()]
const navigator = { onLine: true, sendBeacon: () => true }
const style = { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
const quiet = () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })

function browser() {
  const target = new EventTarget()
  const location = Object.assign(new URL('http://localhost/'), { reload: () => void (reloads += 1) })
  const globals: Record<string, unknown> = {
    __BUILD__: 'test',
    innerHeight: 800,
    WebSocket: Socket,
    sessionStorage: tab,
    localStorage: device,
    location,
    navigator,
    window: Object.assign(target, { innerHeight: 800, location, matchMedia: quiet }),
    document: Object.assign(new EventTarget(), { visibilityState: 'visible', querySelectorAll: () => [], documentElement: style })
  }
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  return target
}

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const load = /\?load=\d+$/.exec(context.parentURL ?? '')?.[0]
    return load && found.url.includes('/src/') && !found.url.includes('?') ? { ...found, url: found.url + load } : found
  }
})

globalThis.fetch = (async (input: string | URL | Request) => {
  const path = String(input)
  if (path.includes('/assets/')) return new Response(null, { status: 404 })
  if (path.endsWith('/api/me')) return whoFails ? new Response(null, { status: 503 }) : Response.json({ id: who && `id-${who}`, name: who, held: [] })
  if (path.endsWith('/api/logout')) return new Response(null, { status: 204 })
  if (/\/groups\/[^/]+\/messages/.test(path)) return Response.json({ general: [], plans: [] })
  if (/\/api\/groups\/[^/?]+\?/.test(path))
    return Response.json({
      name: server, badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, admin: false, public: isPublic, icon: null, banner: null, member_order: 'name',
      perms: PERMS, roles: [], channels: [{ name: 'general', about: '', home: true }, { name: 'plans', about: '' }], roster: [], roster_next: null, holders: {}, shield
    })
  return Response.json({})
}) as typeof fetch

const settle = (ms = 5) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 400 && !ok(); i++) await settle()
  assert.ok(ok(), what)
}
const onDevice = () => JSON.stringify([...tab.data, ...device.data])

let loads = 0
async function loadPage() {
  const target = browser()
  const load = `?load=${++loads}`
  const { store } = (await import(`../src/infra/store.ts${load}`)) as typeof import('../src/infra/store.ts')
  const auth = (await import(`../src/infra/atoms/auth-atoms.ts${load}`)) as typeof import('../src/infra/atoms/auth-atoms.ts')
  const { serverChat } = (await import(`../src/infra/atoms/chat-atoms.ts${load}`)) as typeof import('../src/infra/atoms/chat-atoms.ts')
  const { enterRoom, leaveRoom, roomAtom } = (await import(`../src/infra/atoms/room-atoms.ts${load}`)) as typeof import('../src/infra/atoms/room-atoms.ts')
  const { reloadOnChunkError } = (await import(`../src/infra/chunk-reload.ts${load}`)) as typeof import('../src/infra/chunk-reload.ts')
  await auth.loadMe()
  enterRoom(server)
  const chat = serverChat(server)
  chat.showChannel('general')
  await until(() => store.get(roomAtom) !== null, 'the group did not open')
  return {
    store,
    auth,
    chat,
    roomAtom,
    box: () => store.get(chat.draftAtom),
    needsGoneFile: () => reloadOnChunkError(GONE),
    unloads: () => void target.dispatchEvent(new Event('pagehide')),
    crashes: async () => {
      leaveRoom()
      const reloading = reloadOnChunkError(GONE)
      await until(() => store.get(chat.channelAtom) === '', 'the crashed page kept the group')
      return reloading
    }
  }
}
type Page = Awaited<ReturnType<typeof loadPage>>

async function reloadsItself(page: Page, crashed = false) {
  const before = reloads
  assert.equal(await (crashed ? page.crashes() : page.needsGoneFile()), true)
  assert.equal(reloads, before + 1)
  page.unloads()
}

beforeEach(() => {
  who = 'ann'
  whoFails = false
  isPublic = true
  shield = null
  server = `club${++made}`
  tab.data.clear()
})

for (const crashed of [false, true])
  test(`words in a group's box are back after the page reloads itself${crashed ? ' from the crash page' : ''}, and off the device`, async () => {
    const page = await loadPage()
    page.chat.setDraft(WORDS)
    await reloadsItself(page, crashed)
    const next = await loadPage()
    assert.equal(next.box(), WORDS)
    assert.equal(onDevice().includes(WORDS), false)
    next.chat.setDraft('')
    assert.equal((await loadPage()).box(), '')
  })

test('words in two channels each come back in their own', async () => {
  const page = await loadPage()
  page.chat.showChannel('plans')
  page.chat.setDraft('for the plans')
  page.chat.showChannel('general')
  page.chat.setDraft(WORDS)
  await reloadsItself(page)
  const next = await loadPage()
  assert.equal(next.box(), WORDS)
  next.chat.showChannel('plans')
  assert.equal(next.box(), 'for the plans')
})

test('words typed while the reload is on its way count', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  assert.equal(await page.needsGoneFile(), true)
  page.chat.setDraft('newer words')
  page.unloads()
  assert.equal(onDevice().includes(WORDS), false)
  assert.equal((await loadPage()).box(), 'newer words')
})

test('a box emptied while the reload is on its way writes nothing', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  assert.equal(await page.needsGoneFile(), true)
  page.chat.setDraft('')
  page.unloads()
  assert.equal(tab.getItem('reload-words'), null)
})

test('a page that stays writes nothing when it closes later', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  tab.setItem('chunk-reload-at', String(Date.now()))
  assert.equal(await page.needsGoneFile(), false)
  page.unloads()
  assert.equal(onDevice().includes(WORDS), false)
})

test('the same failure told twice still keeps the words for the one reload', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  assert.deepEqual(await Promise.all([page.needsGoneFile(), page.needsGoneFile()]), [true, false])
  page.unloads()
  assert.equal((await loadPage()).box(), WORDS)
})

for (const as of ['bob', null] as const)
  test(`${as ? 'another account' : 'a guest'} after the reload gets nothing, and nothing stays`, async () => {
    const page = await loadPage()
    page.chat.setDraft(WORDS)
    await reloadsItself(page)
    assert.equal(onDevice().includes(WORDS), true)
    who = as
    const next = await loadPage()
    assert.equal(next.box(), '')
    assert.equal(onDevice().includes(WORDS), false)
    who = 'ann'
    assert.equal((await loadPage()).box(), '')
  })

test('while the page cannot learn who is logged in the words wait, and they come back with the answer', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  await reloadsItself(page)
  whoFails = true
  const next = await loadPage()
  assert.equal(next.store.get(next.auth.meAtom), null)
  assert.equal(next.box(), '')
  whoFails = false
  await next.auth.reloadMe()
  const off = next.chat.join()
  assert.equal(next.box(), WORDS)
  assert.equal(onDevice().includes(WORDS), false)
  off()
})

test('a log out and a new login before the page is back drop the words', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  await reloadsItself(page)
  device.setItem('login-mark', '1.a 2.b')
  assert.equal((await loadPage()).box(), '')
  assert.equal(onDevice().includes(WORDS), false)
})

test('a log out while the reload is on its way writes nothing', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  assert.equal(await page.needsGoneFile(), true)
  assert.equal(await page.auth.logout(), true)
  page.unloads()
  assert.equal(onDevice().includes(WORDS), false)
})

for (const [kind, set] of [['members only', () => void (isPublic = false)], ['encrypted', () => void (shield = { id: 's', epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 })]] as const)
  for (const crashed of [false, true])
    test(`words in a group that is ${kind} never touch the device${crashed ? ', from the crash page' : ''}`, async () => {
      set()
      const page = await loadPage()
      page.chat.setDraft(WORDS)
      await reloadsItself(page, crashed)
      assert.equal(onDevice().includes(WORDS), false)
    })

test('a group closed to the public while its page is open is not written any more', async () => {
  const page = await loadPage()
  page.chat.setDraft(WORDS)
  page.store.set(page.roomAtom, { ...page.store.get(page.roomAtom)!, public: false })
  await reloadsItself(page)
  assert.equal(onDevice().includes(WORDS), false)
})
