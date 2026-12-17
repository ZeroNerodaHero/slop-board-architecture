import { useAtomValue } from 'jotai'
import { useEffect, useRef, useState } from 'react'

import { meAtom } from '@/infra/atoms/auth-atoms'
import { loadScript, Turnstile, turnstileConfigAtom } from '@/shared-components/Turnstile'

export const HUMAN_GONE = new Error('human check did not load')
export const HUMAN_FAILED = new Error('human check failed. try again')

interface Waiter {
  give: (token: string | undefined) => void
  fail: (err: Error) => void
}

export function useHumanTokens(id: string, shown: boolean) {
  const config = useAtomValue(turnstileConfigAtom)
  const signedIn = typeof useAtomValue(meAtom) === 'string'
  const [round, setRound] = useState(0)
  const [tries, setTries] = useState(0)
  const [waiting, setWaiting] = useState(false)
  const token = useRef<string | null>(null)
  const gone = useRef(false)
  const waiters = useRef<Waiter[]>([])
  const exempt = signedIn || config?.enabled === false
  const asking = waiting && !exempt
  const mounted = !signedIn && (shown || asking)
  const on = mounted && config?.enabled === true
  const fresh = () => setRound((n) => n + 1)

  const settle = (each: (waiter: Waiter) => void) => {
    waiters.current.splice(0).forEach(each)
    setWaiting(false)
  }

  useEffect(() => {
    if (exempt) waiters.current.splice(0).forEach((waiter) => waiter.give(undefined))
  }, [exempt])

  useEffect(() => {
    if (!on) return
    let current = true
    loadScript().catch(() => {
      if (!current) return
      gone.current = true
      settle((waiter) => waiter.fail(HUMAN_GONE))
    })
    return () => {
      current = false
    }
  }, [on, tries])

  const onToken = (next: string | null) => {
    token.current = null
    if (next === null) {
      settle((waiter) => waiter.fail(HUMAN_FAILED))
      return
    }
    gone.current = false
    const waiter = waiters.current.shift()
    if (!waiter) {
      token.current = next
      return
    }
    if (waiters.current.length === 0) setWaiting(false)
    fresh()
    waiter.give(next)
  }

  const take = (): Promise<string | undefined> => {
    if (exempt) return Promise.resolve(undefined)
    const ready = token.current
    if (ready) {
      token.current = null
      fresh()
      return Promise.resolve(ready)
    }
    if (gone.current) {
      gone.current = false
      setTries((n) => n + 1)
    }
    setWaiting(true)
    return new Promise((give, fail) => waiters.current.push({ give, fail }))
  }

  return {
    widget: mounted ? <Turnstile key={tries} id={id} onToken={onToken} resetKey={round} /> : null,
    waiting: asking,
    stop: () => settle((waiter) => waiter.fail(HUMAN_GONE)),
    take
  }
}
