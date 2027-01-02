import { useAtomValue } from 'jotai'
import { memo, useMemo } from 'react'

import { POSTER_FROM, postLinks } from '@/app/board/post-format'
import type { Post } from '@/contracts/model'
import { showEmbedsAtom } from '@/infra/atoms/settings-atoms'
import { embedOf, embedsIn, EmbedTiles } from '@/shared-components/ChatEmbeds'
import { LinkCard } from '@/shared-components/LinkEmbed'

export const PostEmbeds = memo(function PostEmbeds({ text, still, card, links = [], onHide }: Pick<Post, 'text' | 'still' | 'card' | 'links'> & { onHide?: () => void }) {
  const on = useAtomValue(showEmbedsAtom)
  const embeds = useMemo(() => (on ? embedsIn(postLinks(text).map((link) => link.href)) : []), [on, text])
  return (
    <>
      <EmbedTiles embeds={embeds} from={POSTER_FROM} cards={[still, ...links]} className="clear-both" />
      {on && card && !embedOf(card.url) && <LinkCard embed={card} from={POSTER_FROM} className="clear-both" onHide={onHide} />}
    </>
  )
})
