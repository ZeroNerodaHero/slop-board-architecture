import { useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { boardKeys, loadGallery } from '@/app/board/data'
import { galleryCopy } from '@/app/board/last-lists'
import { LeadThumb } from '@/app/board/lead-thumb'
import { useEarlyFilters } from '@/app/board/prefs'
import { useArrivals } from '@/app/home/arrivals'
import { BoardPicture } from '@/app/home/board-picture'
import { setFeedHover, useFeedHeld, useFeedPosts } from '@/app/home/feed-hold'
import { allowsPost, quoteOf, TEXT_MOST } from '@/app/home/feed-words'
import { galleryFit, type GalleryItem, galleryItems, galleryPosts, TILE_REM, totalsNow, totalsWords } from '@/app/home/gallery-rows'
import { whyGone } from '@/infra/chat-video'
import { comesBack, useFirstLoad } from '@/infra/first-load'
import { whyPictureGone } from '@/infra/kept-pictures'
import { useLastCopy } from '@/infra/last-copy'
import { TAB_LONG } from '@/infra/query-client'
import { olderThan } from '@/infra/tab-return'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { ThreadPreviewCard } from '@/shared-components/ThreadPreviewCard'
import { cn } from '@/utils/cn'

const TILE = 'h-[1.625rem] w-[2.125rem] shrink-0'
const TILE_LINK =
  'relative block h-full overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary outline-none hover:border-primaryBlue focus-visible:border-primaryBlue'
const WORDS = 'flex h-4 max-w-full shrink-0 flex-wrap justify-end overflow-hidden whitespace-pre font-code text-[11px] leading-4 text-textTertiary'

function useGallery() {
  const last = useLastCopy(galleryCopy)
  const query = useQuery({ queryKey: boardKeys.gallery, queryFn: loadGallery, refetchOnWindowFocus: olderThan(60_000), meta: comesBack(), ...TAB_LONG })
  const { failure } = useFirstLoad(boardKeys.gallery, query.refetch)
  const { filters, hiddenBoards, ready } = useEarlyFilters()
  const feed = useFeedPosts()
  const data = query.data ?? last
  const posts = data ? galleryPosts(data.posts, feed, data.media?.upTo ?? 0) : []
  return {
    waiting: data ? !ready : !failure && !query.isError,
    posts: posts.filter((post) => ready && !hiddenBoards?.includes(post.board) && allowsPost(filters, post)),
    totals: totalsNow(data?.media, posts)
  }
}

function useFit() {
  const box = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState(0)
  const held = useFeedHeld()
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      const next = galleryFit(el.clientWidth, Math.ceil(words.current?.getBoundingClientRect().width ?? 0), TILE_REM * rem)
      setFit((was) => (held ? Math.min(was, next) : next))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    if (words.current) watch.observe(words.current)
    return () => watch.disconnect()
  }, [held])
  return { box, words, fit }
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

function GalleryTile({ item, onGone }: { item: GalleryItem; onGone: () => void }) {
  const { post, src, video, pictures } = item
  return (
    <ThreadPreviewCard thread={post} no={post.postId} title={post.subject} text={post.text} most={TEXT_MOST} quote={quoteOf(post)} pictures={pictures} place="above">
      <Link to={`/board/${post.board}/${post.slug}#p${post.postId}`} aria-label={`${video ? 'video' : 'image'} in /${post.board}/ ${post.subject}`} className={TILE_LINK}>
        {src === null ? <LeadThumb src={null} video mark={null} /> : <BoardPicture srcs={[src]} near side={160} video={video} mark="xs" still spare={<Gone src={src} onGone={onGone} />} />}
      </Link>
    </ThreadPreviewCard>
  )
}

export function Gallery() {
  const { waiting, posts, totals } = useGallery()
  const { box, words, fit } = useFit()
  const [, setLost] = useState(0)
  const items = galleryItems(posts, (src) => whyPictureGone(src) !== null)
  const arrived = useArrivals(items.map((item) => item.post.postId))
  const said = waiting ? [] : totalsWords(totals)
  const listed = items.length > 0 && fit > 0
  useEffect(() => () => setFeedHover(false), [listed])
  return (
    <div ref={box} id="home-gallery" className="flex min-w-0 flex-1 items-center justify-end gap-3 overflow-hidden">
      <span ref={words} id="home-gallery-totals" className={WORDS}>
        {waiting ? (
          <Bone className="h-3 w-44" />
        ) : (
          said.map(([count, name], at) => (
            <span key={name}>
              {at > 0 && ' · '}
              <span className="font-semibold text-textPrimary">{count}</span>
              {name && ` ${name}`}
            </span>
          ))
        )}
      </span>
      {waiting && fit > 0 && (
        <Skeleton className="flex gap-1">
          {Array.from({ length: fit }, (_, at) => (
            <Bone key={at} className={cn(TILE, 'rounded-card')} />
          ))}
        </Skeleton>
      )}
      {listed && (
        <ul
          aria-label="new images and videos"
          className="flex gap-1"
          onPointerEnter={(e) => e.pointerType !== 'touch' && setFeedHover(true)}
          onPointerLeave={(e) => e.pointerType !== 'touch' && setFeedHover(false)}
        >
          {items.slice(0, fit).map((item) => (
            <li key={item.key} className={cn(TILE, arrived.has(item.post.postId) && 'motion-safe:animate-feed-in')}>
              <GalleryTile item={item} onGone={() => setLost((n) => n + 1)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
