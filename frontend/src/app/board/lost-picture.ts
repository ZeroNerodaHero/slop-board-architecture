import { useEffect, useRef, useState } from 'react'

import { afterLoss, onPictureMoments } from '@/app/home/picture-moments'

type Loss = { src: string | null; asking: boolean; since: number; asks: number }

const NO_LOSS: Loss = { src: null, asking: false, since: 0, asks: 0 }

export function useLostPicture(src: string | null, retries: boolean) {
  const [loss, setLoss] = useState(NO_LOSS)
  const round = useRef(0)
  const current = useRef(src)
  const watched = retries && src !== null
  useEffect(() => {
    current.current = src
  }, [src])
  useEffect(() => {
    if (!watched) return
    return onPictureMoments(() => {
      round.current += 1
      const since = round.current
      setLoss((was) => (was.src === null || was.src !== current.current || was.asking ? was : { ...was, asking: true, since, asks: was.asks + 1 }))
    })
  }, [watched])
  const missed = src !== null && src === loss.src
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
