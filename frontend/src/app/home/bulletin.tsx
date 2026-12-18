import { useAtomValue } from 'jotai'

import { BoardError, failureOf } from '@/app/board/failure'
import { ClassifiedsBulletin } from '@/app/home/bulletin-classifieds'
import { TerminalBulletin } from '@/app/home/bulletin-terminal'
import { BulletinThreads, useBulletinSource } from '@/app/home/bulletin-window'
import { shapeAtom } from '@/infra/atoms/settings-atoms'

export function Bulletin() {
  const shape = useAtomValue(shapeAtom)
  const source = useBulletinSource()
  const failure = source.failure && source.show === 'tiles' ? failureOf(source.failure) : null
  return (
    <BulletinThreads.Provider value={source}>
      {shape === 'bubble' ? <TerminalBulletin /> : <ClassifiedsBulletin />}
      {failure && <BoardError id="bulletin-failed" words={failure} onClose={source.retry} retry />}
    </BulletinThreads.Provider>
  )
}
