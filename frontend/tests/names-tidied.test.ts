import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

import './alias.ts'

const events = new EventTarget()
Object.assign(globalThis, { addEventListener: events.addEventListener.bind(events), window: Object.assign(new EventTarget(), { location: new URL('http://localhost/') }), document: new EventTarget() })
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { failedLinesAtom, firstName, holdNames, keepFailed, leaveVoice, leftVoicesAtom, moveFailed, nameNow, nextTurn, placeNow, renameFailed, takeVoice } = await import('../src/infra/failed-lines.ts')
const { isOwnWord, mayStillLand, ownSave } = await import('../src/infra/own-saves.ts')

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((next) => setImmediate(next))
}
const AT = ['club', 'u-plans']
const save = (name: string, n: number, left: Promise<string[]> = Promise.resolve([])) => ownSave(AT, { name }, { pressed: { n } }, left, () => false)
const seat = (who: string, place: string) => ({ who, place, turn: nextTurn() })
const clip = { blob: new Blob(['voice']), durationMs: 1000 }
const line = (who: string, place: string, turn = nextTurn()) => ({ turn, who, place, key: 'key', text: 'words', reply: null, pictures: [], video: null, voice: null })
const namesNow = () => [nameNow('ann', 0), placeNow('club/plans', 0)]
const AS_GIVEN = ['ann', 'club/plans']
const FOLLOWED = ['anna', 'club/later']
function renameBoth() {
  renameFailed('ann', 'anna')
  moveFailed('club/plans', 'club/later')
}

beforeEach(async () => {
  store.set(failedLinesAtom, [])
  store.set(leftVoicesAtom, [])
  for (const name of [null, 'ann', null, 'ann']) store.set(meAtom, name)
  await settle()
})

for (const next of [[null], [null, 'ben'], ['ben']])
  test(`finished saves and renames nobody waits for are tidied, next ${next.join(' then ')}`, async () => {
    const account = store.get(accountAtom)
    save('plans', 1)
    renameBoth()
    await settle()
    assert.equal(isOwnWord(AT, 'name', 'plans'), true)
    for (const name of next) store.set(meAtom, name)
    await settle()
    assert.deepEqual(namesNow(), AS_GIVEN)
    store.set(accountAtom, account)
    assert.equal(isOwnWord(AT, 'name', 'plans'), false)
  })

for (const ending of ['stored', 'lost'] as const)
  test(`a save on its way is tidied too, also once it is ${ending}`, async () => {
    const account = store.get(accountAtom)
    const { promise, resolve, reject } = Promise.withResolvers<string[]>()
    save('plans', 1, promise)
    await settle()
    assert.equal(mayStillLand(AT, 'name', ''), true)
    store.set(meAtom, null)
    if (ending === 'stored') resolve([])
    else reject(new TypeError('Failed to fetch'))
    await settle()
    store.set(accountAtom, account)
    assert.deepEqual([isOwnWord(AT, 'name', 'plans'), mayStillLand(AT, 'name', '')], [false, false])
  })

test('a line that waits is found again under both new names, and older renames are gone', async () => {
  renameFailed('an', 'ann')
  moveFailed('club/old', 'club/plans')
  keepFailed(line('ann', 'club/plans'))
  renameBoth()
  for (const name of [null, 'ben', null]) store.set(meAtom, name)
  assert.deepEqual([nameNow('an', 0), placeNow('club/old', 0)], ['an', 'club/old'])
  assert.deepEqual(store.get(failedLinesAtom).map(({ who, place }) => [who, place]), [FOLLOWED])
  assert.deepEqual(namesNow(), FOLLOWED)
})

test('a voice message that waits is found again by its speaker only, and its renames go once it was taken', async () => {
  leaveVoice(seat('ann', 'club/plans'))(clip)
  renameBoth()
  for (const name of [null, 'ben', null, 'anna']) store.set(meAtom, name)
  assert.equal(takeVoice('ben', 'club/later'), null)
  assert.equal(takeVoice('ann', 'club/plans'), null)
  assert.equal(takeVoice('anna', 'club/later')?.durationMs, 1000)
  store.set(meAtom, null)
  assert.deepEqual(namesNow(), AS_GIVEN)
})

test('a rename answered after its account went is kept for a waiting line only', async () => {
  store.set(meAtom, null)
  renameBoth()
  assert.deepEqual(namesNow(), AS_GIVEN)
  leaveVoice(seat('ann', 'club/plans'))(clip)
  renameBoth()
  store.set(meAtom, 'anna')
  assert.equal(takeVoice('anna', 'club/later')?.durationMs, 1000)
})

test('whoever still holds names keeps the renames until the last one lets go', async () => {
  const [first, last] = [holdNames(), holdNames()]
  renameBoth()
  store.set(meAtom, null)
  first()
  assert.deepEqual(namesNow(), FOLLOWED)
  store.set(meAtom, 'ben')
  const next = holdNames(() => 'ben')
  last()
  assert.deepEqual(namesNow(), AS_GIVEN)
  next()
})

test('the own earlier names stay as long as an open chat asks for them', async () => {
  const sending = holdNames()
  renameBoth()
  for (const name of [null, 'anna']) store.set(meAtom, name)
  const chat = holdNames(() => 'anna')
  sending()
  assert.deepEqual([firstName('anna'), placeNow('club/plans', 0)], ['ann', 'club/plans'])
  chat()
  assert.equal(firstName('anna'), 'anna')
})
