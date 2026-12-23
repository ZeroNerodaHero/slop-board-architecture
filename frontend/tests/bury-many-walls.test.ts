import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

const nothing = () => undefined
interface FakeNode {
  [key: string]: unknown
  nodeName: string
  kids: FakeNode[]
  width: number
}

let work: string[] = []
let watched = new Map<FakeNode, (seen: { target: FakeNode }[]) => void>()

const brush = new Proxy({} as Record<string, unknown>, {
  get: (kept, key: string) => kept[key] ?? ((w: number, h: number) => (key === 'createImageData' ? { data: new Uint8ClampedArray(w * h * 4) } : undefined)),
  set: (kept, key: string, value) => {
    kept[key] = value
    if (key === 'fillStyle') work.push(`fill ${String(value)}`)
    return true
  }
})
const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null }

function nodeOf(name: string): FakeNode {
  let width = 300
  const node: FakeNode = {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    kids: [],
    height: 150,
    get width() {
      return width
    },
    set width(to: number) {
      width = to
      if (watched.has(node)) work.push('resize')
    },
    get clientWidth() {
      work.push('measure')
      return 175
    },
    clientHeight: 92,
    addEventListener: nothing,
    removeEventListener: nothing,
    getContext: () => brush,
    setAttribute: nothing,
    removeAttribute: nothing,
    removeChild: (kid: FakeNode) => void (node.kids = node.kids.filter((one) => one !== kid)),
    appendChild: (kid: FakeNode) => void node.kids.push(kid),
    insertBefore: (kid: FakeNode, before: FakeNode) => void node.kids.splice(node.kids.indexOf(before), 0, kid)
  }
  return node
}
page.createElement = (name: string) => nodeOf(name)
page.createElementNS = (_: string, name: string) => nodeOf(name)

class Sizer {
  run: (seen: { target: FakeNode }[]) => void
  mine = new Set<FakeNode>()
  constructor(run: (seen: { target: FakeNode }[]) => void) {
    this.run = run
  }
  observe = (el: FakeNode) => void (this.mine.add(el), watched.set(el, this.run))
  unobserve = (el: FakeNode) => void (this.mine.delete(el), watched.delete(el))
  disconnect = () => [...this.mine].forEach(this.unobserve)
}
Object.assign(globalThis, {
  window: globalThis,
  location: new URL('http://localhost/'),
  devicePixelRatio: 3,
  HTMLIFrameElement: class {},
  ResizeObserver: Sizer,
  addEventListener: nothing,
  removeEventListener: nothing,
  document: Object.assign(page, { defaultView: globalThis, documentElement: nodeOf('html'), body: nodeOf('body') })
})

const { createElement } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { AVATAR_SIZE, BG, BOW, CLOTHES, HAIR, OUTLINE, REGION_MAP, SKIN, WHITE } = await import('../src/shared-components/avatar-data.ts')
const { buryPixels, BuryWall, paintBuryWall, rgbOf } = await import('../src/shared-components/bury-wall.ts')
type Pal = Parameters<typeof buryPixels>[0]

const side = AVATAR_SIZE
const total = side * side
const cut = new Uint8Array(total)
const edge = Array.from({ length: side }, (_, i) => [i, total - side + i, i * side, i * side + side - 1]).flat()
while (edge.length) {
  const at = edge.pop()!
  if (cut[at] || REGION_MAP[at] !== '6') continue
  cut[at] = 1
  if (at % side) edge.push(at - 1)
  if ((at + 1) % side) edge.push(at + 1)
  if (at >= side) edge.push(at - side)
  if (at < total - side) edge.push(at + side)
}

function plainPixels(pal: Pal): Uint8ClampedArray {
  const colors: Record<string, [number, number, number]> = { 0: rgbOf(OUTLINE), 1: rgbOf(SKIN[pal[0]]!), 2: rgbOf(HAIR[pal[1]]!), 3: rgbOf(WHITE), 4: rgbOf(BOW), 5: rgbOf(CLOTHES[pal[2]]!), 6: rgbOf(BG[pal[3]]!) }
  const data = new Uint8ClampedArray(total * 4)
  for (let i = 0; i < total; i++) {
    const [r, g, b] = colors[REGION_MAP[i]!] ?? [0, 0, 0]
    data[i * 4] = r
    data[i * 4 + 1] = g
    data[i * 4 + 2] = b
    data[i * 4 + 3] = cut[i] ? 0 : 255
  }
  return data
}

function show() {
  for (const run of new Set(watched.values())) run([...watched].filter(([, one]) => one === run).map(([target]) => ({ target })))
}

const wall = (seed: string, color: string) => createElement(BuryWall, { key: seed, seed, color })
let root: ReturnType<typeof createRoot>
const render = (walls: ReturnType<typeof wall>[]) => {
  flushSync(() => root.render(walls))
  flushSync(nothing)
}

beforeEach(() => {
  work = []
  watched = new Map()
  root = createRoot(nodeOf('div') as unknown as Element)
})
afterEach(() => flushSync(() => root.unmount()))

test('a figure has the same bytes as one coloured pixel by pixel', () => {
  for (let i = 0; i < 64; i++) {
    const pal = [0, 1, 2, 3].map((part) => (part === i >> 4 ? i % 16 : (i * 7 + part) % 16)) as unknown as Pal
    assert.ok(Buffer.from(buryPixels(pal)).equals(Buffer.from(plainPixels(pal))), String(pal))
  }
})

test('a figure is coloured from a ready map, not looked up pixel by pixel', () => {
  const least = (draw: (pal: Pal) => unknown) => {
    let best = Infinity
    for (let round = 0; round < 12; round++) {
      const from = performance.now()
      for (let i = 0; i < 16; i++) draw([i, i, i, i])
      best = Math.min(best, performance.now() - from)
    }
    return best
  }
  const plain = least(plainPixels)
  const ready = least(buryPixels)
  assert.ok(ready * 2.5 < plain, `${ready.toFixed(1)} ms against ${plain.toFixed(1)} ms`)
})

test('many walls are all measured before the first one changes the page', () => {
  render(Array.from({ length: 40 }, (_, i) => wall(`g${i}`, '#3fb950')))
  work = []
  show()
  const steps = work.filter((one) => one === 'measure' || one === 'resize')
  assert.equal(steps.filter((one) => one === 'resize').length, 40)
  assert.equal(steps.lastIndexOf('measure') < steps.indexOf('resize'), true)
})

test('the outline is worked out once, not for every figure', () => {
  const paint = (seed: string) => paintBuryWall(brush as unknown as CanvasRenderingContext2D, 3, 175, 92, '#3fb950', seed)
  paint('first')
  const { cos } = Math
  let asked = 0
  Math.cos = (x) => {
    asked += 1
    return cos(x)
  }
  try {
    paint('second')
  } finally {
    Math.cos = cos
  }
  assert.equal(asked, 0)
})

test('a new colour is drawn again, and a wall that is gone is not', () => {
  render([wall('a', '#111111'), wall('b', '#222222')])
  show()
  render([wall('a', '#333333')])
  work = []
  show()
  assert.ok(work.includes('fill #333333'))
  assert.ok(!work.includes('fill #111111') && !work.includes('fill #222222'))
  assert.equal(watched.size, 1)
})
