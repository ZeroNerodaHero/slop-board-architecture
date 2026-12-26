import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, hold, link, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

const { startEvents } = await import('../src/infra/events.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmResultsAtom, dmsAtom, dmsShown, dmThreadsAtom, hideDms, loadDms, loadThread, openDmWith } = await import('../src/infra/atoms/dm-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const DMS = '/api/dms'
const NOTES = '/api/notifications'
const QUIET_MS = 5_000

interface Line {
  id: number
  from: string
  to: string
}
interface Inbox {
  lines: Line[]
  read: Map<string, number>
  notices: Map<string, number>
}

let who: string | null = null
let failing = false
let readsFail = false
let threadsFail = false
let leave: () => void = () => undefined
let ids = 0
let inboxes = new Map<string, Inbox>()
const inboxOf = (name: string) => {
  if (!inboxes.has(name)) inboxes.set(name, { lines: [], read: new Map(), notices: new Map() })
  return inboxes.get(name)!
}
const drawn = (line: Line) => ({ ...line, text: `line ${line.id}`, at: line.id, images: [], reply: null })
const unreadOn = (me: string, peer: string) => inboxOf(me).lines.filter((l) => l.from === peer && l.id > (inboxOf(me).read.get(peer) ?? 0)).length
const noticeOf = (name: string, id: number, read = false) => ({ id, kind: 'dm', name, actor: `id-${name}`, verified: true, avatar: null, at: id, read, text: 'words', session: null, channel: null })
const between = (me: string, peer: string) => inboxOf(me).lines.filter((l) => l.from === peer || l.to === peer)

stage.answer = (path) => {
  if (failing) return down()
  const me = who
  if (path.endsWith('/read')) return readsFail ? down() : says(200, {})
  if (path === DMS) {
    const peers = me ? [...new Set(inboxOf(me).lines.map((l) => (l.from === me ? l.to : l.from)))] : []
    return says(200, peers.map((name) => ({ id: `id-${name}`, name, avatar: null, verified: true, bio: '', presence: 'online', last: drawn(between(me!, name).at(-1)!), unread: unreadOn(me!, name) })))
  }
  if (path === NOTES) return says(200, { settings: {}, items: me ? [...inboxOf(me).notices].map(([name, id]) => noticeOf(name, id, unreadOn(me, name) === 0)).toSorted((a, b) => b.id - a.id) : [] })
  const thread = /^\/api\/dm\/(\w+)$/.exec(path)?.[1]
  if (thread) return threadsFail ? down() : says(200, { name: thread, friends: true, lines: between(me!, thread).slice(-50).map(drawn) })
  return says(200, {})
}

const frame = (data: object) => event({ kind: 'frame', frame: data })
const save = (from = 'bob', me = 'ann') => {
  const line = { id: (ids += 1), from, to: me }
  const notice = (ids += 1)
  inboxOf(me).lines.push(line)
  inboxOf(me).notices.set(from, notice)
  return { line, notice: () => frame({ type: 'notification', to: me, ...noticeOf(from, notice), channel: undefined }), dm: () => frame({ type: 'dm', ...drawn(line) }) }
}
const say = (from = 'bob', me = 'ann') => {
  const said = save(from, me)
  said.notice()
  said.dm()
  return said.line.id
}
const unsay = (id: number, from = 'bob', me = 'ann') => {
  inboxOf(me).lines = inboxOf(me).lines.filter((l) => l.id !== id)
  frame({ type: 'dm_delete', from, to: me, id })
}
const answers = (to = 'bob', me = 'ann') => {
  const line = { id: (ids += 1), from: me, to }
  inboxOf(me).lines.push(line)
  frame({ type: 'dm', ...drawn(line) })
}
const readTo = (id: number, peer = 'bob', me = 'ann') => {
  inboxOf(me).read.set(peer, id)
  frame({ type: 'dm_read', name: me, peer, peer_id: `id-${peer}`, id })
}
const number = (name = 'bob') => store.get(dmsAtom).find((d) => d.name === name)?.unread
const bell = () => (store.get(notificationsAtom) ?? []).filter((n) => !n.read).map((n) => n.name)
const asked = () => [DMS, NOTES].map((path) => stage.asks.filter((ask) => ask.path === path).length)
const become = async (name: string | null) => {
  who = name
  store.set(meAtom, name)
  closeAllDms()
  forgetNotifications()
  if (name) {
    void loadDms()
    void loadNotifications()
  }
  await pass(50)
  stage.asks.length = 0
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
await pass(50)

let old: number[] = []
beforeEach(async () => {
  failing = readsFail = threadsFail = false
  inboxes = new Map()
  stage.line = null
  stage.holds = /^\/api\/(dms|notifications)$/
  old = [save(), save(), save(), save()].map(({ line }) => line.id)
  await become('ann')
  assert.deepEqual([number(), bell()], [4, ['bob']])
})
afterEach(async () => {
  failing = readsFail = threadsFail = false
  store.set(dmResultsAtom, null)
  hideDms()
  leave()
  leave = () => undefined
  await become(null)
  await pass(QUIET_MS)
})

test('a read that stops before a newer line leaves its notice and its number', async () => {
  const seen = say()
  say()
  readTo(seen)
  assert.deepEqual([number(), bell()], [1, ['bob']])
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()], [1, ['bob'], [0, 0]])
})

test('a read up to the newest line clears both at once', async () => {
  readTo(say())
  assert.deepEqual([number(), bell()], [0, []])
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()], [0, [], [0, 0]])
})

test('a read that stops in lines this page only counted asks for the list once and never shows nothing left', async () => {
  readTo(old[1]!)
  assert.deepEqual([number(), bell()], [4, ['bob']])
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()], [2, ['bob'], [1, 0]])
})

test('one read after the other asks once, when they stop', async () => {
  for (const id of old.slice(0, 3)) {
    readTo(id)
    await pass(2_000)
    assert.deepEqual(asked(), [0, 0])
  }
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()], [1, ['bob'], [1, 0]])
})

test('reads that reach the end ask for nothing', async () => {
  for (const id of old) {
    readTo(id)
    await pass(1_000)
  }
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()], [0, [], [0, 0]])
})

test('a loaded chat counts what is left by itself', async () => {
  await loadThread('bob')
  assert.equal(store.get(dmThreadsAtom).bob?.lines.length, 4)
  readTo(old[1]!)
  assert.deepEqual([number(), bell()], [2, ['bob']])
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()], [2, ['bob'], [0, 0]])
})

test('a read of a chat that ends with your own line is looked up, and clears both', async () => {
  answers()
  await become('ann')
  assert.deepEqual([number(), bell()], [4, ['bob']])
  readTo(old[3]!)
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()], [0, [], [1, 1]])
})

test('a read heard between the notice of a newer line and the line itself keeps that notice', async () => {
  const seen = say()
  const newer = save()
  newer.notice()
  readTo(seen)
  newer.dm()
  assert.deepEqual([number(), bell()], [1, ['bob']])
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell()], [1, ['bob']])
})

test('a read in one chat leaves the others alone', async () => {
  say('eve')
  await pass(50)
  stage.asks.length = 0
  readTo(old[3]!)
  assert.deepEqual([number(), number('eve'), bell()], [0, 1, ['eve']])
  await pass(QUIET_MS)
  assert.deepEqual([number(), number('eve'), bell()], [0, 1, ['eve']])
})

test('a read that lands while both lists are on their way is not undone by their older answer', async () => {
  const seen = say()
  say()
  const held = hold()
  void loadDms()
  void loadNotifications()
  await pass(50)
  assert.equal(held.length, 2)
  readTo(seen)
  await release(held)
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell()], [1, ['bob']])
  assert.ok(asked().every((times) => times <= 2), String(asked()))
})

const ask = async (what: () => Promise<void> = loadDms) => {
  const held = hold()
  void what()
  await pass(50)
  assert.equal(held.length, 1)
  stage.line = null
  return held
}

test('a list asked before a read landed, with a newer line this page never heard, is asked once more', async () => {
  save()
  const held = await ask()
  readTo(old[3]!)
  assert.equal(number(), 0)
  await release(held)
  await pass(QUIET_MS)
  assert.deepEqual([number(), asked()], [1, [2, 0]])
  await pass(60_000)
  assert.deepEqual([number(), asked()], [1, [2, 0]])
})

test('the same with your own line as the newest one', async () => {
  inboxOf('ann').lines.push({ id: (ids += 1), from: 'ann', to: 'bob' })
  const held = await ask()
  readTo(old[3]!)
  await release(held)
  await pass(QUIET_MS)
  assert.deepEqual([number(), asked()], [0, [2, 0]])
})

test('many reads and many chats while the list is on its way ask once more, not once each', async () => {
  const eves = [save('eve'), save('eve'), save('eve')].map(({ line }) => line.id)
  save()
  save('eve')
  const held = await ask()
  for (const id of old) readTo(id)
  for (const id of eves) readTo(id, 'eve')
  await release(held)
  await pass(60_000)
  assert.deepEqual([number(), number('eve'), asked()], [1, 1, [2, 0]])
})

test('a list with nothing new, or none newer than the read, is not asked for again', async () => {
  const held = await ask()
  readTo(old[3]!)
  await release(held)
  await pass(60_000)
  assert.deepEqual([number(), asked()], [0, [1, 0]])
})

for (const later of ['before', 'after'])
  test(`a read of this page that lands while the list is on its way, its answer ${later} the list, is counted right`, async () => {
    stage.holds = /\/read$/
    const mark = hold()
    const away = dmsShown()
    openDmWith('bob')
    await pass(50)
    assert.equal(mark.length, 1)
    hideDms()
    away()
    stage.holds = /^\/api\/dms$/
    save()
    stage.asks.length = 0
    const held = await ask()
    readTo(old[3]!)
    for (const answer of later === 'before' ? [mark, held] : [held, mark]) {
      await release(answer)
      await pass(50)
    }
    await pass(60_000)
    assert.deepEqual([number(), asked()[0]], [1, 2])
  })

test('a read of this page that hangs does not make the list go round', async () => {
  stage.holds = /\/read$/
  hold()
  const away = dmsShown()
  openDmWith('bob')
  await pass(50)
  hideDms()
  away()
  save()
  stage.asks.length = 0
  void loadDms()
  await pass(8_000)
  assert.deepEqual(asked(), [1, 0])
})

test('with the api down the list is asked for ever more slowly, and once it answers the number is right', async () => {
  save()
  const held = await ask()
  readTo(old[3]!)
  await release(held)
  failing = true
  await pass(10 * 60_000)
  const early = asked()[0]!
  assert.ok(early <= 30, `${early} asks in ten minutes`)
  await pass(60_000)
  assert.ok(asked()[0]! - early <= 2)
  failing = false
  await pass(60_000)
  assert.equal(number(), 1)
  const all = asked()[0]
  await pass(60_000)
  assert.equal(asked()[0], all)
})

for (const next of ['cat', null])
  for (const [what, wait] of [['before', 0], ['during', QUIET_MS]] as const)
    test(`${next ? 'another account' : 'signing out'} ${what} that second ask sees nothing of the first one`, async () => {
      const cats = save('bob', 'cat').line.id
      save()
      const held = await ask()
      readTo(old[3]!)
      await release(held)
      const second = hold()
      await pass(wait)
      assert.equal(second.length, wait ? 1 : 0)
      stage.line = null
      await become(next)
      await release(second)
      await pass(60_000)
      assert.deepEqual(store.get(dmsAtom).map((d) => [d.unread, d.last?.id]), next ? [[1, cats]] : [])
      assert.deepEqual(asked(), [0, 0])
      await become('ann')
      assert.equal(number(), 1)
    })

for (const further of [true, false])
  test(`a mark sent again after the link was away ${further ? 'and another device read further ' : ''}counts what the server counts`, async () => {
    leave = dmsShown()
    readsFail = true
    openDmWith('bob')
    await pass(100)
    store.set(dmResultsAtom, { name: 'bob', query: 'words', lines: [] })
    link(false)
    const missed = [save(), save(), save()].map((one) => one.line.id)
    inboxOf('ann').read.set('bob', further ? missed[1]! : old[3]!)
    link(true)
    await pass(50)
    readsFail = false
    stage.asks.length = 0
    await pass(QUIET_MS)
    assert.equal(stage.asks.filter((one) => one.path === '/api/dm/bob/read').length, 1)
    assert.equal(number(), further ? 1 : 3)
    await pass(60_000)
    assert.equal(number(), further ? 1 : 3)
  })

const many = (one: () => number) => Array.from({ length: 60 }, () => one())

test('another device reads some of more new lines than a closed chat holds: the number never falls too low', async () => {
  const lines = many(() => say())
  assert.deepEqual([number(), asked()], [64, [0, 0]])
  readTo(lines[4]!)
  assert.equal(number(), 64)
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell(), asked()[0]], [55, ['bob'], 1])
  await pass(60_000)
  assert.equal(asked()[0], 1)
  readTo(lines.at(-1)!)
  assert.deepEqual([number(), bell()], [0, []])
})

test('more new lines than the chat holds, then an old mark sent again: all of them count', async () => {
  leave = dmsShown()
  readsFail = true
  openDmWith('bob')
  await pass(100)
  store.set(dmResultsAtom, { name: 'bob', query: 'words', lines: [] })
  link(false)
  many(() => save().line.id)
  inboxOf('ann').read.set('bob', old[3]!)
  link(true)
  await pass(50)
  readsFail = false
  await pass(QUIET_MS)
  assert.equal(number(), 60)
  await pass(60_000)
  assert.deepEqual([number(), bell()], [60, ['bob']])
})

test('a read elsewhere after a lost mark does not cancel the look at the list', async () => {
  const lines = many(() => save().line.id)
  await become('ann')
  readsFail = true
  leave = dmsShown()
  openDmWith('bob')
  await pass(100)
  assert.equal(number(), 0)
  hideDms()
  readTo(lines[4]!)
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell()], [55, ['bob']])
})

test('more lines than a closed chat holds come while the list is on its way: all of them count', async () => {
  const held = await ask()
  many(() => say())
  assert.equal(number(), 64)
  await release(held)
  assert.equal(number(), 64)
  await pass(QUIET_MS)
  assert.deepEqual([number(), store.get(dmsAtom)[0]!.last?.id], [64, inboxOf('ann').lines.at(-1)!.id])
  const all = asked()[0]
  await pass(60_000)
  assert.deepEqual([number(), asked()[0]], [64, all])
})

test('a new line deleted while the list is on its way is not counted by its older answer', async () => {
  const held = await ask()
  unsay(old[2]!)
  await release(held)
  await pass(QUIET_MS)
  assert.deepEqual([number(), asked()[0]], [3, 2])
})

test('a new line the page never heard is deleted: the number follows', async () => {
  await loadThread('bob')
  threadsFail = true
  link(false)
  const missed = [save(), save(), save()].map((one) => one.line.id)
  link(true)
  await pass(50)
  say()
  assert.equal(number(), 8)
  unsay(missed[1]!)
  await pass(QUIET_MS)
  assert.equal(number(), 7)
})

const unsayMany = (gone: number[], from = 'bob', me = 'ann') => {
  inboxOf(me).lines = inboxOf(me).lines.filter((l) => !gone.includes(l.id))
  frame({ type: 'dm_delete_many', from, to: me, ids: gone })
}

for (const [how, drop] of [['alone', unsay], ['with others', (id: number) => unsayMany([old[2]!, id])]] as const) {
  test(`the last line of the list, read long ago, is deleted ${how}: the newer line still counts`, async () => {
    inboxOf('ann').read.set('bob', old.at(-1)!)
    await become(null)
    await become('ann')
    assert.equal(number(), 0)
    say()
    drop(old.at(-1)!)
    assert.deepEqual([number(), bell()], [1, ['bob']])
    await pass(QUIET_MS)
    assert.deepEqual([number(), unreadOn('ann', 'bob'), bell(), asked()], [1, 1, ['bob'], [0, 0]])
  })

  test(`the last line of the list, read on another device, is deleted ${how}: the newer line still counts`, async () => {
    readTo(old.at(-1)!)
    say()
    drop(old.at(-1)!)
    assert.deepEqual([number(), bell()], [1, ['bob']])
    await pass(QUIET_MS)
    assert.deepEqual([number(), unreadOn('ann', 'bob'), bell(), asked()], [1, 1, ['bob'], [0, 0]])
  })

  test(`the last line of the list, read long ago, is deleted ${how} after more new lines than a closed chat holds: all of them count`, async () => {
    inboxOf('ann').read.set('bob', old.at(-1)!)
    await become(null)
    await become('ann')
    many(() => say())
    drop(old.at(-1)!)
    assert.equal(number(), 60)
    await pass(QUIET_MS)
    assert.deepEqual([number(), unreadOn('ann', 'bob'), asked()[0]], [60, 60, 1])
  })
}

test('a read elsewhere that the page can not count yet, then the last line of the list is deleted: the number never falls too low', async () => {
  const lines = many(() => say())
  readTo(lines[4]!)
  unsay(old.at(-1)!)
  assert.equal(number(), 64)
  await pass(QUIET_MS)
  assert.deepEqual([number(), unreadOn('ann', 'bob'), asked()[0]], [55, 55, 1])
})

for (const newer of [0, 1])
  for (const [how, drop] of [['alone', unsay], ['with others', (id: number) => unsayMany([id])]] as const)
    test(`the last line of the list, not read, is deleted ${how} with ${newer} newer: the number falls by one at once`, async () => {
      if (newer) say()
      drop(old.at(-1)!)
      assert.equal(number(), 3 + newer)
      await pass(QUIET_MS)
      assert.deepEqual([number(), unreadOn('ann', 'bob'), bell()], [3 + newer, 3 + newer, ['bob']])
    })

test('the last line of the list, not read, is deleted after more new lines than a closed chat holds: the number follows', async () => {
  many(() => say())
  unsay(old.at(-1)!)
  await pass(QUIET_MS)
  assert.deepEqual([number(), unreadOn('ann', 'bob')], [63, 63])
})

test('a line the open chat never heard does not make the list go round, and no number stays on it', async () => {
  leave = dmsShown()
  openDmWith('bob')
  await pass(100)
  save()
  stage.asks.length = 0
  void loadDms()
  await pass(10 * 60_000)
  assert.equal(number(), 0)
  assert.ok(asked()[0]! <= 2, `${asked()[0]} asks`)
})

for (const next of ['cat', null])
  for (const fails of [false, true])
    test(`${next ? 'another account' : 'signing out'} with that look at the list on its way${fails ? ' and failing' : ''} sees nothing of it`, async () => {
      const cats = save('bob', 'cat').line.id
      const lines = many(() => say())
      readTo(lines[4]!)
      const held = hold()
      await pass(QUIET_MS)
      assert.ok(held.length > 0)
      stage.line = null
      failing = fails
      const gone = become(next)
      failing = false
      await gone
      await release(held)
      await pass(60_000)
      assert.deepEqual(store.get(dmsAtom).map((d) => [d.unread, d.last?.id]), next ? [[1, cats]] : [])
      await become('ann')
      assert.equal(number(), 55)
    })

test('a refresh that fails keeps the old number, and a later one puts it right', async () => {
  failing = true
  readTo(old[1]!)
  await pass(QUIET_MS)
  assert.deepEqual([number(), bell()], [4, ['bob']])
  failing = false
  await pass(60_000)
  assert.deepEqual([number(), bell()], [2, ['bob']])
})

test('signing out before the refresh asks for nothing and shows nothing', async () => {
  readTo(old[1]!)
  await become(null)
  await pass(QUIET_MS)
  assert.deepEqual([store.get(dmsAtom), bell(), asked()], [[], [], [0, 0]])
})

for (const fails of [false, true])
  test(`a refresh on its way when the account changes ${fails ? 'and fails ' : ''}shows nothing of the first account`, async () => {
    const cats = save('bob', 'cat').line.id
    answers()
    await become('ann')
    readTo(old[3]!)
    const held = hold()
    await pass(QUIET_MS)
    assert.equal(held.length, 2)
    stage.line = null
    const failed = failing
    failing = fails
    await become('cat')
    failing = failed
    await release(held)
    await pass(60_000)
    assert.deepEqual([number(), bell()], [1, ['bob']])
    assert.deepEqual(store.get(dmsAtom).map((d) => d.last?.id), [cats])
    await become('ann')
    assert.deepEqual([number(), bell()], [0, []])
  })

test('after any run of lines, answers, reads and lists the page agrees with the server', async () => {
  for (let run = 1; run <= 15; run++) {
    let seed = run * 7919
    const pick = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 9973 % n
    inboxes = new Map()
    for (let i = pick(4); i > 0; i--) save(pick(2) ? 'bob' : 'eve')
    await become('ann')
    const done: string[] = []
    const held: (() => void)[] = []
    for (let step = 0; step < 12; step++) {
      const peer = pick(3) ? 'bob' : 'eve'
      const theirs = inboxOf('ann').lines.filter((l) => l.from === peer).map((l) => l.id)
      const what = pick(10)
      done.push(`${what}${peer[0]}`)
      if (what < 3) say(peer)
      else if (what === 3) answers(peer)
      else if (what < 6 && theirs.length > 0) {
        const id = theirs[pick(theirs.length)]!
        if (id > (inboxOf('ann').read.get(peer) ?? 0)) readTo(id, peer)
      } else if (what === 6) void Promise.all([loadDms(), loadNotifications()])
      else if (what === 7) {
        held.push(...(stage.line ?? []))
        hold()
      } else if (what === 8) await release([...held.splice(0), ...(stage.line ?? [])])
      else if (theirs.length > 0) void loadThread(peer)
      await pass([0, 1, 400, 2_000][pick(4)]!)
    }
    await release([...held, ...(stage.line ?? [])])
    await pass(QUIET_MS)
    const right = ['bob', 'eve'].map((name) => unreadOn('ann', name))
    assert.deepEqual([['bob', 'eve'].map((name) => number(name) ?? 0), bell().toSorted()], [right, ['bob', 'eve'].filter((_, i) => right[i]! > 0)], `run ${run}: ${done.join(' ')}`)
  }
})
