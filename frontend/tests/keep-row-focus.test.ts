import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')

type El = { id: string; localName: string; isConnected: boolean; focus: (how?: { preventScroll?: boolean; focusVisible?: boolean }) => void }
const body = { id: '', localName: 'body', isConnected: true, focus: () => undefined }
const page = { body, activeElement: body as El, getElementById: (id: string) => shown.get(id) ?? null }
const shown = new Map<string, El>()
const jumps: string[] = []
const lights: (boolean | undefined)[] = []
const win = new EventTarget()
Object.assign(globalThis, { document: page, window: win, Element: class {} })

const { idsNear, KeepRowFocus } = await import('../src/app/explore/KeepRowFocus.ts')
type Props = ConstructorParameters<typeof KeepRowFocus>[0]

const add = (id: string, localName = 'button') => {
  const el: El = {
    id,
    localName,
    isConnected: true,
    focus: (how) => {
      if (!how?.preventScroll) jumps.push(id)
      lights.push(how?.focusVisible)
      page.activeElement = el
    }
  }
  shown.set(id, el)
  return el
}
const draw = (...ids: string[]) => {
  for (const [id, el] of shown) {
    if (ids.includes(id)) continue
    el.isConnected = false
    shown.delete(id)
    if (page.activeElement === el) page.activeElement = body
  }
  for (const id of ids) if (!shown.has(id)) add(id)
}
const rows = (...names: [string, string][]) => [[{ key: 'add', ids: ['add'] }, ...names.map(([key, name]) => ({ key, ids: [`open-${name}`, `drag-${name}`] }))]]
const ids = (lists: Props['lists']) => lists.flat().flatMap((row) => row.ids)

const keeper = (first: Props) => {
  const keep = new KeepRowFocus(first)
  return (next: Props, ...drawn: string[]) => {
    const before = keep.props
    const place = keep.getSnapshotBeforeUpdate(before)
    draw(...drawn)
    Object.assign(keep, { props: next })
    keep.componentDidUpdate(before, null, place)
    return page.activeElement.id || page.activeElement.localName
  }
}

const THREE = rows(['u1', 'one'], ['u2', 'two'], ['u3', 'three'])

beforeEach(() => {
  draw()
  page.activeElement = body
  jumps.length = 0
  lights.length = 0
})

test('the row itself comes first, then the ones under it, then the ones over it, then add', () => {
  assert.deepEqual(idsNear({ key: 'u2', part: 0, lists: THREE }, rows(['u1', 'one'], ['u2', 'new'], ['u3', 'three'])).slice(0, 2), ['open-new', 'drag-new'])
  assert.deepEqual(idsNear({ key: 'u2', part: 1, lists: THREE }, rows(['u1', 'one'], ['u3', 'three'])), ['drag-three', 'open-three', 'drag-one', 'open-one', 'add'])
  assert.deepEqual(idsNear({ key: 'gone', part: 0, lists: THREE }, THREE), [])
})

test('a form that closes under a new name leaves the focus on its row', () => {
  draw('channel-name')
  shown.get('channel-name')!.focus({ preventScroll: true })
  const update = keeper({ lists: THREE, open: 'u2' })
  const now = rows(['u1', 'one'], ['u2', 'new'], ['u3', 'three'])
  assert.equal(update({ lists: now, open: null }, ...ids(now)), 'open-new')
  const again = rows(['u1', 'one'], ['u2', 'newer'], ['u3', 'three'])
  assert.equal(update({ lists: again, open: null }, ...ids(again)), 'open-newer')
  const without = rows(['u1', 'one'], ['u3', 'three'])
  assert.equal(update({ lists: without, open: null }, ...ids(without)), 'open-three')
  assert.deepEqual(jumps, [])
})

test('focus that is somewhere else, or was put nowhere by a person, is left alone', () => {
  const elsewhere = [...ids(THREE), 'tab']
  draw(...elsewhere)
  const update = keeper({ lists: THREE, open: 'u2' })
  shown.get('tab')!.focus({ preventScroll: true })
  assert.equal(update({ lists: THREE, open: null }, ...elsewhere), 'tab')
  page.activeElement = body
  const without = rows(['u1', 'one'], ['u3', 'three'])
  assert.equal(update({ lists: without, open: null }, ...ids(without), 'tab'), 'body')
})

test('while a save that keeps the form is on its way the focus waits, and a form that comes back keeps it', () => {
  draw('channel-name')
  shown.get('channel-name')!.focus({ preventScroll: true })
  const now = rows(['u1', 'one'], ['u2', 'new'], ['u3', 'three'])
  const back = keeper({ lists: THREE, open: 'u2', hold: true })
  assert.equal(back({ lists: now, open: null, hold: true }, ...ids(now)), 'body')
  assert.equal(back({ lists: now, open: 'u2' }, 'channel-name'), 'body')
  shown.get('channel-name')!.focus({ preventScroll: true })
  const refused = keeper({ lists: THREE, open: 'u2', hold: true })
  assert.equal(refused({ lists: now, open: null, hold: true }, ...ids(now)), 'body')
  assert.equal(refused({ lists: now, open: null }, ...ids(now)), 'open-new')
})

test('the row is lit only when the last press was a key', () => {
  const without = rows(['u1', 'one'], ['u3', 'three'])
  const lightAfter = (...presses: Event[]) => {
    draw('channel-name')
    page.activeElement = body
    for (const press of presses) win.dispatchEvent(press)
    assert.equal(keeper({ lists: THREE, open: 'u2' })({ lists: without, open: null }, ...ids(without)), 'open-three')
    return lights.at(-1)
  }
  const key = () => Object.assign(new Event('keydown'), { key: 'Enter' })
  const pointer = () => Object.assign(new Event('pointerdown'), { clientX: 1, clientY: 1 })
  assert.equal(lightAfter(pointer()), false)
  assert.equal(lightAfter(pointer(), key()), undefined)
  assert.equal(lightAfter(key(), pointer()), false)
  assert.deepEqual(jumps, [])
})
