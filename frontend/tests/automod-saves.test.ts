import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const probe = (names: string[]) => names.map((name) => `export const ${name} = (props) => { globalThis.seen[props.id ?? '${name}'] = props; return props.children ?? null };`).join('')
const PROBES: Record<string, string> = {
  '/ModLists.tsx': `${probe(['ListBox', 'Marked', 'ModField'])}
    const words = { items: [], count: 0, asked: '', last: null, failed: false, more: false, hasMore: false };
    export const usePaged = () => words; export const useSlashFocus = () => undefined; export const clearOnEscape = () => () => undefined`,
  '/Button.tsx': probe(['Button']),
  '/ConfirmDialog.tsx': probe(['ConfirmDialog']),
  '/NoticeDialog.tsx': probe(['NoticeDialog', 'TextNotice']),
  '/Segmented.tsx': probe(['Segmented']),
  '/Stepper.tsx': probe(['Stepper']),
  '/Switch.tsx': probe(['Switch']),
  '/Tooltip.tsx': probe(['Tooltip'])
}

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const source = Object.entries(PROBES).find(([name]) => url.endsWith(name))?.[1]
    if (source) return { format: 'module', source, shortCircuit: true }
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
const heard: Record<string, (() => void)[]> = {}
type FakeNode = Record<string, unknown>
const page: FakeNode = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }
const nodeOf = (name: string): FakeNode => ({
  nodeType: 1,
  nodeName: name.toUpperCase(),
  tagName: name.toUpperCase(),
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: page,
  style: {},
  textContent: '',
  addEventListener: nothing,
  removeEventListener: nothing,
  setAttribute: nothing,
  removeAttribute: nothing,
  appendChild: nothing,
  insertBefore: nothing,
  removeChild: nothing
})
page.createElement = nodeOf
page.createElementNS = (_: string, name: string) => nodeOf(name)
page.createTextNode = () => ({ nodeType: 3, ownerDocument: page })
Object.assign(globalThis, {
  window: globalThis,
  seen: {},
  location: new URL('http://localhost/'),
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  HTMLIFrameElement: class {},
  addEventListener: (what: string, then: () => void) => void (heard[what] ??= []).push(then),
  removeEventListener: nothing,
  document: { ...page, documentElement: nodeOf('html'), querySelector: () => null, getElementById: () => null, visibilityState: 'visible' }
})

type Settings = import('../src/infra/api.ts').GroupAutomodSettings
type Sent = { n: number; parts: Record<string, { n: number }> }
type Save = { group: string; method: string; body: Partial<Settings>; turn: Sent; keepalive: boolean; cut: () => boolean; breaks: () => Promise<void>; go: (ok?: boolean) => Promise<void> }

const START: Settings = { enabled: true, mode: 'block', warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 5 }
let kept: Record<string, Settings> = {}
let saves: Save[] = []
let slowly: Promise<void> | null = null
let older = false
let limits: { ms: number; end: AbortController }[] = []

const ended = AbortSignal.timeout(1)
while (!ended.aborted) await new Promise((done) => setTimeout(done, 1))
AbortSignal.timeout = (ms) => {
  const end = new AbortController()
  limits.push({ ms, end })
  return end.signal
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const group = /\/api\/groups\/(\w+)\/automod$/.exec(String(input))?.[1]
  if (!group) return reply({})
  const method = init?.method ?? 'GET'
  if (method === 'GET') {
    const now = reply(kept[group])
    await slowly
    return now
  }
  if (method === 'PATCH' && older) return reply({}, 405)
  const { turn, ...body } = JSON.parse(String(init!.body)) as Partial<Settings> & { turn: Sent }
  const ok = await new Promise<boolean>((done, fail) => {
    init?.signal?.addEventListener('abort', () => fail(init.signal?.reason))
    saves.push({
      group,
      method,
      body,
      turn,
      keepalive: init?.keepalive ?? false,
      cut: () => init?.signal?.aborted ?? false,
      breaks: async () => {
        fail(new TypeError('Load failed'))
        await settle()
      },
      go: async (works = true) => {
        done(works)
        await settle()
      }
    })
  })
  if (!ok) return reply({ error: 'server is down' }, 500)
  kept[group] = method === 'PATCH' ? { ...kept[group]!, ...body } : (body as Settings)
  return reply(kept[group])
}) as typeof fetch

const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { Provider } = await import('jotai')
const { AutomodSection } = await import('../src/app/explore/AutomodSection.tsx')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const seen = (globalThis as unknown as { seen: Record<string, { value: unknown; checked: boolean; text: string; onChange: (to: unknown) => void }> }).seen
const set = (id: string, to: unknown) => flushSync(() => seen[id]!.onChange(to))
const shown = () => ({ enabled: seen['automod-enabled']!.checked, mode: seen['automod-mode']!.value, window: seen['automod-window']!.value, ban: seen['automod-ban']!.value })
const error = () => seen['automod-error-dialog']!.text
const saved = (group = 'one') => ({ enabled: kept[group]!.enabled, mode: kept[group]!.mode, window: kept[group]!.window_minutes, ban: kept[group]!.warns_before_ban })
const SAME = { enabled: true, mode: 'block', window: 10, ban: 5 }

const late: string[] = []
const run = (work: () => Promise<unknown>, doing = 'saved') =>
  work().then(nothing, (why) => void late.push(`not ${doing}: ${why}`))
let leave: () => void = nothing
let show: (server: string) => Promise<void> = async () => undefined

async function open(server: string) {
  for (const id of Object.keys(seen)) delete seen[id]
  const root = createRoot(nodeOf('div') as unknown as Element)
  show = async (to) => {
    flushSync(() => root.render(createElement(Provider, { store }, createElement(AutomodSection, { server: to, run }))))
    await settle()
  }
  leave = () => flushSync(() => root.unmount())
  await show(server)
}

async function finish(last = false) {
  for (let i = 0; i < 20; i++) {
    await settle()
    const save = last ? saves.pop() : saves.shift()
    if (!save) return
    await save.go()
  }
  assert.fail('never stops saving')
}

beforeEach(async () => {
  kept = { one: { ...START }, two: { ...START, mode: 'censor', window_minutes: 99 } }
  saves = []
  limits = []
  late.length = 0
  store.set(meAtom, 'ann')
  slowly = null
  older = false
  store.set(viewerUnsureAtom, false)
  await open('one')
})
afterEach(() => leave())

test('a save sends only what was changed, and shows what is kept', async () => {
  kept.one = { ...START, mode: 'censor', warns_before_ban: 7 }
  set('automod-window', 11)
  await settle()
  assert.deepEqual([saves[0]!.method, saves[0]!.body], ['PATCH', { window_minutes: 11 }])
  await finish()
  assert.deepEqual(saved(), { ...SAME, mode: 'censor', ban: 7, window: 11 })
  assert.deepEqual(shown(), saved())
})

test('changes made while a save runs go out together, without the first one', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  set('automod-mode', 'censor')
  await saves.shift()!.go()
  assert.deepEqual(saves[0]!.body, { window_minutes: 11, mode: 'censor' })
  await finish()
  assert.deepEqual(saved(), { ...SAME, mode: 'censor', ban: 6, window: 11 })
})

test('an older server gets the whole settings', async () => {
  older = true
  set('automod-window', 11)
  await settle()
  assert.deepEqual([saves[0]!.method, saves[0]!.body], ['PUT', { ...START, window_minutes: 11 }])
  await finish()
  assert.deepEqual([saved(), shown(), error()], [{ ...SAME, window: 11 }, { ...SAME, window: 11 }, ''])
})

for (const [how, end] of [
  ['a 500', () => saves.shift()!.go(false)],
  [
    'no answer',
    async () => {
      kept.one = { ...kept.one!, ...saves.shift()!.body }
      limits[0]!.end.abort(ended.reason)
      await settle()
    }
  ]
] as const)
  test(`what is shown after ${how} is sent with the next change, once`, async () => {
    set('automod-ban', 6)
    await settle()
    await end()
    assert.deepEqual(shown(), SAME)
    set('automod-window', 11)
    await settle()
    assert.deepEqual(saves[0]!.body, { warns_before_ban: 5, window_minutes: 11 })
    await finish()
    assert.deepEqual([saved(), shown()], [{ ...SAME, window: 11 }, { ...SAME, window: 11 }])
    set('automod-window', 12)
    await settle()
    assert.deepEqual(saves[0]!.body, { window_minutes: 12 })
    await finish()
  })

test('a second change is kept when the first save arrives last', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  assert.deepEqual(shown(), { ...SAME, ban: 6, window: 11 })
  await finish(true)
  assert.deepEqual(saved(), { ...SAME, ban: 6, window: 11 })
  assert.deepEqual(shown(), saved())
  assert.equal(error(), '')
})

test('quick clicks on one stepper end on the last one and never save two at a time', async () => {
  for (let n = 6; n <= 17; n++) {
    set('automod-ban', n)
    await settle()
  }
  assert.equal(saves.length, 1)
  await finish(true)
  assert.equal(saved().ban, 17)
  assert.equal(shown().ban, 17)
})

test('two failed saves show what the server has', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  for (let i = 0; i < 3 && saves.length > 0; i++) await saves.shift()!.go(false)
  assert.equal(saves.length, 0)
  assert.deepEqual(shown(), SAME)
  assert.deepEqual(saved(), SAME)
  assert.equal(error(), 'server is down')
})

test('one failed save goes back, says so and is not sent again', async () => {
  set('automod-ban', 6)
  await settle()
  await saves.shift()!.go(false)
  assert.deepEqual(shown(), SAME)
  assert.equal(error(), 'server is down')
  assert.equal(saves.length, 0)
  set('automod-window', 11)
  await finish()
  assert.deepEqual(saved(), { ...SAME, window: 11 })
  assert.deepEqual(shown(), saved())
})

test('a failed first save goes out again with the next change', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  await settle()
  await saves.shift()!.go(false)
  await finish()
  assert.deepEqual(saved(), { ...SAME, ban: 6, window: 11 })
  assert.deepEqual(shown(), saved())
  assert.equal(error(), '')
})

test('a kept first change stays when the second one fails', async () => {
  set('automod-ban', 6)
  await settle()
  await saves.shift()!.go()
  set('automod-window', 11)
  await settle()
  await saves.shift()!.go(false)
  assert.deepEqual(shown(), { ...SAME, ban: 6 })
  assert.deepEqual(saved(), shown())
})

test('turned off and on again while the first save runs ends on', async () => {
  set('automod-enabled', false)
  await settle()
  set('automod-enabled', true)
  assert.equal(shown().enabled, true)
  await finish(true)
  assert.equal(saved().enabled, true)
  assert.equal(shown().enabled, true)
})

test('changes left when the group page closes are still saved', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  leave()
  await finish(true)
  assert.deepEqual(saved(), { ...SAME, ban: 6, window: 11 })
})

test('changes to one group never reach another', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  await show('two')
  assert.deepEqual(shown(), { ...SAME, mode: 'censor', window: 99 })
  await finish(true)
  assert.deepEqual(saved('one'), { ...SAME, ban: 6, window: 11 })
  assert.deepEqual(saved('two'), { ...SAME, mode: 'censor', window: 99 })
  assert.deepEqual(shown(), saved('two'))
})

for (const works of [true, false]) {
  test(`changes waiting when the account changes are not sent, first save ${works ? 'works' : 'fails'}`, async () => {
    set('automod-ban', 6)
    await settle()
    set('automod-window', 11)
    await settle()
    const [first] = saves.splice(0, 1)
    flushSync(() => store.set(meAtom, 'bob'))
    await first!.go(works)
    assert.equal(saves.length, 0)
    assert.equal(saved().window, 10)
    assert.equal(error(), '')
    set('automod-window', 12)
    await finish()
    assert.equal(saved().window, 12)
    assert.equal(shown().window, 12)
  })
}

test('a change waits while the account is checked', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  await settle()
  store.set(viewerUnsureAtom, true)
  await finish()
  assert.equal(saved().window, 10)
  store.set(viewerUnsureAtom, false)
  await finish()
  assert.deepEqual(saved(), { ...SAME, ban: 6, window: 11 })
})

test('a save that never answers is a failed save after 10 seconds', async () => {
  set('automod-ban', 6)
  await settle()
  assert.deepEqual(limits.map((l) => l.ms), [10_000])
  saves = []
  limits[0]!.end.abort(ended.reason)
  await settle()
  assert.deepEqual(shown(), SAME)
  assert.equal(error(), 'could not reach the server')
  assert.equal(saves.length, 0)
})

test('a save that never answers does not hold the next change', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  await settle()
  saves = []
  limits[0]?.end.abort(ended.reason)
  await finish()
  assert.deepEqual(saved(), { ...SAME, ban: 6, window: 11 })
  assert.deepEqual(shown(), saved())
  assert.equal(error(), '')
})

test('coming back while a save runs shows the change and saves the next one with it', async () => {
  set('automod-ban', 6)
  await settle()
  leave()
  await open('one')
  assert.deepEqual(shown(), { ...SAME, ban: 6 })
  set('automod-window', 11)
  await settle()
  assert.deepEqual(shown(), { ...SAME, ban: 6, window: 11 })
  assert.equal(saves.length, 1)
  await finish()
  assert.deepEqual(saved(), { ...SAME, ban: 6, window: 11 })
  assert.deepEqual(shown(), saved())
  assert.equal(error(), '')
})

test('changes still waiting when the page closes are kept by a change made after coming back', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  leave()
  await open('one')
  assert.deepEqual(shown(), { ...SAME, ban: 6, window: 11 })
  set('automod-enabled', false)
  await settle()
  assert.equal(saves.length, 1)
  await finish(true)
  assert.deepEqual(saved(), { ...SAME, enabled: false, ban: 6, window: 11 })
  assert.deepEqual(shown(), saved())
})

test('a save that fails after coming back shows what the server has and says so', async () => {
  set('automod-ban', 6)
  await settle()
  leave()
  await open('one')
  assert.deepEqual(shown(), { ...SAME, ban: 6 })
  await saves.shift()!.go(false)
  assert.deepEqual(shown(), SAME)
  assert.equal(error(), 'server is down')
  assert.deepEqual(late, [])
  assert.equal(saves.length, 0)
})

test('settings asked for before a save ends never replace it', async () => {
  set('automod-ban', 6)
  await settle()
  leave()
  let answer = nothing as () => void
  slowly = new Promise((done) => (answer = done))
  await open('one')
  await finish()
  answer()
  await settle()
  assert.equal(saved().ban, 6)
  assert.deepEqual(shown(), saved())
})

test('coming back after the saves ended asks the server again', async () => {
  set('automod-ban', 6)
  await settle()
  leave()
  await finish()
  kept.one = { ...kept.one!, window_minutes: 42 }
  await open('one')
  assert.deepEqual(shown(), { ...SAME, ban: 6, window: 42 })
})

test('another group opened while a save runs has its own settings and saves', async () => {
  set('automod-ban', 6)
  await settle()
  leave()
  await open('two')
  assert.deepEqual(shown(), saved('two'))
  set('automod-window', 98)
  await settle()
  assert.deepEqual(saves.map((s) => s.group), ['one', 'two'])
  await saves.shift()!.go(false)
  assert.equal(error(), '')
  assert.deepEqual(late, ['not saved: server is down'])
  await finish()
  assert.deepEqual(saved('one'), SAME)
  assert.deepEqual(saved('two'), { ...SAME, mode: 'censor', window: 98 })
  assert.deepEqual(shown(), saved('two'))
})

test('another account opening the group never gets the changes of the first', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  leave()
  store.set(meAtom, 'bob')
  await open('one')
  assert.deepEqual(shown(), SAME)
  await saves.shift()!.go(false)
  assert.equal(saves.length, 0)
  assert.equal(error(), '')
  assert.deepEqual(late, [])
  assert.deepEqual(shown(), SAME)
})

test('the same account back while its save runs picks its changes up', async () => {
  set('automod-ban', 6)
  await settle()
  leave()
  store.set(meAtom, null)
  store.set(meAtom, 'ann')
  await open('one')
  set('automod-window', 11)
  await settle()
  assert.equal(saves.length, 1)
  await finish()
  assert.deepEqual(saved(), { ...SAME, ban: 6, window: 11 })
  assert.deepEqual(shown(), saved())
})

const pageLeaves = async () => {
  heard.pagehide!.forEach((then) => then())
  await settle()
}

test('a press without an answer is sent once more when the page goes away, with its own number', async () => {
  set('automod-ban', 6)
  await settle()
  await pageLeaves()
  const [first, again] = saves
  assert.deepEqual([saves.length, first!.cut(), first!.keepalive, again!.keepalive, again!.body], [2, true, false, true, { warns_before_ban: 6 }])
  assert.deepEqual(again!.turn.parts, first!.turn.parts)
  await pageLeaves()
  assert.equal(saves.length, 2)
  await finish(true)
  assert.deepEqual([saved().ban, error()], [6, ''])
})

test('every press that is out or waits goes in one save when the page goes away, the last of each', async () => {
  set('automod-mode', 'censor')
  await settle()
  set('automod-ban', 6)
  set('automod-ban', 7)
  set('automod-enabled', false)
  await pageLeaves()
  const [first, again] = saves
  assert.deepEqual([saves.length, first!.cut(), again!.body], [2, true, { mode: 'censor', warns_before_ban: 7, enabled: false }])
  const { mode, warns_before_ban, enabled } = again!.turn.parts
  assert.equal(mode!.n, first!.turn.parts.mode!.n)
  assert.ok(mode!.n < warns_before_ban!.n && warns_before_ban!.n < enabled!.n && enabled!.n === again!.turn.n)
  await again!.go()
  assert.deepEqual([shown(), error()], [{ ...SAME, enabled: false, mode: 'censor', ban: 7 }, ''])
  assert.deepEqual(saved(), shown())
})

test('a page that comes back after it went away saves the next change behind the one it sent', async () => {
  set('automod-ban', 6)
  await settle()
  await pageLeaves()
  set('automod-window', 11)
  await settle()
  assert.equal(saves.length, 2)
  await saves[1]!.go()
  assert.deepEqual([saves.length, saves[2]!.body, saves[2]!.keepalive], [3, { window_minutes: 11 }, false])
  await saves[2]!.go()
  assert.deepEqual([saved(), shown(), error()], [{ ...SAME, ban: 6, window: 11 }, { ...SAME, ban: 6, window: 11 }, ''])
})

test('nothing is sent when the page goes away and every press was answered', async () => {
  set('automod-ban', 6)
  await settle()
  await saves.shift()!.go()
  set('automod-window', 11)
  await settle()
  await saves.shift()!.go(false)
  assert.equal(error(), 'server is down')
  set('automod-window', 12)
  await settle()
  limits.at(-1)!.end.abort(ended.reason)
  await settle()
  assert.equal(error(), 'could not reach the server')
  saves = []
  await pageLeaves()
  assert.equal(saves.length, 0)
})

for (const [who, as] of [['another account', 'bob'], ['nobody', null]] as const)
  test(`nothing is sent as ${who} when the page goes away`, async () => {
    set('automod-ban', 6)
    await settle()
    set('automod-window', 11)
    await settle()
    flushSync(() => store.set(meAtom, as))
    await pageLeaves()
    assert.deepEqual([saves.length, saves[0]!.cut()], [1, false])
    await saves.shift()!.go()
    assert.deepEqual([saves.length, saved().window], [0, 10])
  })

test('nothing is sent when the page goes away while the account is checked, and all of it once it is known', async () => {
  set('automod-ban', 6)
  await settle()
  set('automod-window', 11)
  store.set(viewerUnsureAtom, true)
  await pageLeaves()
  assert.equal(saves.length, 1)
  store.set(viewerUnsureAtom, false)
  await finish(true)
  assert.deepEqual([saved(), shown(), error()], [{ ...SAME, ban: 6, window: 11 }, { ...SAME, ban: 6, window: 11 }, ''])
})

test('a save that broke off is sent once more at once, and told only when that breaks off too', async () => {
  set('automod-ban', 6)
  await settle()
  await saves.shift()!.breaks()
  assert.deepEqual([saves.length, saves[0]!.keepalive, saves[0]!.body, shown().ban, error()], [1, true, { warns_before_ban: 6 }, 6, ''])
  await saves.shift()!.go()
  assert.deepEqual([saved().ban, shown().ban, error()], [6, 6, ''])
  set('automod-ban', 7)
  await settle()
  await saves.shift()!.breaks()
  await saves.shift()!.breaks()
  assert.deepEqual([saves.length, shown().ban, error() !== ''], [0, 6, true])
  await pageLeaves()
  assert.equal(saves.length, 0)
})
