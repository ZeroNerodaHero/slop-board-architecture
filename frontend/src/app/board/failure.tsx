import { useLayoutEffect, useRef } from 'react'

import { HUMAN_BROKEN, HUMAN_FAILED, HUMAN_GONE } from '@/app/board/human'
import { ApiError } from '@/infra/api'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'

const OFFLINE = 'could not reach the server'
const BROKE = 'the server hit an error'

export function failureOf(err: unknown): string | null {
  if (err === HUMAN_GONE) return null
  if (err === HUMAN_FAILED) return HUMAN_FAILED.message
  if (err === HUMAN_BROKEN) return HUMAN_BROKEN.message
  const said = err instanceof ApiError && !!err.data && typeof err.data === 'object' && 'error' in err.data
  if (said) return err.message
  return err instanceof ApiError && err.status >= 500 && err.status !== 502 && err.status !== 504 ? BROKE : OFFLINE
}

export function BoardError({ id, words, onClose, retry = false }: { id: string; words: string; onClose: () => void; retry?: boolean }) {
  const gone = useRef(false)
  useLayoutEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const close = () => {
    if (!(retry && gone.current)) onClose()
  }
  return <ConfirmDialog id={id} title={words} closable alone yes={retry ? 'try again' : 'ok'} late="typing" onYes={close} onNo={close} />
}
