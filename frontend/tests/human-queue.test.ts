import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mock, test } from 'node:test'

import { HUMAN_FAILED, HUMAN_GONE, HUMAN_WAIT_MS, humanQueue } from '../src/app/board/human-queue.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

function setup() {
  const seen = { waiting: [] as boolean[], used: 0, retry: 0 }
  const queue = humanQueue({
    waiting: (now) => seen.waiting.push(now),
    used: () => (seen.used += 1),
    retry: () => (seen.retry += 1)
  })
  return { queue, seen }
}

const outcome = (wait: Promise<string | undefined>) => {
  const state: { token?: string; err?: unknown; done: boolean } = { done: false }
  wait.then(
    (token) => Object.assign(state, { token, done: true }),
    (err: unknown) => Object.assign(state, { err, done: true })
  )
  return state
}

const flush = () => new Promise((done) => setImmediate(done))

test('take waits for the next token and asks for a fresh one after', async () => {
  const { queue, seen } = setup()
  const wait = queue.take()
  assert.deepEqual(seen.waiting, [true])
  queue.token('t1')
  assert.equal(await wait, 't1')
  assert.equal(seen.used, 1)
  assert.deepEqual(seen.waiting, [true, false])
})

test('a token that came early is handed out at once', async () => {
  const { queue, seen } = setup()
  queue.token('early')
  assert.equal(await queue.take(), 'early')
  assert.equal(seen.used, 1)
  assert.deepEqual(seen.waiting, [])
})

test('each take gets its own token', async () => {
  const { queue } = setup()
  const first = queue.take()
  const second = queue.take()
  queue.token('a')
  queue.token('b')
  assert.deepEqual(await Promise.all([first, second]), ['a', 'b'])
})

test('a widget that never answers ends the wait after the cap', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, seen } = setup()
  const state = outcome(queue.take())
  mock.timers.tick(HUMAN_WAIT_MS - 1)
  await flush()
  assert.equal(state.done, false)
  mock.timers.tick(1)
  await flush()
  assert.equal(state.err, HUMAN_FAILED)
  assert.equal(HUMAN_FAILED.message, 'human check failed. try again')
  assert.deepEqual(seen.waiting, [true, false])
  const again = queue.take()
  assert.equal(seen.retry, 1)
  queue.token('t2')
  assert.equal(await again, 't2')
})

test('the cap waits while the person is asked to click', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue } = setup()
  const state = outcome(queue.take())
  queue.asked(true)
  mock.timers.tick(HUMAN_WAIT_MS * 3)
  await flush()
  assert.equal(state.done, false)
  queue.asked(false)
  queue.token('clicked')
  await flush()
  assert.equal(state.token, 'clicked')
})

test('the cap starts again once the click is done', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue } = setup()
  const state = outcome(queue.take())
  queue.asked(true)
  queue.asked(false)
  mock.timers.tick(HUMAN_WAIT_MS)
  await flush()
  assert.equal(state.err, HUMAN_FAILED)
})

test('the check moving into the dialog gets a full wait of its own', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue } = setup()
  const state = outcome(queue.take())
  mock.timers.tick(HUMAN_WAIT_MS - 5)
  queue.moved()
  mock.timers.tick(HUMAN_WAIT_MS - 1)
  await flush()
  assert.equal(state.done, false)
  queue.asked(true)
  mock.timers.tick(HUMAN_WAIT_MS * 2)
  await flush()
  assert.equal(state.done, false)
  queue.token('clicked')
  await flush()
  assert.equal(state.token, 'clicked')
})

test('a token in time stops the cap', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue } = setup()
  const first = outcome(queue.take())
  queue.token('t1')
  mock.timers.tick(HUMAN_WAIT_MS * 2)
  await flush()
  assert.equal(first.token, 't1')
})

test('a widget that fails to render ends the wait and is mounted again next time', async () => {
  const { queue, seen } = setup()
  const state = outcome(queue.take())
  queue.lose()
  await flush()
  assert.equal(state.err, HUMAN_GONE)
  const again = outcome(queue.take())
  assert.equal(seen.retry, 1)
  queue.stop()
  await flush()
  assert.equal(again.err, HUMAN_GONE)
})

test('a failed or expired check ends the wait with the short words', async () => {
  const { queue } = setup()
  const state = outcome(queue.take())
  queue.token(null)
  await flush()
  assert.equal(state.err, HUMAN_FAILED)
})

test('cancel ends the wait quietly, and signing in lets every wait through', async () => {
  const { queue } = setup()
  const cancelled = outcome(queue.take())
  queue.stop()
  await flush()
  assert.equal(cancelled.err, HUMAN_GONE)
  const freed = queue.take()
  queue.free()
  assert.equal(await freed, undefined)
})

test('signing in ends the wait and drops a held token', async () => {
  const { queue, seen } = setup()
  queue.token('old')
  const freed = queue.take()
  assert.equal(await freed, 'old')
  const waiting = queue.take()
  queue.free()
  assert.equal(await waiting, undefined)
  assert.equal(seen.waiting.at(-1), false)
  queue.token('kept')
  queue.free()
  const next = outcome(queue.take())
  await flush()
  assert.equal(next.done, false)
  queue.stop()
})

test('the hook runs every wait through the queue and wires render failures to it', () => {
  const human = read('app/board/human.tsx')
  const turnstile = read('shared-components/Turnstile.tsx')
  assert.match(human, /humanQueue\(/)
  assert.match(human, /onFail=\{queue\.lose\}/)
  assert.match(human, /useEffect\(\(\) => queue\.stop, \[queue\]\)/)
  assert.match(human, /setClicky\(true\)\s+queue\.moved\(\)/)
  assert.match(human, /if \(inSight\.current\) queue\.stop\(\)/)
  assert.match(turnstile, /setFailed\(true\);\s+onFailRef\.current\?\.\(\);/)
})
