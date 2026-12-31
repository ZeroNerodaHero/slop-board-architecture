import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

await import('./alias.ts')
Object.assign(globalThis, { window: globalThis, location: new URL('http://localhost/'), localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } })
const { api, ApiError, leftUnwritten, LEFT_WORDS } = await import('../src/infra/api.ts')
const { withGroupChange } = await import('../src/infra/room-changes.ts')
type GroupRoom = import('../src/infra/api.ts').GroupRoom
type GroupChange = import('../src/infra/frames.ts').GroupChange

const inner = globalThis.fetch
let sent: Record<string, unknown>[] = []
let answer: [number, unknown] = [200, {}]
const listen = () => {
  sent = []
  globalThis.fetch = (async (_: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init!.body)))
    return new Response(JSON.stringify(answer[1]), { status: answer[0], headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}
afterEach(() => {
  globalThis.fetch = inner
  answer = [200, {}]
})
const turn = (n: number, late: boolean, seen?: number) => ({ cut: new AbortController().signal, ended: () => undefined, pressed: { n, seen }, late })

test('a save says its page and its press, and what it had seen only when it is late', async () => {
  listen()
  await api.saveGroupAbout('moss', 'one', turn(3, false, 40))
  await api.saveGroupAbout('moss', 'two', turn(4, true, 41))
  await api.saveGroupAbout('moss', 'three', turn(5, true))
  await api.saveGroupAbout('moss', 'four')
  const page = (sent[0]!.turn as { page: string }).page
  assert.match(page, /^[0-9a-f]{32}$/)
  assert.deepEqual(sent, [
    { about: 'one', turn: { page, n: 3 } },
    { about: 'two', turn: { page, n: 4, seen: 41 } },
    { about: 'three', turn: { page, n: 5 } },
    { about: 'four' }
  ])
})

test('a late save names the pages before it, a first try and one without a counter do not', async () => {
  listen()
  const after: [string, number][] = [['old', 2]]
  const press = (late: boolean, seen?: number) => ({ ...turn(1, late, seen), pressed: { n: 1, seen, after } })
  for (const one of [press(true, 4), press(false, 4), press(true)]) await api.saveGroupAbout('moss', 'one', one)
  assert.deepEqual(sent.map(({ turn }) => (turn as { after?: unknown }).after), [after, undefined, undefined])
})

test('a field that comes from an older press keeps the number of that press', async () => {
  listen()
  const whole = { name: 'crew', color: '#ffffff', perms: {}, channels: [], cooldown: 5 } as never
  await api.saveRole('moss', 'r1', { name: 'crew', cooldown: 5 }, whole, turn(9, true, 50), { cooldown: { n: 8, seen: 44 } })
  const { page, ...rest } = sent[0]!.turn as { page: string }
  assert.ok(page)
  assert.deepEqual([sent[0]!.name, rest], ['crew', { n: 9, seen: 50, parts: { cooldown: { n: 8, seen: 44 } } }])
})

test('a save left unwritten is told apart from any other refusal', async () => {
  listen()
  answer = [409, { error: LEFT_WORDS, code: 'save_left' }]
  const left = await api.saveGroupAbout('moss', 'one', turn(6, true, 1)).catch((err: unknown) => err)
  assert.ok(left instanceof ApiError && leftUnwritten(left) && left.message === 'changed somewhere else')
  for (const other of [[409, { error: 'name taken' }], [409, { error: 'no', code: 'channel_changed' }], [403, {}]] as [number, unknown][]) {
    answer = other
    assert.equal(leftUnwritten(await api.saveGroupAbout('moss', 'one', turn(7, false)).catch((err: unknown) => err)), false)
  }
})

test('news of a change moves the sight of who has one, and never back', () => {
  const room = { name: 'moss', roles: [], roster: [], channels: [{ name: 'music', uid: 'u2', save_seq: 10 }, { name: 'rocks', uid: 'u3' }], save_seq: 20 } as unknown as GroupRoom
  const hears = (from: GroupRoom, change: object) => withGroupChange(from, change as GroupChange, 'ann')
  assert.equal(hears(room, { what: 'about', about: 'a', seq: 30 }).save_seq, 30)
  assert.equal(hears(room, { what: 'about', about: 'a', seq: 5 }).save_seq, 20)
  assert.equal(hears(room, { what: 'about', about: 'a' }).save_seq, 20)
  assert.equal(hears({ ...room, save_seq: undefined }, { what: 'about', about: 'a', seq: 30 }).save_seq, undefined)
  const channel = hears(room, { what: 'channel_cooldown', channel: 'music', cooldown: 5, seq: 30 })
  assert.deepEqual([channel.save_seq, channel.channels!.map((one) => one.save_seq)], [20, [30, undefined]])
})
