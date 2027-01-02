import { RiUserAddLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { type FocusEvent as ReactFocusEvent, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigationType, useParams } from 'react-router-dom'

import { BoardDropZone, ReplyComposer, type ReplyTarget } from '@/app/board/compose'
import { askedPosts, boardKeys, hideCard, useAsks, useMine, useThreadPosts, useThreadView } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import { PostAttachments } from '@/app/board/attach-row'
import { HumanCheck, useHumanTokens } from '@/app/board/human'
import { KeepOverCards } from '@/app/board/keep-cards'
import { openedThread } from '@/app/board/lead'
import { PostEmbeds } from '@/app/board/post-embeds'
import { plainSnippet } from '@/app/board/post-format'
import { postMedia } from '@/app/board/post-media'
import { AuthorMark, backlinkCounts, PostText } from '@/app/board/quotes'
import { PhonePost, PhoneThreadHead } from '@/app/board/phone-thread'
import { POST, POST_TEXT, postPad } from '@/app/board/shapes'
import { PhoneThreadBones, ThreadBones } from '@/app/board/skeleton'
import { SharePost } from '@/app/board/share-post'
import { ThreadFound, useThreadCovered } from '@/app/board/thread-search'
import { ask } from '@/contracts/ask'
import type { Author, Board, Post } from '@/contracts/model'
import { ApiError } from '@/infra/api'
import { meAtom, onAccountLeft, openAuthDialog, sameAccount } from '@/infra/atoms/auth-atoms'
import { chatStyleAtom } from '@/infra/atoms/settings-atoms'
import { keptTops } from '@/infra/kept-tops'
import { holdPlace, keepRowOver, type RowSpot, rowSpotIn, showRowSpot } from '@/infra/keep-place'
import { forgetScroll, pressing, userScrolling, watchScrollIntent } from '@/infra/keyboard'
import { COMPOSER_BOTTOM } from '@/infra/mobile'
import { mediaKey, stepIn } from '@/infra/media-gallery'
import { isWriterChanged } from '@/infra/page-account'
import { coverOf } from '@/infra/covered-pictures'
import { warmPicture } from '@/infra/kept-pictures'
import { keepOpened, useKeepOpened } from '@/infra/my-threads'
import { queryClient } from '@/infra/query-client'
import { isRemoved } from '@/infra/removed-pictures'
import { thumbSrc } from '@/infra/thumb'
import { Badge } from '@/shared-components/Badge'
import { clock, LineActions, ReplyQuote, stamp } from '@/shared-components/ChatLine'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { ACTIONS_HIDDEN, ACTIONS_SHOWN, useLongPress } from '@/shared-components/ChatLineParts'
import { OpenMediaContext } from '@/shared-components/media-context'
import { MediaView } from '@/shared-components/MediaView'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { WAITING } from '@/shared-components/text-bound'
import { Tooltip } from '@/shared-components/Tooltip'
import { PersonCard } from '@/shared-components/PersonCard'
import { usePeek } from '@/shared-components/peek'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { cn } from '@/utils/cn'

const PEEK_MS = 200
const MORE_PX = 400
const TRAY_ROOM = 220
const END_PX = 40
const AT_END_PX = 2
const GLIDE_MS = 600

type Pin = 'end' | { post: number } | { edge: number }

function waits(pin: Pin | null): boolean {
  return typeof pin === 'object' && pin !== null && 'edge' in pin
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
        className="relative shrink-0 select-inherit rounded-control font-code text-xs text-textTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue max-md:after:absolute max-md:after:-inset-x-1.5 max-md:after:-bottom-1 max-md:after:-top-[11px] max-md:after:content-['']"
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
  const person = { name: author.name, verified: author.verified, oauth_verified: author.oauth_verified, avatar: author.avatar, groups: author.groups, has_page: author.has_page }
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
  onReply,
  onAsk,
  onJump,
  onQuote,
  onHideCard,
  known,
  replies,
  op
}: {
  post: Post
  me: string | null
  mine: boolean
  asked: boolean
  onReply: (post: Post) => void
  onAsk: (id: number) => Promise<void>
  onJump: (id: number) => void
  onQuote: (id: number) => void
  onHideCard?: (post: Post) => void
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
        POST,
        'group/line relative scroll-mt-[var(--page-top)] [-webkit-touch-callout:none] [@media(hover:none)]:select-none',
        postPad(op),
        pressed && 'bg-primaryStroke/15'
      )}
    >
      <div className="min-w-0 flow-root">
          <div className="relative flex min-w-0 flex-nowrap items-baseline gap-2 pr-[6.5rem] max-md:pr-[9.5rem]">
            <span
              data-line-actions
              className={cn(
                'absolute right-2 top-1/2 z-10 flex -translate-y-1/2 items-center overflow-hidden rounded-control border border-primaryStroke bg-backgroundSecondary',
                pressed ? ACTIONS_SHOWN : ACTIONS_HIDDEN
              )}
            >
              <LineActions
                onReply={() => onReply(post)}
                extra={<SharePost post={post} />}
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
          {(post.images.length > 0 || post.file || post.audio) && (
            <div className="mb-2 mt-1">
              <PostAttachments post={post} />
            </div>
          )}
          {post.text && (
            <div className={cn(POST_TEXT, 'text-textPrimary')}>
              <PostText text={post.text} known={known} onJump={onJump} />
            </div>
          )}
          <PostEmbeds text={post.text} still={post.still} card={post.card} links={post.links} onHide={onHideCard && (() => onHideCard(post))} />
      </div>
    </article>
  )
})

const tops = keptTops('thread-tops')

export function ThreadPage({ spec, phone = false }: { spec: Board; phone?: boolean }) {
  const { board = '', slug = '' } = useParams()
  const [quoteAt, setQuoteAt] = useState<{ id: number; n: number } | null>(null)
  const shape = useAtomValue(chatStyleAtom)
  const me = useAtomValue(meAtom)
  const { thread: found, missing, failure, retry, more, rest, loadMore, loadToEnd } = useThreadPosts(board, slug)
  const { mine, hidesCards } = useMine(board, slug)
  useThreadView(board, slug)
  const opened = found && openedThread(spec, slug, found)
  useKeepOpened(opened, missing ? { board, slug } : null)
  const thumb = opened?.first?.thumb ?? null
  useEffect(() => (thumb && !phone && !isRemoved(thumb) && coverOf(thumb) === null ? warmPicture(thumbSrc(thumb, 160)) : undefined), [thumb, phone])
  const asked = askedPosts(useAsks().data, board, slug)
  const closed = !!found && (found.closed || found.archived)
  const covered = useThreadCovered(`${board}/${slug}`) && phone
  const human = useHumanTokens('reply-turnstile', !closed, true)
  const [view, setView] = useState<{ post: number; key: string } | null>(null)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [askFailed, setAskFailed] = useState<string | null>(null)
  const [hideFailed, setHideFailed] = useState<string | null>(null)
  const [askSure, setAskSure] = useState<((sure: boolean) => void) | null>(null)
  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        setView(null)
        setAskFailed(null)
        setAskSure((answer: ((sure: boolean) => void) | null) => {
          answer?.(false)
          return null
        })
      }),
    []
  )
  const [moreFailed, setMoreFailed] = useState<string | null>(null)
  const sent = useRef<number | null>(null)
  const followed = useRef<number | null>(null)
  const held = useRef(0)
  const away = useRef(false)
  const meName = typeof me === 'string' ? me : null
  const tail = found?.posts[found.posts.length - 1]?.id
  const pane = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const posts = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const [tall, setPinned] = useState(true)
  const pinned = phone || tall
  const [lit, setLit] = useState<number | null>(null)
  const [tray, setTray] = useState(false)
  const hadTray = useRef(false)
  const toEnd = useRef(Infinity)
  const baseDock = useRef(Infinity)
  const note = useCallback(() => {
    const el = scroller.current
    if (el) toEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight
  }, [])
  const spot = useRef<RowSpot | null>(null)
  const wide = useRef(0)
  const settled = useRef(-1)
  const keepSpot = () => {
    const el = scroller.current
    if (!el || !posts.current || el.clientWidth !== wide.current || el.scrollTop === settled.current) return
    settled.current = -1
    spot.current = rowSpotIn(el, posts.current)
  }
  const letGo = useRef<(() => void) | null>(null)
  const { hash, key } = useLocation()
  const arrived = useNavigationType()
  const place = `${board}/${slug}${hash} ${key}`
  const landed = useRef('')
  const hold = useCallback((put: () => void) => {
    letGo.current?.()
    letGo.current = null
    if (scroller.current && posts.current?.querySelector(WAITING)) letGo.current = holdPlace(scroller.current, posts.current, put)
    else put()
  }, [])
  const landOn = useCallback((id: string) => hold(() => document.getElementById(id)?.scrollIntoView({ block: 'center' })), [hold])
  useEffect(() => () => letGo.current?.(), [])
  const backToSpot = useCallback(() => {
    const el = scroller.current
    if (!el || !posts.current) return
    const turned = wide.current !== 0 && el.clientWidth !== wide.current
    wide.current = el.clientWidth
    if (!spot.current) {
      if (el.scrollHeight > el.clientHeight) spot.current = rowSpotIn(el, posts.current)
      return
    }
    if (!turned) return
    const place = spot.current
    hold(() => {
      if (!posts.current) return
      showRowSpot(el, posts.current, place)
      spot.current = place
      held.current = settled.current = el.scrollTop
    })
  }, [hold])
  const pin = useRef<Pin | null>(null)
  const aim = useRef<number | null>(null)
  const typing = useRef(false)
  const pinnedAt = useRef(-GLIDE_MS)
  const live = useRef({ phone, rest })
  useLayoutEffect(() => {
    live.current = { phone, rest }
  })
  const holdPin = useCallback(() => {
    const el = scroller.current
    const now = pin.current
    if (!el || !posts.current || now === null) return false
    if (now === 'end') el.scrollTop = el.scrollHeight
    else if ('edge' in now) el.scrollTop = now.edge - el.clientHeight
    else {
      const post = document.getElementById(`p${now.post}`)
      const room = parseFloat(getComputedStyle(posts.current).paddingBottom) || 0
      if (post) {
        const want = el.scrollTop + post.getBoundingClientRect().bottom + room - el.getBoundingClientRect().bottom
        el.scrollTop = want
        if (want - el.scrollTop >= 0.5) el.scrollTop = Math.ceil(want)
      }
    }
    held.current = el.scrollTop
    return true
  }, [])
  const heedPin = () => {
    const el = scroller.current
    if (!phone || !el || el.scrollTop === held.current) return
    const byHand = pressing(el) || userScrolling(el)
    if (!byHand && performance.now() - pinnedAt.current < GLIDE_MS) return
    if (toEnd.current > (byHand ? AT_END_PX : END_PX)) pin.current = null
    else if (pin.current || typing.current) pin.current = 'end'
  }
  const sentPost = () => (sent.current === null ? null : document.getElementById(`p${sent.current}`))
  const cut = (el: HTMLElement, post: HTMLElement) => {
    const box = el.getBoundingClientRect()
    const at = post.getBoundingClientRect()
    return at.top < box.top - 1 || at.bottom > box.bottom + 1
  }
  const follow = useCallback(() => {
    if (holdPin()) {
      letGo.current?.()
      return
    }
    const el = scroller.current
    const post = sentPost()
    if (!el || !post || away.current) return
    if (followed.current === sent.current && el.clientWidth === wide.current && el.scrollTop < held.current && cut(el, post)) {
      sent.current = null
      return
    }
    const was = el.scrollTop
    post.scrollIntoView({ block: 'nearest' })
    if (el.scrollTop !== was) letGo.current?.()
    followed.current = sent.current
    held.current = el.scrollTop
  }, [holdPin])
  const heed = () => {
    const el = scroller.current
    if (!el || el.clientWidth !== wide.current || el.scrollTop === held.current) return
    const post = sentPost()
    if (!post) {
      away.current = el.scrollTop < held.current && toEnd.current > END_PX
      held.current = Math.max(held.current, el.scrollTop)
      return
    }
    if (cut(el, post)) sent.current = null
    held.current = el.scrollTop
  }
  const dockKey = found ? `${board}:${slug}:${found.posts.length}` : ''
  const threadPosts = found?.posts
  const byId = useMemo(() => new Map((threadPosts ?? []).map((post) => [post.id, post])), [threadPosts])
  const backlinks = useMemo(() => backlinkCounts(threadPosts ?? []), [threadPosts])
  const askLatest = useRef<(id: number) => Promise<void>>(async () => undefined)
  const onAsk = useCallback((id: number) => askLatest.current(id), [])
  useLayoutEffect(() => {
    askLatest.current = async (id: number) => {
      if (!me) {
        openAuthDialog('login')
        throw new Error('sign in')
      }
      const same = sameAccount()
      const sure = await new Promise<boolean>((answer) => setAskSure(() => answer))
      if (!sure || !same()) throw new Error('not sent')
      try {
        await ask(board, slug, id)
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409) || isWriterChanged(err.data)) {
          if (same()) setAskFailed(failureOf(err))
          throw err
        }
      } finally {
        void queryClient.invalidateQueries({ queryKey: boardKeys.asks })
      }
      if (!same()) throw new Error('not sent')
    }
  })
  const setPin = useCallback((next: Pin, pressed: boolean) => {
    pin.current = next
    pinnedAt.current = pressed ? performance.now() : -GLIDE_MS
    if (scroller.current) forgetScroll(scroller.current)
  }, [])
  const pinPost = useCallback(
    (id: number) => {
      if (!phone) return
      setPin({ post: id }, true)
      aim.current = typing.current ? null : id
    },
    [phone, setPin]
  )
  const onReply = useCallback(
    (item: Post) => {
      pinPost(item.id)
      setReply({
        id: item.id,
        name: labelOf(item),
        text: item.text,
        images: item.images.length,
        file: !!item.file,
        audio: !!item.audio
      })
    },
    [pinPost, setReply]
  )
  const onQuote = useCallback(
    (id: number) => {
      pinPost(id)
      setQuoteAt({ id, n: Date.now() })
    },
    [pinPost]
  )
  const onHideCard = useCallback(
    (post: Post) => {
      hideCard(board, slug, post).catch((err) => setHideFailed(failureOf(err)))
    },
    [board, slug, setHideFailed]
  )
  const keepOverCards = (grew: boolean) => {
    const el = scroller.current
    if (!el || !posts.current) return null
    if (pin.current !== null) return () => void holdPin()
    const back = keepRowOver(el, posts.current, grew)
    return () => {
      back()
      held.current = el.scrollTop
    }
  }
  const jump = useCallback((id: number) => {
    pin.current = null
    setLit(id)
    landOn(`p${id}`)
  }, [landOn])

  useLayoutEffect(() => {
    letGo.current?.()
    baseDock.current = Infinity
    toEnd.current = Infinity
    sent.current = null
    followed.current = null
    spot.current = null
    settled.current = -1
    pin.current = null
    aim.current = null
    typing.current = false
  }, [board, slug])

  useLayoutEffect(() => {
    if (wide.current) wide.current = -1
    pin.current = null
    aim.current = null
  }, [phone])

  const shown = !!found
  useEffect(() => {
    const el = scroller.current
    if (!phone || !shown || !el) return
    return watchScrollIntent(el, () => pin.current === 'end')
  }, [phone, shown])

  useLayoutEffect(() => {
    const paneEl = pane.current
    const postsEl = posts.current
    const dockEl = dock.current
    if (phone || !paneEl || !postsEl || !dockEl) return
    const measure = () => {
      const pictures = dockEl.querySelector<HTMLElement>('[data-tray]')?.offsetHeight ?? 0
      baseDock.current = Math.min(baseDock.current, dockEl.offsetHeight - pictures)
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
  }, [dockKey, phone])

  useLayoutEffect(() => {
    if (!scroller.current || !posts.current) return
    backToSpot()
    const ro = new ResizeObserver(() => {
      backToSpot()
      follow()
      note()
    })
    ro.observe(scroller.current)
    ro.observe(posts.current)
    return () => ro.disconnect()
  }, [dockKey, note, follow, backToSpot])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || (!tray && !hadTray.current)) return
    hadTray.current = tray
    if (toEnd.current <= END_PX) el.scrollTop = el.scrollHeight - el.clientHeight - toEnd.current
    follow()
    window.dispatchEvent(new Event('resize'))
  }, [tray, pinned, follow])

  useLayoutEffect(() => {
    if (!rest && waits(pin.current)) pin.current = 'end'
    follow()
  }, [tail, rest, reply, quoteAt, follow])

  const pinEnd = (pressed: boolean) => {
    const el = scroller.current
    if (!live.current.phone || !el) return
    setPin(live.current.rest ? { edge: el.scrollTop + el.clientHeight } : 'end', pressed)
    follow()
  }

  const loadRest = async () => {
    const hold = pin.current
    const err = await loadToEnd()
    if (err && hold && pin.current === hold) {
      pin.current = 'end'
      follow()
    }
    return err
  }

  const onType = (e: ReactFocusEvent) => {
    if (e.target.id !== 'reply-text' || typing.current) return
    typing.current = true
    const aimed = aim.current !== null
    aim.current = null
    if (!phone || aimed) return
    pinEnd(true)
    if (!rest) return
    void loadRest().then((err) => {
      if (err) setMoreFailed(failureOf(err))
    })
  }

  const onTyped = (e: ReactFocusEvent) => {
    if (e.target.id === 'reply-text' && document.activeElement !== e.target) typing.current = false
  }

  const loadOn = () =>
    void loadMore().then((err) => {
      if (err) setMoreFailed(failureOf(err))
    })

  const onScroll = () => {
    if (phone && landed.current === place && scroller.current) tops.set(place, scroller.current.scrollTop)
    note()
    keepSpot()
    heedPin()
    heed()
    loadNear()
  }

  const loadNear = () => {
    note()
    const el = scroller.current
    if (!el || !more || moreFailed || waits(pin.current) || (!covered && el.scrollHeight - el.scrollTop - el.clientHeight > MORE_PX)) return
    loadOn()
  }

  const loaded = found?.posts.length
  useEffect(loadNear, [loaded, more, covered])

  useLayoutEffect(() => (phone ? tops.stays(place, () => (landed.current === place ? scroller.current?.scrollTop : undefined)) : undefined), [phone, place])

  const sought = useRef('')
  const shownPosts = found?.posts.length ?? 0
  useLayoutEffect(() => {
    const el = scroller.current
    if (!phone || !found || !el || landed.current === place) return
    const top = arrived === 'POP' && !(key === 'default' && hash) ? tops.get(place) : undefined
    if (top && more && !moreFailed && el.scrollHeight - el.clientHeight < top) return loadOn()
    landed.current = place
    if (top === undefined) return
    sought.current = `${board}/${slug}${hash || '#'}`
    pin.current = null
    hold(() => {
      el.scrollTop = top
      held.current = el.scrollTop
    })
  }, [phone, place, shownPosts, more, moreFailed])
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
      pin.current = null
      landOn(id)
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
    setView(null)
    setReply(null)
    setQuoteAt(null)
    setLit(null)
    setTray(false)
  }

  if (missing) return <Navigate to={`/board/${board}`} replace />
  if (!found) {
    const words = failure ? failureOf(failure) : null
    return (
      <>
        {phone ? <PhoneThreadBones /> : <ThreadBones />}
        {words && <BoardError id="thread-failed" words={words} retry onClose={() => void retry()} />}
      </>
    )
  }
  const thread = found
  const viewed = view ? byId.get(view.post) : undefined
  const shots = viewed ? postMedia(viewed) : []
  const at = view ? shots.findIndex((shot) => mediaKey(shot) === view.key) : -1
  const openFrom = (post: Post) => (key: string) => {
    if (!postMedia(post).some((shot) => mediaKey(shot) === key)) return false
    setView({ post: post.id, key })
    return true
  }

  return (
      <>
        <div inert={covered} className={cn('flex h-full min-h-0 min-w-0 flex-1 flex-col items-stretch', covered && 'invisible')}>
          <BoardDropZone ref={pane} id="thread-drop" off={closed} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              id="thread"
              ref={scroller}
              data-style={shape}
              onScroll={onScroll}
              className={cn('isolate min-h-0 text-sm', phone ? 'px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'px-1', pinned ? 'flex-1 overflow-y-auto overscroll-contain' : 'overflow-visible')}
            >
              {phone && <PhoneThreadHead subject={thread.subject} />}
              <div ref={posts} className={cn(!closed && (phone && !reply ? 'pb-1.5' : 'pb-9'))}>
              <KeepOverCards posts={thread.posts} keep={keepOverCards}>
              {thread.posts.map((post) => (
                <OpenMediaContext.Provider key={post.id} value={openFrom(post)}>
                  {phone ? (
                    <PhonePost
                      post={post}
                      mine={mine.has(post.id)}
                      asked={asked.has(post.id)}
                      lit={lit === post.id}
                      onReply={onReply}
                      onAsk={onAsk}
                      onJump={jump}
                      onQuote={onQuote}
                      onHideCard={hidesCards ? onHideCard : undefined}
                      known={byId}
                    />
                  ) : (
                    <PostLine
                      post={post}
                      me={meName}
                      mine={mine.has(post.id)}
                      asked={asked.has(post.id)}
                      onReply={onReply}
                      onAsk={onAsk}
                      onJump={jump}
                      onQuote={onQuote}
                      onHideCard={hidesCards ? onHideCard : undefined}
                      known={byId}
                      replies={backlinks.get(post.id) ?? 0}
                      op={post.op}
                    />
                  )}
                </OpenMediaContext.Provider>
              ))}
              </KeepOverCards>
              </div>
            </div>
            <div
              ref={dock}
              data-dock={!closed || undefined}
              onFocus={onType}
              onBlur={onTyped}
              className={cn('relative shrink-0 border-t border-primaryStroke px-2 py-1.5', phone && 'bg-backgroundSecondary py-2', !closed && [!phone && 'bubble:border-transparent', COMPOSER_BOTTOM], tray && !closed && ['flex min-h-0 shrink flex-col', !phone && 'border-transparent'])}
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
                  onTray={setTray}
                  onClearReply={() => setReply(null)}
                  onStart={() => {
                    sent.current = null
                    away.current = false
                    held.current = scroller.current?.scrollTop ?? 0
                  }}
                  onSent={(id) => {
                    if (opened) keepOpened(opened)
                    sent.current = id
                    if (live.current.phone && !away.current) pinEnd(false)
                    else follow()
                    setReply((now) => (now === reply ? null : now))
                    return loadRest()
                  }}
                />
              )}
            </div>
          </BoardDropZone>
        </div>
        {covered && <ThreadFound posts={thread.posts} subject={thread.subject} rest={rest} onJump={jump} />}
        {view && at >= 0 && (
          <MediaView
            items={shots}
            at={at}
            thumbs
            onStep={shots.length > 1 ? (by) => setView((cur) => (cur ? { ...cur, key: stepIn(shots, cur.key, by) ?? cur.key } : cur)) : undefined}
            onClose={() => setView(null)}
          />
        )}
        {askFailed && <BoardError id="ask-failed" words={askFailed} onClose={() => setAskFailed(null)} />}
        {hideFailed && <BoardError id="hide-failed" words={hideFailed} onClose={() => setHideFailed(null)} />}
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
        <HumanCheck id="ask-human" human={human} />
      </>
  )
}
