import { RiPlayFill } from '@remixicon/react'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { useGalleryPages } from '@/app/board/data'
import { useEarlyFilters } from '@/app/board/prefs'
import { BoardPicture } from '@/app/home/board-picture'
import { setFeedHover, useFeedHeld, useFeedPosts } from '@/app/home/feed-hold'
import { MEDIA_PANEL, MEDIA_TITLE, useFeedTab } from '@/app/home/feed-tabs'
import { allowsPost } from '@/app/home/feed-words'
import { type GalleryItem, galleryItems, galleryPosts } from '@/app/home/gallery-rows'
import { useKeptTop } from '@/app/home/kept-top'
import { whyGone } from '@/infra/chat-video'
import { whyPictureGone } from '@/infra/kept-pictures'
import { useRemoved } from '@/infra/removed-pictures'
import { Button } from '@/shared-components/Button'
import { signPieces } from '@/shared-components/direction-marks'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { HIDE_BARS } from '@/utils/hide-bars'

const FIRST = 24
const AWAY = 1
const BOX = 'relative overflow-x-hidden [overflow-anchor:none]'
const SHAPE = 'block aspect-[3/2] rounded-[calc(var(--r-card)*2/3)] max-md:aspect-[4/3]'
const GRID = 'grid grid-cols-6 gap-1 max-xl:grid-cols-4'
const END = 'relative grid h-11 place-items-center max-md:h-[52px]'
const LIT = 'opacity-0 transition-opacity group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100 motion-reduce:transition-none'

function useGallery(on: boolean) {
  const { listed, live, failure, ...pages } = useGalleryPages(on)
  const { filters, hiddenBoards, ready } = useEarlyFilters()
  const feed = useFeedPosts()
  return {
    ...pages,
    posts: listed && ready ? galleryPosts(listed, live, feed).filter((post) => !hiddenBoards?.includes(post.board) && allowsPost(filters, post)) : null,
    lost: !listed && !!failure
  }
}

function useNear(tile: RefObject<HTMLElement | null>, first: boolean): boolean {
  const [near, setNear] = useState(first)
  useEffect(() => {
    const el = tile.current
    if (near || !el) return
    const watch = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && setNear(true), { root: el.closest(`#${MEDIA_PANEL}`), rootMargin: '100% 0px' })
    watch.observe(el)
    return () => watch.disconnect()
  }, [tile, near])
  return near
}

function useRolls(box: RefObject<HTMLElement | null>): boolean {
  const [rolls, setRolls] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setRolls(el.scrollHeight > el.clientHeight)
    measure()
    const watch = new ResizeObserver(measure)
    for (const one of [el, el.firstElementChild]) if (one) watch.observe(one)
    return () => watch.disconnect()
  }, [box])
  return rolls
}

function Gone({ src, onGone }: { src: string; onGone: () => void }) {
  useEffect(() => {
    let left = false
    void whyGone(src).then((why) => {
      if (why && !left) onGone()
    })
    return () => {
      left = true
    }
  }, [src])
  return null
}

function GalleryTile({ item, first, onGone }: { item: GalleryItem; first: boolean; onGone: () => void }) {
  const { post, src, video } = item
  const tile = useRef<HTMLAnchorElement>(null)
  const near = useNear(tile, first)
  const removed = useRemoved(src)
  return (
    <Link
      ref={tile}
      to={`/board/${post.board}/${post.slug}#p${post.postId}`}
      aria-label={`${video ? 'video' : 'image'} in /${post.board}/ ${post.subject}`}
      className={cn('group/tile relative overflow-hidden bg-backgroundTertiary outline-none', SHAPE)}
    >
      {src !== null && <BoardPicture srcs={[src]} near={near} side={window.devicePixelRatio > 1 ? 320 : 160} mark={null} still spare={<Gone src={src} onGone={onGone} />} />}
      {video && !removed && (
        <span data-play-mark="" aria-hidden className="absolute bottom-1 left-1 grid h-4 w-4 place-items-center rounded-control bg-background text-textPrimary">
          <RiPlayFill size={10} />
        </span>
      )}
      <span aria-hidden className={cn('absolute inset-x-0 top-0 bg-background px-1.5 pb-[3px] pt-1 font-code text-[9px] leading-[11px] text-textSecondary max-xl:hidden', LIT)}>
        <span className="flex justify-between gap-1">
          <span className="truncate font-bold text-primaryBlue">/{post.board}/</span>
          <Ago short at={post.at} className="shrink-0" />
        </span>
        <span className="block truncate text-textPrimary">{signPieces(post.subject)}</span>
      </span>
      <span aria-hidden className={cn('absolute inset-0 rounded-[inherit] border-2 border-primaryBlue group-active/tile:opacity-100', LIT)} />
    </Link>
  )
}

function Middle({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} aria-live="polite" className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
      {children}
    </div>
  )
}

const holds = {
  onPointerEnter: (e: { pointerType: string }) => e.pointerType !== 'touch' && setFeedHover(true),
  onPointerLeave: (e: { pointerType: string }) => e.pointerType !== 'touch' && setFeedHover(false)
}

interface Props {
  place: string
  className: string
  under?: string
  quiet?: string
  near?: boolean
  hovers?: boolean
}

export function Gallery({ place, className, under, quiet, near = true, hovers = false }: Props) {
  const { posts, starts, lost, unloaded, long, retry, more, broken, asking, next } = useGallery(near)
  const { seen } = useFeedTab()
  const box = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const older = useRef<number | null>(null)
  const drawn = useRef(starts)
  const held = useFeedHeld()
  const rolls = useRolls(box)
  const [away, setAway] = useState(false)
  const [top, setTop] = useState<number | null>(null)
  const [, setLost] = useState(0)
  const [begun, setBegun] = useState(starts)
  if (begun !== starts) {
    setBegun(starts)
    setAway(false)
    setTop(null)
  }
  const still = away || held
  const newest = posts?.[0]?.postId
  if (!still && top !== null) setTop(null)
  if (still && top === null && newest !== undefined) setTop(newest)
  const items = galleryItems(posts?.filter((post) => top === null || post.postId <= top) ?? [], (src) => whyPictureGone(src) !== null)
  const stuck = !!posts && items.length === 0 && broken && !asking
  const failed = lost || stuck
  const waiting = !failed && items.length === 0 && (!posts || unloaded)
  useKeptTop(box, place, seen('media'))
  useLayoutEffect(() => {
    if (drawn.current !== starts && box.current) box.current.scrollTop = 0
    drawn.current = starts
  }, [starts])
  useEffect(() => () => setFeedHover(false), [])

  const askMore = () => {
    const el = box.current
    if (!el || !more) return
    const left = el.scrollHeight - (end.current?.offsetHeight ?? 0) - el.scrollTop - el.clientHeight
    if (items.length === 0 || left <= 0 || (el.scrollTop > 0 && left < el.clientHeight)) next()
  }
  useEffect(askMore, [items.length, more])

  useEffect(() => {
    const from = older.current
    if (from === null || asking) return
    const at = items.findIndex((item) => item.post.postId < from)
    if (at < 0 && unloaded && !broken) return
    older.current = null
    if (document.activeElement && document.activeElement !== document.body) return
    const tiles = box.current?.querySelectorAll('a')
    const to = at < 0 && broken ? end.current?.querySelector('button') : tiles?.[at < 0 ? tiles.length - 1 : at]
    to?.focus({ preventScroll: true })
  }, [items.length, asking, broken, unloaded])

  const askAgain = (byKey: boolean) => {
    older.current = byKey ? (items.at(-1)?.post.postId ?? null) : null
    next()
  }

  return (
    <div
      ref={box}
      id={MEDIA_PANEL}
      role="tabpanel"
      aria-labelledby={MEDIA_TITLE}
      className={cn(BOX, HIDE_BARS, waiting ? 'overflow-y-hidden' : 'overflow-y-auto', className, !rolls && quiet)}
      onScroll={(e) => {
        setAway(e.currentTarget.scrollTop > AWAY)
        askMore()
      }}
      {...(hovers ? holds : {})}
    >
      <div className={under}>
        {waiting && (
          <Skeleton className={GRID}>
            {Array.from({ length: FIRST }, (_, at) => (
              <Bone key={at} className={cn(SHAPE, 'bg-backgroundSecondary')} />
            ))}
          </Skeleton>
        )}
        {items.length > 0 && (
          <ul aria-label="newest images and videos" className={GRID}>
            {items.map((item, at) => (
              <li key={item.key}>
                <GalleryTile item={item} first={at < FIRST} onGone={() => setLost((n) => n + 1)} />
              </li>
            ))}
          </ul>
        )}
        {items.length > 0 && long && (
          <div ref={end} id="home-gallery-end" role="status" className={END}>
            {broken && (
              <>
                <span className="sr-only">media did not load</span>
                <Button id="home-gallery-more" size="sm" disabled={asking} onClick={(e) => askAgain(e.detail === 0)}>
                  try again
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {failed && (
        <Middle id="home-gallery-failed">
          <p className="text-sm text-textSecondary">media did not load</p>
          <Button id="home-gallery-retry" size="sm" onClick={() => (stuck ? next() : void retry())}>
            try again
          </Button>
        </Middle>
      )}
      {!failed && !waiting && items.length === 0 && (
        <Middle id="home-gallery-empty">
          <p className="font-code text-xs text-textTertiary">no media yet</p>
        </Middle>
      )}
    </div>
  )
}
