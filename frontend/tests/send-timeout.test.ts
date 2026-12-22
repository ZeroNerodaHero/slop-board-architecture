import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

const { uploadAudio, uploadFile, uploadImage } = await import('../src/contracts/board-uploads.ts')
const { openThread } = await import('../src/contracts/open-thread.ts')
const { postReply } = await import('../src/contracts/post-reply.ts')
const { ApiError } = await import('../src/infra/api.ts')

const SHORT_MS = 150
const LATE_MS = SHORT_MS * 3
const HUNG_MS = SHORT_MS * 6

let answer: (res: ServerResponse) => void = () => {}
let limits: number[] = []

const server = createServer((req, res) => {
  req.resume()
  req.on('end', () => answer(res))
})
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const realFetch = globalThis.fetch
const realTimeout = AbortSignal.timeout
globalThis.fetch = ((path: string, init?: RequestInit) => realFetch(new URL(path, base), init)) as typeof fetch
AbortSignal.timeout = (ms) => {
  limits.push(ms)
  return realTimeout.call(AbortSignal, SHORT_MS)
}

after(() => {
  globalThis.fetch = realFetch
  AbortSignal.timeout = realTimeout
  server.closeAllConnections()
  server.close()
})

beforeEach(() => {
  limits = []
})

const made = JSON.stringify({ id: 'up-1', post: { id: 1 }, thread: { slug: 's' } })
const silent = () => {}
const cutShort = (res: ServerResponse) => {
  res.writeHead(201, { 'content-type': 'application/json' })
  res.write(made.slice(0, 10))
}
const late = (res: ServerResponse) => void setTimeout(() => res.writeHead(201, { 'content-type': 'application/json' }).end(made), LATE_MS)

const sends = {
  reply: () => postReply('tech', 'fan', { text: 'hi', imageIds: [] }, 'key-1'),
  thread: () => openThread('tech', { subject: 's', text: '', imageIds: ['i'] }, 'key-2')
}

async function endOf(sent: Promise<unknown>): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const hung = new Promise((done) => {
    timer = setTimeout(() => done('still sending'), HUNG_MS)
  })
  try {
    return await Promise.race([sent.then(() => 'sent', (err: unknown) => err), hung])
  } finally {
    clearTimeout(timer)
  }
}

for (const [name, send] of Object.entries(sends)) {
  for (const [how, reply] of Object.entries({ 'never answers': silent, 'stops halfway through the answer': cutShort })) {
    test(`a ${name} ends after 30 seconds when the server ${how}`, async () => {
      answer = reply
      const end = await endOf(send())
      assert.notEqual(end, 'still sending')
      assert.ok(end instanceof Error)
      assert.ok(!(end instanceof ApiError))
      assert.deepEqual(limits, [30_000])
    })
  }
}

test('an error that is no server answer reads as a lost connection', () => {
  const failure = readFileSync(new URL('../src/app/board/failure.tsx', import.meta.url), 'utf8')
  assert.match(failure, /const OFFLINE = 'could not reach the server'/)
  assert.match(failure, /return err instanceof ApiError && [^\n]+ \? BROKE : OFFLINE\n/)
})

test('a slow upload has no time limit', async () => {
  answer = late
  const file = new File(['x'], 'clip.mp4', { type: 'video/mp4' })
  const ends = await Promise.all([uploadImage(file), uploadFile(file), uploadAudio(file, [1])].map(endOf))
  assert.deepEqual(ends, ['sent', 'sent', 'sent'])
  assert.deepEqual(limits, [])
})
