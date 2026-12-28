import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { focus, hold, link, pass, release, see, setStage, settle, stage } from './fake-page.ts'

await setStage([], '/', /(MediaBox|BlurredPicture)\.tsx$/)

type Node = Record<string, unknown> & { nodeName: string; childNodes: Node[]; attributes: Record<string, string> }
type Answer = 'ok' | 'cut' | number

const page = document as unknown as { createElement: (name: string) => Node; createElementNS: (space: string, name: string) => Node }
const asks: { how: 'GET' | 'HEAD'; src: string; at: number }[] = []
let answerOf: (src: string) => Answer = () => 'ok'
let slow: (() => void)[] | null = null
let wait = 0

const here = new Set<string>()
const load = (src: string, tell: (ok: boolean) => void) => {
  if (here.has(src)) return queueMicrotask(() => tell(true))
  asks.push({ how: 'GET', src, at: Date.now() })
  const answer = () => {
    if (answerOf(src) === 'ok') here.add(src)
    tell(here.has(src))
  }
  if (slow) slow.push(answer)
  else queueMicrotask(answer)
}
class Picture {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  decoding = ''
  cut = false
  set src(src: string) {
    load(src, (ok) => void (this.cut || (ok ? this.onload?.() : this.onerror?.())))
  }
  removeAttribute() {
    this.cut = true
  }
}
Object.assign(globalThis, { Image: Picture })

const plain = page.createElement
const nodeOf = (name: string): Node => {
  const node = plain(name) as Node
  const put = (child: Node, before?: Node | null) => {
    const at = before ? node.childNodes.indexOf(before) : node.childNodes.length
    node.childNodes.splice(at, 0, child)
    return child
  }
  const props = () => node[Object.keys(node).find((key) => key.startsWith('__reactProps'))!] as { onLoad?: (e: object) => void; onError?: (e: object) => void }
  return Object.assign(node, {
    childNodes: [],
    attributes: {},
    appendChild: put,
    insertBefore: put,
    removeChild: (child: Node) => node.childNodes.splice(node.childNodes.indexOf(child), 1),
    setAttribute: (key: string, value: string) => {
      node.attributes[key] = value
      if (name !== 'img' || key !== 'src') return
      load(value, (ok) => {
        if (node.attributes.src === value) props()[ok ? 'onLoad' : 'onError']?.({ currentTarget: node })
      })
    }
  })
}
page.createElement = nodeOf
page.createElementNS = (_, name) => nodeOf(name)

const { createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { MediaBox } = await import('../src/shared-components/MediaBox.tsx')
const { BlurredPicture } = await import('../src/shared-components/BlurredPicture.tsx')

const host = nodeOf('div')
const root = createRoot(host as unknown as Element)
const show = async (srcs: readonly string[], onError?: (src: string) => void) => {
  flushSync(() => root.render(srcs.map((src, key) => createElement(MediaBox, { key, src, onError: onError && (() => onError(src)) }))))
  await settle()
}
const empty = async () => show([])
const all = (node: Node = host): Node[] => [node, ...node.childNodes.flatMap(all)]
const broken = () => all().filter((node) => 'data-media-broken' in node.attributes).length
const boxes = () => all().flatMap((node) => node.attributes['data-media-box'] ?? [])
let made = 0
const srcOf = () => `/api/emotes/e${(made += 1)}`
const many = (n: number) => Array.from({ length: n }, srcOf)
const since = (before: number) => asks.length - before
const become = (name: string | null) => store.set(meAtom, name)

stage.answer = (src) => {
  asks.push({ how: 'HEAD', src, at: Date.now() })
  const answer = answerOf(src)
  if (answer === 'cut') throw new TypeError('failed to fetch')
  return new Response(null, { status: answer === 'ok' ? 200 : answer, headers: wait ? { 'retry-after': `${wait}` } : {} })
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  asks.length = 0
  answerOf = () => 'ok'
  slow = null
  wait = 0
  stage.line = null
  store.set(viewerUnsureAtom, false)
  become('ann')
})
afterEach(async () => {
  await see('visible')
  await empty()
  const before = asks.length
  await pass(120_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0, 'nothing is asked for pictures that left')
})

for (const answer of [503, 429, 'cut'] as const)
  test(`a picture whose first answer is ${answer} is there after a few seconds`, async () => {
    const src = srcOf()
    answerOf = () => answer
    await show([src])
    assert.equal(broken(), 1)
    answerOf = () => 'ok'
    await pass(3_000)
    assert.equal(broken(), 0)
    assert.deepEqual(boxes(), ['ok'])
    const before = asks.length
    await pass(120_000)
    focus()
    link(true)
    await pass(3_000)
    assert.equal(since(before), 0)
  })

test('a picture that always fails is asked for a few times, then once for every return', async () => {
  answerOf = () => 500
  await show([srcOf()])
  await pass(600_000)
  assert.equal(asks.length, 9)
  const quiet = asks.length
  await pass(600_000)
  assert.equal(since(quiet), 0)
  for (let i = 1; i <= 3; i++) {
    focus()
    focus()
    await pass(600_000)
    assert.equal(since(quiet), i)
  }
  assert.equal(broken(), 1)
})

test('a file that is there but is no picture stops too', async () => {
  answerOf = () => 'ok'
  const real = answerOf
  const src = srcOf()
  const head = stage.answer
  answerOf = () => 415
  stage.answer = () => {
    asks.push({ how: 'HEAD', src, at: Date.now() })
    return new Response(null)
  }
  await show([src])
  await pass(600_000)
  assert.equal(asks.length, 17)
  stage.answer = head
  answerOf = real
})

test('a deleted picture is asked for once more and never again', async () => {
  answerOf = () => 404
  const told: string[] = []
  const src = srcOf()
  await show([src], (one) => void told.push(one))
  await pass(600_000)
  focus()
  await pass(5_000)
  assert.equal(asks.length, 2)
  assert.deepEqual(told, [src, src], 'the row looks again why it is gone')
  assert.equal(broken(), 1)
})

test('80 pictures and a server that is down for five minutes: one is asked at a time, and all come back', async () => {
  answerOf = () => 503
  await show(many(80))
  assert.equal(asks.length, 80)
  await pass(300_000)
  const more = asks.slice(80)
  assert.ok(more.every(({ how }) => how === 'HEAD'))
  assert.ok(more.length >= 8 && more.length <= 20, `${more.length} asks in five minutes`)
  assert.equal(broken(), 80)
  answerOf = () => 'ok'
  const before = asks.length
  await pass(50_000)
  assert.equal(broken(), 0)
  const again = asks.slice(before)
  assert.equal(again.filter(({ how }) => how === 'GET').length, 80)
  assert.ok(again.length <= 101, `${again.length} asks`)
})

test('80 deleted pictures cost two more asks each at most', async () => {
  answerOf = () => 404
  await show(many(80))
  await pass(600_000)
  assert.ok(since(80) <= 160, `${since(80)} asks`)
  assert.equal(broken(), 80)
})

test('one address in many boxes is asked for once', async () => {
  const src = srcOf()
  answerOf = () => 503
  await show(Array(30).fill(src))
  answerOf = () => 'ok'
  const before = asks.length
  await pass(3_000)
  assert.equal(broken(), 0)
  assert.deepEqual(asks.slice(before).map(({ how }) => how), ['HEAD', 'GET'])
})

test('a picture that always fails does not keep another one waiting', async () => {
  const [bad, good] = many(2) as [string, string]
  answerOf = (src) => (src === bad ? 502 : 'ok')
  await show([bad])
  await pass(40_000)
  answerOf = () => 503
  await show([bad, good])
  assert.equal(broken(), 2)
  answerOf = (src) => (src === bad ? 502 : 'ok')
  await pass(5_000)
  assert.equal(broken(), 1)
})

test('the mark stays drawn between the tries', async () => {
  answerOf = () => 503
  await show([srcOf()])
  const mark = all().find((node) => 'data-media-broken' in node.attributes)
  for (let i = 0; i < 200; i++) {
    await pass(100)
    assert.equal(all().find((node) => 'data-media-broken' in node.attributes), mark)
  }
})

test('a returning tab and a returning link ask at once, a hidden tab not at all', async () => {
  for (const [what, back] of Object.entries({ focus, linkBack: () => (link(false), link(true)), tabBack: async () => (await see('hidden'), await see('visible')) })) {
    answerOf = () => 503
    await show([srcOf()])
    await pass(100_000)
    answerOf = () => 'ok'
    await back()
    await pass(2_100)
    assert.equal(broken(), 0, what)
  }
  answerOf = () => 503
  await show([srcOf()])
  await see('hidden')
  const before = asks.length
  await pass(300_000)
  assert.equal(since(before), 0)
  answerOf = () => 'ok'
  await see('visible')
  await pass(2_100)
  assert.equal(broken(), 0)
})

test('a server that says how long to wait is not asked sooner', async () => {
  answerOf = () => 429
  wait = 20
  await show([srcOf()])
  await pass(1_000)
  const before = asks.length
  assert.equal(before, 2)
  focus()
  await pass(18_000)
  assert.equal(since(before), 0)
})

for (const late of ['the check', 'the picture'] as const)
  test(`signing out while ${late} is out asks for nothing more and shows nothing`, async () => {
    const src = srcOf()
    answerOf = () => 503
    await show([src])
    answerOf = () => 'ok'
    const held = late === 'the check' ? hold() : (slow = [])
    await pass(1_000)
    assert.equal(held.length, 1)
    const before = asks.length
    become(null)
    slow = null
    await release(held)
    become('bob')
    await pass(300_000)
    focus()
    link(true)
    await pass(5_000)
    assert.equal(since(before), 0)
    assert.equal(broken(), 1)
  })

test('a visitor whose name comes late keeps waiting for the picture', async () => {
  become(null)
  answerOf = () => 503
  await show([srcOf()])
  become('ann')
  answerOf = () => 'ok'
  await pass(3_000)
  assert.equal(broken(), 0)
})

test('while it is unsure who is here nothing is asked', async () => {
  answerOf = () => 503
  await show([srcOf()])
  store.set(viewerUnsureAtom, true)
  answerOf = () => 'ok'
  const before = asks.length
  await pass(120_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0)
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.equal(broken(), 0)
})

test('sealed, picked and foreign addresses are never asked for again', async () => {
  answerOf = () => 503
  await show(['blob:http://local/1', 'data:image/png;base64,x', 'https://other.example/a.png', '//other.example/a.png'])
  assert.equal(broken(), 4)
  const before = asks.length
  await pass(300_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0)
})

test('the blurred copy behind a video comes back with its picture', async () => {
  const src = srcOf()
  answerOf = () => 503
  flushSync(() => root.render([createElement(BlurredPicture, { key: 'a', name: 'v', version: null, src }), createElement(MediaBox, { key: 'b', src })]))
  await settle()
  const drawn = () => all().filter((node) => node.nodeName === 'IMG').length
  assert.equal(drawn(), 0)
  answerOf = () => 'ok'
  await pass(3_000)
  assert.equal(drawn(), 2)
})
