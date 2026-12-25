import assert from 'node:assert/strict'
import { test } from 'node:test'

import { faceHash, paintFace } from '../src/infra/generated-face.ts'
import { AVATAR_SIZE, BG, BOW, CLOTHES, HAIR, OUTLINE, REGION_MAP, SKIN, WHITE } from '../src/shared-components/avatar-data.ts'

const total = AVATAR_SIZE * AVATAR_SIZE

function paint(key: string) {
  const data = new Uint8ClampedArray(total * 4)
  const img = {
    reads: 0,
    get data() {
      this.reads += 1
      return data
    }
  }
  const put: unknown[] = []
  const ctx = {
    createImageData: (w: number, h: number) => {
      assert.deepEqual([w, h], [AVATAR_SIZE, AVATAR_SIZE])
      return img
    },
    putImageData: (one: unknown, x: number, y: number) => void put.push([one, x, y])
  }
  paintFace(ctx as unknown as CanvasRenderingContext2D, key)
  assert.equal(put.length, 1)
  assert.deepEqual((put[0] as unknown[]).slice(1), [0, 0])
  assert.equal((put[0] as unknown[])[0], img)
  return { data, reads: img.reads }
}

function plainPixels(key: string): Uint8ClampedArray {
  const h = faceHash(key)
  const hexes = [OUTLINE, SKIN[h & 15]!, HAIR[(h >> 4) & 15]!, WHITE, BOW, CLOTHES[(h >> 8) & 15]!, BG[(h >> 12) & 15]!]
  const data = new Uint8ClampedArray(total * 4)
  for (let i = 0; i < total; i++) {
    const rgb = parseInt(hexes[Number(REGION_MAP[i])]!.slice(1), 16)
    data[i * 4] = rgb >> 16
    data[i * 4 + 1] = (rgb >> 8) & 255
    data[i * 4 + 2] = rgb & 255
    data[i * 4 + 3] = 255
  }
  return data
}

test('a face has the same bytes as one coloured pixel by pixel', () => {
  assert.equal(REGION_MAP.length, total)
  for (let i = 0; i < 32; i++) {
    const key = i ? `someone-${i}` : 'ünïcode 🦊'
    assert.ok(Buffer.from(paint(key).data).equals(Buffer.from(plainPixels(key))), key)
  }
})

test('the colours of a face are looked up once, not for every pixel', () => {
  const unpack = Array.prototype[Symbol.iterator]
  let unpacked = 0
  let reads = 0
  Array.prototype[Symbol.iterator] = function (this: unknown[]) {
    unpacked += 1
    return unpack.call(this)
  } as typeof unpack
  try {
    reads = paint('someone').reads
  } finally {
    Array.prototype[Symbol.iterator] = unpack
  }
  assert.ok(unpacked < 100, `${unpacked} colours unpacked for ${total} pixels`)
  assert.ok(reads < 100, `${reads} reads of the picture for ${total} pixels`)
})
