import { useAtomValue } from 'jotai'
import { useEffect, useRef, useState } from 'react'

import { meAtom } from '@/infra/atoms/auth-atoms'
import { Turnstile, useTurnstileOn } from '@/shared-components/Turnstile'

const FAILED = 'human check failed. try again'

interface Waiter {
  give: (token: string | undefined) => void
  fail: (err: Error) => void
}

export function useHumanTokens(id: string) {
  const on = useTurnstileOn()
  const signedIn = typeof useAtomValue(meAtom) === 'string'
  const [round, setRound] = useState(0)
  const token = useRef<string | null>(null)
  const failed = useRef(false)
  const waiting = useRef<Waiter[]>([])
  const fresh = () => setRound((n) => n + 1)

  useEffect(() => {
    if (signedIn) waiting.current.splice(0).forEach((waiter) => waiter.give(undefined))
  }, [signedIn])

  const onToken = (next: string | null) => {
    failed.current = next === null
    if (next === null) {
      token.current = null
      waiting.current.splice(0).forEach((waiter) => waiter.fail(new Error(FAILED)))
      return
    }
    const waiter = waiting.current.shift()
    if (!waiter) {
      token.current = next
      return
    }
    fresh()
    waiter.give(next)
  }

  const take = (): Promise<string | undefined> => {
    if (signedIn || !on) return Promise.resolve(undefined)
    const ready = token.current
    if (ready) {
      token.current = null
      fresh()
      return Promise.resolve(ready)
    }
    if (failed.current) {
      fresh()
      return Promise.reject(new Error(FAILED))
    }
    return new Promise((give, fail) => waiting.current.push({ give, fail }))
  }

  return { widget: signedIn ? null : <Turnstile id={id} onToken={onToken} resetKey={round} />, take }
}
