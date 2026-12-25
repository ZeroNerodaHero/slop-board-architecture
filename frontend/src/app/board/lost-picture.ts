import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { afterLoss, onPictureMoments } from '@/app/home/picture-moments'

type Loss = { src: string | null; asking: boolean; since: number; asks: number }

type Hold = (ask: () => void) => () => void

const NO_LOSS: Loss = { src: null, asking: false, since: 0, asks: 0 }

const atOnce: Hold = (ask) => {
  ask()
  return () => undefined
}

export function useLostPicture(src: string | null, retries: boolean, hold = atOnce) {
  const [loss, setLoss] = useState(NO_LOSS)
  const round = useRef(0)
  const current = useRef(src)
  const missing = useRef(false)
  const watched = retries && src !== null
  useEffect(() => {
    current.current = src
  }, [src])
  const missed = src !== null && src === loss.src
  useLayoutEffect(() => {
    missing.current = missed && !loss.asking
  }, [missed, loss.asking])
  useEffect(() => {
    if (!watched) return
    let stop = () => undefined as void
    const leave = onPictureMoments(() => {
      round.current += 1
      const since = round.current
      stop()
      if (!missing.current) return
      stop = hold(() => setLoss((was) => (was.src === null || was.src !== current.current || was.asking ? was : { ...was, asking: true, since, asks: was.asks + 1 })))
    })
    return () => {
      stop()
      leave()
    }
  }, [watched, hold])
  const lost = () => {
    const now = round.current
    const then = afterLoss()
    setLoss((was) => {
      const asking = retries && then === 'again' && was.since < now
      return { src, asking, since: asking ? now : was.since, asks: asking ? was.asks + 1 : was.asks }
    })
  }
  const drawn = () => {
    if (missed) setLoss((was) => ({ ...was, src: null, asking: false }))
  }
  return { shown: missed && !loss.asking ? null : src, again: missed && loss.asking, asks: loss.asks, lost, drawn }
}
