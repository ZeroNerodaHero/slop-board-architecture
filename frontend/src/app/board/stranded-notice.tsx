import { useSyncExternalStore } from 'react'

import { clearStrandedNotice, strandedNotice, subscribeStranded } from '@/app/board/post-as'
import { NoticeDialog } from '@/shared-components/NoticeDialog'

export function StrandedNotice() {
  const words = useSyncExternalStore(subscribeStranded, strandedNotice, () => null)
  if (!words) return null
  return <NoticeDialog id="board-stranded" title={words.title} message={words.kept ? 'your reply waits in that thread' : undefined} onClose={clearStrandedNotice} />
}
