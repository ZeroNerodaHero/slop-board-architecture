import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { accountAtom } from '@/infra/atoms/auth-atoms'
import { waitForPicture } from '@/infra/lost-pictures'
import { store } from '@/infra/store'

type Loss = { src: string | null; back: boolean; asks: number }

type Hold = (ask: () => void) => () => void

const NO_LOSS: Loss = { src: null, back: false, asks: 0 }

const atOnce: Hold = (ask) => {
  ask()
  return () => undefined
}

export function useBoardPictureBack(src: string | null, back: () => void, giveWay?: () => void, hold = atOnce) {
  const told = useRef({ back, giveWay })
  useLayoutEffect(() => {
    told.current = { back, giveWay }
  })
  useEffect(() => {
    if (!src) return
    let leave = () => undefined as void
    const wait = () => {
      leave = waitForPicture(src, {
        forAnyone: true,
        back: () => told.current.back(),
        spent: () => told.current.giveWay?.(),
        refused: () => {
          leave()
          const stop = store.sub(accountAtom, () => {
            stop()
            wait()
          })
          leave = stop
          told.current.giveWay?.()
        }
      })
    }
    const drop = hold(wait)
    return () => {
      drop()
      leave()
    }
  }, [src, hold])
}

export function useLostPicture(src: string | null, retries: boolean, hold = atOnce) {
  const [loss, setLoss] = useState(NO_LOSS)
  const missed = src !== null && src === loss.src
  const waits = missed && !loss.back
  useBoardPictureBack(waits && retries ? src : null, () => setLoss((was) => ({ ...was, back: true, asks: was.asks + 1 })), undefined, hold)
  const lost = () => setLoss((was) => ({ src, back: false, asks: was.asks }))
  const drawn = () => {
    if (missed) setLoss((was) => ({ ...was, src: null, back: false }))
  }
  return { shown: waits ? null : src, again: missed && loss.back, asks: loss.asks, lost, drawn }
}
