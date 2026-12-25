import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, link, pass, says, setStage, settle } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

interface Sent {
  path: string
  at: number
  who: string | null
  cache: RequestCache | undefined
  cut: boolean
}
interface Pace {
  first?: number
  every: number
  pieces: number
}
type Fate = 'never' | 'down' | Pace

const SLOW: Pace = { every: 2_000, pieces: 8 }
const AT_ONCE: Pace = { every: 0, pieces: 1 }
const friendOf = (name: string) => ({ name, verified: true, avatar: null, bio: 'words '.repeat(20), presence: 'online', followed_at: '2026-11-02T00:00:00Z', mutual: true, following: true })
let friendsOf: Record<string, string[]> = {}
let who: string | null = 'ann'
let fate: (nth: number, path: string) => Fate = () => SLOW
let sent: Sent[] = []

const inPieces = (body: unknown, { every, pieces }: Pace, signal: AbortSignal | null | undefined) => {
  const text = new TextEncoder().encode(JSON.stringify(body))
  const size = Math.ceil(text.length / pieces)
  let at = 0
  let timer: ReturnType<typeof setTimeout>
  const stream = new ReadableStream<Uint8Array>({
    start(line) {
      const next = () => {
        line.enqueue(text.slice(at, (at += size)))
        if (at >= text.length) return line.close()
        timer = setTimeout(next, every)
      }
      next()
      signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        if (at < text.length) line.error(signal.reason)
      })
    }
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
}
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const path = String(input)
  const [, name, act] = path.match(/^\/api\/users\/(\w+)\/(follow|unfollow)$/) ?? []
  if (name && who) {
    const rest = friendsOf[who]!.filter((friend) => friend !== name)
    friendsOf[who] = act === 'follow' ? [...rest, name] : rest
    return says(200, null)
  }
  if (path === '/api/anon-requests/7/accept' && who) {
    friendsOf[who] = [...friendsOf[who]!, 'eve']
    return says(200, { name: 'eve' })
  }
  if (!/^\/api\/(following|search)/.test(path)) return says(200, path === '/api/dms' ? [] : path === '/api/me' ? { name: who } : {})
  const ask: Sent = { path, at: Date.now(), who, cache: init?.cache, cut: false }
  const what = fate(sent.push(ask) - 1, path)
  const list = who && friendsOf[who]!.map(friendOf)
  const signal = init?.signal
  const stopped = new Promise<never>((_, stop) =>
    signal?.addEventListener('abort', () => {
      ask.cut = true
      stop(signal.reason)
    })
  )
  stopped.catch(() => undefined)
  if (what === 'never') return stopped
  if (what === 'down') return down()
  if (what.first) await Promise.race([stopped, new Promise((done) => setTimeout(done, what.first))])
  if (path.startsWith('/api/search')) return inPieces([friendOf('cat')], what, signal)
  return list ? inPieces(list, what, signal) : says(401, { error: 'log in' })
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { catchUpFollowing, follow, followingAtom, followingFailedAtom, forgetFollowing, loadFollowing, retryFollowing, searchResultsAtom, setSearchQuery } = await import('../src/infra/atoms/follow-atoms.ts')
const { closeAllDms, dmActiveAtom, dmOpenAtom } = await import('../src/infra/atoms/dm-atoms.ts')
const { acceptRequest } = await import('../src/infra/friend-asks.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')

const MANY = Array.from({ length: 40 }, (_, i) => `cat${i}`)
const friends = () => store.get(followingAtom)?.map((f) => f.name)
const hits = () => store.get(searchResultsAtom).hits.map((hit) => hit.name)
const chat = () => (store.get(dmOpenAtom) ? store.get(dmActiveAtom) : null)
const times = () => sent.map((ask) => ask.at - sent[0]!.at)
const become = (name: string | null) => {
  who = name
  tellLogin(name ? 'in' : 'out')
  store.set(meAtom, name)
  closeAllDms()
  forgetFollowing()
  void loadFollowing()
}
const watched = () => {
  const seen = new Set<string>()
  const stop = store.sub(followingAtom, () => friends()?.forEach((name) => seen.add(name)))
  return { seen: () => [...seen], stop }
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  who = 'ann'
  friendsOf = { ann: [...MANY], bob: ['dan'] }
  fate = () => SLOW
  store.set(viewerUnsureAtom, false)
  store.set(meAtom, 'ann')
  forgetFollowing()
  sent = []
})
afterEach(async () => {
  store.set(meAtom, null)
  forgetFollowing()
  closeAllDms()
  await pass(61_000)
})

test('a list of friends that arrives for 14 seconds is asked for once and ends whole', async () => {
  void loadFollowing()
  await pass(13_000)
  assert.equal(friends(), undefined)
  await pass(47_000)
  assert.equal(sent.length, 1)
  assert.deepEqual(friends(), MANY)
  assert.equal(store.get(followingFailedAtom), false)
})

test('a search that arrives for 14 seconds is asked once and shown', async () => {
  setSearchQuery('cat')
  await pass(60_000)
  assert.equal(sent.length, 1)
  assert.deepEqual(hits(), ['cat'])
})

for (const [what, begin, shown] of [
  ['the list of friends', () => void loadFollowing(), () => friends()?.length === MANY.length],
  ['a search', () => setSearchQuery('cat'), () => hits().length === 1]
] as const) {
  test(`${what} asked for again after a failure is waited for as well`, async () => {
    fate = (nth) => (nth === 0 ? 'down' : SLOW)
    begin()
    await pass(60_000)
    assert.equal(sent.length, 2)
    assert.ok(shown())
  })

  test(`${what} that never starts gets a second ask beside it after 20 seconds`, async () => {
    fate = (nth) => (nth === 0 ? 'never' : SLOW)
    begin()
    await pass(19_000)
    assert.equal(sent.length, 1)
    await pass(20_000)
    assert.deepEqual(times().map((ms) => Math.round(ms / 1_000)), [0, 20])
    assert.deepEqual(sent.map((ask) => ask.cache), [undefined, 'no-store'])
    assert.deepEqual(sent.map((ask) => ask.cut), [true, false])
    assert.ok(shown())
    await pass(60_000)
    assert.equal(sent.length, 2)
  })

  test(`${what} that stops halfway is cut after 30 silent seconds and asked for again`, async () => {
    fate = (nth) => (nth === 0 ? { every: 1_000_000, pieces: 8 } : AT_ONCE)
    begin()
    await pass(29_000)
    assert.equal(sent.length, 1)
    await pass(5_000)
    assert.equal(sent.length, 2)
    assert.ok(sent[0]!.cut && shown())
  })

  test(`${what} is asked for again when the connection comes back during the last silent try`, async () => {
    fate = () => 'never'
    begin()
    await pass(150_000)
    assert.equal(sent.length, 6)
    link(false)
    link(true)
    fate = () => AT_ONCE
    await pass(40_000)
    assert.equal(sent.length, 7)
    assert.ok(shown())
  })
}

test('a silent list says "could not load" after 10 seconds as before, one that is arriving does not', async () => {
  fate = () => 'never'
  void loadFollowing()
  await pass(9_000)
  assert.equal(store.get(followingFailedAtom), false)
  await pass(2_000)
  assert.equal(store.get(followingFailedAtom), true)
  forgetFollowing()
  fate = () => SLOW
  void loadFollowing()
  await pass(12_000)
  assert.equal(store.get(followingFailedAtom), false)
})

for (const [what, before, silent, cuts] of [
  ['the first ask', [], 11_000, 1],
  ['the first ask and the one beside it', [], 25_000, 2],
  ['a repeated ask', ['down'], 15_000, 1]
] as [string, Fate[], number, number][]) {
  test(`"try again" ends ${what} when silent and asks at once, with its tries counted anew`, async () => {
    fate = (nth) => before[nth] ?? 'never'
    void loadFollowing()
    await pass(silent)
    const had = before.length + cuts
    assert.equal(sent.length, had)
    assert.equal(store.get(followingFailedAtom), true)
    void retryFollowing()
    await settle()
    assert.equal(sent.length, had + 1)
    assert.ok(sent.slice(before.length, had).every((ask) => ask.cut))
    assert.equal(sent[had]!.cut, false)
    assert.equal(store.get(followingFailedAtom), false)
    await pass(9_000)
    assert.equal(store.get(followingFailedAtom), false)
    await pass(2_000)
    assert.equal(store.get(followingFailedAtom), true)
    fate = () => 'down'
    await pass(100_000)
    assert.equal(sent.length, had + 6)
  })

  test(`opening the list again joins ${what} when silent`, async () => {
    fate = (nth) => before[nth] ?? 'never'
    void loadFollowing()
    await pass(silent)
    void loadFollowing()
    await settle()
    assert.equal(sent.length, before.length + cuts)
    assert.ok(sent.slice(before.length).every((ask) => !ask.cut))
  })
}

test('"try again" shows the list at once when the connection is back meanwhile', async () => {
  fate = () => 'never'
  void loadFollowing()
  await pass(11_000)
  fate = () => AT_ONCE
  void retryFollowing()
  await pass(100)
  assert.deepEqual(friends(), MANY)
  await pass(60_000)
  assert.equal(sent.length, 2)
})

for (const [what, before] of [
  ['first', []],
  ['repeated', ['down']]
] as [string, Fate[]][]) {
  test(`"try again" never cuts the ${what} list that is arriving`, async () => {
    fate = (nth) => before[nth] ?? SLOW
    void loadFollowing()
    await pass(5_000)
    void retryFollowing()
    await pass(60_000)
    assert.equal(sent.length, before.length + 1)
    assert.equal(sent.at(-1)!.cut, false)
    assert.deepEqual(friends(), MANY)
  })

  test(`"could not load" goes when the ${what} list starts to arrive late`, async () => {
    fate = (nth) => before[nth] ?? { ...SLOW, first: 12_000 }
    void loadFollowing()
    await pass(11_000)
    assert.equal(store.get(followingFailedAtom), true)
    await pass(6_000)
    assert.equal(friends(), undefined)
    assert.equal(store.get(followingFailedAtom), false)
    await pass(30_000)
    assert.equal(sent.length, before.length + 1)
    assert.deepEqual(friends(), MANY)
  })
}

test('"could not load" stays up while repeated asks are refused', async () => {
  fate = () => 'down'
  await loadFollowing()
  const seen: boolean[] = []
  const stop = store.sub(followingFailedAtom, () => seen.push(store.get(followingFailedAtom)))
  await pass(20_000)
  stop()
  assert.equal(sent.length, 5)
  assert.deepEqual(seen, [])
})

test('a silent search says "could not load" after its first ask ended, and still shows an answer that comes later', async () => {
  fate = (nth) => (nth < 3 ? 'never' : AT_ONCE)
  setSearchQuery('cat')
  await pass(49_000)
  assert.notEqual(store.get(searchResultsAtom).failed, true)
  await pass(3_000)
  assert.equal(store.get(searchResultsAtom).failed, true)
  await pass(40_000)
  assert.notEqual(store.get(searchResultsAtom).failed, true)
  assert.deepEqual(hits(), ['cat'])
})

test('a silent search whose letters changed gets no second ask', async () => {
  fate = (_, path) => (path.endsWith('q=ca') ? 'never' : AT_ONCE)
  setSearchQuery('ca')
  await pass(5_000)
  setSearchQuery('cat')
  await pass(60_000)
  assert.deepEqual(sent.map((ask) => ask.path), ['/api/search?q=ca', '/api/search?q=cat'])
})

test('the same letters typed again end the two silent asks and count no miss for them', async () => {
  fate = () => 'never'
  setSearchQuery('cat')
  await pass(25_000)
  assert.equal(sent.length, 2)
  fate = () => SLOW
  setSearchQuery('cat')
  await pass(60_000)
  assert.equal(sent.length, 3)
  assert.deepEqual(sent.map((ask) => ask.cut), [true, true, false])
  assert.deepEqual(hits(), ['cat'])
})

for (const [what, before] of [
  ['first', []],
  ['repeated', ['down']]
] as [string, Fate[]][]) {
  test(`a follow pressed while the ${what} list is arriving ends that download`, async () => {
    fate = (nth) => before[nth] ?? SLOW
    void loadFollowing()
    await pass(5_000)
    assert.equal(sent.length, before.length + 1)
    await follow('eve')
    await pass(60_000)
    assert.equal(sent.length, before.length + 2)
    assert.equal(sent.at(-2)!.cut, true)
    assert.deepEqual(friends(), [...MANY, 'eve'])
  })
}

test('news of a follow and a returned connection wait for the list that is arriving, then ask once more', async () => {
  void loadFollowing()
  await pass(3_000)
  friendsOf.ann!.push('eve')
  void catchUpFollowing()
  link(false)
  link(true)
  void catchUpFollowing()
  await pass(10_000)
  assert.equal(sent.length, 1)
  await pass(60_000)
  assert.equal(sent.length, 2)
  assert.deepEqual(times().map((ms) => Math.round(ms / 1_000)), [0, 14])
  assert.deepEqual(friends(), [...MANY, 'eve'])
})

test('a returned connection reads a list on screen again, also slowly', async () => {
  fate = () => AT_ONCE
  await loadFollowing()
  friendsOf.ann!.push('eve')
  fate = () => SLOW
  link(false)
  link(true)
  await pass(60_000)
  assert.equal(sent.length, 2)
  assert.deepEqual(friends(), [...MANY, 'eve'])
})

test('an accepted friend waits at most 10 seconds for a slow list before the chat opens', async () => {
  fate = () => AT_ONCE
  await loadFollowing()
  fate = () => SLOW
  void acceptRequest('7')
  await pass(9_000)
  assert.equal(chat(), null)
  await pass(1_500)
  assert.equal(chat(), 'eve')
  await pass(10_000)
  assert.deepEqual(friends(), [...MANY, 'eve'])
})

for (const [what, next, sees] of [
  ['signing out', null, []],
  ['switching accounts', 'bob', ['dan']]
] as const) {
  for (const [state, first, after] of [
    ['arriving', SLOW, 5_000],
    ['silent', 'never', 5_000],
    ['silent with a second ask beside it', 'never', 25_000]
  ] as [string, Fate, number][]) {
    test(`${what} with the list ${state} ends it and never shows it`, async () => {
      fate = () => first
      void loadFollowing()
      setSearchQuery('cat')
      await pass(after)
      const running = sent.filter((ask) => ask.path === '/api/following')
      const before = sent.length
      const look = watched()
      fate = () => SLOW
      become(next)
      await pass(60_000)
      look.stop()
      assert.ok(running.every((ask) => ask.cut))
      assert.deepEqual(friends(), sees)
      assert.deepEqual(look.seen(), sees)
      assert.deepEqual(hits(), [])
      assert.deepEqual(sent.slice(before).map((ask) => [ask.path, ask.who]), next ? [['/api/following', next]] : [])
    })
  }

  test(`${what} while the list is arriving and everything fails after shows nobody's friends`, async () => {
    void loadFollowing()
    await pass(5_000)
    const look = watched()
    fate = () => 'down'
    become(next)
    await pass(60_000)
    look.stop()
    assert.deepEqual(friends(), next ? undefined : [])
    assert.deepEqual(look.seen(), [])
  })
}

for (const [what, leave, sees] of [
  ['signing out', () => become(null), []],
  ['switching accounts', () => become('bob'), ['dan']],
  ['a follow', () => void follow('eve'), [...MANY, 'eve']]
] as [string, () => void, string[]][]) {
  const begin = async () => {
    fate = (nth) => (nth === 0 ? 'down' : 'never')
    void loadFollowing()
    await pass(5_000)
    assert.deepEqual(sent.map((ask) => ask.cut), [false, false])
  }

  test(`${what} ends a silent repeated ask at once and nothing says "could not load"`, async () => {
    await begin()
    fate = () => SLOW
    leave()
    await settle()
    assert.equal(sent[1]!.cut, true)
    assert.equal(store.get(followingFailedAtom), false)
    const seen: boolean[] = []
    const stop = store.sub(followingFailedAtom, () => seen.push(store.get(followingFailedAtom)))
    await pass(60_000)
    stop()
    assert.deepEqual(seen, [])
    assert.deepEqual(friends(), sees)
    assert.equal(sent.length, what === 'signing out' ? 2 : 3)
  })

  test(`${what} during a silent repeated ask counts no miss for it`, async () => {
    await begin()
    fate = () => 'down'
    leave()
    await pass(100_000)
    assert.equal(sent.length, what === 'signing out' ? 2 : 7)
  })
}

test('signing out and in again as somebody else during one slow list shows only the new account', async () => {
  void loadFollowing()
  await pass(3_000)
  const look = watched()
  become(null)
  await pass(3_000)
  become('bob')
  await pass(60_000)
  look.stop()
  assert.deepEqual(look.seen(), ['dan'])
  assert.deepEqual(sent.map((ask) => [ask.who, ask.cut]), [['ann', true], ['bob', false]])
})

test('a login changed in another tab during a slow list: the answer is dropped', async () => {
  void loadFollowing()
  await pass(5_000)
  who = 'bob'
  tellLogin('in')
  store.set(viewerUnsureAtom, true)
  await pass(30_000)
  assert.equal(friends(), undefined)
  assert.equal(sent.length, 1)
  become('bob')
  store.set(viewerUnsureAtom, false)
  await pass(20_000)
  await settle()
  assert.deepEqual(friends(), ['dan'])
})
