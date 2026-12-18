import { useAtomValue } from 'jotai'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { humanQueue } from '@/app/board/human-queue'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { loadScript, Turnstile, turnstileConfigAtom } from '@/shared-components/Turnstile'

export { HUMAN_BROKEN, HUMAN_FAILED, HUMAN_GONE } from '@/app/board/human-queue'

export function useHumanTokens(id: string, shown: boolean, quiet = false) {
  const config = useAtomValue(turnstileConfigAtom)
  const signedIn = typeof useAtomValue(meAtom) === 'string'
  const [round, setRound] = useState(0)
  const [tries, setTries] = useState(0)
  const [waiting, setWaiting] = useState(false)
  const [clicky, setClicky] = useState(false)
  const [queue] = useState(() =>
    humanQueue({ waiting: setWaiting, used: () => setRound((n) => n + 1), retry: () => setTries((n) => n + 1) })
  )
  const exempt = signedIn || config?.enabled === false
  const asking = waiting && !exempt
  const mounted = !signedIn && (shown || asking)
  const on = mounted && config?.enabled === true

  useEffect(() => {
    if (exempt) queue.free()
  }, [exempt, queue])

  useEffect(() => queue.stop, [queue])

  useEffect(() => {
    if (!on) return
    let current = true
    loadScript().catch(() => {
      if (current) queue.lose()
    })
    return () => {
      current = false
    }
  }, [on, tries, queue])

  const inDialog = quiet && clicky
  const handlers = useMemo(() => queue.widget(), [queue, tries, inDialog])

  const onToken = (next: string | null) => {
    if (next !== null) setClicky(false)
    handlers.token(next)
  }

  const onAsk = (now: boolean) => {
    if (quiet && !clicky) {
      if (!now) return
      handlers.moved()
      setClicky(true)
      return
    }
    handlers.asked(now)
  }

  const take = (): Promise<string | undefined> => (exempt ? Promise.resolve(undefined) : queue.take())

  const inSight = useRef(false)
  const sighted = inDialog && asking
  useLayoutEffect(() => {
    inSight.current = sighted
  }, [sighted])
  const widget = mounted ? <Turnstile key={tries} id={id} onToken={onToken} onAsk={onAsk} onFail={handlers.lose} resetKey={round} quietReset /> : null

  return {
    widget: inDialog ? null : widget,
    check: inDialog && asking ? widget : null,
    waiting: asking,
    dismiss: () =>
      queueMicrotask(() => {
        if (inSight.current) queue.stop()
      }),
    take
  }
}
