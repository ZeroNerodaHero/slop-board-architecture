import assert from 'node:assert/strict'

const IDLE_MS = 10_000
const LONGEST_MS = 120_000
const QUIET_TURNS = 200
const WORK = ['decrypt', 'deriveBits', 'deriveKey', 'digest', 'encrypt', 'exportKey', 'generateKey', 'importKey', 'sign', 'unwrapKey', 'verify', 'wrapKey']

const later = globalThis.setTimeout
const turn = () => new Promise<void>((done) => setImmediate(done))
let worked = 0
const inTime = () => {
  const start = performance.now()
  return () => performance.now() < Math.min(start + LONGEST_MS, Math.max(start, worked) + IDLE_MS)
}

let working = 0
let slow = 0
const subtle = crypto.subtle as unknown as Record<string, (...asked: unknown[]) => Promise<unknown>>
for (const name of WORK) {
  const real = subtle[name]!.bind(crypto.subtle)
  subtle[name] = async (...asked) => {
    working++
    try {
      if (slow) await new Promise((done) => later(done, slow))
      return await real(...asked)
    } finally {
      working--
      worked = performance.now()
    }
  }
}

export const slowKeys = (ms: number) => void (slow = ms)

export async function settle() {
  const early = inTime()
  for (let quiet = 0; quiet < QUIET_TURNS; quiet = working ? 0 : quiet + 1) {
    assert.ok(early(), 'the keys never went quiet')
    await turn()
  }
}

export async function until(done: () => boolean, why: string | (() => string)) {
  for (const early = inTime(); early(); await turn()) if (done()) return
  assert.fail(typeof why === 'string' ? why : why())
}
