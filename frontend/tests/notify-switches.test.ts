import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')

type Settings = { follow: boolean; dm: boolean; chat: boolean; mention: boolean }
type Ask = { method: string; who: string; body: Settings | null; go: (status?: number) => void }

const ON: Settings = { follow: true, dm: true, chat: true, mention: true }
const LIST = '/api/notifications'
const SAVE = '/api/notifications/settings'

const heard = new EventTarget()
const window = { addEventListener: (type: string, run: () => void) => heard.addEventListener(type, run), location: { href: 'http://localhost/' } }
const document = { visibilityState: 'visible', addEventListener: () => undefined }
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window, document, localStorage, __BUILD__: 'test' })

let cookie = 'ann'
let holding = false
let rows: Record<string, Settings> = {}
let asks: Ask[] = []
let saves: { who: string; body: Settings }[] = []
let limits: { ms: number; end: AbortController }[] = []

const ended = AbortSignal.timeout(1)
while (!ended.aborted) await new Promise((done) => setTimeout(done, 1))
AbortSignal.timeout = (ms) => {
  const end = new AbortController()
  limits.push({ ms, end })
  return end.signal
}

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url !== LIST && url !== SAVE) return answer(200, {})
  const who = cookie
  const method = init?.method ?? 'GET'
  const body = init?.body ? (JSON.parse(String(init.body)) as Settings) : null
  const status = holding
    ? await new Promise<number>((done, fail) => {
        asks.push({ method, who, body, go: (code = 200) => done(code) })
        init?.signal?.addEventListener('abort', () => fail(init.signal?.reason))
      })
    : 200
  if (status !== 200) return answer(status, { error: 'server is down' })
  if (!body) return answer(200, { settings: rows[who], items: [] })
  saves.push({ who, body })
  rows[who] = body
  return answer(200, body)
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const inbox = await import('../src/infra/atoms/notification-atoms.ts')

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const shown = () => store.get(inbox.notifySettingsAtom)
const note = () => store.get(inbox.notifySettingsNoteAtom)
const click = (kind: keyof Settings, on: boolean) => void inbox.setNotifySetting(kind, on)

async function next(method: string, status?: number): Promise<Ask> {
  await settle()
  const ask = asks.shift()
  assert.ok(ask, `no ${method} asked`)
  assert.equal(ask.method, method)
  ask.go(status)
  await settle()
  return ask
}

async function hang(method: string): Promise<Ask> {
  await settle()
  const ask = asks.shift()
  assert.ok(ask, `no ${method} asked`)
  assert.equal(ask.method, method)
  return ask
}

async function timeUp() {
  limits.at(-1)?.end.abort(ended.reason)
  await settle()
}

async function finish() {
  for (let i = 0; i < 20; i++) {
    await settle()
    const ask = asks.shift()
    if (!ask) return
    ask.go()
  }
  assert.fail('never stops asking')
}

async function signIn(who: string) {
  cookie = who
  store.set(meAtom, who)
  inbox.forgetNotifications()
  await inbox.loadNotifications()
}

beforeEach(async () => {
  holding = false
  await finish()
  store.set(viewerUnsureAtom, false)
  store.set(meAtom, null)
  rows = { ann: { ...ON }, bob: { ...ON } }
  asks = []
  saves = []
  limits = []
  await signIn('ann')
  holding = true
})

test('a second switch turned off before the first has answered keeps both off', async () => {
  click('dm', false)
  await settle()
  click('follow', false)
  assert.deepEqual(shown(), { ...ON, dm: false, follow: false })
  await finish()
  assert.deepEqual(rows.ann, { ...ON, dm: false, follow: false })
  assert.deepEqual(shown(), rows.ann)
  assert.equal(note(), '')
})

test('a second switch turned off while the first is being saved keeps both off', async () => {
  click('dm', false)
  await next('GET')
  click('follow', false)
  await finish()
  assert.deepEqual(rows.ann, { ...ON, dm: false, follow: false })
  assert.deepEqual(shown(), rows.ann)
})

test('all four switches turned off at once stay off', async () => {
  for (const kind of ['follow', 'dm', 'chat', 'mention'] as const) click(kind, false)
  await finish()
  assert.deepEqual(rows.ann, { follow: false, dm: false, chat: false, mention: false })
  assert.deepEqual(shown(), rows.ann)
})

test('quick clicks on one switch are saved in order and the last one wins', async () => {
  click('dm', false)
  await next('GET')
  click('dm', true)
  await settle()
  assert.deepEqual(asks.map((a) => a.method), ['PUT'])
  assert.equal(shown().dm, true)
  await finish()
  assert.deepEqual(saves.map((s) => s.body.dm), [false, true])
  assert.equal(rows.ann?.dm, true)
  assert.equal(shown().dm, true)

  click('dm', false)
  click('dm', true)
  click('dm', false)
  await finish()
  assert.equal(rows.ann?.dm, false)
  assert.equal(shown().dm, false)
})

test('a switch whose save failed goes back, says so and is not sent again', async () => {
  click('dm', false)
  await next('GET')
  await next('PUT', 500)
  assert.deepEqual(shown(), ON)
  assert.match(note(), /^not saved: /)
  await settle()
  assert.equal(asks.length, 0)

  click('follow', false)
  assert.equal(note(), '')
  await finish()
  assert.deepEqual(rows.ann, { ...ON, follow: false })
  assert.deepEqual(shown(), rows.ann)
})

test('a switch whose settings could not be read goes back and is not sent again', async () => {
  click('dm', false)
  await next('GET', 500)
  assert.deepEqual(shown(), ON)
  assert.match(note(), /^not saved: /)
  click('chat', false)
  await finish()
  assert.deepEqual(rows.ann, { ...ON, chat: false })
})

test('a failed first switch does not take the second one with it', async () => {
  click('dm', false)
  await next('GET')
  click('follow', false)
  await next('PUT', 500)
  assert.deepEqual(shown(), { ...ON, follow: false })
  assert.match(note(), /^not saved: /)
  await finish()
  assert.deepEqual(rows.ann, { ...ON, follow: false })
  assert.deepEqual(shown(), rows.ann)
  assert.match(note(), /^not saved: /)
})

test('two switches in one failed save both go back', async () => {
  click('dm', false)
  click('follow', false)
  await next('GET')
  await next('PUT', 500)
  assert.deepEqual(shown(), ON)
  assert.equal(asks.length, 0)
})

test('a switch another device turned off stays off', async () => {
  rows.ann = { ...ON, mention: false }
  click('dm', false)
  click('follow', false)
  await finish()
  assert.deepEqual(rows.ann, { follow: false, dm: false, chat: true, mention: false })
  assert.deepEqual(shown(), rows.ann)
})

test('an inbox that loads while a switch is unsaved does not turn it back on', async () => {
  click('dm', false)
  await settle()
  const loaded = inbox.loadNotifications()
  await settle()
  const [first, second] = asks.splice(0, 2)
  second?.go()
  await loaded
  assert.equal(shown().dm, false)
  first?.go()
  await finish()
  assert.equal(rows.ann?.dm, false)
  assert.equal(shown().dm, false)
})

test('an inbox read before the save but answered after it does not turn the switch back on', async () => {
  click('dm', false)
  await next('GET')
  const loaded = inbox.loadNotifications()
  await settle()
  const [put, get] = asks.splice(0, 2)
  assert.equal(put?.method, 'PUT')
  put?.go()
  await settle()
  rows.ann = { ...ON }
  get?.go()
  await loaded
  assert.equal(shown().dm, false)
})

for (const [when, steps] of [['read', 0], ['save', 1]] as const) {
  for (const status of [200, 500]) {
    test(`another account never gets switches left unsaved, ${when} still running and then ${status}`, async () => {
      click('dm', false)
      if (steps) await next('GET')
      click('follow', false)
      await settle()
      const [old] = asks.splice(0, 1)
      store.set(meAtom, null)
      inbox.forgetNotifications()
      holding = false
      await signIn('bob')
      holding = true
      old?.go(status)
      await settle()
      assert.deepEqual(shown(), ON)
      assert.equal(note(), '')
      assert.equal(asks.length, 0)
      click('chat', false)
      await finish()
      assert.deepEqual(rows.bob, { ...ON, chat: false })
      assert.deepEqual(shown(), rows.bob)
      assert.deepEqual(saves.filter((s) => s.who === 'bob').map((s) => s.body), [{ ...ON, chat: false }])
    })
  }
}

test('switching straight to another account drops the unsaved switches before the page tidies up', async () => {
  click('dm', false)
  await settle()
  cookie = 'bob'
  store.set(meAtom, 'bob')
  await finish()
  assert.deepEqual(saves, [])
  assert.deepEqual(rows.bob, ON)
})

test('signing out and back in as the same person drops the unsaved switches', async () => {
  click('dm', false)
  await settle()
  const [old] = asks.splice(0, 1)
  store.set(meAtom, null)
  holding = false
  await signIn('ann')
  holding = true
  old?.go()
  await finish()
  assert.deepEqual(saves, [])
  assert.deepEqual(shown(), ON)
})

test('nothing is saved while another tab may have changed the account', async () => {
  click('dm', false)
  await settle()
  cookie = 'bob'
  store.set(viewerUnsureAtom, true)
  await finish()
  assert.deepEqual(saves, [])
  store.set(meAtom, 'bob')
  store.set(viewerUnsureAtom, false)
  await finish()
  assert.deepEqual(saves, [])
  assert.deepEqual(rows.bob, ON)
})

test('a switch waits while the account is checked and is saved once it is the same', async () => {
  click('dm', false)
  await settle()
  store.set(viewerUnsureAtom, true)
  await finish()
  click('follow', false)
  await finish()
  assert.deepEqual(saves, [])
  store.set(viewerUnsureAtom, false)
  await finish()
  assert.deepEqual(rows.ann, { ...ON, dm: false, follow: false })
  assert.deepEqual(shown(), rows.ann)
})

for (const [what, method] of [['read', 'GET'], ['write', 'PUT']] as const) {
  test(`a ${what} that never answers is a failed save and the next switch is still sent`, async () => {
    click('dm', false)
    if (method === 'PUT') await next('GET')
    await hang(method)
    click('follow', false)
    assert.deepEqual(shown(), { ...ON, dm: false, follow: false })
    await timeUp()
    assert.deepEqual(shown(), { ...ON, follow: false })
    assert.equal(note(), 'not saved: could not reach the server')
    await finish()
    assert.deepEqual(rows.ann, { ...ON, follow: false })
    assert.deepEqual(shown(), rows.ann)
  })
}

for (const [what, method] of [['read', 'GET'], ['write', 'PUT']] as const) {
  test(`a lone switch whose ${what} never answers goes back and is not sent again`, async () => {
    click('dm', false)
    if (method === 'PUT') await next('GET')
    await hang(method)
    await timeUp()
    assert.deepEqual(shown(), ON)
    assert.equal(note(), 'not saved: could not reach the server')
    assert.equal(asks.length, 0)
    click('chat', false)
    assert.equal(note(), '')
    await finish()
    assert.deepEqual(rows.ann, { ...ON, chat: false })
  })
}

test('only a save has a time limit, 10 seconds for its read and 10 for its write', async () => {
  const loaded = inbox.loadNotifications()
  await next('GET')
  await loaded
  assert.deepEqual(limits, [])
  click('dm', false)
  await settle()
  store.set(viewerUnsureAtom, true)
  await next('GET')
  assert.deepEqual(limits.map((l) => l.ms), [10_000])
  store.set(viewerUnsureAtom, false)
  await finish()
  assert.deepEqual(limits.map((l) => l.ms), [10_000, 10_000, 10_000])
  assert.equal(rows.ann?.dm, false)
})

test('a write that reaches the server after its time is up shows with the next save', async () => {
  click('dm', false)
  await next('GET')
  await hang('PUT')
  await timeUp()
  assert.deepEqual(shown(), ON)
  rows.ann = { ...ON, dm: false }
  click('follow', false)
  await finish()
  assert.deepEqual(rows.ann, { ...ON, dm: false, follow: false })
  assert.deepEqual(shown(), rows.ann)
})
