import { RiStarFill, RiStarLine } from '@remixicon/react'

import { clearFavoriteFailure, setFavorite, type Starred, useFavoriteFailure, useFavorites, useSeenFavorite } from '@/infra/favorites'
import { placeOf } from '@/infra/my-threads'
import { useUnreadSheet } from '@/shared-components/about/useUnreadSheet'
import { Button } from '@/shared-components/Button'
import { RAIL_BUTTON, RAIL_ICON } from '@/shared-components/FriendsSkeleton'
import { NoticeDialog } from '@/shared-components/NoticeDialog'
import { BAR_BUTTON } from '@/shared-components/PhoneBar'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export function FavoriteFailed() {
  const words = useFavoriteFailure()
  const keeps = useUnreadSheet('favorite-failed', true, Boolean(words))
  return words && <NoticeDialog id="favorite-failed" title={words} keeps={keeps} onClose={clearFavoriteFailure} />
}

const LIT = 'border-primaryBlue text-primaryBlue'
const starName = (on: boolean) => (on ? 'unfavorite' : 'favorite')

export function ThreadStar({ phone, thread, newest }: { phone: boolean; thread: Starred; newest: number | undefined }) {
  const { has, saved } = useFavorites()
  const place = placeOf(thread)
  const on = has(place)
  useSeenFavorite(place, saved(place), newest)
  const Icon = on ? RiStarFill : RiStarLine
  return (
    <>
      <Tooltip content={starName(on)} hideOnPress>
        <Button
          id="thread-star"
          size={phone ? 'sm' : 'md'}
          aria-label="favorite"
          aria-pressed={on}
          onClick={(e) => {
            if (e.detail > 0) e.currentTarget.blur()
            setFavorite(thread, !on)
          }}
          className={cn(phone ? BAR_BUTTON : cn('flex', RAIL_BUTTON), on && LIT)}
        >
          <Icon aria-hidden size={phone ? 18 : RAIL_ICON} />
        </Button>
      </Tooltip>
      <FavoriteFailed />
    </>
  )
}
