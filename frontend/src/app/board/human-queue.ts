export const HUMAN_GONE = new Error('human check did not load')
export const HUMAN_FAILED = new Error('human check failed. try again')
export const HUMAN_WAIT_MS = 30_000

interface Waiter {
  give: (token: string | undefined) => void
  fail: (err: Error) => void
}

export interface HumanQueueEvents {
  waiting: (now: boolean) => void
  used: () => void
  retry: () => void
}

export function humanQueue(on: HumanQueueEvents, waitMs = HUMAN_WAIT_MS) {
  const waiters: Waiter[] = []
  let ready: string | null = null
  let lost = false
  let asking = false
  let clock: ReturnType<typeof setTimeout> | null = null

  const stopClock = () => {
    if (clock !== null) clearTimeout(clock)
    clock = null
  }

  const settle = (each: (waiter: Waiter) => void) => {
    stopClock()
    asking = false
    waiters.splice(0).forEach(each)
    on.waiting(false)
  }

  const startClock = () => {
    stopClock()
    if (waiters.length === 0 || asking) return
    clock = setTimeout(() => {
      clock = null
      lost = true
      settle((waiter) => waiter.fail(HUMAN_FAILED))
    }, waitMs)
  }

  return {
    token(next: string | null) {
      ready = null
      if (next === null) {
        settle((waiter) => waiter.fail(HUMAN_FAILED))
        return
      }
      lost = false
      asking = false
      const waiter = waiters.shift()
      if (!waiter) {
        stopClock()
        ready = next
        return
      }
      if (waiters.length === 0) on.waiting(false)
      on.used()
      startClock()
      waiter.give(next)
    },
    take(): Promise<string | undefined> {
      if (ready) {
        const token = ready
        ready = null
        on.used()
        return Promise.resolve(token)
      }
      if (lost) {
        lost = false
        on.retry()
      }
      on.waiting(true)
      const wait = new Promise<string | undefined>((give, fail) => waiters.push({ give, fail }))
      if (clock === null) startClock()
      return wait
    },
    asked(now: boolean) {
      asking = now
      if (now) stopClock()
      else startClock()
    },
    moved() {
      asking = false
      startClock()
    },
    lose() {
      lost = true
      settle((waiter) => waiter.fail(HUMAN_GONE))
    },
    stop() {
      settle((waiter) => waiter.fail(HUMAN_GONE))
    },
    free() {
      stopClock()
      ready = null
      asking = false
      waiters.splice(0).forEach((waiter) => waiter.give(undefined))
      on.waiting(false)
    }
  }
}
