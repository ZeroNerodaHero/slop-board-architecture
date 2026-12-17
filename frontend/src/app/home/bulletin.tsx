import { useAtomValue } from 'jotai'

import { useBoards, useEveryBoardThreads } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import { ClassifiedsBulletin } from '@/app/home/bulletin-classifieds'
import { TerminalBulletin } from '@/app/home/bulletin-terminal'
import { shapeAtom } from '@/infra/atoms/settings-atoms'

export function Bulletin() {
  const shape = useAtomValue(shapeAtom)
  const threads = useEveryBoardThreads(useBoards().data?.boards ?? [])
  const failure = threads.failure ? failureOf(threads.failure) : null
  return (
    <>
      {shape === 'bubble' ? <TerminalBulletin /> : <ClassifiedsBulletin />}
      {failure && <BoardError id="bulletin-failed" words={failure} onClose={threads.retry} />}
    </>
  )
}
