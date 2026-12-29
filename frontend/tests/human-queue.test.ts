import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mock, test } from 'node:test'

import { HUMAN_BROKEN, HUMAN_FAILED, HUMAN_FRESH_MS, HUMAN_GONE, HUMAN_TOKEN_MS, HUMAN_WAIT_MS, humanQueue } from '../src/app/board/human-queue.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

function setup() {
  const seen = { waiting: [] as boolean[], used: 0, retry: 0 }
  const queue = humanQueue({
    waiting: (now) => seen.waiting.push(now),
    used: () => (seen.used += 1),
    retry: () => (seen.retry += 1)
  })
  const w = queue.widget()
  return { queue, seen, w }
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
  const { queue, seen, w } = setup()
  const wait = queue.take()
  assert.deepEqual(seen.waiting, [true])
  w.token('t1')
  assert.equal(await wait, 't1')
  assert.equal(seen.used, 1)
  assert.deepEqual(seen.waiting, [true, false])
})

test('a token that came early is handed out at once', async () => {
  const { queue, seen, w } = setup()
  w.token('early')
  assert.equal(await queue.take(), 'early')
  assert.equal(seen.used, 1)
  assert.deepEqual(seen.waiting, [])
})

test('each take gets its own token', async () => {
  const { queue, w } = setup()
  const first = queue.take()
  const second = queue.take()
  w.token('a')
  w.token('b')
  assert.deepEqual(await Promise.all([first, second]), ['a', 'b'])
})

test('a widget that never answers ends the wait after the cap', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, seen, w } = setup()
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
  w.token('stale')
  queue.widget().token('t2')
  assert.equal(await again, 't2')
})

test('the cap waits while the person is asked to click', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, w } = setup()
  const state = outcome(queue.take())
  w.asked(true)
  mock.timers.tick(HUMAN_WAIT_MS * 3)
  await flush()
  assert.equal(state.done, false)
  w.asked(false)
  w.token('clicked')
  await flush()
  assert.equal(state.token, 'clicked')
})

test('the cap starts again once the click is done', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, w } = setup()
  const state = outcome(queue.take())
  w.asked(true)
  w.asked(false)
  mock.timers.tick(HUMAN_WAIT_MS)
  await flush()
  assert.equal(state.err, HUMAN_FAILED)
})

test('the check moving into the dialog gets a full wait of its own', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, w } = setup()
  const state = outcome(queue.take())
  mock.timers.tick(HUMAN_WAIT_MS - 5)
  w.moved()
  mock.timers.tick(HUMAN_WAIT_MS - 1)
  await flush()
  assert.equal(state.done, false)
  w.asked(true)
  mock.timers.tick(HUMAN_WAIT_MS * 2)
  await flush()
  assert.equal(state.done, false)
  w.token('clicked')
  await flush()
  assert.equal(state.token, 'clicked')
})

test('a token in time stops the cap', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, w } = setup()
  const first = outcome(queue.take())
  w.token('t1')
  mock.timers.tick(HUMAN_WAIT_MS * 2)
  await flush()
  assert.equal(first.token, 't1')
})

test('a widget that fails to render ends the wait and is mounted again next time', async () => {
  const { queue, seen } = setup()
  const state = outcome(queue.take())
  queue.lose()
  await flush()
  assert.equal(state.err, HUMAN_BROKEN)
  assert.equal(HUMAN_BROKEN.message, 'human check did not load')
  const again = outcome(queue.take())
  assert.equal(seen.retry, 1)
  queue.end()
  await flush()
  assert.equal(again.err, HUMAN_GONE)
})

test('a failed or expired check ends the wait with the short words', async () => {
  const { queue, w } = setup()
  const state = outcome(queue.take())
  w.token(null)
  await flush()
  assert.equal(state.err, HUMAN_FAILED)
})

test('cancel ends the wait quietly, and signing in lets every wait through', async () => {
  const { queue } = setup()
  const cancelled = outcome(queue.take())
  queue.cancel()
  await flush()
  assert.equal(cancelled.err, HUMAN_GONE)
  const freed = queue.take()
  queue.free()
  assert.equal(await freed, undefined)
})

test('signing in ends the wait, drops a held token, and lets the rest of the send through', async () => {
  const { queue, seen, w } = setup()
  w.token('old')
  const freed = queue.take()
  assert.equal(await freed, 'old')
  const waiting = queue.take()
  queue.free()
  assert.equal(await waiting, undefined)
  assert.equal(seen.waiting.at(-1), false)
  const later = outcome(queue.take())
  await flush()
  assert.equal(later.done, true)
  assert.equal(later.token, undefined)
  queue.close()
  const signedOut = outcome(queue.take())
  await flush()
  assert.equal(signedOut.done, false)
  queue.end()
})

test('the hook runs every wait through the queue and wires render failures to it', () => {
  const human = read('app/board/human.tsx')
  const turnstile = read('shared-components/Turnstile.tsx')
  assert.match(human, /humanQueue\(/)
  assert.match(human, /onFail=\{handlers\.lose\}/)
  assert.match(human, /queue\.begin\(\)\s+return queue\.end/)
  assert.match(human, /if \(exempt\) queue\.free\(\)\s+else queue\.close\(\)/)
  assert.match(human, /const token = queue\.take\(\)\s+if \(typeof store\.get\(meAtom\) !== 'string'\) loadTurnstileConfig\(\)\.catch\(queue\.refuse\)\s+return token/)
  assert.match(human, /handlers\.moved\(\)\s+setClicky\(true\)/)
  assert.match(human, /if \(!inSight\.current\) return\s+queue\.cancel\(\)\s+setSitting/)
  assert.match(human, /onGone=\{queue\.forget\}/)
  assert.match(turnstile, /setFailed\(true\);\s+onFailRef\.current\?\.\(\);/)
})

function widgetLike(queue: ReturnType<typeof humanQueue>, reissues: boolean) {
  let n = 0
  let made = 0
  const mount = () => {
    const handlers = queue.widget()
    const id = ++n
    setTimeout(() => handlers.token(`first-${id}`), 300)
    return { handlers, id }
  }
  let live = mount()
  return {
    used: () => {
      const { handlers, id } = live
      if (reissues) setTimeout(() => handlers.token(`again-${id}-${++made}`), 300)
    },
    retry: () => {
      live = mount()
    },
    get current() {
      return live
    }
  }
}

function driven(reissues: boolean) {
  const seen = { waiting: [] as boolean[], used: 0, retry: 0 }
  let widget: ReturnType<typeof widgetLike> | null = null
  const queue = humanQueue({
    waiting: (now) => seen.waiting.push(now),
    used: () => {
      seen.used += 1
      widget?.used()
    },
    retry: () => {
      seen.retry += 1
      widget?.retry()
    }
  })
  widget = widgetLike(queue, reissues)
  return { queue, seen, widget }
}

test('a reset that never gives a new token is replaced by a fresh widget, so a post after an upload goes through', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, seen } = driven(false)
  const upload = outcome(queue.take())
  mock.timers.tick(300)
  await flush()
  assert.equal(upload.token, 'first-1')
  const post = outcome(queue.take())
  mock.timers.tick(HUMAN_FRESH_MS - 1)
  await flush()
  assert.equal(post.done, false)
  mock.timers.tick(1)
  assert.equal(seen.retry, 1)
  mock.timers.tick(300)
  await flush()
  assert.equal(post.token, 'first-2')
})

test('three uploads and a post each get their own token in order, whether or not reset gives one', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  for (const reissues of [true, false]) {
    const { queue } = driven(reissues)
    const got: string[] = []
    for (let i = 0; i < 4; i++) {
      const state = outcome(queue.take())
      for (let step = 0; step < 20 && !state.done; step++) {
        mock.timers.tick(500)
        await flush()
      }
      assert.equal(state.err, undefined)
      got.push(state.token ?? '')
    }
    assert.equal(new Set(got).size, 4)
  }
})

test('a second wait queued behind the first is not failed when the first token is used', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue } = driven(false)
  const first = outcome(queue.take())
  const second = outcome(queue.take())
  mock.timers.tick(300)
  await flush()
  assert.equal(first.token, 'first-1')
  assert.equal(second.done, false)
  mock.timers.tick(HUMAN_FRESH_MS)
  mock.timers.tick(300)
  await flush()
  assert.equal(second.token, 'first-2')
})

test('callbacks from a removed widget do nothing', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, seen } = setup()
  const old = queue.widget()
  const state = outcome(queue.take())
  old.moved()
  const fresh = queue.widget()
  fresh.asked(true)
  old.token(null)
  old.asked(false)
  old.lose()
  mock.timers.tick(HUMAN_WAIT_MS * 2)
  await flush()
  assert.equal(state.done, false)
  fresh.token('clicked')
  await flush()
  assert.equal(state.token, 'clicked')
  assert.equal(seen.retry, 0)
})

test('the widget asks for a quiet reset and ignores callbacks once removed', () => {
  const human = read('app/board/human.tsx')
  const turnstile = read('shared-components/Turnstile.tsx')
  assert.match(human, /useMemo\(\(\) => queue\.widget\(\), \[queue, tries, inDialog, sitting\]\)/)
  assert.match(human, /resetKey=\{round\} quietReset/)
  assert.match(turnstile, /if \(!quietReset\) onTokenRef\.current\(null\);/)
  assert.match(turnstile, /if \(!gone\) onTokenRef\.current\(token\);/)
  assert.equal(turnstile.match(/if \(gone\) return;\n\s+setAsking/g)?.length, 2)
})

test('a widget that asks after its wait was capped cannot switch the cap off for the next wait', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, seen } = setup()
  const first = queue.widget()
  const one = outcome(queue.take())
  mock.timers.tick(HUMAN_WAIT_MS)
  await flush()
  assert.equal(one.err, HUMAN_FAILED)
  first.asked(true)
  const two = outcome(queue.take())
  assert.equal(seen.retry, 1)
  queue.widget()
  mock.timers.tick(HUMAN_WAIT_MS)
  await flush()
  assert.equal(two.err, HUMAN_FAILED)
})

test('a send that was waiting when the person signed in gets through on its next take', async () => {
  const { queue, w } = setup()
  const upload = outcome(queue.take())
  w.token('t1')
  await flush()
  assert.equal(upload.token, 't1')
  queue.free()
  const post = outcome(queue.take())
  await flush()
  assert.equal(post.done, true)
  assert.equal(post.err, undefined)
  assert.equal(post.token, undefined)
})

test('cancel ends only the wait the dialog was opened for, and the next wait keeps its cap', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { queue, seen, w } = setup()
  const friend = outcome(queue.take())
  w.asked(true)
  const post = outcome(queue.take())
  queue.cancel()
  await flush()
  assert.equal(friend.err, HUMAN_GONE)
  assert.equal(post.done, false)
  assert.equal(seen.waiting.at(-1), true)
  const again = queue.widget()
  again.asked(true)
  again.token('clicked')
  await flush()
  assert.equal(post.token, 'clicked')
  const capped = outcome(queue.take())
  queue.widget()
  mock.timers.tick(HUMAN_WAIT_MS)
  await flush()
  assert.equal(capped.err, HUMAN_FAILED)
})

test('a token from a removed widget, or one older than four minutes, is never handed out', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  const { queue, seen, w } = setup()
  w.token('minted')
  queue.forget()
  const first = outcome(queue.take())
  await flush()
  assert.equal(first.done, false)
  const next = queue.widget()
  next.token('fresh')
  await flush()
  assert.equal(first.token, 'fresh')
  next.token('held')
  mock.timers.tick(HUMAN_TOKEN_MS + 1)
  const late = outcome(queue.take())
  await flush()
  assert.equal(late.done, false)
  assert.equal(seen.used, 1)
  next.token('aged')
  await flush()
  assert.equal(late.done, false)
  queue.widget().token('new')
  await flush()
  assert.equal(late.token, 'new')
})

test('a token that ages out is replaced at once, and the old widget expiring cannot fail the wait', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  const { queue, seen, w } = setup()
  w.token('held')
  mock.timers.tick(HUMAN_TOKEN_MS + 1)
  const wait = outcome(queue.take())
  assert.equal(seen.retry, 1)
  w.token(null)
  w.asked(true)
  await flush()
  assert.equal(wait.done, false)
  const fresh = queue.widget()
  fresh.token('fresh')
  await flush()
  assert.equal(wait.token, 'fresh')
})
