import assert from 'node:assert/strict'
import { test } from 'node:test'

import './alias.ts'

const events = new EventTarget()
Object.assign(globalThis, { addEventListener: events.addEventListener.bind(events) })

const { ApiError } = await import('../src/infra/api.ts')
const { namesOf, saveInTurn, unsavedText, withMore } = await import('../src/infra/unsaved.ts')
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
  const press = (by: number, values: Record<string, string>, end: 'ok' | 'refused' | 'lost' = 'ok', gone = false, also = '') => {
    const parts = Object.entries(values).map(([field, value]) => part(field, value))
    void saveInTurn(key, (next) => void (next && told.push(next)), parts, by, async (now: Press) => {
      if (gone) return now.gone()
      now.owes(parts)
      await new Promise<void>((go) => held.push(go))
      if (end !== 'refused') for (const [field, value] of Object.entries(values)) Reflect.set(stored, field, value)
      if (end !== 'ok') return now.failed(end === 'refused' ? new ApiError(end, 403) : new Error(end))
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
  return { stored, back, press, finish, told }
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

test('a save asked for while the page came back and the last one is sent again is told only when it ends', async () => {
  for (const end of ['stored', 'refused'] as const) {
    const told: Unsaved[] = []
    const lets: (() => void)[] = []
    let now = 'old'
    const press = (value: string, ends: 'lost' | 'stored' | 'refused') =>
      void saveInTurn(`back ${end}`, (next) => void (next && told.push(next)), [{ field: 'name', what: 'role name', value, stored: () => now === value }], 1, async (one: Press, _, turn) => {
        one.owes([{ field: 'name', what: 'role name', value, stored: () => now === value }])
        await new Promise<void>((go) => lets.push(go))
        if (ends === 'lost' && !turn.leaving) return turn.ended(true), one.failed(new TypeError('Load failed'))
        if (ends === 'refused') return one.failed(new ApiError('refused', 403))
        now = value
        one.done('name')
      })
    const answer = async () => {
      lets.shift()!()
      for (let i = 0; i < 5; i += 1) await new Promise((next) => setImmediate(next))
    }
    press('one', 'lost')
    await answer()
    told.length = 0
    events.dispatchEvent(new Event('pagehide'))
    press('two', end)
    await answer()
    assert.deepEqual(told, [])
    await answer()
    assert.deepEqual(told.map((one) => unsavedText(one)), end === 'stored' ? [] : ['not saved: refused'])
  }
})
