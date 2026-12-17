import { useAtomValue } from 'jotai'

import { ClassifiedsBulletin } from '@/app/home/bulletin-classifieds'
import { TerminalBulletin } from '@/app/home/bulletin-terminal'
import { shapeAtom } from '@/infra/atoms/settings-atoms'

export function Bulletin() {
  const shape = useAtomValue(shapeAtom)
  if (shape === 'bubble') return <TerminalBulletin />
  return <ClassifiedsBulletin />
}
