import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const SIZE = 1000
const requests: Upload[] = []

class Upload {
  cut = false
  readonly path: string
  private readonly sent: (bytes: number) => void
  private readonly done: (id: string) => void
  private readonly lost: () => void

  constructor(path: string, sent: (bytes: number) => void, done: (id: string) => void, lost: () => void) {
    this.path = path
    this.sent = sent
    this.done = done
    this.lost = lost
    requests.push(this)
  }

  take(bytes: number) {
    this.sent(bytes)
  }

  answer(id: string) {
    this.done(id)
  }

  drop() {
    this.lost()
  }
}

class Xhr {
  status = 0
  responseText = ''
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
  onload?: () => void
  onerror?: () => void
  private path = ''
  private request: Upload | null = null

  open(_: string, path: string) {
    this.path = path
  }

  setRequestHeader() {}

  abort() {
    if (this.request) this.request.cut = true
  }

  send() {
    this.request = new Upload(
      this.path,
      (loaded) => this.upload.onprogress?.({ lengthComputable: true, loaded, total: SIZE }),
      (id) => {
        Object.assign(this, { status: 201, responseText: JSON.stringify({ id }) })
        this.onload?.()
      },
      () => this.onerror?.()
    )
  }
}

Object.assign(globalThis, { XMLHttpRequest: Xhr })
globalThis.fetch = ((path: string) =>
  new Promise((done, lost) => {
    new Upload(path, () => undefined, (id) => done(Response.json({ id }, { status: 201 })), () => lost(new TypeError('Failed to fetch')))
  })) as typeof fetch

const { uploadAudio, uploadFile, uploadImage } = await import('../src/contracts/board-uploads.ts')
const { NoAnswer } = await import('../src/infra/ask-beside.ts')

const settle = () => new Promise((next) => setImmediate(next))
const pass = async (seconds: number) => {
  for (let i = 0; i < seconds; i += 1) mock.timers.tick(1000)
  await settle()
}
const asleep = async (seconds: number) => {
  mock.timers.tick(seconds * 1000)
  await settle()
}

function endOf(sent: Promise<{ id: string }>) {
  const end: { now: unknown } = { now: 'sending' }
  sent.then(
    ({ id }) => (end.now = id),
    (err: unknown) => (end.now = err instanceof NoAnswer ? 'gave up' : 'lost')
  )
  return end
}

const file = new File([new Uint8Array(SIZE)], 'a.png', { type: 'image/png' })
const picture = () => {
  const end = endOf(uploadImage(file))
  return { end, server: requests.at(-1)! }
}

beforeEach(() => {
  requests.length = 0
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
})
afterEach(() => mock.timers.reset())

for (const [name, send] of [['picture', () => uploadImage(file)], ['file', () => uploadFile(file)], ['voice message', () => uploadAudio(file, [1])]] as const) {
  test(`a ${name} the server takes and never answers fails after 180 seconds`, async () => {
    const end = endOf(send())
    requests[0]!.take(SIZE)
    await pass(179)
    assert.equal(end.now, 'sending')
    await pass(1)
    assert.equal(end.now, 'gave up')
    assert.equal(requests[0]!.cut, true)
    assert.equal(requests.length, 1)
  })

  test(`a ${name} answered after 125 seconds is not cut`, async () => {
    const end = endOf(send())
    requests[0]!.take(SIZE)
    await pass(125)
    requests[0]!.answer('late')
    await settle()
    assert.equal(end.now, 'late')
    await pass(300)
    assert.equal(requests[0]!.cut, false)
  })
}

test('an upload that stops halfway fails after 45 seconds', async () => {
  const { end, server } = picture()
  server.take(SIZE / 2)
  await pass(44)
  assert.equal(end.now, 'sending')
  await pass(1)
  assert.equal(end.now, 'gave up')
})

test('a slow upload that keeps moving is never cut', async () => {
  const { end, server } = picture()
  for (let sent = 1; sent <= 20; sent += 1) {
    await pass(40)
    server.take((SIZE * sent) / 20)
  }
  await pass(170)
  server.answer('slow')
  await settle()
  assert.equal(end.now, 'slow')
})

test('an upload waiting behind another one is not cut while that one moves', async () => {
  const first = picture()
  const second = picture()
  for (let sent = 1; sent <= 10; sent += 1) {
    await pass(30)
    first.server.take(sent * 10)
  }
  assert.equal(second.end.now, 'sending')
  await pass(45)
  assert.equal(second.end.now, 'gave up')
})

test('a finished or lost upload no longer holds the others back or gets cut', async () => {
  const done = picture()
  const lost = picture()
  done.server.answer('one')
  lost.server.drop()
  await settle()
  assert.deepEqual([done.end.now, lost.end.now], ['one', 'lost'])
  await pass(400)
  assert.deepEqual([done.server.cut, lost.server.cut], [false, false])
})

test('a page that slept gives the answer time to come in', async () => {
  const { end, server } = picture()
  server.take(SIZE)
  await pass(10)
  await asleep(3600)
  assert.equal(end.now, 'sending')
  server.answer('awake')
  await settle()
  assert.equal(end.now, 'awake')
})

test('a page that slept still gives up when no answer comes', async () => {
  const { end, server } = picture()
  server.take(SIZE)
  await asleep(3600)
  await pass(180)
  assert.equal(end.now, 'gave up')
})

test('an answer after giving up changes nothing', async () => {
  const { end, server } = picture()
  server.take(SIZE)
  await pass(180)
  server.answer('too late')
  await settle()
  assert.equal(end.now, 'gave up')
})
