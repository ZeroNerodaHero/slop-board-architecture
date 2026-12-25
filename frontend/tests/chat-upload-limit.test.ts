import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'

const PROBES = {
  '/infra/chat-video.ts': 'export const readVideo = async () => ({ durationMs: 1000 }); export const videoOf = ({ id, poster }) => ({ id, poster })',
  '/infra/picture.ts': 'export const compressChatImage = async (file) => file',
  '/infra/picture-size.ts': 'export const measurePicture = async () => [4, 4]; export const sizeOf = () => null'
}
registerHooks({
  load(url, context, next) {
    const source = Object.entries(PROBES).find(([name]) => url.endsWith(name))?.[1]
    return source ? { format: 'module', source, shortCircuit: true } : next(url, context)
  }
})
await import('./alias.ts')

const requests: Xhr[] = []

class Xhr {
  status = 0
  responseText = ''
  response = new ArrayBuffer(0)
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
  onload?: () => void
  onerror?: () => void
  onprogress?: () => void
  path = ''
  cut = false
  body = new Blob([])
  late = false
  private type = ''

  open(_: string, path: string) {
    this.path = path.split('?')[0]!
  }
  setRequestHeader() {}
  getResponseHeader(name?: string) {
    return name === 'x-late' ? (this.late ? '1' : null) : this.type
  }
  abort() {
    this.cut = true
  }
  send(body: Blob) {
    this.body = body
    requests.push(this)
  }
  take(part = 1) {
    this.upload.onprogress?.({ lengthComputable: true, loaded: part * 1000, total: 1000 })
  }
  async answer(res: Response) {
    const response = await res.arrayBuffer()
    Object.assign(this, { status: res.status, response, responseText: new TextDecoder().decode(response), type: res.headers.get('content-type') ?? '' })
    this.onload?.()
    await settle()
  }
}

Object.assign(globalThis, { XMLHttpRequest: Xhr, __BUILD__: 'test', location: { origin: 'http://localhost', pathname: '/' } })
globalThis.fetch = ((path: string, { body }: { body: Blob }) =>
  new Promise((done) => {
    if (path === '/api/errors') return done(Response.json(null))
    const xhr = new Xhr()
    xhr.open('POST', path)
    xhr.onload = () => done(new Response(xhr.response.byteLength ? xhr.response : null, { status: xhr.status, headers: { 'content-type': xhr.getResponseHeader() } }))
    xhr.send(body)
  })) as unknown as typeof fetch

const { Attachments, attachError } = await import('../src/infra/chat-attach.ts')
const { sealPicture, sealVideo, sealVoice } = await import('../src/infra/shield/media.ts')

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((next) => setImmediate(next))
}
const pass = async (seconds: number) => {
  for (let i = 0; i < seconds; i += 1) mock.timers.tick(1000)
  await settle()
}
const until = async (count: number) => {
  const end = performance.now() + 10_000
  while (requests.length < count && performance.now() < end) await settle()
  assert.equal(requests.length, count)
  return requests.at(-1)!
}

const PLACE = 'dm:bob'
const sealing = {
  picture: (file: Blob, onProgress: (sent: number) => void) => sealPicture(file, PLACE, onProgress),
  video: (file: File, onProgress: (sent: number) => void) => sealVideo(file, PLACE, onProgress),
  voice: (blob: Blob, durationMs: number, peaks: number[] | undefined, onProgress: (sent: number) => void) => sealVoice(blob, durationMs, peaks, PLACE, onProgress)
}
const BYTES = new Uint8Array(8)
const SHA = createHash('sha256').update(BYTES).digest('hex')
const MIMES = { image: 'image/webp', poster: 'image/webp', video: 'video/mp4', audio: 'audio/webm' }
const tokenOf = (kind: keyof typeof MIMES) => {
  const claims = { v: 1, tid: 't1', kind, sha256: SHA, mime: MIMES[kind], bytes: 8, place: PLACE, uploader: '00000000-0000-4000-8000-000000000001', nsfw: false, graphic: false, checked: true, iat: 1, mkid: 'k' }
  return `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${Buffer.alloc(64).toString('base64url')}`
}
const checked = (kind: 'image' | 'video' | 'audio') => {
  const form = new FormData()
  form.set('file', new Blob([BYTES], { type: MIMES[kind] }))
  form.set('token', tokenOf(kind))
  form.set('meta', JSON.stringify({ w: 4, h: 4 }))
  if (kind === 'video') {
    form.set('poster', new Blob([BYTES], { type: MIMES.poster }))
    form.set('poster_token', tokenOf('poster'))
  }
  return new Response(form)
}

const made = (sealed: boolean) => new Attachments(() => 'dm', () => undefined, () => (sealed ? sealing : null))
type Box = ReturnType<typeof made>
const KINDS = {
  picture: {
    kind: 'image',
    path: '/api/chat-images',
    lost: 'could not reach the server',
    add: (box: Box) => box.addPictures([new File([BYTES], 'a.gif', { type: 'image/gif' })]),
    now: (box: Box) => box.pictures()[0],
    retry: (box: Box) => box.retryPicture(box.pictures()[0]!.key),
    remove: (box: Box) => box.removePicture(box.pictures()[0]!.key)
  },
  video: {
    kind: 'video',
    path: '/api/chat-videos',
    lost: 'could not send the video',
    add: (box: Box) => box.addVideo(new File([BYTES], 'a.mp4', { type: 'video/mp4' })),
    now: (box: Box) => box.video(),
    retry: (box: Box) => box.retryVideo(),
    remove: (box: Box) => box.removeVideo()
  },
  'voice message': {
    kind: 'audio',
    path: '/api/chat-audio',
    lost: 'could not send the voice message',
    add: (box: Box) => box.addVoice(new Blob([BYTES], { type: 'audio/webm' }), 1000),
    now: (box: Box) => box.voice(),
    retry: (box: Box) => box.retryVoice(),
    remove: (box: Box) => box.removeVoice()
  }
} as const

const waiting = (box: Box) => {
  const keys = new Set([box.pictures()[0]?.key, box.video()?.key, box.voice()?.key].filter((key) => key !== undefined))
  const send = { over: false }
  void box.settle(() => box.pick(keys)).then(() => (send.over = true))
  return send
}
const ID = { id: 'late', poster: 'p', duration_ms: 1000 }

beforeEach(() => {
  requests.length = 0
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
})
afterEach(() => mock.timers.reset())

for (const [name, { kind, path, lost, add, now, retry, remove }] of Object.entries(KINDS)) {
  test(`a ${name} the server takes and never answers fails after 180 seconds, and goes up again only on retry`, async () => {
    const box = made(false)
    add(box)
    const upload = await until(1)
    const send = waiting(box)
    upload.take()
    await pass(179)
    assert.deepEqual([now(box)?.status, send.over], ['uploading', false])
    await pass(1)
    assert.deepEqual([now(box)?.status, send.over, attachError(box.now())], ['error', true, lost])
    assert.equal(upload.cut, true)
    await pass(600)
    assert.equal(requests.length, 1)
    await upload.answer(Response.json(ID, { status: 201 }))
    assert.equal(now(box)?.status, 'error')
    retry(box)
    const again = await until(2)
    await again.answer(Response.json({ ...ID, id: 'again' }, { status: 201 }))
    assert.equal(now(box)?.status, 'ready')
    assert.deepEqual(requests.map((one) => one.path), [path, path])
  })

  test(`a ${name} answered after 125 seconds is not cut`, async () => {
    const box = made(false)
    add(box)
    const upload = await until(1)
    upload.take()
    await pass(125)
    await upload.answer(Response.json(ID, { status: 201 }))
    assert.equal(now(box)?.status, 'ready')
    await pass(300)
    assert.deepEqual([now(box)?.status, upload.cut], ['ready', false])
  })

  test(`a ${name} cloudflare gives up on with a 524 fails like one never answered, and goes up again only on retry`, async () => {
    for (const [sealed, words] of [
      [false, lost],
      [true, 'could not reach the server']
    ] as const) {
      requests.length = 0
      const box = made(sealed)
      add(box)
      const upload = await until(1)
      const send = waiting(box)
      upload.take()
      await pass(125)
      await upload.answer(new Response('<html></html>', { status: 524, headers: { 'content-type': 'text/html' } }))
      assert.deepEqual([now(box)?.status, send.over, attachError(box.now())], ['error', true, words])
      await pass(600)
      assert.equal(requests.length, 1)
      retry(box)
      assert.equal((await until(2)).path, upload.path)
    }
  })

  test(`a ${name} that stops moving fails after 45 seconds, and a slow one goes on`, async () => {
    const box = made(false)
    add(box)
    const upload = await until(1)
    for (const part of [0.1, 0.2, 0.3]) {
      upload.take(part)
      await pass(44)
      assert.equal(now(box)?.status, 'uploading')
    }
    await pass(1)
    assert.equal(now(box)?.status, 'error')
  })

  for (const sealed of [false, true]) {
    const which = `${sealed ? 'sealed ' : ''}${name}`
    test(`a ${which} taken out while a send waits for it lets the send go on, and a late answer changes nothing`, async () => {
      const box = made(sealed)
      add(box)
      const upload = await until(1)
      const send = waiting(box)
      upload.take()
      await settle()
      assert.equal(send.over, false)
      remove(box)
      await settle()
      assert.deepEqual([send.over, box.any()], [true, false])
      await upload.answer(sealed ? checked(kind) : Response.json(ID, { status: 201 }))
      if (sealed) await (await until(2)).answer(new Response(null, { status: 500 }))
      assert.equal(box.any(), false)
    })
  }

  test(`a sealed ${name} whose check never answers fails after 180 seconds and never goes up plain`, async () => {
    const box = made(true)
    add(box)
    const check = await until(1)
    assert.match(check.path, /^\/api\/shield\/media\/check/)
    check.take()
    await pass(125)
    assert.equal(now(box)?.status, 'uploading')
    await pass(55)
    assert.deepEqual([now(box)?.status, attachError(box.now()), check.cut], ['error', 'could not reach the server', true])
    await pass(600)
    assert.equal(requests.length, 1)
    retry(box)
    assert.equal((await until(2)).path, check.path)
  })

  test(`a sealed ${name} whose file never answers fails after 180 seconds and never goes up plain`, async () => {
    const box = made(true)
    add(box)
    const check = await until(1)
    check.take()
    await check.answer(checked(kind))
    const blob = await until(2)
    assert.equal(blob.path, '/api/shield/blobs')
    blob.take()
    await pass(125)
    assert.equal(now(box)?.status, 'uploading')
    await pass(55)
    assert.deepEqual([now(box)?.status, attachError(box.now()), blob.cut], ['error', 'could not reach the server', true])
    await pass(600)
    assert.equal(requests.length, 2)
  })

  test(`a sealed ${name} goes up locked and ends ready`, async () => {
    const box = made(true)
    add(box)
    await (await until(1)).answer(checked(kind))
    const blobs = kind === 'video' ? 2 : 1
    for (let i = 1; i <= blobs; i += 1) {
      const blob = await until(i + 1)
      assert.equal(blob.path, '/api/shield/blobs')
      const bytes = new Uint8Array(await blob.body.arrayBuffer())
      assert.equal(bytes.length, BYTES.length + 16)
      assert.notDeepEqual(bytes.slice(0, 8), BYTES)
      await blob.answer(new Response(null, { status: 204 }))
    }
    assert.equal(now(box)?.status, 'ready')
    assert.ok(now(box)?.sealed)
    await pass(300)
    assert.deepEqual([requests.length, requests.some((one) => one.cut)], [1 + blobs, false])
  })
}

test('a sealed check whose answer is still coming in is not cut', async () => {
  const box = made(true)
  KINDS.picture.add(box)
  const check = await until(1)
  check.take()
  for (let i = 0; i < 3; i += 1) {
    await pass(170)
    check.onprogress?.()
  }
  assert.deepEqual([box.pictures()[0]?.status, check.cut], ['uploading', false])
})

test('a refused check says why and is not sent again', async () => {
  const box = made(true)
  KINDS.picture.add(box)
  await (await until(1)).answer(Response.json({ error: 'slow down' }, { status: 429 }))
  assert.equal(attachError(box.now()), 'slow down')
  assert.equal(requests.length, 1)
})

for (const sealed of [false, true]) {
  test(`a ${sealed ? 'sealed ' : ''}video may take ten minutes to convert while the server says it is at it, and its refusal is said`, async () => {
    const box = made(sealed)
    KINDS.video.add(box)
    const upload = await until(1)
    const send = waiting(box)
    upload.take()
    for (let i = 0; i < 60; i += 1) {
      await pass(10)
      upload.onprogress?.()
    }
    assert.deepEqual([box.video()?.status, box.video()?.progress, send.over, upload.cut], ['uploading', 1, false, false])
    upload.late = true
    await upload.answer(new Response('    {"status":400,"type":"application/json"}\n{"error":"video too long. 30 seconds at most"}'))
    assert.deepEqual([box.video()?.status, send.over, attachError(box.now())], ['error', true, 'video too long. 30 seconds at most'])
  })
}

test('a video whose late answer is cut short says so in words and can be sent again', async () => {
  const box = made(false)
  KINDS.video.add(box)
  const upload = await until(1)
  upload.take()
  upload.late = true
  await upload.answer(new Response('      '))
  assert.deepEqual([box.video()?.status, attachError(box.now())], ['error', 'could not send the video'])
  box.retryVideo()
  await (await until(2)).answer(Response.json(ID, { status: 201 }))
  assert.equal(box.video()?.status, 'ready')
})
