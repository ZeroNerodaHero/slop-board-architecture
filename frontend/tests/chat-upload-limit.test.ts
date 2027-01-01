import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'

const PROBES = {
  '/infra/chat-video.ts': 'export const readVideo = async () => ({ durationMs: 1000 }); export const videoOf = ({ id, poster }) => ({ id, poster })',
  '/infra/picture.ts': 'export const compressChatImage = async (file) => { await globalThis.shrinking; return file }',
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
const everSent = new Set<Xhr>()

class Xhr {
  status = 0
  responseText = ''
  response = new ArrayBuffer(0)
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
  onload?: () => void
  onerror?: () => void
  onprogress?: () => void
  onreadystatechange?: () => void
  readyState = 0
  account: string | undefined
  path = ''
  cut = false
  body = new Blob([])
  late = false
  private type = ''

  open(_: string, path: string) {
    this.path = path.split('?')[0]!
  }
  setRequestHeader(name: string, value: string) {
    if (name === 'x-page-account') this.account = value
  }
  getResponseHeader(name?: string) {
    return name === 'x-late' ? (this.late ? '1' : null) : this.type
  }
  abort() {
    this.cut = true
  }
  send(body: Blob) {
    this.body = body
    requests.push(this)
    everSent.add(this)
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
  starts() {
    this.late = true
    this.readyState = 2
    this.onreadystatechange?.()
    this.onprogress?.()
  }
  async drops() {
    Object.assign(this, { late: false, readyState: 4 })
    this.onreadystatechange?.()
    this.onerror?.()
    await settle()
  }
}

Object.assign(globalThis, { XMLHttpRequest: Xhr, location: { origin: 'http://localhost', pathname: '/' } })
globalThis.fetch = ((path: string, { body }: { body: Blob }) =>
  new Promise((done) => {
    if (path === '/api/errors') return done(Response.json(null))
    const xhr = new Xhr()
    xhr.open('POST', path)
    xhr.onload = () => done(new Response(xhr.response.byteLength ? xhr.response : null, { status: xhr.status, headers: { 'content-type': xhr.getResponseHeader() } }))
    xhr.send(body)
  })) as unknown as typeof fetch

const { Attachments, attachError, settledAttached } = await import('../src/infra/chat-attach.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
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
  picture: (file: Blob, onProgress: (sent: number) => void, stop: AbortSignal) => sealPicture(file, PLACE, onProgress, stop),
  video: (file: File, onProgress: (sent: number) => void, gone: AbortSignal, stop: AbortSignal) => sealVideo(file, PLACE, onProgress, gone, stop),
  voice: (blob: Blob, durationMs: number, peaks: number[] | undefined, onProgress: (sent: number) => void, stop: AbortSignal) => sealVoice(blob, durationMs, peaks, PLACE, onProgress, stop)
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
afterEach(async () => {
  for (const one of everSent) one.onerror?.()
  everSent.clear()
  await settle()
  mock.timers.reset()
})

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
      assert.equal(upload.cut, true)
      await upload.answer(sealed ? checked(kind) : Response.json(ID, { status: 201 }))
      assert.deepEqual([box.any(), requests.length], [false, 1])
    })

    const answerAll = async (upload: Xhr) => {
      await upload.answer(sealed ? checked(kind) : Response.json(ID, { status: 201 }))
      if (sealed) for (let i = requests.length; i <= (kind === 'video' ? 3 : 2); i += 1) await (await until(i)).answer(Response.json({ id: 'kept' }, { status: 201 }))
    }
    const keyOf = (box: Box) => now(box)!.key

    const GOES: Record<string, (box: Box) => void> = {
      'taken out': remove,
      'left with its chat': (box) => box.clear(),
      'left behind by a log out': () => store.set(meAtom, null),
      'left behind by another account': () => store.set(meAtom, 'cat'),
      'left behind while the page asks who is signed in': () => store.set(meAtom, undefined)
    }
    for (const [how, leave] of Object.entries(GOES))
      test(`a ${which} ${how} stops going up`, async () => {
        store.set(meAtom, 'ann')
        const box = made(sealed)
        add(box)
        const upload = await until(1)
        upload.take(0.3)
        assert.equal(upload.cut, false)
        leave(box)
        assert.equal(upload.cut, true)
        await settle()
        assert.ok(!now(box) || now(box)?.status === 'error')
        await pass(600)
        assert.equal(requests.length, 1)
      })

    if (sealed)
      for (const [how, leave] of Object.entries(GOES))
        test(`a ${which} ${how} after its check does not go up, or stops`, async () => {
          store.set(meAtom, 'ann')
          const box = made(sealed)
          add(box)
          await (await until(1)).answer(checked(kind))
          const blob = await until(2)
          leave(box)
          await settle()
          assert.equal(blob.cut, true)
          await blob.answer(Response.json({ id: 'kept' }, { status: 201 }))
          await pass(600)
          assert.equal(requests.length, 2)
          assert.notEqual(now(box)?.status, 'ready')
        })

    test(`a ${which} taken out in the moment its answer comes does no harm`, async () => {
      store.set(meAtom, 'ann')
      for (const first of ['answer', 'press']) {
        requests.length = 0
        const box = made(sealed)
        add(box)
        const upload = await until(1)
        const send = waiting(box)
        if (first === 'press') remove(box)
        const answered = upload.answer(sealed ? checked(kind) : Response.json(ID, { status: 201 }))
        if (first === 'answer') remove(box)
        await answered
        await settle()
        assert.deepEqual([box.any(), send.over, attachError(box.now()), requests.length], [false, true, null, 1])
        add(box)
        const next = await until(2)
        assert.equal(next.cut, false)
        assert.equal(now(box)?.status, 'uploading')
      }
    })

    test(`a ${which} already sent goes on when its chat is left`, async () => {
      store.set(meAtom, 'ann')
      const box = made(sealed)
      add(box)
      const upload = await until(1)
      const held = box.carry(new Set([keyOf(box)]))
      assert.equal(box.any(), false)
      box.clear()
      await settle()
      assert.equal(upload.cut, false)
      await answerAll(upload)
      assert.deepEqual([...held.pictures, held.video, held.voice].filter((one) => !!one).map((one) => one.status), ['ready'])
    })

    test(`a ${which} a sent message waits for goes on when the account leaves, and stops when it is taken out`, async () => {
      for (const held of [false, true]) {
        requests.length = 0
        store.set(meAtom, 'ann')
        const box = made(sealed)
        add(box)
        const upload = await until(1)
        const keys = new Set([keyOf(box)])
        const out = held ? box.carry(keys) : null
        let over = false
        void box.settle(() => out ?? box.pick(keys)).then(() => (over = true))
        for (const who of ['cat', null, 'ann']) store.set(meAtom, who)
        await settle()
        assert.deepEqual([upload.cut, over], [false, false])
        if (!held) {
          remove(box)
          await settle()
          assert.deepEqual([upload.cut, over], [true, true])
          continue
        }
        await answerAll(upload)
        assert.deepEqual([over, [...out!.pictures, out!.video, out!.voice].filter((one) => !!one).map((one) => one.status)], [true, ['ready']])
      }
    })

    test(`a ${which} of an unsent message stops when its channel is given up`, async () => {
      store.set(meAtom, 'ann')
      const box = made(sealed)
      add(box)
      const upload = await until(1)
      const held = box.carry(new Set([keyOf(box)]))
      assert.equal(upload.cut, false)
      box.drop(held)
      assert.equal(upload.cut, true)
    })

    test(`a ${which} of an unsent message goes on while another channel is open, and can still be taken out`, async () => {
      store.set(meAtom, 'ann')
      const box = made(sealed)
      add(box)
      const upload = await until(1)
      const held = box.carry(new Set([keyOf(box)]))
      add(box)
      const other = await until(2)
      remove(box)
      await settle()
      assert.deepEqual([upload.cut, other.cut], [false, true])
      box.put(held)
      upload.take(0.5)
      assert.deepEqual([now(box)?.status, upload.cut], ['uploading', false])
      remove(box)
      assert.equal(upload.cut, true)
    })

    test(`a ${which} of a message kept for later goes on, and stops once it is taken out`, async () => {
      store.set(meAtom, 'ann')
      for (const out of [false, true]) {
        requests.length = 0
        const box = made(sealed)
        add(box)
        const upload = await until(1)
        const kept = settledAttached(box.take())
        await settle()
        assert.equal(upload.cut, false)
        box.put(kept)
        assert.equal(now(box)?.status, 'error')
        if (out) remove(box)
        assert.equal(upload.cut, out)
        if (out) continue
        await answerAll(upload)
        assert.equal(now(box)?.status, 'ready')
      }
    })

    test(`a ${which} picked before the page knows who is signed in goes on, until that account leaves`, async () => {
      for (const leaves of [false, true]) {
        requests.length = 0
        store.set(meAtom, undefined)
        const box = made(sealed)
        add(box)
        const upload = await until(1)
        store.set(meAtom, 'ann')
        await settle()
        assert.equal(upload.cut, false)
        if (leaves) {
          store.set(meAtom, null)
          assert.equal(upload.cut, true)
          continue
        }
        await answerAll(upload)
        assert.equal(now(box)?.status, 'ready')
      }
    })
  }

  for (const [what, page] of [
    ['a web page', () => new Response('<!doctype html><title>log in</title>', { headers: { 'content-type': 'text/html' } })],
    ['an empty answer', () => new Response('')]
  ] as const) {
    test(`a ${name} that gets ${what} fails in plain words, and goes up again only on retry`, async () => {
      const box = made(false)
      add(box)
      await (await until(1)).answer(page())
      assert.deepEqual([now(box)?.status, attachError(box.now())], ['error', lost])
      await pass(600)
      assert.equal(requests.length, 1)
      retry(box)
      await (await until(2)).answer(Response.json(ID))
      assert.equal(now(box)?.status, 'ready')
    })

    test(`a sealed ${name} whose file gets ${what} is not taken as kept`, async () => {
      const box = made(true)
      add(box)
      await (await until(1)).answer(checked(kind))
      const blob = await until(2)
      assert.equal(blob.path, '/api/shield/blobs')
      await blob.answer(page())
      assert.deepEqual([now(box)?.status, attachError(box.now()), requests.length], ['error', 'could not reach the server', 2])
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

  for (const late of [false, true])
    test(`a sealed ${name} whose ${late ? 'late ' : ''}answer the browser hands over empty fails`, async () => {
      const box = made(true)
      add(box)
      const check = await until(1)
      const send = waiting(box)
      check.take()
      Object.assign(check, { status: 200, response: null, late })
      check.onload?.()
      await settle()
      if (requests.length === 2) {
        Object.assign(requests[1]!, { status: 200, response: null, late })
        requests[1]!.onload?.()
        await settle()
      }
      assert.deepEqual([now(box)?.status, send.over, attachError(box.now())], ['error', true, late ? 'could not reach the server' : "media couldn't be checked"])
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
      await blob.answer(Response.json({ id: 'kept' }, { status: 201 }))
    }
    assert.equal(now(box)?.status, 'ready')
    assert.ok(now(box)?.sealed)
    await pass(300)
    assert.deepEqual([requests.length, requests.some((one) => one.cut)], [1 + blobs, false])
  })
}

for (const sealed of [false, true]) {
  const which = sealed ? 'sealed picture' : 'picture'
  test(`one of two ${which}s of the same file taken out leaves the other alone`, async () => {
    store.set(meAtom, 'ann')
    const box = made(sealed)
    const file = new File([BYTES], 'a.gif', { type: 'image/gif' })
    box.addPictures([file, file])
    await until(2)
    const [first, second] = box.pictures()
    box.removePicture(first!.key)
    assert.deepEqual(requests.map((one) => one.cut), [true, false])
    await requests[1]!.answer(sealed ? checked('image') : Response.json(ID, { status: 201 }))
    if (sealed) await (await until(3)).answer(Response.json({ id: 'kept' }, { status: 201 }))
    assert.deepEqual(box.pictures().map((one) => [one.key, one.status]), [[second!.key, 'ready']])
  })

  test(`a ${which} taken out while it is made smaller is never sent`, async () => {
    store.set(meAtom, 'ann')
    const { promise, resolve } = Promise.withResolvers<void>()
    Object.assign(globalThis, { shrinking: promise })
    try {
      const box = made(sealed)
      KINDS.picture.add(box)
      await settle()
      KINDS.picture.remove(box)
      resolve()
      await settle()
      assert.deepEqual([requests.length, box.any()], [0, false])
    } finally {
      Object.assign(globalThis, { shrinking: undefined })
    }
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

const CUTS = {
  'the connection drops': (upload: Xhr) => upload.drops(),
  'the answer ends': (upload: Xhr) => upload.answer(new Response(' '))
}
const cutOff = async (upload: Xhr, how: (upload: Xhr) => Promise<void> = CUTS['the connection drops']) => {
  upload.take()
  upload.starts()
  await how(upload)
}
const LOST = { false: 'could not send the video', true: 'could not reach the server' }

for (const sealed of [false, true]) {
  const video = `${sealed ? 'sealed ' : ''}video`
  const taken = async (upload: Xhr) => {
    await upload.answer(sealed ? checked('video') : Response.json({ ...ID, id: 'second' }, { status: 201 }))
    if (sealed) for (const n of [3, 4]) await (await until(n)).answer(Response.json({ id: 'kept' }, { status: 201 }))
  }

  for (const [when, how] of Object.entries(CUTS)) {
    test(`a ${video} goes up once more by itself when ${when} while it converts, and the box still says converting`, async () => {
      const box = made(sealed)
      KINDS.video.add(box)
      const first = await until(1)
      const send = waiting(box)
      const seen: unknown[] = []
      const stop = store.sub(box.videoAtom, () => seen.push([box.video()?.status, box.video()?.progress]))
      await cutOff(first, how)
      const second = await until(2)
      assert.deepEqual([second.path, second.body, send.over], [first.path, first.body, false])
      second.take(0.2)
      second.take()
      await settle()
      assert.deepEqual(seen, [['uploading', 1]])
      await taken(second)
      stop()
      assert.deepEqual([box.video()?.status, send.over, attachError(box.now())], ['ready', true, null])
      if (!sealed) assert.equal(box.video()?.video?.id, 'second')
      await pass(600)
      assert.equal(requests.length, sealed ? 4 : 2)
    })
  }

  test(`a ${video} cut short twice says so and goes up again only on retry`, async () => {
    const box = made(sealed)
    KINDS.video.add(box)
    await cutOff(await until(1))
    await cutOff(await until(2))
    assert.deepEqual([box.video()?.status, attachError(box.now())], ['error', LOST[`${sealed}`]])
    await pass(600)
    assert.equal(requests.length, 2)
    box.retryVideo()
    await until(3)
  })

  test(`a ${video} the server never answers the second time ends after 180 seconds`, async () => {
    const box = made(sealed)
    KINDS.video.add(box)
    await cutOff(await until(1))
    const second = await until(2)
    second.take()
    await pass(179)
    assert.equal(box.video()?.status, 'uploading')
    await pass(1)
    assert.deepEqual([box.video()?.status, second.cut], ['error', true])
    await pass(600)
    assert.equal(requests.length, 2)
  })

  const ENDS: Record<string, (upload: Xhr) => Promise<void>> = {
    'the line is lost before any answer': (upload) => upload.drops(),
    'cloudflare gives up': (upload) => upload.answer(new Response(null, { status: 524 })),
    'the server cannot be reached': (upload) => upload.answer(new Response(null, { status: 502 })),
    'the server says late that it could not save it': (upload) => {
      upload.starts()
      return upload.answer(new Response(' {"status":502,"type":"application/json"}\n{"error":"could not save the video"}'))
    },
    'the server goes silent after it began to answer': async (upload) => {
      upload.starts()
      await pass(180)
      assert.equal(upload.cut, true)
    }
  }
  for (const [when, end] of Object.entries(ENDS)) {
    test(`a ${video} is not sent again by itself when ${when}`, async () => {
      const box = made(sealed)
      KINDS.video.add(box)
      const upload = await until(1)
      upload.take()
      await end(upload)
      assert.equal(box.video()?.status, 'error')
      await pass(600)
      assert.equal(requests.length, 1)
    })
  }

  const LEAVES: Record<string, (box: Box) => void> = {
    'taken out': (box) => box.removeVideo(),
    'left with its chat': (box) => box.clear(),
    'left behind by a log out': () => store.set(meAtom, null),
    'left behind by another account': () => store.set(meAtom, 'cat'),
    'left behind while the page asks who is signed in': () => store.set(meAtom, undefined)
  }
  for (const [what, leave] of Object.entries(LEAVES)) {
    test(`a ${video} ${what} is not sent again, and a second try under way stops`, async () => {
      store.set(meAtom, 'ann')
      const early = made(sealed)
      KINDS.video.add(early)
      const only = await until(1)
      leave(early)
      await cutOff(only)
      await pass(60)
      assert.equal(requests.length, 1)

      requests.length = 0
      store.set(meAtom, 'ann')
      const box = made(sealed)
      KINDS.video.add(box)
      await cutOff(await until(1))
      const second = await until(2)
      second.take()
      assert.equal(second.cut, false)
      leave(box)
      await settle()
      assert.equal(second.cut, true)
      assert.notEqual(box.video()?.status, 'uploading')
      await second.answer(sealed ? checked('video') : Response.json(ID, { status: 201 }))
      assert.notEqual(box.video()?.status, 'ready')
      assert.deepEqual(requests.map((one) => one.account), ['ann', 'ann'])
    })
  }

  test(`a ${video} sent before its chat was left goes up once more, but not for another account`, async () => {
    for (const other of [false, true]) {
      requests.length = 0
      store.set(meAtom, 'ann')
      const box = made(sealed)
      KINDS.video.add(box)
      const first = await until(1)
      const held = box.carry(new Set([box.video()!.key]))
      box.clear()
      await cutOff(first)
      const second = await until(2)
      if (other) store.set(meAtom, 'cat')
      await settle()
      assert.equal(second.cut, other)
      if (!other) await taken(second)
      assert.equal(held.video?.status, other ? 'error' : 'ready')
    }
  })
}

test('a second try refused because another tab changed the account is not sent again', async () => {
  store.set(meAtom, 'ann')
  const account = store.get(accountAtom)
  const box = made(false)
  KINDS.video.add(box)
  await cutOff(await until(1))
  await (await until(2)).answer(Response.json({ error: 'who you post as changed', code: 'post_as_changed' }, { status: 409 }))
  assert.deepEqual([box.video()?.status, attachError(box.now()), store.get(accountAtom)], ['error', 'who you post as changed', account])
  await pass(600)
  assert.equal(requests.length, 2)
})
