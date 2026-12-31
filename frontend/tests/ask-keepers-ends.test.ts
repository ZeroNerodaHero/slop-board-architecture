import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'

import { leave, link, openPage, pass, says, setStage, settle, stage } from './fake-page.ts'

await setStage(
  [
    [/ConfirmDialog\.tsx$/, 'export const ConfirmDialog = ({ error, busy, onYes, onNo }) => { shows(error ? `window: ${error}` : ""); globalThis.box = { busy, onYes, onNo }; return null }'],
    [/NoticeDialog\.tsx$/, 'export const TextNotice = ({ text, group, more, onGone, onClose }) => { useEffect(() => onGone ?? onClose, []); shows(`notice: ${group} · ${text}${more ? ` / ${more}` : ""}`); globalThis.notice = { onClose }; return null }']
  ],
  '/groups',
  /\/IpBannedDialog\.tsx$/
)
const { flushSync } = await import('react-dom')
const { createElement } = await import('react')
const { IpBannedDialog } = await import('../src/shared-components/IpBannedDialog.tsx')
const { closeIpBan, ipBannedAtom } = await import('../src/infra/atoms/ip-ban-atoms.ts')
const { nameGroup } = await import('../src/infra/refusal-told.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const seen = globalThis as unknown as { box: { busy: boolean; onYes: () => void; onNo: () => void }; notice: { onClose: () => void } }

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })
link(true)
nameGroup('moss', 'green moss')

let asks: ((end: Error | Response) => void)[] = []
let room: object = { join: { pending: false } }
const inner = globalThis.fetch
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (!String(path).endsWith('/ip-appeal')) return inner(path, init)
  return new Promise((done, failed) => asks.push((end) => (end instanceof Error ? failed(end) : done(end))))
}) as typeof fetch
stage.answer = (path) => says(200, path.startsWith('/api/groups/') ? room : {})
const late = () => new DOMException('The operation timed out.', 'TimeoutError')
const flush = async (work: () => void) => {
  flushSync(work)
  await settle()
}
const banned = (group: string) => flush(() => store.set(ipBannedAtom, group))
const end = async (which: number, how: Error | Response) => {
  asks[which]!(how)
  await pass(500)
}
const start = async () => {
  store.set(auth.meAtom, 'ann')
  await openPage('/groups', { '/groups': () => createElement(IpBannedDialog) })
  await banned('moss')
  await flush(() => seen.box.onYes())
  assert.equal(seen.box.busy, true)
}
afterEach(async () => {
  for (const answer of asks.splice(0)) answer(says(202, { pending: true }))
  await settle()
  closeIpBan()
  leave()
  room = { join: { pending: false } }
  store.set(auth.meAtom, undefined)
  await pass(100)
})

for (const [what, held, told, up] of [
  ['an encrypted group, not filed', { join: { pending: false } }, ['window: not sent: no answer'], 'moss'],
  ['an encrypted group, filed', { join: { pending: true } }, [], null],
  ['let in meanwhile', { mine: true, join: null }, [], null],
  ['an encrypted group, the answer is for another account that has an ask', { join: { pending: true }, told: { id: 't1', to: 'pal1' } }, ['window: no answer: you can ask again'], 'moss'],
  ['an encrypted group, the answer is for another account without an ask', { join: { pending: false }, told: { id: 't1', to: 'pal1' } }, ['window: no answer: you can ask again'], 'moss'],
  ['an encrypted group, filed, the answer is for this account', { join: { pending: true }, told: { id: 't1', to: 'ann' } }, [], null],
  ['a public group, which does not tell', { public: true, join: null }, ['window: no answer: you can ask again'], 'moss'],
  ['a private group without encryption, which does not tell', { public: false, join: null }, ['window: no answer: you can ask again'], 'moss']
] as const)
  test(`an ask without an answer: ${what}`, async () => {
    await start()
    room = held
    await end(0, late())
    assert.deepEqual([stage.shown, store.get(ipBannedAtom), asks.length], [told, up, 1])
    if (up) assert.equal(seen.box.busy, false)
  })

test('closed while it waits: told once, and gone once it is closed', async () => {
  await start()
  await flush(() => seen.box.onNo())
  await end(0, late())
  assert.deepEqual(stage.shown, ['notice: green moss · ask not sent: no answer'])
  await flush(() => seen.notice.onClose())
  assert.deepEqual(stage.shown, [])
})

for (const [what, held, how, told] of [
  ['a public group, no answer', { public: true, join: null }, late, 'ask to keepers: no answer / you can ask again'],
  ['a private group without encryption, no answer', { public: false, join: null }, late, 'ask to keepers: no answer / you can ask again'],
  ['a public group, cut', { public: true, join: null }, () => new TypeError('Failed to fetch'), 'ask to keepers: could not reach the server / you can ask again'],
  ['a public group, a broken server', { public: true, join: null }, () => says(500, { error: 'server trouble' }), 'ask to keepers: server trouble / you can ask again'],
  ['a public group, refused', { public: true, join: null }, () => says(403, { error: 'not allowed' }), 'ask not sent: not allowed'],
  ['an encrypted group, cut and not filed', { join: { pending: false } }, () => new TypeError('Failed to fetch'), 'ask not sent: could not reach the server']
] as const)
  test(`closed while it waits, told with the name of the group: ${what}`, async () => {
    await start()
    await flush(() => seen.box.onNo())
    room = held
    await end(0, how())
    assert.deepEqual(stage.shown, [`notice: green moss · ${told}`])
    await flush(() => seen.notice.onClose())
  })

test('an ask for one group is not told in the window of another, but after it', async () => {
  await start()
  await flush(() => seen.box.onNo())
  await banned('fern')
  assert.equal(seen.box.busy, false)
  await end(0, late())
  assert.deepEqual(stage.shown, [])
  await flush(() => seen.box.onNo())
  assert.deepEqual(stage.shown, ['notice: green moss · ask not sent: no answer'])
})

test('a notice that another window takes away comes back after it', async () => {
  await start()
  await flush(() => seen.box.onNo())
  await end(0, late())
  assert.deepEqual(stage.shown, ['notice: green moss · ask not sent: no answer'])
  await banned('fern')
  assert.deepEqual(stage.shown, [])
  await flush(() => seen.box.onNo())
  assert.deepEqual(stage.shown, ['notice: green moss · ask not sent: no answer'])
  await flush(() => seen.notice.onClose())
  assert.deepEqual(stage.shown, [])
})

test('opened again while the first ask is out: the button is off and nothing is sent twice', async () => {
  await start()
  await flush(() => seen.box.onNo())
  await banned('moss')
  assert.equal(seen.box.busy, true)
  await flush(() => seen.box.onYes())
  assert.equal(asks.length, 1)
})

test('the next account in the tab hears nothing and can ask for itself', async () => {
  for (const how of [late(), says(403, { error: 'not allowed' }), says(202, { pending: true })]) {
    await start()
    await flush(() => store.set(auth.meAtom, 'eve'))
    await banned('moss')
    assert.equal(seen.box.busy, false)
    await flush(() => seen.box.onYes())
    assert.equal(asks.length, 2)
    await end(0, how)
    assert.deepEqual([stage.shown, store.get(ipBannedAtom), seen.box.busy], [[], 'moss', true])
    await end(1, says(202, { pending: true }))
    assert.equal(store.get(ipBannedAtom), null)
    closeIpBan()
    leave()
    asks = []
  }
})

for (const [what, held, how, told] of [
  ['a public group, cut', { public: true, join: null }, () => new TypeError('Failed to fetch'), 'could not reach the server: you can ask again'],
  ['a public group, a broken server', { public: true, join: null }, () => says(500, { error: 'server trouble' }), 'server trouble: you can ask again'],
  ['a public group, refused', { public: true, join: null }, () => says(403, { error: 'not allowed' }), 'not sent: not allowed'],
  ['an encrypted group, cut and not filed', { join: { pending: false } }, () => new TypeError('Failed to fetch'), 'not sent: could not reach the server']
] as const)
  test(`not sent is said only when it is known: ${what}`, async () => {
    await start()
    room = held
    await end(0, how())
    assert.deepEqual(stage.shown, [`window: ${told}`])
  })

test('two asks that failed are both told, one after the other', async () => {
  await start()
  await flush(() => seen.box.onNo())
  await banned('fern')
  await flush(() => seen.box.onYes())
  await end(0, late())
  await end(1, says(403, { error: 'not allowed' }))
  assert.deepEqual(stage.shown, ['window: not sent: not allowed'])
  await flush(() => seen.box.onNo())
  assert.deepEqual(stage.shown, ['notice: green moss · ask not sent: no answer'])
  await flush(() => seen.notice.onClose())
  assert.deepEqual(stage.shown, [])
})

test('two asks that end after both windows are closed are told one after the other, each with its own name', async () => {
  await start()
  await flush(() => seen.box.onNo())
  await banned('fern')
  await flush(() => seen.box.onYes())
  await flush(() => seen.box.onNo())
  await end(0, late())
  room = { public: true, join: null }
  await end(1, late())
  assert.deepEqual(stage.shown, ['notice: green moss · ask not sent: no answer'])
  await flush(() => seen.notice.onClose())
  assert.deepEqual(stage.shown, ['notice: fern · ask to keepers: no answer / you can ask again'])
  await flush(() => seen.notice.onClose())
  assert.deepEqual(stage.shown, [])
})

test('the window of a list or an invite brings the title of the group for the notice', async () => {
  const { showIpBan } = await import('../src/infra/atoms/ip-ban-atoms.ts')
  const { titleOf } = await import('../src/infra/refusal-told.ts')
  assert.equal(showIpBan({ data: { code: 'ip_banned' } }, 'reed-4', 'tall reed'), true)
  assert.equal(titleOf('reed-4'), 'tall reed')
  assert.equal(showIpBan(new Error('not allowed'), 'reed-4', 'another'), false)
  assert.equal(titleOf('reed-4'), 'tall reed')
})
