import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import { AVATAR_SIZE } from '../src/shared-components/avatar-data.ts'
import { buryLayout, buryPixels, paintBuryMark, paintBuryWall } from '../src/shared-components/bury-wall.ts'

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void

interface FakeCanvas {
  width: number
  height: number
  bytes: Uint8ClampedArray | null
  getContext: () => CanvasRenderingContext2D
}

let made: WeakRef<FakeCanvas>[] = []
let coloured = 0

function fakeCanvas(shown?: FakeCanvas[]): FakeCanvas {
  const nothing = () => undefined
  const canvas: FakeCanvas = { width: 0, height: 0, bytes: null, getContext: () => brush as unknown as CanvasRenderingContext2D }
  const brush = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image: { data: Uint8ClampedArray }) => {
      coloured += 1
      canvas.bytes = image.data
    },
    drawImage: (from: FakeCanvas) => void (from.bytes && shown?.push(from)),
    fillRect: nothing,
    save: nothing,
    restore: nothing,
    translate: nothing,
    scale: nothing,
    beginPath: nothing,
    moveTo: nothing,
    lineTo: nothing,
    fill: nothing
  }
  return canvas
}

Object.assign(globalThis, {
  document: {
    createElement: () => {
      const canvas = fakeCanvas()
      made.push(new WeakRef(canvas))
      return canvas
    }
  }
})

const screen = fakeCanvas().getContext()
const wall = (seed: string) => paintBuryWall(screen, 1, 488, 112, '#5865f2', seed)
const turn = () => new Promise((done) => setImmediate(done))

test('figures of names typed earlier are let go', async () => {
  made = []
  for (let i = 0; i < 200; i++) {
    wall(`name ${i}`)
    paintBuryMark(screen, 1, 64, 64, '#5865f2', `name ${i}`)
  }
  await turn()
  collect()
  await turn()
  collect()
  const held = made.filter((one) => one.deref()?.width === AVATAR_SIZE).length
  assert.ok(held > 0 && held <= 32, `${held} figures still held after 200 names`)
})

test('the newest figures are not coloured again', () => {
  wall('frens')
  const before = coloured
  for (let i = 0; i < 20; i++) wall('frens')
  assert.equal(coloured, before)
})

test('a wall with more figures than are kept draws every one right, once', () => {
  const width = 110 * 100
  const { items } = buryLayout(width, 112, 'crowd')
  assert.ok(new Set(items.map((one) => one.pal.join())).size > 64)
  for (let round = 0; round < 2; round++) {
    const shown: FakeCanvas[] = []
    const before = coloured
    paintBuryWall(fakeCanvas(shown).getContext(), 1, width, 112, '#5865f2', 'crowd')
    assert.equal(shown.length, items.length)
    items.forEach((one, i) => assert.ok(Buffer.from(shown[i]!.bytes!).equals(Buffer.from(buryPixels(one.pal))), `figure ${i}`))
    assert.ok(coloured - before <= items.length)
  }
})
