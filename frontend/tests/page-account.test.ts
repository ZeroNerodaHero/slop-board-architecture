import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Call = { method: string; path: string; page: string | undefined }

const CHANGED = { error: 'who you post as changed', code: 'post_as_changed' }
const calls: Call[] = []
const taken: { from: string; path: string }[] = []
let cookie: string | null = 'ann'
let asked = 0
let meDown = 0
let meGate: Promise<void> | null = null

function answer(method: string, path: string, page: string | undefined): [number, unknown] {
  calls.push({ method, path, page })
  if (page !== undefined && cookie !== null && decodeURIComponent(page) !== cookie) return [409, CHANGED]
  if (cookie !== null) taken.push({ from: cookie, path })
  return [200, { id: 'x', url: '/x' }]
}

function sound(): FormData {
  const bytes = new Uint8Array(8)
  const claims = { v: 1, tid: 't1', kind: 'audio', sha256: createHash('sha256').update(bytes).digest('hex'), mime: 'audio/webm', bytes: 8, place: 'dm:bob', uploader: '00000000-0000-4000-8000-000000000001', nsfw: false, graphic: false, checked: true, iat: 1, mkid: 'k' }
  const form = new FormData()
  form.set('file', new Blob([bytes], { type: 'audio/webm' }))
  form.set('token', `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${Buffer.alloc(64).toString('base64url')}`)
  return form
}

class Xhr {
  status = 0
  responseText = ''
  response: ArrayBuffer = new ArrayBuffer(0)
  type: string | null = null
  upload: Record<string, unknown> = {}
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  method = ''
  path = ''
  headers: Record<string, string> = {}
  open(method: string, path: string) {
    Object.assign(this, { method, path })
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  getResponseHeader() {
    return this.type
  }
  abort() {}
  async send() {
    const [status, body] = answer(this.method, this.path, this.headers['x-page-account'])
    const res = status === 200 && this.path.includes('/media/check') ? new Response(sound()) : Response.json(body, { status })
    const response = await res.arrayBuffer()
    setTimeout(() => {
      Object.assign(this, { status, response, responseText: JSON.stringify(body), type: res.headers.get('content-type') })
      this.onload?.()
    }, 1)
  }
}

const target = new EventTarget()
Object.assign(globalThis, {
  __BUILD__: 'test',
  XMLHttpRequest: Xhr,
  window: Object.assign(target, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } })
})
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = String(input)
  const method = init.method ?? 'GET'
  const page = new Headers(init.headers).get('x-page-account') ?? undefined
  if (path.endsWith('/api/me')) {
    asked++
    await meGate
    if (meDown > 0) {
      meDown--
      throw new TypeError('Failed to fetch')
    }
    calls.push({ method, path, page })
    return cookie === null ? Response.json({ error: 'log in' }, { status: 401 }) : Response.json({ id: cookie, name: cookie, held: [] })
  }
  if (method === 'GET') {
    calls.push({ method, path, page })
    return Response.json([])
  }
  const [status, body] = answer(method, path, page)
  return Response.json(body, { status })
}) as typeof fetch

const { api, request } = await import('../src/infra/api.ts')
const { pageAccount } = await import('../src/infra/page-account.ts')
const { store } = await import('../src/infra/store.ts')
const { askWhoAfresh, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { sealVoice } = await import('../src/infra/shield/media.ts')
await import('../src/infra/atoms/profile-atoms.ts')

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 600 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
const changed = (err: unknown) => (assert.equal((err as Error).message, CHANGED.error), true)
const upload = () => api.uploadChatImage(new Blob([new Uint8Array(8)], { type: 'image/gif' }), 'group')
const sealUpload = () => sealVoice(new Blob([new Uint8Array(8)], { type: 'audio/webm' }), 1000, [], 'dm:bob')
const wrote = () => calls.filter((call) => call.method !== 'GET')

const firstLoad = pageAccount('POST')

beforeEach(async () => {
  meDown = 0
  meGate = null
  cookie = 'ann'
  store.set(meAtom, 'ann')
  await settle(50)
  calls.length = taken.length = asked = 0
})

test('nothing is said before the page first knows who is signed in', () => {
  assert.deepEqual(firstLoad, {})
})

test('each write carries the account the page shows and a read does not', async () => {
  await api.follow('bob')
  for (const method of ['PUT', 'PATCH', 'DELETE']) await request(method, '/api/x')
  await request('GET', '/api/x')
  assert.deepEqual(calls.map((call) => [call.method, call.page]), [['POST', 'ann'], ['PUT', 'ann'], ['PATCH', 'ann'], ['DELETE', 'ann'], ['GET', undefined]])
})

test('an upload carries the account the page shows', async () => {
  await upload()
  await sealUpload()
  assert.deepEqual(wrote().map((call) => call.path.split('?')[0]), ['/api/chat-images', '/api/shield/media/check', '/api/shield/blobs'])
  assert.deepEqual(new Set(wrote().map((call) => call.page)), new Set(['ann']))
})

test('a name with any character fits in the header', async () => {
  for (const name of ['żółw 🔥', 'a%b,c?\r\n+', '李']) {
    cookie = name
    store.set(meAtom, name)
    await api.follow('bob')
    const page = calls.at(-1)!.page!
    assert.match(page, /^[\x21-\x7e]+$/)
    assert.equal(decodeURIComponent(page), name)
  }
})

test('a signed out page says so', async () => {
  store.set(meAtom, null)
  cookie = null
  await request('POST', '/api/x')
  assert.equal(calls[0]!.page, '')
})

test('the account last shown is carried while the page asks who is signed in', async () => {
  let open: () => void = () => undefined
  meGate = new Promise((done) => (open = done))
  void askWhoAfresh()
  await until(() => store.get(meAtom) === undefined)
  await api.follow('bob')
  assert.equal(wrote()[0]!.page, 'ann')
  open()
  await until(() => store.get(meAtom) === 'ann')
})

for (const [what, press] of [
  ['write', () => api.follow('bob')],
  ['picture', upload],
  ['sealed file', sealUpload]
] as const) {
  test(`a ${what} that is not taken says why, asks who is signed in and is not sent again`, async () => {
    cookie = 'cat'
    await assert.rejects(press, changed)
    await until(() => store.get(meAtom) === 'cat')
    await settle(900)
    assert.equal(wrote().length, 1)
    assert.deepEqual(taken, [])
    assert.ok(asked >= 1 && asked <= 2, String(asked))
    await api.follow('bob')
    assert.deepEqual(taken, [{ from: 'cat', path: '/api/users/bob/follow' }])
  })
}

test('a sealed file whose account changes before its last part is not taken', async () => {
  const sending = sealUpload()
  await until(() => wrote().length === 1)
  cookie = 'cat'
  await assert.rejects(sending, changed)
  assert.deepEqual(taken, [{ from: 'ann', path: wrote()[0]!.path }])
  await until(() => store.get(meAtom) === 'cat')
})

test('a write keeps the account shown while the page cannot ask who is signed in', async () => {
  cookie = 'cat'
  meDown = Infinity
  for (let n = 0; n < 3; n++) await assert.rejects(api.follow('bob'), changed)
  assert.deepEqual(new Set(wrote().map((call) => call.page)), new Set(['ann']))
  meDown = 1
  await until(() => store.get(meAtom) === 'cat')
  assert.deepEqual(taken, [])
})

test('a signed out page that is not taken shows who is signed in', async () => {
  store.set(meAtom, null)
  cookie = 'cat'
  await settle(50)
  calls.length = 0
  await assert.rejects(api.follow('bob'), changed)
  await until(() => store.get(meAtom) === 'cat')
  assert.deepEqual(taken, [])
})

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
