import { useAtomValue } from 'jotai'
import { useEffect, useRef, useState } from 'react'

import { meAtom } from '@/infra/atoms/auth-atoms'
import { loadScript, Turnstile, turnstileConfigAtom } from '@/shared-components/Turnstile'

export const HUMAN_GONE = new Error('human check did not load')

interface Waiter {
  give: (token: string | undefined) => void
  fail: (err: Error) => void
}

export function useHumanTokens(id: string, shown: boolean) {
  const config = useAtomValue(turnstileConfigAtom)
  const signedIn = typeof useAtomValue(meAtom) === 'string'
  const [round, setRound] = useState(0)
  const [tries, setTries] = useState(0)
  const [wanted, setWanted] = useState(false)
  const token = useRef<string | null>(null)
  const gone = useRef(false)
  const waiting = useRef<Waiter[]>([])
  const exempt = signedIn || config?.enabled === false
  const mounted = !signedIn && (shown || wanted)
  const on = mounted && config?.enabled === true
  const fresh = () => setRound((n) => n + 1)

  useEffect(() => {
    if (exempt) waiting.current.splice(0).forEach((waiter) => waiter.give(undefined))
  }, [exempt])

  useEffect(() => {
    if (!on) return
    let current = true
    loadScript().catch(() => {
      if (!current) return
      gone.current = true
      waiting.current.splice(0).forEach((waiter) => waiter.fail(HUMAN_GONE))
    })
    return () => {
      current = false
    }
  }, [on, tries])

  const onToken = (next: string | null) => {
    token.current = null
    if (next === null) return
    gone.current = false
    const waiter = waiting.current.shift()
    if (!waiter) {
      token.current = next
      return
    }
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
    setWanted(true)
    return new Promise((give, fail) => waiting.current.push({ give, fail }))
  }

  return { widget: mounted ? <Turnstile key={tries} id={id} onToken={onToken} resetKey={round} /> : null, take }
}
