import { RiUserAddLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'

import { BoardDropZone, ReplyComposer, type ReplyTarget } from '@/app/board/compose'
import { askedPosts, boardKeys, useAsks, useMine, useThreadPosts, useThreadView } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import { BoardFile } from '@/app/board/FileCard'
import { useHumanTokens } from '@/app/board/human'
import { plainSnippet } from '@/app/board/post-format'
import { AuthorMark, backlinkCounts, PostText } from '@/app/board/quotes'
import { ThreadBones } from '@/app/board/skeleton'
import { ThreadListSheet } from '@/app/board/ThreadSidebar'
import { ask } from '@/contracts/ask'
import type { Author, Board, Post, ThreadCard } from '@/contracts/model'
import { ApiError } from '@/infra/api'
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms'
import { chatStyleAtom } from '@/infra/atoms/settings-atoms'
import { COMPOSER_BOTTOM } from '@/infra/mobile'
import { pictureSrc } from '@/infra/chat-video'
import { pictureKey, type Sender } from '@/infra/media-gallery'
import { boxStyle } from '@/infra/picture-size'
import { queryClient } from '@/infra/query-client'
import { Badge } from '@/shared-components/Badge'
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer'
import { clock, LineActions, ReplyQuote, stamp } from '@/shared-components/ChatLine'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { ACTIONS_HIDDEN, ACTIONS_SHOWN, useLongPress } from '@/shared-components/ChatLineParts'
import { MediaBox } from '@/shared-components/MediaBox'
import { OpenMediaContext, useOpenMedia } from '@/shared-components/media-context'
import { MediaView } from '@/shared-components/MediaView'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { Tooltip } from '@/shared-components/Tooltip'
import { PersonCard } from '@/shared-components/PersonCard'
import { usePeek } from '@/shared-components/peek'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { cn } from '@/utils/cn'

const PEEK_MS = 200
const THUMB_MAX = [360, 150] as const
const MORE_PX = 400
const TRAY_ROOM = 220
const RESERVE_PX = 132

function ThreadImages({ post, at, total }: { post: Post; at: number; total: number }) {
  const open = useOpenMedia()
  return (
    <span className="mt-1 flex max-w-full flex-wrap items-start gap-1">
      {post.images.map((image, i) => (
        <button
          key={image.id}
          type="button"
          aria-label={`open image ${at + i + 1} of ${total}`}
          className="block max-w-full bg-backgroundTertiary cursor-pointer overflow-hidden rounded-card border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none"
          style={boxStyle({ size: image.aspect ? [Math.round(image.aspect * 1000), 1000] : undefined, max: THUMB_MAX })}
          onClick={() => open?.(pictureKey(image.id))}
        >
          <MediaBox src={pictureSrc(image.id)} fit="contain" className="h-full w-full" />
        </button>
      ))}
    </span>
  )
}

function labelOf(post: { author?: Author }): string {
  return post.author?.name ?? 'anonymous'
}

function PostNo({ id, onQuote }: { id: number; onQuote: (id: number) => void }) {
  return (
    <Tooltip content="quote">
      <button
        type="button"
        aria-label={`quote no.${id}`}
        className="relative shrink-0 rounded-control font-code text-xs text-textTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue max-md:after:absolute max-md:after:-inset-x-1.5 max-md:after:-bottom-1 max-md:after:-top-[11px] max-md:after:content-['']"
        onClick={() => onQuote(id)}
      >
        {`no.${id}`}
      </button>
    </Tooltip>
  )
}

function PostWhen({ at }: { at: number }) {
  return (
    <Tooltip content={stamp(at)}>
      <time dateTime={new Date(at).toISOString()} className="shrink-0 font-code text-xs text-textTertiary">
        {clock(at)}
      </time>
    </Tooltip>
  )
}

function PostMeta({ post, onQuote }: { post: Post; onQuote: (id: number) => void }) {
  return (
    <span className="inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
      <PostNo id={post.id} onQuote={onQuote} />
      <PostWhen at={post.at} />
    </span>
  )
}

function AuthorName({ author, post }: { author: Author; post: Post }) {
  const peek = usePeek(PEEK_MS)
  if (!author.verified) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <AuthorMark post={post} />
        <span className="font-semibold text-primaryBlue">{author.name}</span>
      </span>
    )
  }
  const person = { name: author.name, verified: author.verified, oauth_verified: author.oauth_verified, avatar: author.avatar, groups: author.groups }
  return (
    <>
      <span
        className="inline-flex min-w-0 items-center gap-1.5"
        onPointerEnter={(e) => peek.show(e, e.currentTarget.closest('#thread'))}
        onPointerLeave={(e) => peek.leave(e.currentTarget)}
        onFocus={(e) => peek.focus(e, e.currentTarget.closest('#thread'))}
        onBlur={peek.blur}
        onKeyDown={peek.keyDown}
      >
        <AuthorMark post={post} />
        <ProfileLink
          person={person}
          className="rounded-control font-semibold text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          {author.name}
        </ProfileLink>
      </span>
      {author.oauth_verified && <OAuthMark size={14} className="ml-1 align-[-2px]" />}
      {peek.at && <PersonCard id={`post-name-${post.id}`} person={person} at={peek.at} hold={peek.hold} follow />}
    </>
  )
}

const PostLine = memo(function PostLine({
  post,
  me,
  mine,
  asked,
  start,
  total,
  onReply,
  onAsk,
  onJump,
  onQuote,
  known,
  replies,
  op
}: {
  post: Post
  me: string | null
  mine: boolean
  asked: boolean
  start: number
  total: number
  onReply: (post: Post) => void
  onAsk: (id: number) => Promise<void>
  onJump: (id: number) => void
  onQuote: (id: number) => void
  known: ReadonlyMap<number, Post>
  replies: number
  op: boolean
}) {
  const { ref: pressRef, handlers: pressHandlers, open: pressed } = useLongPress<HTMLElement>()
  const author = post.author
  const you = !!author && author.name === me
  const reply = post.reply
  return (
    <article
      id={`p${post.id}`}
      data-post={post.id}
      ref={pressRef}
      {...pressHandlers}
      className={cn(
        'group/line relative scroll-mt-[var(--page-top)] border-b border-primaryStroke last:border-b-0 [-webkit-touch-callout:none] [@media(hover:none)]:select-none',
        op ? 'py-2' : 'py-1.5',
        pressed && 'bg-primaryStroke/15'
      )}
    >
      <span
        data-line-actions
        className={cn(
          'absolute right-2 -top-3.5 z-10 flex items-center overflow-hidden rounded-control border border-primaryStroke bg-backgroundSecondary group-first/line:top-0',
          pressed ? ACTIONS_SHOWN : ACTIONS_HIDDEN
        )}
      >
        <LineActions
          onReply={() => onReply(post)}
          text={post.text}
          menu={
            mine
              ? []
              : [
                  {
                    key: 'friend',
                    label: asked ? 'request sent' : 'add friend',
                    disabled: asked,
                    flash: asked ? undefined : 'request sent',
                    onPick: () => onAsk(post.id)
                  }
                ]
          }
        />
      </span>
      <div className="min-w-0 flow-root">
          <div className="flex min-w-0 flex-nowrap items-baseline gap-2 [@media(hover:hover)]:pr-16 [@media(hover:hover)]:max-md:pr-24">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              {author ? (
                <>
                  <span className="inline-flex min-w-0 items-center [&_a]:truncate">
                    <AuthorName author={author} post={post} />
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 align-middle">
                    {author.groups.map((group) => (
                      <Badge key={group.name} group={group} card size="sm" />
                    ))}
                    {you && <span className="rounded-control bg-primaryBlue/15 px-1 text-xs text-primaryBlue">you</span>}
                  </span>
                </>
              ) : (
                <>
                  <AuthorMark post={post} />
                  <span className="min-w-0 truncate font-semibold text-decrease">anonymous</span>
                </>
              )}
              {replies > 0 && <span className="shrink-0 font-code text-xs text-textTertiary">{replies === 1 ? '1 reply' : `${replies} replies`}</span>}
            </div>
            <PostMeta post={post} onQuote={onQuote} />
          </div>
          {reply && (
            <div className="mt-2 max-w-[65ch]">
              <ReplyQuote
                shape="bubbles"
                quote={{ from: labelOf(reply), text: plainSnippet(reply.text, 120), avatar: reply.author?.avatar ?? null, images: reply.images, file: reply.file, audio: reply.audio }}
                onJump={() => onJump(reply.id)}
              />
            </div>
          )}
          {post.images.length > 0 && (
            <div className="mb-2">
              <ThreadImages post={post} at={start} total={total} />
            </div>
          )}
          {post.text && (
            <div className="mt-1 flex max-w-[65ch] flex-col gap-[0.5lh] text-sm leading-relaxed text-textPrimary">
              <PostText text={post.text} known={known} onJump={onJump} />
            </div>
          )}
          {post.file && <BoardFile file={post.file} />}
          {post.audio && (
            <div className="mt-3">
              <AudioPlayer src={post.audio.src} durationMs={post.audio.durationMs} peaks={post.audio.peaks} label="voice message" />
            </div>
          )}
      </div>
    </article>
  )
})

export function ThreadPage({
  spec,
  cards,
  total,
  loading,
  listOpen,
  onList
}: {
  spec: Board
  cards: ThreadCard[]
  total: number | null
  loading: boolean
  listOpen: boolean
  onList: (open: boolean) => void
}) {
  const { board = '', slug = '' } = useParams()
  const [quoteAt, setQuoteAt] = useState<{ id: number; n: number } | null>(null)
  const shape = useAtomValue(chatStyleAtom)
  const me = useAtomValue(meAtom)
  const { thread: found, missing, failure, retry, more, loadMore, loadToEnd } = useThreadPosts(board, slug)
  const mine = useMine(board, slug)
  useThreadView(board, slug)
  const asked = askedPosts(useAsks().data, board, slug)
  const closed = !!found && (found.closed || found.archived)
  const human = useHumanTokens('reply-turnstile', !closed, true)
  const [at, setAt] = useState<number | null>(null)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [askFailed, setAskFailed] = useState<string | null>(null)
  const [askSure, setAskSure] = useState<((sure: boolean) => void) | null>(null)
  const [moreFailed, setMoreFailed] = useState<string | null>(null)
  const follow = useRef(false)
  const meName = typeof me === 'string' ? me : null
  const tail = found?.posts[found.posts.length - 1]?.id
  const pane = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const posts = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)
  const [roomy, setRoomy] = useState(false)
  const baseDock = useRef(Infinity)
  const trayOpen = useRef(false)
  const release = useCallback(() => {
    if (trayOpen.current) return
    const el = scroller.current
    if (el && el.scrollTop > Math.max(0, el.scrollHeight - el.clientHeight - RESERVE_PX)) return
    setRoomy(false)
  }, [])
  const onTray = useCallback(
    (open: boolean) => {
      trayOpen.current = open
      if (open) setRoomy(true)
      else release()
    },
    [release]
  )
  const dockKey = found ? `${board}:${slug}:${found.posts.length}` : ''
  const threadPosts = found?.posts
  const byId = useMemo(() => new Map((threadPosts ?? []).map((post) => [post.id, post])), [threadPosts])
  const backlinks = useMemo(() => backlinkCounts(threadPosts ?? []), [threadPosts])
  const starts = useMemo(() => {
    const out: number[] = []
    let sum = 0
    for (const post of threadPosts ?? []) {
      out.push(sum)
      sum += post.images.length
    }
    return out
  }, [threadPosts])
  const askLatest = useRef<(id: number) => Promise<void>>(async () => undefined)
  const onAsk = useCallback((id: number) => askLatest.current(id), [])
  useLayoutEffect(() => {
    askLatest.current = async (id: number) => {
      if (!me) {
        openAuthDialog('login')
        throw new Error('sign in')
      }
      const sure = await new Promise<boolean>((answer) => setAskSure(() => answer))
      if (!sure) throw new Error('not sent')
      try {
        await ask(board, slug, id)
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409)) {
          setAskFailed(failureOf(err))
          throw err
        }
      } finally {
        void queryClient.invalidateQueries({ queryKey: boardKeys.asks })
      }
    }
  })
  const onReply = useCallback(
    (item: Post) =>
      setReply({
        id: item.id,
        name: labelOf(item),
        text: item.text,
        images: item.images.length,
        file: !!item.file,
        audio: !!item.audio
      }),
    []
  )
  const onQuote = useCallback((id: number) => setQuoteAt({ id, n: Date.now() }), [])
  const jump = useCallback((id: number) => {
    document.getElementById(`p${id}`)?.scrollIntoView({ block: 'center' })
  }, [])

  useLayoutEffect(() => {
    baseDock.current = Infinity
  }, [board, slug])

  useLayoutEffect(() => {
    const paneEl = pane.current
    const postsEl = posts.current
    const dockEl = dock.current
    if (!paneEl || !postsEl || !dockEl) return
    const measure = () => {
      baseDock.current = Math.min(baseDock.current, dockEl.offsetHeight)
      const free = paneEl.clientHeight - postsEl.scrollHeight
      const next = dockEl.offsetHeight > free + 1 || baseDock.current + TRAY_ROOM > free
      setPinned((cur) => (cur === next ? cur : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(paneEl)
    ro.observe(postsEl)
    ro.observe(dockEl)
    return () => ro.disconnect()
  }, [dockKey])


  useLayoutEffect(() => {
    if (!follow.current || tail === undefined) return
    follow.current = false
    document.getElementById(`p${tail}`)?.scrollIntoView({ block: 'nearest' })
  }, [tail])

  const loadOn = () =>
    void loadMore().then((err) => {
      if (err) setMoreFailed(failureOf(err))
    })

  const loadNear = () => {
    release()
    const el = scroller.current
    if (!el || !more || moreFailed || el.scrollHeight - el.scrollTop - el.clientHeight > MORE_PX) return
    loadOn()
  }

  const loaded = found?.posts.length
  useEffect(loadNear, [loaded])

  const sought = useRef('')
  const shownPosts = found?.posts.length ?? 0
  const { hash } = useLocation()
  useEffect(() => {
    const id = hash.replace('#', '')
    const key = `${board}/${slug}#${id}`
    if (!found || sought.current === key) return
    if (!id) {
      sought.current = key
      return
    }
    const target = document.getElementById(id)
    if (target) {
      sought.current = key
      target.scrollIntoView({ block: 'center' })
      return
    }
    const want = /^p\d+$/.test(id) ? Number(id.slice(1)) : 0
    if (moreFailed) return
    if (want <= (found.posts.at(-1)?.id ?? 0)) {
      sought.current = key
      return
    }
    const el = scroller.current
    if (!more || (el && el.scrollHeight - el.scrollTop - el.clientHeight <= MORE_PX)) return
    loadOn()
  }, [board, slug, hash, shownPosts, more, moreFailed])

  const [openThread, setOpenThread] = useState(`${board}/${slug}`)
  if (openThread !== `${board}/${slug}`) {
    setOpenThread(`${board}/${slug}`)
    setReply(null)
    setQuoteAt(null)
    setRoomy(false)
  }

  if (missing) return <Navigate to={`/board/${board}`} replace />
  if (!found) {
    const words = failure ? failureOf(failure) : null
    return (
      <>
        <ThreadBones />
        {words && <BoardError id="thread-failed" words={words} retry onClose={() => void retry()} />}
      </>
    )
  }
  const thread = found
  const shots = thread.posts.flatMap((post) =>
    post.images.map((image) => ({
      image,
      sender: { from: labelOf(post), avatar: post.author?.avatar ?? null, at: post.at } satisfies Sender
    }))
  )
  const closeShot = () => setAt(null)
  const openMedia = (key: string) => {
    const index = shots.findIndex((shot) => pictureKey(shot.image.id) === key)
    if (index < 0) return false
    setAt(index)
    return true
  }

  return (
      <OpenMediaContext.Provider value={openMedia}>
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col items-stretch">
          <BoardDropZone ref={pane} id="thread-drop" off={closed} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              id="thread"
              ref={scroller}
              data-style={shape}
              onScroll={loadNear}
              className={cn('isolate min-h-0 px-1 text-sm', pinned ? 'flex-1 overflow-y-auto overscroll-contain' : 'overflow-visible')}
            >
              <div ref={posts} className={cn(!closed && 'pb-9')}>
              {thread.posts.map((post, index) => (
                <PostLine
                  key={post.id}
                  post={post}
                  me={meName}
                  mine={mine.has(post.id)}
                  asked={asked.has(post.id)}
                  start={starts[index] ?? 0}
                  total={shots.length}
                  onReply={onReply}
                  onAsk={onAsk}
                  onJump={jump}
                  onQuote={onQuote}
                  known={byId}
                  replies={backlinks.get(post.id) ?? 0}
                  op={post.op}
                />
              ))}
              </div>
              {roomy && pinned && !closed && <div aria-hidden className="h-[132px] shrink-0" />}
            </div>
            <div
              ref={dock}
              data-dock={!closed || undefined}
              className={cn('relative shrink-0 border-t border-primaryStroke px-2 py-1.5', !closed && ['bubble:border-transparent', COMPOSER_BOTTOM])}
            >
              <div id="reply-human-slot" aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
                {human.widget}
              </div>
              {closed ? (
                <p className="text-xs text-textTertiary">comments closed</p>
              ) : (
                <ReplyComposer
                  key={`${board}:${slug}`}
                  board={board}
                  slug={slug}
                  title={thread.subject}
                  reply={reply}
                  quoteAt={quoteAt}
                  take={human.take}
                  trayBelow={!pinned}
                  onTray={onTray}
                  onClearReply={() => setReply(null)}
                  onSent={() => {
                    follow.current = true
                    setReply(null)
                    return loadToEnd().finally(() => setRoomy(false))
                  }}
                />
              )}
            </div>
          </BoardDropZone>
        </div>
        {listOpen && <ThreadListSheet board={spec} active={cards} total={total} currentSlug={slug} loading={loading} onClose={() => onList(false)} />}
        {at !== null && (
          <MediaView
            items={shots.map((shot) => ({ kind: 'picture' as const, id: shot.image.id, sender: shot.sender }))}
            at={at}
            shown={shots.map((shot) => shot.image.id)}
            onStep={shots.length > 1 ? (by) => setAt((cur) => (cur === null ? cur : (cur + by + shots.length) % shots.length)) : undefined}
            onClose={closeShot}
          />
        )}
        {askFailed && <BoardError id="ask-failed" words={askFailed} onClose={() => setAskFailed(null)} />}
        {askSure && (
          <ConfirmDialog
            id="ask-confirm"
            title="add friend?"
            heroIcon={RiUserAddLine}
            message="the poster will see your name"
            stayOpen
            footer="split"
            yes="send request"
            yesVariant="primary"
            no="cancel"
            onYes={() => {
              askSure(true)
              setAskSure(null)
            }}
            onNo={() => {
              askSure(false)
              setAskSure(null)
            }}
          />
        )}
        {moreFailed && (
          <BoardError
            id="more-failed"
            retry
            words={moreFailed}
            onClose={() => {
              setMoreFailed(null)
              loadOn()
            }}
          />
        )}
        {human.check && (
          <ConfirmDialog key={human.sitting} id="ask-human" title="human check" alone yes="cancel" yesVariant="secondary" onYes={human.dismiss} onNo={human.dismiss}>
            <div data-human-box="" className="flex h-[65px] w-[300px] max-w-full justify-center overflow-hidden">
              <div className="w-[300px] shrink-0">{human.check}</div>
            </div>
          </ConfirmDialog>
        )}
      </OpenMediaContext.Provider>
  )
}
