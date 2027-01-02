import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, test } from 'node:test'
import { pass, startClock } from './clock.ts'

registerHooks({
  load(url, context, next) {
    if (/\/ChatEmbeds\.tsx/.test(url)) return { format: 'module', source: 'export const embedOf = () => null', shortCircuit: true }
    return next(url, context)
  }
})

await import('./alias.ts')

type Frame = Record<string, unknown>
type Channel = { name: string; uid: string }

const heard = new EventTarget()
const kept = new Map<string, string>()
const localStorage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
const written: string[] = []
const sessionStorage = { getItem: () => null, setItem: (_: string, value: string) => void written.push(value), removeItem: () => undefined }
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  localStorage,
  sessionStorage,
  innerHeight: 800,
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})

const urls = new Set<string>()
let made = 0
URL.createObjectURL = () => {
  const url = `blob:${++made}`
  urls.add(url)
  return url
}
URL.revokeObjectURL = (url: string) => void urls.delete(url)

const uploads: Upload[] = []
class Upload {
  upload = {}
  status = 0
  responseText = ''
  stopped = false
  onload: (() => void) | null = null
  onabort: (() => void) | null = null
  open() {}
  setRequestHeader() {}
  getResponseHeader() {
    return null
  }
  abort() {
    this.stopped = true
    this.onabort?.()
  }
  send() {
    uploads.push(this)
  }
  finish(id: string) {
    this.status = 201
    this.responseText = JSON.stringify({ id, duration_ms: 1000 })
    this.onload?.()
  }
}

let topics: string[] = []
let rev = 0
let said: { to: string; text: string; images?: string[]; audio?: string }[] = []
let refuse: string | null = null
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[]; rid?: string; ask?: { topic: string; text: string; images?: string[]; audio?: string } }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind !== 'ask') return
    const { rid, ask } = msg
    const error = refuse
    if (!error) said.push({ to: ask!.topic.replace('chat:', ''), text: ask!.text, images: ask!.images, audio: ask!.audio })
    const answer = error ? { type: 'nack', rid, error } : { type: 'ack', rid, id: `${said.length}-0` }
    setTimeout(() => port.onmessage?.({ data: { kind: 'answer', rid, answer } }), 1)
  }
}
Object.assign(globalThis, { XMLHttpRequest: Upload, SharedWorker: class { port = port } })
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })
function link() {
  port.onmessage?.({ data: { kind: 'phase', phase: 'open' } })
  hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
}

const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
let account: string | null = 'ann'
let meDown = false
let groups: Record<string, { channels: Channel[]; mine: boolean; open: boolean; shield: Frame | null }> = {}
const asked: string[] = []
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const { pathname: path } = new URL(String(input), 'http://local')
  asked.push(`${init?.method ?? 'GET'} ${path}`)
  if (path === '/api/me') return meDown ? respond({ error: 'down' }, 503) : respond(account ? { id: `id-${account}`, name: account, held: [] } : { name: null })
  const [, name = '', rest] = /^\/api\/groups\/([\w-]+)(\/.*)?$/.exec(path) ?? []
  const group = groups[name]
  if (name && !group) return respond({ error: 'no such group' }, 404)
  if (group && !rest)
    return respond({
      name, badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: group.mine && account?.startsWith('ann') === true, public: group.open, owner: false, icon: null, banner: null, member_order: 'name',
      perms: PERMS, roles: [], channels: group.channels.map((one, i) => ({ ...one, about: '', home: i === 0, kind: 'text' })), roster: [], roster_next: null, holders: {}, muted: [], shield: group.shield
    })
  if (rest === '/messages') return respond({})
  if (path.endsWith('/sealed')) return respond({ lines: [], next: null })
  return respond(/\/(groups|dms)$/.test(path) ? [] : {})
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { enterRoom, leaveRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { findServerChat, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { failedLinesAtom } = await import('../src/infra/failed-lines.ts')
const { shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
await import('../src/infra/atoms/shield-group-atoms.ts')
await import('../src/infra/atoms/groups-atoms.ts')

const { meAtom } = auth
const settle = (ms = 30) => pass(ms)
const EMPTY = { text: '', pictures: [] as string[], reply: null }

let here = ''
let unmount: (() => void) | null = null
async function visit(group: string, channel = 'general') {
  await away()
  here = group
  enterRoom(group)
  await settle()
  if (store.get(roomAtom)) {
    unmount = serverChat(group).join()
    serverChat(group).showChannel(channel)
  }
  link()
  await settle()
}
async function away() {
  unmount?.()
  unmount = null
  leaveRoom()
  await settle(150)
}
const chat = () => serverChat(here)
const holds = (group: string) => findServerChat(group) !== undefined
const box = () => ({ text: store.get(chat().draftAtom), pictures: store.get(chat().readyIdsAtom), reply: store.get(chat().replyAtom)?.id ?? null })
const attach = (...ids: string[]) =>
  store.set(
    chat().picturesAtom,
    ids.map((id) => ({ key: `key-${id}`, file: new File(['x'], 'x.png'), previewUrl: URL.createObjectURL(new Blob(['x'])), status: 'ready' as const, id }))
  )
const answering = { id: '7-0', from: 'bob', text: 'q', groups: [], at: 1, images: [] } as never
const speak = async () => {
  const before = uploads.length
  chat().attach.addVoice(new Blob(['voice']), 1000)
  for (let i = 0; i < 50 && uploads.length === before; i++) await settle(10)
  return uploads.at(-1)!
}
const tell = async (group: string, fact: Frame) => {
  hear({ type: 'group', group, ...fact })
  await settle()
}
const logIn = async (name: string) => {
  account = name
  await auth.newLogin()
  await settle()
}
const logOut = async () => {
  account = null
  const out = auth.logout()
  await settle(300)
  await out
}

startClock()
await auth.loadMe()
startEvents()
link()

beforeEach(async () => {
  if (store.get(meAtom) !== 'ann') await logIn('ann')
  const channels = (group: string) => ['general', 'side'].map((name) => ({ name, uid: `${group}-${name}` }))
  groups = Object.fromEntries(['club', 'den'].map((name) => [name, { channels: channels(name), mine: true, open: true, shield: null }]))
  refuse = null
  said = []
})
afterEach(async () => {
  await away()
  meDown = false
  await logOut()
  store.set(shieldStateAtom, 'hidden')
  store.set(failedLinesAtom, [])
  urls.clear()
  written.length = 0
})
after(() => setTimeout(() => process.exit(), 200).unref())

test('words are still in the box after the home page', async () => {
  await visit('club')
  chat().setDraft('half a line')
  await away()
  await visit('club')
  assert.deepEqual(box(), { text: 'half a line', pictures: [], reply: null })
})

test('a picture, its words and the chosen reply are still there after another group', async () => {
  await visit('club')
  attach('one', 'two')
  chat().setDraft('look')
  chat().setReply(answering)
  await visit('den')
  assert.deepEqual(box(), EMPTY)
  await visit('club')
  assert.deepEqual(box(), { text: 'look', pictures: ['one', 'two'], reply: '7-0' })
  assert.equal(urls.size, 2)
})

test('a chosen reply alone is kept too', async () => {
  await visit('club')
  chat().setReply(answering)
  await away()
  await visit('club')
  assert.deepEqual(box(), { text: '', pictures: [], reply: '7-0' })
})

test('each channel and each group keeps its own', async () => {
  await visit('club')
  chat().setDraft('club general')
  chat().showChannel('side')
  chat().setDraft('club side')
  await visit('den', 'side')
  assert.deepEqual(box(), EMPTY)
  chat().setDraft('den side')
  await visit('club')
  assert.equal(box().text, 'club general')
  chat().showChannel('side')
  assert.equal(box().text, 'club side')
  await visit('den')
  assert.deepEqual(box(), EMPTY)
  chat().showChannel('side')
  assert.equal(box().text, 'den side')
})

test('sent words do not come back, and nothing is asked of the api for the kept ones', async () => {
  await visit('club')
  chat().setDraft('said')
  await chat().send()
  await settle()
  chat().setDraft('not said')
  await away()
  const before = asked.length
  await settle(1000)
  assert.deepEqual(asked.slice(before), [])
  await visit('club')
  assert.equal(box().text, 'not said')
  await chat().send()
  await settle()
  await away()
  await visit('club')
  await settle(1000)
  assert.deepEqual(box(), EMPTY)
  assert.deepEqual(said.map(({ to, text }) => [to, text]), [['club/general', 'said'], ['club/general', 'not said']])
  assert.deepEqual(written, [])
})

test('a refused line comes back once the kept words are gone', async () => {
  await visit('club')
  refuse = 'chat is busy, try again'
  chat().setDraft('refused')
  const going = chat().send()
  await settle(0)
  chat().setDraft('typed since')
  await going
  await settle()
  await away()
  refuse = null
  await visit('club')
  assert.equal(box().text, 'typed since')
  await chat().send()
  await settle(1000)
  assert.equal(box().text, 'refused')
})

test('a file goes on uploading while another page is open', async () => {
  await visit('club')
  const upload = await speak()
  await visit('den')
  assert.equal(upload.stopped, false)
  await away()
  upload.finish('v1')
  await settle()
  await visit('club')
  assert.deepEqual([store.get(chat().voiceAtom)?.status, store.get(chat().voiceAtom)?.audio?.id], ['ready', 'v1'])
  assert.equal(urls.size, 1)
})

for (const [how, change] of [
  ['logging out', logOut],
  ['logging in as someone else', () => logIn('bob')],
  [
    'a session the api ended',
    async () => {
      account = null
      await auth.signOutIfGone()
      await settle()
    }
  ]
] as const)
  test(`after ${how} nobody sees the words, and the pictures are given back`, async () => {
    await visit('club')
    attach('mine')
    chat().setDraft('from ann')
    chat().showChannel('side')
    const upload = await speak()
    await away()
    assert.equal(urls.size, 2)
    await change()
    assert.deepEqual([urls.size, upload.stopped, store.get(failedLinesAtom).length], [0, true, 0])
    assert.equal(holds('club'), false)
    await logIn('bob')
    for (const channel of ['general', 'side']) {
      await visit('club', channel)
      await settle(1000)
      assert.deepEqual(box(), EMPTY)
      assert.equal(store.get(chat().voiceAtom), null)
    }
  })

test('an account change that fails to load shows the words to nobody until their writer is back', async () => {
  await visit('club')
  chat().setDraft('from ann')
  await away()
  meDown = true
  void auth.askWhoAfresh()
  await settle()
  await visit('club')
  await settle(1000)
  assert.deepEqual(box(), EMPTY)
  await away()
  meDown = false
  await auth.reloadMe()
  await settle()
  await visit('club')
  await settle(1000)
  assert.equal(box().text, 'from ann')
})

test('the words follow a new name', async () => {
  await visit('club')
  chat().setDraft('from ann')
  const upload = await speak()
  await away()
  account = 'anna'
  await auth.nameChanged('anna')
  await settle()
  await visit('club')
  assert.equal(upload.stopped, false)
  assert.equal(box().text, 'from ann')
})

for (const [where, leaves] of [['still open', false], ['closed', true]] as const)
  for (const voice of [false, true])
    test(`${voice ? 'a voice message on its way' : 'words in the box'} at a switch wait under the new name, the group ${where}`, async () => {
      await visit('club')
      const upload = voice ? await speak() : null
      if (voice) void chat().send()
      else chat().setDraft('from ann')
      await settle(0)
      if (leaves) await away()
      account = 'anna'
      await auth.nameChanged('anna')
      await settle()
      if (!leaves) chat().open()
      await logIn('bob')
      if (!leaves) chat().open()
      upload?.finish('v1')
      await settle(1000)
      assert.deepEqual(said, [])
      const lines = store.get(failedLinesAtom).map(({ who, place }) => [who, place])
      assert.deepEqual(lines, voice || !leaves ? [['anna', 'chat:club/general']] : [])
    })

test('the words follow their channel to its new name, not to the one that took the old name', async () => {
  await visit('club', 'side')
  chat().setDraft('for side')
  await away()
  groups.club!.channels = [{ name: 'general', uid: 'club-general' }, { name: 'moved', uid: 'club-side' }, { name: 'side', uid: 'club-new' }]
  await visit('club', 'side')
  await settle(1000)
  assert.deepEqual(box(), EMPTY)
  chat().showChannel('moved')
  assert.equal(box().text, 'for side')
})

for (const [when, first] of [['while away', false], ['while it is open', true]] as const)
  test(`a channel deleted ${when} takes its words along, also when it is made again`, async () => {
    await visit('club', 'side')
    attach('one')
    chat().setDraft('for side')
    if (!first) await away()
    groups.club!.channels = [{ name: 'general', uid: 'club-general' }]
    if (first) {
      await tell('club', { what: 'unchannel', channel: 'side', uid: 'club-side' })
      await away()
    }
    groups.club!.channels.push({ name: 'side', uid: 'club-again' })
    await visit('club')
    assert.deepEqual(box(), EMPTY)
    chat().showChannel('side')
    await settle(1000)
    assert.deepEqual(box(), EMPTY)
    assert.equal(urls.size, 0)
  })

test('a channel deleted while another one is open takes its words along', async () => {
  await visit('club', 'side')
  attach('one')
  chat().showChannel('general')
  await tell('club', { what: 'unchannel', channel: 'side', uid: 'club-side' })
  assert.equal(urls.size, 0)
})

for (const what of ['left', 'banned', 'deleted'])
  for (const open of [true, false])
    test(`a group ${what} while it is ${open ? 'open' : 'closed'} takes the words along`, async () => {
      await visit('club')
      attach('one')
      chat().setDraft('for club')
      if (!open) await away()
      groups.club!.mine = false
      await tell('club', { what, who: 'ann' })
      await away()
      assert.deepEqual([urls.size, holds('club')], [0, false])
      groups.club!.mine = true
      await visit('club')
      await settle(1000)
      assert.deepEqual(box(), EMPTY)
    })

test('a group left somewhere else, unheard, takes the words along at the next visit', async () => {
  await visit('club')
  attach('one')
  await away()
  groups.club!.mine = false
  await visit('club')
  await settle(1000)
  assert.deepEqual([box(), urls.size], [EMPTY, 0])
})

test('an encrypted group shows the words only once it is unlocked', async () => {
  groups.club!.shield = { id: 's1', epoch: 1, rotate_since: null, keeper: false, keepers: [] }
  store.set(shieldStateAtom, 'ready')
  await visit('club')
  attach('one')
  chat().setDraft('a private thing')
  await away()
  store.set(shieldStateAtom, 'locked')
  await visit('club')
  await settle(1000)
  assert.deepEqual(box(), EMPTY)
  store.set(shieldStateAtom, 'ready')
  await settle()
  assert.deepEqual(box(), { text: 'a private thing', pictures: ['one'], reply: null })
  assert.deepEqual(written, [])
})

test('visiting many groups leaves nothing behind, a sent or removed picture is given back', async () => {
  for (let i = 0; i < 20; i++) groups[`many${i}`] = { channels: [{ name: 'general', uid: `m${i}` }], mine: true, open: true, shield: null }
  for (let i = 0; i < 20; i++) await visit(`many${i}`)
  await away()
  assert.deepEqual(Object.keys(groups).filter(holds), [])
  await visit('club')
  attach('one', 'two')
  await away()
  await visit('club')
  chat().removePicture('key-one')
  assert.equal(urls.size, 1)
  await chat().send()
  await settle()
  assert.deepEqual(said.map((one) => one.images), [['two']])
  await away()
  await settle(1000)
  assert.deepEqual([urls.size, holds('club')], [0, false])
})
