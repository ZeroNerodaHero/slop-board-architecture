import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, hold, leave, link, openPage, pass, release, says, setStage, settle, stage } from './fake-page.ts'

const sealing: string[] = []
Object.assign(globalThis, { sealing })
const SEALING = ['load', 'close', 'wrapPendingSoon', 'rotateSoon', 'openLines'].map((name) => `export const ${name} = async () => void globalThis.sealing.push('${name}')`).join(';')
await setStage([[/shield\/group-crypto\.ts$/, SEALING]], '/', /\/nothing\.tsx$/)

const { atom, useAtomValue } = await import('jotai')
const { useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')
const { groupApi } = await import('../src/infra/shield/group-api.ts')
const { askIsGone, useJoinAsks } = await import('../src/shared-components/shield/join-asks.ts')

type Asks = ReturnType<typeof useJoinAsks>
type Ask = NonNullable<Asks['list']>[number]

const ask = (name: string, requested_at = 1): Ask => ({ name, requested_at, avatar: null, invite: null, kid: null, note: '', ip_banned: true, possible_alt: false }) as Ask
const window = atom<{ server: string; kind: 'all' | 'banned' | null; open: boolean; still?: boolean }>({ server: 'garden', kind: 'banned', open: true })
const waiting: Record<string, Ask[]> = {}
let broken = false
let asks: Asks
let drawn: string[] = []

const Probe = () => {
  const { server, kind, open, still } = useAtomValue(window)
  const now = useJoinAsks(server, kind, open, still)
  useLayoutEffect(() => {
    asks = now
    drawn.push(said())
  })
  return null
}
const said = () => (asks.failed ? `failed ${names()}` : names())
const names = () => (asks.list ? asks.list.map(({ name }) => name).join(' ') || 'none' : 'nothing')
const loads = () => stage.asks.filter(({ path }) => path.endsWith('/join-requests')).length
const hear = (what: string, name = 'juno', group = 'garden') => event({ kind: 'frame', frame: { type: 'group', group, what, name, approved: true } })
const enter = (name: string, more: object = {}) => store.set(roomAtom, { name, mine: true, public: false, channels: [], roles: [], perms: {}, shield: null, ...more } as never)
const quiet = async () => {
  await pass(2_000)
  stage.asks.length = 0
  drawn = []
}

stage.holds = /\/join-requests$/
stage.answer = (path) => {
  const group = path.match(/^\/api\/groups\/(\w+)\/join-requests$/)?.[1]
  if (group) return broken ? down() : says(200, waiting[group] ?? [])
  if (path === '/api/me') return says(200, { name: store.get(meAtom) ?? 'ann', account: true })
  return says(200, path === '/api/anon-requests' ? { requests: [] } : path === '/api/notifications' ? { settings: {}, items: [] } : path === '/api/dms' || path === '/api/following' ? [] : {})
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(async () => {
  broken = false
  for (const group of Object.keys(waiting)) delete waiting[group]
  waiting.garden = [ask('juno')]
  store.set(viewerUnsureAtom, false)
  tellLogin('in')
  store.set(meAtom, 'ann')
  enter('garden')
  store.set(window, { server: 'garden', kind: 'banned', open: true })
  await openPage('/', { '/': Probe })
  await quiet()
  assert.equal(said(), 'juno')
})
afterEach(async () => {
  stage.line = null
  leave()
  store.set(roomAtom, null)
  tellLogin('out')
  store.set(meAtom, null)
  await pass(60_000)
  sealing.length = 0
})

test('an ask that comes while another is answered is shown, and the answered one never comes back', async () => {
  const late = hold()
  waiting.garden = [ask('pell', 2)]
  hear('join_request', 'pell')
  await pass(20)
  assert.equal(late.length, 1)
  asks.drop(ask('juno'))
  await settle()
  assert.equal(said(), 'none')
  await release(late)
  assert.equal(said(), 'pell')
  await pass(3_000)
  assert.deepEqual([said(), drawn.lastIndexOf('juno') < drawn.indexOf('none')], ['pell', true])
})

test('a list from before the answer shows everybody but the answered person', async () => {
  waiting.garden = [ask('juno'), ask('pell', 2)]
  const late = hold()
  hear('join_request', 'pell')
  await pass(20)
  waiting.garden = [ask('pell', 2)]
  asks.drop(ask('juno'))
  await release(late)
  assert.equal(said(), 'pell')
  assert.ok(!drawn.some((one) => one.includes('juno pell')), drawn.join(' | '))
})

test('a person who asks again after a refusal is shown, before and after the refusal has answered', async () => {
  waiting.garden = [ask('juno', 5)]
  const late = hold()
  hear('join_handled')
  hear('join_request')
  await pass(20)
  asks.drop(ask('juno'))
  await settle()
  assert.equal(said(), 'none')
  await release(late)
  assert.equal(asks.list?.[0]?.requested_at, 5)
  asks.drop(ask('juno', 5))
  await settle()
  assert.equal(said(), 'none')
  waiting.garden = [ask('juno', 9)]
  hear('join_request')
  await pass(2_000)
  assert.equal(asks.list?.[0]?.requested_at, 9)
})

test('two answers right after each other leave both out, whichever list comes first', async () => {
  for (const order of [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0]
  ]) {
    waiting.garden = [ask('juno'), ask('pell', 2), ask('wren', 3)]
    asks.again()
    await quiet()
    const late = hold()
    asks.again()
    await settle()
    waiting.garden = [ask('pell', 2), ask('wren', 3)]
    asks.again()
    await settle()
    asks.drop(ask('juno'))
    waiting.garden = [ask('wren', 3), ask('otto', 4)]
    asks.again()
    await settle()
    asks.drop(ask('pell', 2))
    await settle()
    assert.equal(late.length, 3)
    drawn = []
    for (const at of order) await release([late[at]!])
    assert.equal(said(), 'wren otto', order.join())
    assert.ok(!drawn.some((one) => /juno|pell/.test(one)), `${order}: ${drawn.join(' | ')}`)
    const newest = drawn.findIndex((one) => one.includes('otto'))
    assert.ok(drawn.slice(newest).every((one) => one.includes('otto')), `${order}: ${drawn.join(' | ')}`)
    waiting.garden = []
    asks.again()
    await quiet()
  }
})

test('a list that fails after an answer says so, and keeps the rows that are left', async () => {
  waiting.garden = [ask('juno'), ask('pell', 2)]
  asks.again()
  await quiet()
  broken = true
  const late = hold()
  hear('join_handled')
  await pass(20)
  asks.drop(ask('juno'))
  await release(late)
  assert.equal(said(), 'failed pell')
  asks.drop(ask('pell', 2))
  await settle()
  assert.equal(said(), 'failed none')
  broken = false
  waiting.garden = [ask('wren', 3)]
  asks.again()
  await settle()
  assert.deepEqual([said(), asks.asking], ['wren', false])
})

test('an older list never wins over a newer one, failed or not', async () => {
  const late = hold()
  asks.again()
  await settle()
  waiting.garden = [ask('pell', 2)]
  asks.again()
  await settle()
  await release([late[1]!])
  await release([late[0]!])
  assert.equal(said(), 'pell')
})

test('the answer of another owner takes the row away, and a new ask brings one, encrypted or not', async () => {
  for (const shield of [null, { keeper: true, keepers: [], epoch: 1 }]) {
    enter('garden', { shield })
    await quiet()
    waiting.garden = []
    hear('join_handled')
    await pass(1_100)
    assert.equal(said(), 'none')
    waiting.garden = [ask('juno', 7)]
    hear('join_request')
    await pass(1_100)
    assert.deepEqual([said(), loads()], ['juno', 2])
  }
})

test('a group that is not encrypted hears nothing else of the encrypted ones', async () => {
  for (const what of ['join_request', 'join_handled', 'joined', 'keys_pending', 'wrapped', 'epoch', 'rotate', 'sealed']) event({ kind: 'frame', frame: { type: 'group', group: 'garden', what, name: 'juno', approved: true, who: ['ann'], epoch: 2, by: 'ann', reason: 'ban', since: 1, channel: 'general', line: {} } })
  await pass(2_000)
  assert.deepEqual(sealing, [])
})

test('a burst of asks loads the list twice, and the last one holds everything', async () => {
  const late = hold()
  for (let i = 0; i < 60; i += 1) {
    waiting.garden = [...waiting.garden!, ask(`p${i}`, i + 2)]
    hear('join_request', `p${i}`)
    await pass(10)
  }
  await pass(2_000)
  assert.equal(loads(), 2)
  await release(late)
  assert.equal(asks.list?.length, 61)
})

test('the open bans tab of a public group gets nothing new until it is opened again, and answered rows go at once', async () => {
  const bans = { server: 'garden', kind: 'banned' as const, still: true }
  waiting.garden = [ask('juno'), ask('pell', 2)]
  store.set(window, { ...bans, open: false })
  hear('join_request', 'pell')
  await quiet()
  assert.equal(said(), 'juno pell')
  waiting.garden = [ask('juno'), ask('pell', 2), ask('wren', 3)]
  store.set(window, { ...bans, open: true })
  await quiet()
  assert.equal(said(), 'juno pell wren')
  waiting.garden = [ask('pell', 2), ask('wren', 3), ask('otto', 4)]
  hear('join_request', 'otto')
  await quiet()
  assert.equal(said(), 'pell wren')
  asks.drop(ask('pell', 2))
  waiting.garden = [ask('otto', 4)]
  hear('join_handled', 'wren')
  await quiet()
  assert.equal(said(), 'none')
  store.set(window, { ...bans, open: false })
  await settle()
  store.set(window, { ...bans, open: true })
  await quiet()
  assert.equal(said(), 'otto')
  store.set(window, { ...bans, open: false })
  await settle()
  waiting.garden = []
  store.set(window, { ...bans, open: true })
  await quiet()
  waiting.garden = [ask('juno', 9)]
  hear('join_request')
  await quiet()
  assert.equal(said(), 'none')
})

test('the open bans tab of a public group gets no failure from an ask, and keeps its own until a list is whole', async () => {
  const bans = { server: 'garden', kind: 'banned' as const, open: true, still: true }
  waiting.garden = []
  store.set(window, bans)
  await quiet()
  broken = true
  hear('join_request')
  await quiet()
  assert.equal(said(), 'none')
  asks.again()
  await quiet()
  assert.equal(said(), 'failed none')
  broken = false
  waiting.garden = [ask('juno')]
  hear('join_request')
  await quiet()
  assert.equal(said(), 'failed none')
  asks.again()
  await quiet()
  assert.equal(said(), 'juno')
})

test('an open list loads once when the connection returns, with what was missed', async () => {
  waiting.garden = [ask('juno'), ask('pell', 2)]
  asks.again()
  await quiet()
  link(false)
  waiting.garden = [ask('pell', 2), ask('wren', 3)]
  await pass(5_000)
  assert.deepEqual([said(), loads()], ['juno pell', 0])
  link(true)
  await pass(10_000)
  assert.deepEqual([said(), loads()], ['pell wren', 1])
})

test('a connection that comes and goes loads the list at most once a second', async () => {
  for (let i = 0; i < 20; i += 1) {
    link(false)
    link(true)
    hear('join_request')
    await pass(50)
  }
  await pass(3_000)
  assert.equal(loads(), 2)
})

test('the open bans tab of a public group loses the gone rows when the connection returns, and gets no new one and no failure', async () => {
  waiting.garden = [ask('juno'), ask('pell', 2)]
  store.set(window, { server: 'garden', kind: 'banned', open: true, still: true })
  await quiet()
  link(false)
  waiting.garden = [ask('pell', 2), ask('wren', 3)]
  await pass(5_000)
  link(true)
  await quiet()
  assert.equal(said(), 'pell')
  link(false)
  broken = true
  await pass(5_000)
  link(true)
  await quiet()
  assert.equal(said(), 'pell')
})

test('who may not answer asks loads nothing when the connection returns', async () => {
  store.set(window, { server: 'garden', kind: null, open: true })
  await quiet()
  link(false)
  await pass(5_000)
  link(true)
  await quiet()
  assert.equal(loads(), 0)
})

test('only the answer that the ask is gone counts as gone', async () => {
  const answer = stage.answer
  const answers = [says(404, { error: 'no such request' }), says(404, { error: 'no such group' }), says(403, { error: 'they are banned' }), says(409, { error: 'group_limit' }), down()]
  stage.answer = (path, search) => (path.endsWith('/deny') ? answers.shift()! : answer(path, search))
  const gone: boolean[] = []
  while (answers.length) await groupApi.deny('garden', 'juno').catch((err: unknown) => gone.push(askIsGone(err)))
  stage.answer = answer
  assert.deepEqual([gone, askIsGone(new Error('no such request'))], [[true, false, false, false, false], true])
})

test('who may not answer asks never loads them, and another group sets nothing off', async () => {
  hear('join_request', 'juno', 'beach')
  await pass(2_000)
  store.set(window, { server: 'garden', kind: null, open: true })
  await settle()
  hear('join_request')
  hear('join_handled')
  await pass(2_000)
  assert.deepEqual([loads(), said()], [0, 'nothing'])
})

test('a late answer in one group leaves the same name in the next group', async () => {
  const { drop } = asks
  waiting.beach = [ask('juno')]
  enter('beach')
  store.set(window, { server: 'beach', kind: 'banned', open: true })
  await pass(100)
  drop(ask('juno'))
  await settle()
  assert.equal(said(), 'juno')
})

test('a group that turns encrypted and back never shows the list of before', async () => {
  const late = hold()
  asks.again()
  await settle()
  store.set(window, { server: 'garden', kind: 'all', open: true })
  await settle()
  await release([late[0]!])
  assert.equal(said(), 'nothing')
  waiting.garden = [ask('wren', 3)]
  store.set(window, { server: 'garden', kind: 'banned', open: true })
  await settle()
  await release([late[1]!])
  assert.equal(said(), 'wren')
})

test('a list asked for by one account is never shown to the next', async () => {
  for (const next of [null, 'bob']) {
    store.set(meAtom, 'ann')
    waiting.garden = [ask('juno')]
    asks.again()
    await quiet()
    const late = hold()
    waiting.garden = [ask('secret', 2)]
    asks.again()
    await settle()
    store.set(meAtom, next)
    await settle()
    drawn = []
    await release([late[0]!])
    assert.ok(!drawn.some((one) => one.includes('secret')), drawn.join(' | '))
    stage.line = null
  }
})
