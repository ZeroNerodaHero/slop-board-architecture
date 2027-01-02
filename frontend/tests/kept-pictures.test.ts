import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

const HOUR = 60 * 60_000
let closed = 0
let slow: Promise<void> | null = null
let loading: Promise<void> | null = null
const real = setTimeout
const settle = () => new Promise((done) => real(done, 20))

class Picture {
  width: number
  height: number
  constructor(width: number, height: number) {
    this.width = width
    this.height = height
  }
  close() {
    closed += 1
  }
}

class Canvas {
  width = 300
  height = 150
  options: { willReadFrequently?: boolean } | undefined
  drawn: unknown[] = []
  getContext(_: string, options?: { willReadFrequently?: boolean }) {
    this.options = options
    return noPen ? null : { drawImage: (picture: unknown) => this.drawn.push(picture) }
  }
}

let noPen = false
const made: Canvas[] = []
const asked: string[] = []
Object.assign(globalThis, {
  window: Object.assign(globalThis, { requestIdleCallback: (run: () => void) => queueMicrotask(run) }),
  devicePixelRatio: 1,
  document: {
    createElement: () => {
      const canvas = new Canvas()
      made.push(canvas)
      return canvas
    }
  },
  createImageBitmap: async (_: unknown, { resizeWidth, resizeHeight }: { resizeWidth: number; resizeHeight: number }) => {
    if (slow) await slow
    return new Picture(resizeWidth, resizeHeight)
  },
  Image: class {
    src = ''
    currentSrc = ''
    naturalWidth = 160
    naturalHeight = 160
    clientWidth = 0
    clientHeight = 0
    async decode() {
      asked.push(this.src)
      this.currentSrc = this.src
      if (loading) await loading
      if (this.src.includes('covered')) throw new Error('409')
    }
  }
})

const { drawKept, forgetEveryPicture, forgetPicture, isKept, keepPicture, keptSize, pictureGone, warmPicture, whyPictureGone } = await import('../src/infra/kept-pictures.ts')

const img = (width = 160, height = 160) => ({ currentSrc: 'here', naturalWidth: width, naturalHeight: height, clientWidth: 600, clientHeight: 400 }) as HTMLImageElement
const small = (n: number | string) => `/api/chat-images/${n}?thumb=160`
const canvas = () => new Canvas()

beforeEach(() => mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 }))

afterEach(() => {
  forgetEveryPicture()
  mock.timers.reset()
  slow = null
  loading = null
  noPen = false
  made.length = 0
  asked.length = 0
})

test('a picture that was drawn once is drawn again at once, in its own size', async () => {
  keepPicture(small(1), img(213, 160), 'home')
  await settle()
  const box = canvas()
  assert.equal(drawKept(small(1), box as unknown as HTMLCanvasElement), true)
  assert.deepEqual([box.width, box.height, box.drawn.length], [213, 160, 1])
  assert.equal(drawKept(small(2), canvas() as unknown as HTMLCanvasElement), false)
})

test('the copy lies in normal memory, not with the graphics chip, and gives it back when it goes', async () => {
  const before = closed
  keepPicture(small(1), img(213, 160), 'home')
  await settle()
  const box = canvas()
  assert.equal(drawKept(small(1), box as unknown as HTMLCanvasElement), true)
  const copy = box.drawn[0]
  assert.ok(copy instanceof Canvas, 'a canvas is kept, no ImageBitmap')
  assert.deepEqual([copy.options?.willReadFrequently, copy.width, copy.height, copy.drawn.length, closed - before], [true, 213, 160, 1, 1])
  const [asShown, last] = made
  assert.ok(asShown && last === copy && copy.drawn[0] === asShown && asShown.drawn[0] instanceof Picture, 'drawn first the way the page draws it')
  assert.deepEqual([asShown.options, asShown.width, asShown.height], [undefined, 0, 0])
  forgetPicture(small(1))
  assert.deepEqual([isKept(small(1)), copy.width, copy.height], [false, 0, 0])
})

test('a picture that cannot be copied is not kept, and the next one is', async () => {
  const before = closed
  noPen = true
  keepPicture(small(1), img(), 'home')
  await settle()
  assert.deepEqual([isKept(small(1)), closed - before], [false, 1])
  noPen = false
  keepPicture(small(1), img(), 'home')
  await settle()
  assert.equal(isKept(small(1)), true)
})

test('it goes after an hour, also when it was shown again in between', async () => {
  keepPicture(small(1), img(), 'home')
  await settle()
  mock.timers.setTime(1_000_000 + HOUR - 1000)
  keepPicture(small(1), img(), 'home')
  drawKept(small(1), canvas() as unknown as HTMLCanvasElement)
  await settle()
  assert.equal(isKept(small(1)), true)
  mock.timers.setTime(1_000_000 + HOUR + 1000)
  assert.equal(isKept(small(1)), false)
})

test('60 at most on the home, the one unseen for longest goes first, and other pages push none of them out', async () => {
  for (let n = 0; n < 60; n++) keepPicture(small(n), img(40, 40), 'home')
  await settle()
  drawKept(small(0), canvas() as unknown as HTMLCanvasElement)
  keepPicture(small('new'), img(40, 40), 'home')
  for (let n = 0; n < 90; n++) keepPicture(`/api/chat-images/b${n}?thumb=320`, img(40, 40), 'board')
  await settle()
  assert.deepEqual([small(0), small(1), small(2), small('new')].map(isKept), [true, false, true, true])
  assert.equal(Array.from({ length: 90 }, (_, n) => isKept(`/api/chat-images/b${n}?thumb=320`)).filter(Boolean).length, 40)
})

test('a big picture is kept small, and all of them stay under 5 mb', async () => {
  const size = keptSize(4000, 3000, { width: 600, height: 400 })
  assert.ok(size.width * size.height * 4 <= 200 * 1024 && Math.abs(size.width / size.height - 4 / 3) < 0.02, JSON.stringify(size))
  assert.deepEqual(keptSize(213, 160, { width: 20, height: 20 }), { width: 213, height: 160 })
  assert.deepEqual(keptSize(1000, 500, { width: 0, height: 0 }).height > 0, true)
  for (let n = 0; n < 60; n++) keepPicture(small(n), img(4000, 3000), 'home')
  await settle()
  const left = Array.from({ length: 60 }, (_, n) => isKept(small(n))).filter(Boolean).length
  assert.ok(left >= 25 && left * size.width * size.height * 4 <= 5 * 1024 * 1024, `${left}`)
})

test('a refused picture goes in every size, also while it is being kept', async () => {
  let go = () => {}
  keepPicture(small(1), img(), 'home')
  keepPicture('/api/chat-images/1', img(), 'home')
  keepPicture(small(10), img(), 'home')
  await settle()
  forgetPicture(small(1))
  assert.deepEqual([small(1), '/api/chat-images/1', small(10)].map(isKept), [false, false, true])
  slow = new Promise((done) => (go = done))
  keepPicture(small(1), img(), 'home')
  await settle()
  pictureGone('/api/chat-images/1', 'sensitive')
  const before = closed
  go()
  await settle()
  assert.deepEqual([isKept(small(1)), closed, whyPictureGone(small(1))], [false, before + 1, 'sensitive'])
  keepPicture(small(1), img(), 'home')
  assert.equal(whyPictureGone(small(1)), null)
})

test('nothing is left for the next account', async () => {
  let go = () => {}
  keepPicture(small(1), img(), 'home')
  pictureGone(small(3), 'sensitive')
  await settle()
  slow = new Promise((done) => (go = done))
  keepPicture(small(2), img(), 'home')
  await settle()
  forgetEveryPicture()
  go()
  await settle()
  assert.deepEqual([isKept(small(1)), isKept(small(2)), whyPictureGone(small(3))], [false, false, null])
})

test('a picture still on its way when the account leaves is not kept', async () => {
  let go = () => {}
  loading = new Promise((done) => (go = done))
  warmPicture(small(1))
  mock.timers.tick(1000)
  await settle()
  assert.deepEqual(asked, [small(1)])
  forgetEveryPicture()
  go()
  await settle()
  assert.equal(isKept(small(1)), false)
})

test('a long list of pictures waits no longer than the shelf keeps, and the ones left out are let go at once', async () => {
  let go = () => {}
  slow = new Promise((done) => (go = done))
  const held: WeakRef<object>[] = []
  const fill = (from: number, to: number) => {
    for (let n = from; n < to; n++) {
      const one = img(40, 40)
      held.push(new WeakRef(one))
      keepPicture(small(n), one, 'home')
    }
  }
  fill(0, 1)
  await settle()
  fill(1, 1200)
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  await settle()
  collect()
  await settle()
  collect()
  const waiting = held.filter((one) => one.deref() !== undefined).length
  const before = made.length
  go()
  await settle()
  assert.ok(waiting <= 60, `${waiting} held`)
  const copies = (made.length - before) / 2
  const left = held.map((_, n) => n).filter((n) => isKept(small(n)))
  assert.deepEqual([copies, left.length, left[0], left.at(-1)], [60, 60, 0, 1199])
  keepPicture(small(5), img(40, 40), 'home')
  await settle()
  assert.equal(isKept(small(5)), true)
})

test('a long list on the home pushes no waiting picture of a thread out of the line', async () => {
  let go = () => {}
  slow = new Promise((done) => (go = done))
  for (let n = 0; n < 40; n++) keepPicture(`/api/chat-images/b${n}?thumb=320`, img(40, 40), 'board')
  for (let n = 0; n < 200; n++) keepPicture(small(n), img(40, 40), 'home')
  await settle()
  go()
  await settle()
  assert.equal(Array.from({ length: 40 }, (_, n) => isKept(`/api/chat-images/b${n}?thumb=320`)).filter(Boolean).length, 40)
  assert.equal(Array.from({ length: 200 }, (_, n) => isKept(small(n))).lastIndexOf(false), 139)
})

test('a picture picked on this device is never kept', async () => {
  keepPicture('blob:http://local/1', img(), 'board')
  await settle()
  assert.equal(isKept('blob:http://local/1'), false)
})

test('the small picture of an open thread is asked once, after a moment, and not after leaving', async () => {
  warmPicture(small(1))
  const leave = warmPicture(small(2))
  await settle()
  assert.deepEqual(asked, [])
  leave()
  mock.timers.tick(1000)
  await settle()
  assert.deepEqual([asked, isKept(small(1))], [[small(1)], true])
  warmPicture(small(1))
  warmPicture(small('covered'))
  mock.timers.tick(1000)
  await settle()
  assert.deepEqual([asked, isKept(small('covered'))], [[small(1), small('covered')], false])
})
