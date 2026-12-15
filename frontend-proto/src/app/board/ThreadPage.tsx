import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { BoardComposer, type DockedQuote } from '@/app/board/BoardComposer'
import { BoardLightbox } from '@/app/board/BoardLightbox'
import { useAuthor } from '@/app/board/compose'
import { readPostImage, revokePostImage } from '@/app/board/image'
import { WatchButton } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { getThread } from '@/contracts/get-thread'
import type { Post, PostImage } from '@/contracts/model'
import { postReply } from '@/contracts/post-reply'
import { useIsMobile } from '@/infra/mobile'
import { boxStyle, type PictureSize } from '@/infra/picture-size'
import { pasteFiles } from '@/shared-components/ChatAttach'
import type { ComposerElement } from '@/shared-components/ChatTextBox'
import { DropTarget, useFileDrop } from '@/shared-components/FileDrop'
import { NoticeDialog } from '@/shared-components/NoticeDialog'
import { PageFrame } from '@/shared-components/PageFrame'
import { panelClassName } from '@/shared-components/Panel'
import { ScrollFades } from '@/shared-components/ScrollFade'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

const POST_IMAGE_MAX: PictureSize = [360, 260]
const THUMB_HOVER =
  "relative after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:bg-black/25 after:opacity-0 after:transition-opacity after:duration-150 after:content-[''] hover:after:opacity-100 focus-visible:after:opacity-100"

function snippetOf(text: string): string {
  return text.replace(/>>\d+/g, '').replace(/\s+/g, ' ').trim().slice(0, 72)
}

function PostBody({ text, validIds, onJump }: { text: string; validIds: Set<number>; onJump: (id: number) => void }) {
  const parts = text.split(/(>>\d+)/g)
  return (
    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-textPrimary">
      {parts.map((part, i) => {
        const match = /^>>(\d+)$/.exec(part)
        if (!match) return <span key={i}>{part}</span>
        const target = Number(match[1])
        if (!validIds.has(target)) {
          return (
            <span key={i} className="font-code text-xs text-textTertiary">
              {part}
            </span>
          )
        }
        return (
          <button
            key={i}
            type="button"
            onClick={() => onJump(target)}
            className="rounded-control font-code text-xs font-semibold text-primaryBlue hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
          >
            {part}
          </button>
        )
      })}
    </p>
  )
}

export function ThreadPage() {
  const { board = '', slug = '' } = useParams()
  const mobile = useIsMobile()
  useBoardVersion()
  const found = getThread(board, slug).thread
  const [quotes, setQuotes] = useState<DockedQuote[]>([])
  const [image, setImage] = useState<PostImage | null>(null)
  const [badImage, setBadImage] = useState(false)
  const [lightbox, setLightbox] = useState<{ items: PostImage[]; at: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const inputRef = useRef<ComposerElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const imageRef = useRef<PostImage | null>(null)
  const hitTimer = useRef<number>(0)
  const author = useAuthor()

  useEffect(() => {
    imageRef.current = image
  }, [image])

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(
    () => () => {
      window.clearTimeout(hitTimer.current)
    },
    []
  )

  const flashPost = (postId: number) => {
    const el = document.getElementById(`p${postId}`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.dataset.hit = '1'
    window.clearTimeout(hitTimer.current)
    hitTimer.current = window.setTimeout(() => {
      delete el.dataset.hit
    }, 1600)
  }

  useEffect(() => {
    const hash = window.location.hash.replace('#', '')
    if (!hash) return
    const el = document.getElementById(hash)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.dataset.hit = '1'
    const timer = window.setTimeout(() => {
      delete el.dataset.hit
    }, 1600)
    return () => window.clearTimeout(timer)
  }, [board, slug])

  const closed = Boolean(found?.closed || found?.archived)

  const pickFile = (file: File) => {
    if (closed) return
    readPostImage(file).then(
      (next) => {
        revokePostImage(imageRef.current)
        setImage(next)
        inputRef.current?.focus()
      },
      () => setBadImage(true)
    )
  }

  const removeImage = () => {
    revokePostImage(image)
    setImage(null)
  }

  const drop = useFileDrop(
    closed
      ? null
      : (files) => {
          const file = files[0]
          if (file) pickFile(file)
        }
  )

  const posts = found?.posts ?? []
  const validIds = new Set(posts.map((post) => post.id))
  const threadImages = posts
    .filter((post): post is Post & { image: PostImage } => post.image !== null)
    .map((post) => ({ postId: post.id, image: post.image }))

  const backlinks = new Map<number, number[]>()
  for (const post of posts) {
    const seen = new Set<number>()
    for (const match of post.text.matchAll(/>>(\d+)/g)) {
      const target = Number(match[1])
      if (target === post.id || !validIds.has(target) || seen.has(target)) continue
      seen.add(target)
      const list = backlinks.get(target) ?? []
      list.push(post.id)
      backlinks.set(target, list)
    }
  }

  if (!found) return <Navigate to={`/board/${board}`} replace />
  const thread = found

  const dockQuote = (post: Post) => {
    if (closed) return
    setQuotes((cur) => (cur.some((item) => item.id === post.id) ? cur : [...cur, { id: post.id, text: snippetOf(post.text) }]))
    inputRef.current?.focus()
  }

  const openPostImage = (postId: number) => {
    const items = threadImages.map((entry) => entry.image)
    const at = threadImages.findIndex((entry) => entry.postId === postId)
    if (at >= 0) setLightbox({ items, at })
  }

  const postCount = thread.posts.length
  const imageCount = threadImages.length

  return (
    <PageFrame wide shell fit fill={mobile} bleed={mobile} title={thread.subject} titleId="thread-title">
      <div className="relative mx-auto flex h-full min-h-0 w-full max-w-4xl flex-col pb-4 max-md:h-[calc(var(--vvh,100dvh)-var(--title-row,4rem)-var(--banner-h,0px))] max-md:max-w-none max-md:pb-0">
        <section
          className={panelClassName(
            'relative flex min-h-0 flex-1 flex-col overflow-hidden bubble:border-transparent max-md:rounded-none max-md:border-0 max-md:bg-background'
          )}
          {...drop.handlers}
          onPaste={
            closed
              ? undefined
              : (e) =>
                  pasteFiles(e, (files) => {
                    const file = files[0]
                    if (file) pickFile(file)
                  })
          }
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-primaryStroke px-4 py-2 text-sm bubble:border-transparent max-md:px-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Link
                to={`/board/${board}`}
                className="rounded-control border border-transparent px-1.5 py-0.5 font-semibold text-primaryBlue transition-colors duration-100 hover:bg-primaryBlue/10 focus-visible:border-primaryBlue focus-visible:outline-none"
              >
                /{board}/
              </Link>
              <span className="truncate text-xs tabular-nums text-textTertiary">
                {postCount === 1 ? '1 post' : `${postCount} posts`} · {imageCount === 1 ? '1 image' : `${imageCount} images`}
              </span>
              {thread.sunk && <span className="text-xs font-semibold text-caution">sunk</span>}
              {closed && <span className="text-xs font-semibold text-textTertiary">closed</span>}
            </div>
            <WatchButton board={board} slug={slug} />
          </header>

          <div className="relative flex min-h-0 flex-1 flex-col max-md:[--chat-fade:var(--background)]">
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 max-md:px-3">
              <ol id="thread" className="flex flex-col gap-3">
                {thread.posts.map((post, index) => {
                  const replies = backlinks.get(post.id) ?? []
                  return (
                    <li
                      key={post.id}
                      id={`p${post.id}`}
                      className={cn(
                        'relative scroll-mt-6 overflow-hidden rounded-card border border-primaryStroke p-3.5 transition-colors duration-150 data-[hit]:border-primaryBlue data-[hit]:bg-primaryBlue/10',
                        index === 0 ? 'bg-background pl-4 max-md:bg-backgroundSecondary' : 'bg-background/70 max-md:bg-backgroundSecondary'
                      )}
                    >
                      {index === 0 && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-primaryBlue" />}
                      <header className="flex flex-wrap items-center gap-2 text-xs text-textTertiary">
                        <span className="font-code font-medium text-textSecondary">{post.anon}</span>
                        {post.trip && <span className="font-code text-primaryBlue">!!{post.trip}</span>}
                        {post.you && <span className="rounded-control bg-primaryBlue/15 px-1.5 py-0.5 text-[11px] font-semibold text-primaryBlue">you</span>}
                        <Tooltip content={new Date(post.at).toLocaleString()}>
                          <time dateTime={new Date(post.at).toISOString()} className="tabular-nums">
                            {ago(new Date(post.at).toISOString(), now)}
                          </time>
                        </Tooltip>
                        {closed ? (
                          <span className="ml-auto font-code tabular-nums">#{post.id}</span>
                        ) : (
                          <Tooltip content="quote post">
                            <button
                              type="button"
                              data-quote-trigger={post.id}
                              aria-label={`quote ${post.id}`}
                              onClick={() => dockQuote(post)}
                              className="ml-auto rounded-control border border-transparent px-1.5 py-0.5 font-code tabular-nums text-textTertiary transition-colors duration-100 hover:border-primaryBlue/40 hover:bg-primaryBlue/10 hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
                            >
                              #{post.id}
                            </button>
                          </Tooltip>
                        )}
                      </header>
                      {post.image && (
                        <div className="mt-2.5">
                          <button
                            type="button"
                            aria-label="expand image"
                            onClick={() => openPostImage(post.id)}
                            style={boxStyle({ size: [post.image.w, post.image.h], max: POST_IMAGE_MAX })}
                            className={cn(
                              THUMB_HOVER,
                              'block overflow-hidden rounded-card border border-primaryStroke bg-backgroundTertiary focus-visible:border-primaryBlue focus-visible:outline-none'
                            )}
                          >
                            <img
                              src={post.image.src}
                              alt={post.image.alt}
                              width={post.image.w}
                              height={post.image.h}
                              decoding="async"
                              className="h-full w-full object-contain"
                            />
                          </button>
                        </div>
                      )}
                      {post.text && <PostBody text={post.text} validIds={validIds} onJump={flashPost} />}
                      {replies.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          {replies.map((replyId) => (
                            <button
                              key={replyId}
                              type="button"
                              onClick={() => flashPost(replyId)}
                              className="rounded-control border border-transparent px-1 py-0.5 font-code text-[11px] tabular-nums text-textTertiary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
                            >
                              &gt;&gt;{replyId}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ol>
            </div>
            <ScrollFades target={listRef} />
          </div>

          {closed ? (
            <footer data-dock="" className="shrink-0 border-t border-primaryStroke px-4 py-3.5 text-center text-sm font-semibold text-textTertiary bubble:border-transparent">
              comments closed
            </footer>
          ) : (
            <BoardComposer
              mode="reply"
              quotes={quotes}
              onRemoveQuote={(id) => setQuotes((cur) => cur.filter((item) => item.id !== id))}
              onPopQuote={() => setQuotes((cur) => cur.slice(0, -1))}
              image={image}
              onPickFile={pickFile}
              onRemoveImage={removeImage}
              onPreviewImage={() => {
                if (image) setLightbox({ items: [image], at: 0 })
              }}
              inputRef={inputRef}
              onSubmit={({ text, tripcode }) => {
                const quotePrefix = quotes
                  .map((q) => `>>${q.id}`)
                  .filter((ref) => !text.includes(ref))
                  .join(' ')
                const combined = [quotePrefix, text].filter(Boolean).join(quotePrefix && text ? '\n' : '')
                if (!combined && !image) return
                postReply({
                  board,
                  slug,
                  text: combined,
                  image,
                  ...(author ? { author } : {}),
                  ...(tripcode ? { tripcode } : {})
                })
                setQuotes([])
                setImage(null)
                window.requestAnimationFrame(() => {
                  const el = listRef.current
                  if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
                })
              }}
            />
          )}
          <DropTarget id="thread-drop" shown={drop.over} />
        </section>
      </div>
      {lightbox && (
        <BoardLightbox
          items={lightbox.items}
          at={lightbox.at}
          onStep={
            lightbox.items.length > 1
              ? (by) => setLightbox((cur) => (cur ? { ...cur, at: (cur.at + by + cur.items.length) % cur.items.length } : cur))
              : undefined
          }
          onClose={() => setLightbox(null)}
        />
      )}
      {badImage && <NoticeDialog id="thread-image-error" title="could not read image" onClose={() => setBadImage(false)} />}
    </PageFrame>
  )
}
