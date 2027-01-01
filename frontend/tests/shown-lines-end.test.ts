import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

await import('./alias.ts')
setFlagsFromString('--expose-gc')
const gc = runInNewContext('gc') as () => void

const nothing = () => undefined
const page = Object.assign(new EventTarget(), { visibilityState: 'visible', fullscreenElement: null, querySelectorAll: () => [] })
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  innerWidth: 1280,
  innerHeight: 850,
  location: new URL('http://local/groups/club'),
  addEventListener: nothing,
  removeEventListener: nothing,
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  SharedWorker: class { port = { onmessage: null, start: nothing, close: nothing, postMessage: nothing } }
})

const { chatCovered, chatShown, chatShownAtom } = await import('../src/infra/atoms/chat-atoms.ts')
const { dmsShown } = await import('../src/infra/atoms/dm-atoms.ts')
const { store } = await import('../src/infra/store.ts')

type Show = (lines: () => null) => () => void

function openAndLeave(show: Show): WeakRef<object> {
  const box = { lines: null }
  show(() => box.lines)()
  return new WeakRef(box)
}

async function gone(ref: WeakRef<object>): Promise<boolean> {
  for (let i = 0; i < 20 && ref.deref(); i++) {
    await new Promise((done) => setImmediate(done))
    gc()
  }
  return ref.deref() === undefined
}

const shows: [string, Show][] = [
  ['group', (lines) => chatShown('club', lines)],
  ['private', (lines) => dmsShown(lines)]
]
for (const [kind, show] of shows)
  test(`the shown lines of a ${kind} chat end with it`, async () => {
    assert.equal(await gone(openAndLeave(show)), true)
  })

test('a chat that ends after the next one came leaves the next one as it is', () => {
  const asked: string[] = []
  const linesOf = (name: string) => () => {
    asked.push(name)
    return null
  }
  const leaveFirst = chatShown('first', linesOf('first'))
  const leaveNext = chatShown('next', linesOf('next'))
  leaveFirst()
  assert.equal(store.get(chatShownAtom), 'next')
  chatCovered()
  assert.deepEqual(asked, ['next'])
  leaveNext()
  assert.equal(store.get(chatShownAtom), '')
  chatCovered()
  assert.deepEqual(asked, ['next'])
})
