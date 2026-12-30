import { RiShareForwardLine } from '@remixicon/react'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'

import type { Post } from '@/contracts/model'
import { copyText } from '@/infra/copy-text'
import { postPath, shareLink } from '@/infra/post-link'
import { BAR_BUTTON, COPIED_MS } from '@/shared-components/ChatLine'
import { Tooltip } from '@/shared-components/Tooltip'

const NOTES = { copied: 'link copied', failed: 'could not copy', shared: null, closed: null }

const phoneShare = () => (typeof navigator.share === 'function' ? (data: ShareData) => navigator.share(data) : undefined)

export function SharePost({ post, phone = false }: { post: Pick<Post, 'id' | 'op'>; phone?: boolean }) {
  const { board = '', slug = '' } = useParams()
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), COPIED_MS)
    return () => clearTimeout(t)
  }, [note])
  const share = () => {
    const url = new URL(postPath(board, slug, post), window.location.origin).href
    void shareLink(url, copyText, phone ? phoneShare() : undefined).then((how) => setNote(NOTES[how]))
  }
  return (
    <Tooltip content={note ?? 'share'} open={!!note}>
      <button type="button" aria-label="share" data-line-action="share" onClick={share} className={BAR_BUTTON}>
        <RiShareForwardLine aria-hidden size={16} />
      </button>
    </Tooltip>
  )
}
