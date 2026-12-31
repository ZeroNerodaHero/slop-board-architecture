import assert from 'node:assert/strict'
import { test } from 'node:test'

import './alias.ts'

const events = new EventTarget()
Object.assign(globalThis, { addEventListener: events.addEventListener.bind(events) })

const { ApiError, LEFT_WORDS } = await import('../src/infra/api.ts')
const { namesOf, savesOut, saveInTurn, unsavedText, withMore } = await import('../src/infra/unsaved.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
type Unsaved = import('../src/infra/unsaved.ts').Unsaved
type Press = import('../src/infra/unsaved.ts').Press

let line = 0
const row = () => {
  const key = `line ${(line += 1)}`
  const stored: Record<string, string> = { name: 'old', wait: '0' }
  const told: Unsaved[] = []
  const held: (() => void)[] = []
  const back = new Set<string>()
  const part = (field: string, value: string) => ({ field, what: `role ${field}`, value, owed: !back.has(field), stored: () => stored[field] === value })
  const press = (by: number, values: Record<string, string>, end: 'ok' | 'refused' | 'lost' | typeof LEFT_WORDS = 'ok', gone = false, also = '') => {
    const parts = Object.entries(values).map(([field, value]) => part(field, value))
    void saveInTurn(key, (next) => void (next && told.push(next)), parts, by, async (now: Press) => {
      if (gone) return now.gone()
      now.owes(parts)
      await new Promise<void>((go) => held.push(go))
      const refused = end === 'refused' || end === LEFT_WORDS
      if (!refused) for (const [field, value] of Object.entries(values)) Reflect.set(stored, field, value)
      if (end !== 'ok') return now.failed(refused ? new ApiError(end, 403) : new Error(end))
      for (const { field } of parts) now.done(field)
      now.done(also)
    })
  }
  const finish = async () => {
    for (let i = 0; i < 10; i += 1) {
      held.shift()?.()
      await new Promise((next) => setImmediate(next))
    }
    return told.map((one) => [namesOf(one.whats), unsavedText(one)])
  }
  return { key, stored, back, press, finish, told }
}

test('a line that outlives a logout still tells the next login', async () => {
  const { press, finish } = row()
  press(1, { name: 'one' })
  store.set(auth.meAtom, 'ann')
  store.set(auth.meAtom, undefined)
  store.set(auth.meAtom, 'ann')
  press(2, { name: 'two' }, 'refused')
  assert.deepEqual(await finish(), [['role name', 'not saved: refused']])
})

test('one refused save is told at once, alone', async () => {
  const { press, finish, told } = row()
  press(1, { name: 'one' }, 'refused')
  assert.deepEqual(await finish(), [['role name', 'not saved: refused']])
  assert.equal(told[0]!.alone, true)
})

test('a refusal is silent when a later save of the same field is stored', async () => {
  for (const by of [1, 2]) {
    const { press, finish } = row()
    press(1, { name: 'one' }, 'refused')
    press(by, { name: 'two' })
    assert.deepEqual(await finish(), [])
  }
})

test('a refusal is told when the later save brings another field', async () => {
  const { press, finish } = row()
  press(1, { name: 'one' }, 'refused')
  press(2, { wait: '30' })
  assert.deepEqual(await finish(), [['role name', 'not saved: refused']])
})

test('the last press refused is told although the one before it was stored', async () => {
  const { press, finish } = row()
  press(1, { name: 'one' })
  press(1, { name: 'two' }, 'refused')
  assert.deepEqual(await finish(), [['role name', 'not saved: refused']])
})

test('the old words pressed again after a refusal are what is stored', async () => {
  const { press, finish } = row()
  press(1, { name: 'one' }, 'refused')
  press(1, { name: 'old' })
  assert.deepEqual(await finish(), [])
})

test('a save ticks off only what it carried', async () => {
  const { press, finish } = row()
  press(1, { name: 'one' }, 'refused')
  press(2, { wait: '30' }, 'ok', false, 'name')
  assert.deepEqual(await finish(), [['role name', 'not saved: refused']])
})

test('a save that waits is sent although the form was opened again: told once when it is refused, else not', async () => {
  for (const [end, wait, said] of [['ok', '30', []], ['refused', '0', [['role wait', 'not saved: refused']]]] as const) {
    const { press, stored, finish } = row()
    press(1, { name: 'one' })
    press(2, { wait: '30' }, end)
    press(3, { name: 'three' })
    assert.deepEqual(await finish(), said)
    assert.deepEqual(stored, { name: 'three', wait })
  }
})

test('a save whose answer was lost is silent once the page heard it stored', async () => {
  const { press, finish } = row()
  press(1, { name: 'one' }, 'lost')
  assert.deepEqual(await finish(), [])
})

test('a save of something that is gone says nothing', async () => {
  const { press, finish } = row()
  press(1, { name: 'one' })
  press(1, { name: 'two' }, 'ok', true)
  assert.deepEqual(await finish(), [])
})

test('an old value pressed again is what counts, also when the form is opened again', async () => {
  for (const end of ['ok', 'refused'] as const) {
    const { press, stored, back, finish } = row()
    press(1, { wait: '30' }, end)
    back.add('wait')
    press(1, { wait: '0' })
    back.clear()
    press(2, { name: 'three' })
    assert.deepEqual(await finish(), [])
    assert.deepEqual(stored, { name: 'three', wait: '0' })
  }
})

test('a refused save names only what is not stored', async () => {
  const { press, finish } = row()
  press(1, { wait: '30' })
  press(2, { wait: '30', name: 'bad' }, 'refused')
  assert.deepEqual(await finish(), [['role name', 'not saved: refused']])
})

test('a stored value nobody has heard of yet is not told', async () => {
  const { press, stored, finish } = row()
  press(1, { wait: '30' })
  press(1, { wait: '30', name: 'two' })
  press(2, { color: 'red' })
  Object.defineProperty(stored, 'wait', { value: '0', writable: false })
  assert.deepEqual(await finish(), [])
  assert.equal(stored.name, 'two')
})

test('an untouched save that is refused is told', async () => {
  const { press, finish } = row()
  press(1, { name: 'old' }, 'refused')
  assert.deepEqual(await finish(), [['role name', 'not saved: refused']])
})

test('names are short, and two notices become one', () => {
  assert.deepEqual(
    [['about'], ['about', 'tab title'], ['role name', 'role cooldown'], ['role name', 'role color', 'role powers'], ['about', 'color', 'badge']].map(namesOf),
    ['about', 'about and tab title', 'role name and cooldown', 'role changes', 'changes']
  )
  const one = (what: string, why: string) => ({ whats: [what], whys: [why], alone: true })
  assert.deepEqual(withMore(one('about', 'a'), one('tab title', 'b')), { whats: ['about', 'tab title'], whys: ['a', 'b'], alone: false })
  assert.deepEqual(withMore(null, one('about', 'a')), one('about', 'a'))
})

test('a save that broke off is told only when the one sent in its place was not stored either', async () => {
  for (const [end, words] of [['stored', []], ['lost', ['not saved: could not reach the server']], ['refused', ['not saved: refused']]] as const) {
    const told: Unsaved[] = []
    const lets: (() => void)[] = []
    let now = 'old'
    void saveInTurn(`breaks ${end}`, (next) => void (next && told.push(next)), [{ field: 'name', what: 'role name', value: 'one', stored: () => now === 'one' }], 1, async (one: Press, _, turn) => {
      turn.leaving?.cut()
      one.owes([{ field: 'name', what: 'role name', value: 'one', stored: () => now === 'one' }])
      await new Promise<void>((go) => lets.push(go))
      if (!turn.leaving) turn.broke?.()
      if (turn.cut.aborted) return
      if (end === 'refused') return one.failed(new ApiError('refused', 403))
      if (end === 'lost') return one.failed(new TypeError('Load failed'))
      now = 'one'
      one.done('name')
    })
    const answer = async () => {
      lets.shift()!()
      for (let i = 0; i < 5; i += 1) await new Promise((next) => setImmediate(next))
    }
    await answer()
    assert.deepEqual([told, lets.length], [[], 1])
    await answer()
    events.dispatchEvent(new Event('pagehide'))
    assert.deepEqual([told.map((one) => unsavedText(one)), lets.length], [words, 0])
  }
})

test('who waits for the saves that are out hears whether all of them were stored', async () => {
  for (const [ends, ended] of [[['ok'], 'stored'], [['refused'], 'not stored'], [['lost'], 'stored'], [['refused', 'ok'], 'stored'], [['ok', 'refused'], 'not stored'], [[LEFT_WORDS], 'given up']] as const) {
    const { key, press, finish } = row()
    assert.equal(savesOut(key), null)
    for (const [i, end] of ends.entries()) press(1, { name: `value ${i}` }, end)
    const heard: string[] = []
    void savesOut(key)!.then((end) => heard.push(end))
    void savesOut(key)!.then((end) => heard.push(end))
    assert.deepEqual(heard, [])
    await finish()
    assert.deepEqual(heard, [ended, ended], ends.join(' then '))
    assert.equal(savesOut(key), null)
  }
})
