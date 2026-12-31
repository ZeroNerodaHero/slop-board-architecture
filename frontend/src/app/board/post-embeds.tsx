import { useAtomValue } from 'jotai'
import { memo, useMemo } from 'react'

import { POSTER_FROM, postLinks } from '@/app/board/post-format'
import { showEmbedsAtom } from '@/infra/atoms/settings-atoms'
import { embedsIn, EmbedTiles } from '@/shared-components/ChatEmbeds'

export const PostEmbeds = memo(function PostEmbeds({ text }: { text: string }) {
  const on = useAtomValue(showEmbedsAtom)
  const embeds = useMemo(() => (on ? embedsIn(postLinks(text).map((link) => link.href)) : []), [on, text])
  return <EmbedTiles embeds={embeds} from={POSTER_FROM} className="clear-both" />
})
