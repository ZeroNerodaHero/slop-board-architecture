export const HUMAN_GONE = new Error('human check did not load')
export const HUMAN_BROKEN = new Error('human check did not load')
export const HUMAN_FAILED = new Error('human check failed. try again')
export const HUMAN_WAIT_MS = 30_000
export const HUMAN_FRESH_MS = 3_000

interface Waiter {
  give: (token: string | undefined) => void
  fail: (err: Error) => void
}

export interface HumanQueueEvents {
  waiting: (now: boolean) => void
  used: () => void
  retry: () => void
}

export interface HumanWidget {
  token: (next: string | null) => void
  asked: (now: boolean) => void
  moved: () => void
  lose: () => void
}

export function humanQueue(on: HumanQueueEvents, waitMs = HUMAN_WAIT_MS, freshMs = HUMAN_FRESH_MS) {
  const waiters: Waiter[] = []
  let ready: string | null = null
  let lost = false
  let stale = false
  let asking = false
  let current = 0
  let clock: ReturnType<typeof setTimeout> | null = null
  let fresh: ReturnType<typeof setTimeout> | null = null

  const stopClock = () => {
    if (clock !== null) clearTimeout(clock)
    clock = null
  }

  const stopFresh = () => {
    if (fresh !== null) clearTimeout(fresh)
    fresh = null
  }

  const settle = (each: (waiter: Waiter) => void) => {
    stopClock()
    stopFresh()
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

  const startFresh = () => {
    if (fresh !== null || !stale || asking || waiters.length === 0) return
    fresh = setTimeout(() => {
      fresh = null
      if (!stale || asking || waiters.length === 0) return
      stale = false
      on.retry()
    }, freshMs)
  }

  const token = (next: string | null) => {
    ready = null
    if (next === null) {
      settle((waiter) => waiter.fail(HUMAN_FAILED))
      return
    }
    lost = false
    stale = false
    asking = false
    stopFresh()
    const waiter = waiters.shift()
    if (!waiter) {
      stopClock()
      ready = next
      return
    }
    if (waiters.length === 0) on.waiting(false)
    stale = true
    on.used()
    startClock()
    startFresh()
    waiter.give(next)
  }

  const asked = (now: boolean) => {
    asking = now
    if (now) {
      stopClock()
      stopFresh()
      return
    }
    startClock()
    startFresh()
  }

  const moved = () => {
    asking = false
    stale = false
    stopFresh()
    startClock()
  }

  const lose = () => {
    lost = true
    settle((waiter) => waiter.fail(HUMAN_BROKEN))
  }

  return {
    widget(): HumanWidget {
      current += 1
      const mine = current
      const own = () => mine === current
      return {
        token: (next) => {
          if (own()) token(next)
        },
        asked: (now) => {
          if (own()) asked(now)
        },
        moved: () => {
          if (own()) moved()
        },
        lose: () => {
          if (own()) lose()
        }
      }
    },
    take(): Promise<string | undefined> {
      if (ready) {
        const held = ready
        ready = null
        stale = true
        on.used()
        return Promise.resolve(held)
      }
      if (lost) {
        lost = false
        stale = false
        on.retry()
      }
      on.waiting(true)
      const wait = new Promise<string | undefined>((give, fail) => waiters.push({ give, fail }))
      if (clock === null) startClock()
      startFresh()
      return wait
    },
    lose,
    stop() {
      settle((waiter) => waiter.fail(HUMAN_GONE))
    },
    free() {
      stopClock()
      stopFresh()
      ready = null
      stale = false
      asking = false
      waiters.splice(0).forEach((waiter) => waiter.give(undefined))
      on.waiting(false)
    }
  }
}
