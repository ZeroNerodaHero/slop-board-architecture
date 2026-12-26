import { type ReactNode, useState } from 'react'

import { BoardError } from '@/app/board/failure'
import { boardKind, refusalOf } from '@/app/board/files'
import { imageLoads } from '@/app/board/image'
import { type FileDropHandlers, useFileDrop } from '@/shared-components/FileDrop'

export function useBoardDrop(onFile: (file: File) => void): { over: boolean; handlers: FileDropHandlers; refusal: ReactNode } {
  const [refused, setRefused] = useState<string | null>(null)
  const { over, handlers } = useFileDrop((files) => {
    const first = files.find((file) => boardKind(file))
    const kind = first && boardKind(first)
    if (!first || !kind) {
      setRefused("can't post this file")
      return
    }
    const reason = async () =>
      (await refusalOf(first, kind)) ?? (kind === 'image' && !(await imageLoads(first).then(() => true, () => false)) ? "picture won't open" : null)
    void reason().then((why) => {
      setRefused(why)
      if (!why) onFile(first)
    })
  }, 'all')
  return { over, handlers, refusal: refused && <BoardError id="board-drop-refused" words={refused} onClose={() => setRefused(null)} /> }
}
