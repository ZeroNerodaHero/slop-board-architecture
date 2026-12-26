import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, hold, link, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage([], '/', /PhoneRows\.tsx$/)

const { useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { shieldLocksAtom } = await import('../src/infra/atoms/shield-state.ts')
const { append, closeAllDms, dmsAtom, dmsShown, dmThreadsAtom, lineOf, loadDms, openDm, pickDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { useChats } = await import('../src/shared-components/PhoneRows.tsx')
const { store } = await import('../src/infra/store.ts')

type Raw = { id: number; from: string; to: string; text: string; sealed?: object }

let mail: Raw[] = []
let linkUp = true
let failing = false
let rows: string[] = []

const me = () => store.get(meAtom)!
const raw = (id: number, from: string, to: string, text = `line ${id}`): Raw => ({ id, from, to, text })
const drawn = (line: Raw) => ({ ...line, at: line.id * 1000, images: [], reply: null })
const between = (peer: string) => mail.filter((line) => [line.from, line.to].sort().join() === [me(), peer].sort().join())
const person = (name: string) => ({ id: `id-${name}`, name, avatar: null, verified: true, bio: '', presence: 'online' as const })
stage.answer = (path, search) => {
  if (failing) return down()
  if (path === '/api/me') return says(200, { name: me() })
  if (path === '/api/dms') {
    const peers = [...new Set(mail.filter((line) => [line.from, line.to].includes(me())).map((line) => (line.from === me() ? line.to : line.from)))]
    const list = peers.map((name) => ({ ...person(name), last: drawn(between(name).at(-1)!), unread: between(name).filter((line) => line.from === name && line.id > 110).length }))
    return () => says(200, list)
  }
  const peer = /^\/api\/dm\/(\w+)$/.exec(path)?.[1]
  if (peer) return says(200, { name: peer, friends: true, lines: between(peer).filter((line) => line.id < Number(search.get('before') ?? Infinity)).slice(-50).map(drawn) })
  return says(200, {})
}

const List = () => {
  const chats = useChats()
  useLayoutEffect(() => void (rows = chats.map((chat) => `${chat.name} ${chat.line?.id ?? '-'} ${chat.unread}`)), [chats])
  return null
}
const frame = (data: object) => void (linkUp && event({ kind: 'frame', frame: data }))
const writes = (id: number, from: string, to = 'ann') => {
  const line = raw(id, from, to)
  mail.push(line)
  frame({ type: 'dm', from_id: `id-${from}`, ...drawn(line) })
}
const unsaid = (id: number) => {
  const { from, to } = mail.find((line) => line.id === id)!
  mail = mail.filter((line) => line.id !== id)
  frame({ type: 'dm_delete', id, from, to })
}
const lost = () => link((linkUp = false))
const back = async () => {
  link((linkUp = true))
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
await openPage('/', { '/': List })
dmsShown()

async function listAfterAChat() {
  mail = [...Array.from({ length: 20 }, (_, i) => raw(90 + i, i % 2 ? 'bob' : 'ann', i % 2 ? 'ann' : 'bob')), raw(110, 'eve', 'ann')]
  store.set(meAtom, 'ann')
  void loadDms()
  await pass(50)
  openDm(person('bob'))
  await pass(50)
  pickDm()
  await pass(50)
  assert.deepEqual(rows, ['eve 110 0', 'bob 109 0'])
}

beforeEach(listAfterAChat)
afterEach(async () => {
  failing = false
  await release(stage.line ?? [])
  stage.line = null
  closeAllDms()
  await back()
})

test('a line written while the connection was gone is the last words, and its chat is first', async () => {
  lost()
  writes(111, 'bob')
  await back()
  assert.deepEqual(rows, ['bob 111 1', 'eve 110 0'])
  writes(112, 'bob')
  await pass(20)
  assert.deepEqual(rows, ['bob 112 2', 'eve 110 0'])
})

test('the newest line deleted while the connection was gone does not stay', async () => {
  writes(111, 'bob')
  await pass(20)
  assert.deepEqual(rows, ['bob 111 1', 'eve 110 0'])
  lost()
  unsaid(111)
  await back()
  assert.deepEqual(rows, ['eve 110 0', 'bob 109 0'])
  writes(112, 'bob')
  await pass(20)
  assert.deepEqual(rows, ['bob 112 1', 'eve 110 0'])
  unsaid(112)
  await pass(50)
  assert.deepEqual(rows, ['eve 110 0', 'bob 109 0'])
})

test('a line that comes in while the list is asked for is the last words', async () => {
  const held = hold()
  void loadDms()
  await pass(20)
  writes(111, 'bob')
  append('bob', lineOf(drawn(raw(113, 'ann', 'bob'))), 113)
  await release(held)
  assert.deepEqual(rows.map((row) => row.split(' ').slice(0, 2).join(' ')), ['bob 113', 'eve 110'])
})

test('the list keeps what it says while the server is down, and is right once it is back', async () => {
  lost()
  writes(111, 'bob')
  failing = true
  await back()
  assert.deepEqual(rows, ['eve 110 0', 'bob 109 0'])
  failing = false
  await pass(60_000)
  assert.deepEqual(rows, ['bob 111 1', 'eve 110 0'])
})

test('a line opened here and locked again is not shown from the list with its words', async () => {
  const sealed = { ...lineOf({ ...drawn(raw(111, 'ann', 'bob')), sealed: { mid: 'm' } }), text: 'a secret', lock: 'ok' as const }
  mail.push({ ...raw(111, 'ann', 'bob', ''), sealed: { mid: 'm' } })
  append('bob', sealed, 111)
  void loadDms()
  await pass(50)
  assert.equal(rows[0], 'bob 111 0')
  store.set(shieldLocksAtom, 1)
  assert.equal(store.get(dmThreadsAtom).bob!.lines.at(-1)!.text, '')
  assert.equal(store.get(dmsAtom).find((d) => d.name === 'bob')!.last!.text, '')
})

test('the next account sees only its own last words, also with a list on its way or a server that is down', async () => {
  mail.push(raw(50, 'bob', 'zoe'))
  for (const fails of [false, true]) {
    lost()
    writes(fails ? 131 : 121, 'bob')
    const held = hold()
    link((linkUp = true))
    await pass(20)
    stage.line = null
    closeAllDms()
    store.set(meAtom, 'zoe')
    failing = fails
    void loadDms()
    await pass(50)
    await release(held)
    assert.deepEqual(rows, fails ? [] : ['bob 50 0'])
    failing = false
    closeAllDms()
    store.set(meAtom, 'ann')
    void loadDms()
    await pass(50)
    assert.equal(rows[0]!.split(' ').slice(0, 2).join(' '), `bob ${fails ? 131 : 121}`)
    openDm(person('bob'))
    await pass(50)
    pickDm()
  }
})
