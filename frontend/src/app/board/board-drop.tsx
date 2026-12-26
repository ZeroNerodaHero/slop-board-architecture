import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'

import { BoardError } from '@/app/board/failure'
import { boardKind, refusalOf } from '@/app/board/files'
import { imageLoads } from '@/app/board/image'
import { type FileDropHandlers, useFileDrop } from '@/shared-components/FileDrop'

export function useBoardDrop(page: string, onFile: (file: File) => void): { over: boolean; handlers: FileDropHandlers; refusal: ReactNode } {
  const [refused, setRefused] = useState<string | null>(null)
  const newest = useRef(0)
  useLayoutEffect(
    () => () => {
      newest.current += 1
      setRefused(null)
    },
    [page]
  )
  const { over, handlers } = useFileDrop((files) => {
    const dropped = (newest.current += 1)
    const first = files.find((file) => boardKind(file))
    const kind = first && boardKind(first)
    if (!first || !kind) {
      setRefused("can't post this file")
      return
    }
    const reason = async () =>
      (await refusalOf(first, kind)) ?? (kind === 'image' && !(await imageLoads(first).then(() => true, () => false)) ? "picture won't open" : null)
    void reason().then((why) => {
      if (newest.current !== dropped) return
      setRefused(why)
      if (!why) onFile(first)
    })
  }, 'all')
  return { over, handlers, refusal: refused && <BoardError id="board-drop-refused" words={refused} onClose={() => setRefused(null)} /> }
}
