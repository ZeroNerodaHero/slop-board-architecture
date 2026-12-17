import { useAtomValue } from 'jotai'
import { useEffect, useRef } from 'react'

import { meAtom } from '@/infra/atoms/auth-atoms'
import { useTurnstile, useTurnstileOn } from '@/shared-components/Turnstile'

export function useHumanTokens(id: string) {
  const human = useTurnstile(id)
  const on = useTurnstileOn()
  const signedIn = typeof useAtomValue(meAtom) === 'string'
  const latest = useRef(human)
  const waiting = useRef<((token: string) => void)[]>([])
  useEffect(() => {
    latest.current = human
    if (!human.token) return
    const give = waiting.current.shift()
    if (!give) return
    latest.current = { ...human, token: undefined }
    human.spent()
    give(human.token)
  })
  const take = (): Promise<string | undefined> => {
    if (signedIn || !on) return Promise.resolve(undefined)
    const now = latest.current
    if (now.token && waiting.current.length === 0) {
      now.spent()
      latest.current = { ...now, token: undefined }
      return Promise.resolve(now.token)
    }
    return new Promise((resolve) => waiting.current.push(resolve))
  }
  return { widget: signedIn ? null : human.widget, take }
}
