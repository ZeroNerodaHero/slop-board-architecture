import { mock } from 'node:test'

const TICK_MS = 10

export const startClock = () => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })

export function dropTimers() {
  const now = Date.now()
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now })
}

export async function pass(ms: number) {
  for (let left = ms; left > 0; left -= TICK_MS) {
    mock.timers.tick(Math.min(TICK_MS, left))
    for (let i = 0; i < 4; i += 1) await new Promise((next) => setImmediate(next))
  }
}

export async function passSeconds(seconds: number) {
  for (let i = 0; i < seconds; i += 1) {
    mock.timers.tick(1000)
    for (let turn = 0; turn < 4; turn += 1) await new Promise((next) => setImmediate(next))
  }
}

export async function passUntil(work: Promise<unknown>) {
  let done = false
  const over = () => void (done = true)
  work.then(over, over)
  for (let waited = 0; !done && waited < 60_000; waited += TICK_MS) await pass(TICK_MS)
  if (!done) throw new Error('waited too long')
  return work
}
