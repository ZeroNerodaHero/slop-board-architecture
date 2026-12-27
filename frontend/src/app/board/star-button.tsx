import { RiStarFill, RiStarLine } from '@remixicon/react'
import type { MouseEvent } from 'react'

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

const TILE_STAR =
  'absolute inline-flex items-center justify-center rounded-control border-2 border-transparent outline-none focus-visible:border-primaryBlue'
const TILE_STAR_EDGE = 'overflow-visible stroke-black/80 [paint-order:stroke] [stroke-linejoin:round] [stroke-width:4]'
const TILE_STAR_LIT = 'text-primaryBlue hover:brightness-125'
const TILE_STAR_OFF = 'text-white opacity-0 hover:text-primaryBlue group-has-[:focus-visible]/tile:opacity-100 group-hover/tile:opacity-100'

interface TileStarProps {
  thread: Starred
  on: boolean
  plain: boolean
  low: boolean
  onPress?: (e: MouseEvent<HTMLButtonElement>) => void
}

export function TileStar({ thread, on, plain, low, onPress }: TileStarProps) {
  const lit = on && !plain
  const Icon = lit ? RiStarFill : RiStarLine
  return (
    <Tooltip content={starName(on)} hideOnPress alone>
      <button
        type="button"
        data-star=""
        aria-label="favorite"
        aria-pressed={on}
        onClick={(e) => {
          if (e.detail > 0) e.currentTarget.blur()
          onPress?.(e)
          setFavorite(thread, !on)
        }}
        className={cn(TILE_STAR, low ? 'right-0 top-0 h-[1.125rem] w-[1.125rem]' : 'right-1 top-1 h-6 w-6', lit ? TILE_STAR_LIT : TILE_STAR_OFF, !lit && (plain ? '[@media(hover:none)]:hidden' : '[@media(hover:none)]:opacity-100'))}
      >
        <Icon aria-hidden size={low ? 12 : 14} className={TILE_STAR_EDGE} />
      </button>
    </Tooltip>
  )
}
