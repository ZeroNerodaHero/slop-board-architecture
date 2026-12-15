import { RiFlagLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { type FocusEvent, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'

import { ReplyComposer, type ReplyTarget } from '@/app/board/compose'
import { kept, useFilters } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { ThreadListSheet, ThreadSidebar } from '@/app/board/ThreadSidebar'
import { getThread } from '@/contracts/get-thread'
import { getThreads } from '@/contracts/get-threads'
import type { Post, PostAccount } from '@/contracts/model'
import { faceHash } from '@/infra/generated-face'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { chatStyleAtom, type ChatStyle } from '@/infra/atoms/settings-atoms'
import { FACE_SIZE } from '@/infra/chat-face'
import { COMPOSER_BOTTOM } from '@/infra/mobile'
import { pictureKey, type Sender } from '@/infra/media-gallery'
import { BG } from '@/shared-components/avatar-data'
import { Badge } from '@/shared-components/Badge'
import { BuryMark } from '@/shared-components/bury-wall'
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer'
import { ChatImages } from '@/shared-components/ChatPanel'
import { ChatLineShape, LineActions, ReplyQuote } from '@/shared-components/ChatLine'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { Face } from '@/shared-components/Face'
import { LinkedText } from '@/shared-components/LinkedText'
import { OpenMediaContext } from '@/shared-components/media-context'
import { MediaView } from '@/shared-components/MediaView'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { PageFrame } from '@/shared-components/PageFrame'
import { PersonCard } from '@/shared-components/PersonCard'
import { usePeek } from '@/shared-components/peek'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { cn } from '@/utils/cn'

const PEEK_MS = 200

function BuryFace({ seed, className }: { seed: string; className?: string }) {
  const color = BG[faceHash(seed) % BG.length] ?? BG[0]!
  return (
    <span className={cn('flex shrink-0 overflow-hidden rounded-avatar border border-primaryStroke', className)}>
      <BuryMark color={color} seed={seed} className="block h-full w-full" />
    </span>
  )
}

function labelOf(post: Post): string {
  return post.account?.name ?? 'anonymous'
}

function AccountFace({ account, shape, postId }: { account: PostAccount; shape: ChatStyle; postId: number }) {
  const peek = usePeek(PEEK_MS)
  const person = { name: account.name, verified: true, oauth_verified: account.oauth, avatar: account.avatar, groups: account.groups }
  const watch = {
    onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => peek.show(e, e.currentTarget.closest('#thread')),
    onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => peek.leave(e.currentTarget),
    onFocus: (e: FocusEvent<HTMLElement>) => peek.focus(e, e.currentTarget.closest('#thread')),
    onBlur: peek.blur,
    onKeyDown: peek.keyDown
  }
  return (
    <span className="inline-flex" {...watch}>
      <ProfileLink person={person} twin className="flex">
        <Face name={account.name} version={account.avatar} className={FACE_SIZE[shape]} />
      </ProfileLink>
      {peek.at && <PersonCard id={`post-peek-${postId}`} person={person} at={peek.at} hold={peek.hold} follow />}
    </span>
  )
}

function AccountName({ account, postId }: { account: PostAccount; postId: number }) {
  const peek = usePeek(PEEK_MS)
  const person = { name: account.name, verified: true, oauth_verified: account.oauth, avatar: account.avatar, groups: account.groups }
  return (
    <>
      <span
        className="inline-flex min-w-0"
        onPointerEnter={(e) => peek.show(e, e.currentTarget.closest('#thread'))}
        onPointerLeave={(e) => peek.leave(e.currentTarget)}
        onFocus={(e) => peek.focus(e, e.currentTarget.closest('#thread'))}
        onBlur={peek.blur}
        onKeyDown={peek.keyDown}
      >
        <ProfileLink
          person={person}
          className="rounded-control font-semibold text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          {account.name}
        </ProfileLink>
      </span>
      {account.oauth && <OAuthMark size={14} className="ml-1 align-[-2px]" />}
      {peek.at && <PersonCard id={`post-name-${postId}`} person={person} at={peek.at} hold={peek.hold} follow />}
    </>
  )
}

function PostLine({
  post,
  shape,
  me,
  quoted,
  start,
  total,
  onReply,
  onReport,
  onJump
}: {
  post: Post
  shape: ChatStyle
  me: string | null
  quoted: Post | null
  start: number
  total: number
  onReply: (post: Post) => void
  onReport: (id: number) => void
  onJump: (id: number) => void
}) {
  const account = post.account
  const mine = !!account && account.name === me
  const quote = quoted
    ? {
        from: labelOf(quoted),
        text: quoted.text,
        avatar: quoted.account?.avatar ?? null,
        images: quoted.images.length,
        audio: !!quoted.voice
      }
    : null
  return (
    <div id={`p${post.id}`} className="scroll-mt-24">
      <ChatLineShape
        shape={shape}
        mine={mine}
        at={post.at}
        name={labelOf(post)}
        crowd
        faced
        first
        bucket
        last
        who={
          account ? (
            <>
              <AccountName account={account} postId={post.id} />
              <span className="ml-1 inline-flex items-center gap-1 align-middle">
                {account.groups.map((group) => (
                  <Badge key={group.name} group={group} card size={shape === 'bubbles' ? 'xs' : 'sm'} />
                ))}
                {mine && shape !== 'bubbles' && <span className="rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue">you</span>}
              </span>
            </>
          ) : (
            <span className="font-semibold text-decrease">anonymous</span>
          )
        }
        face={
          account ? (
            <AccountFace account={account} shape={shape} postId={post.id} />
          ) : (
            <BuryFace seed={post.anon ?? 'anonymous'} className={FACE_SIZE[shape]} />
          )
        }
        quote={
          quote ? (
            <ReplyQuote
              shape={shape}
              quote={quote}
              onJump={() => {
                if (quoted) onJump(quoted.id)
              }}
            />
          ) : undefined
        }
        words={
          post.text ? (
            <span className="whitespace-pre-wrap">
              <LinkedText text={post.text} />
            </span>
          ) : null
        }
        media={
          post.images.length > 0 ? (
            <ChatImages
              ids={post.images.map((image) => image.src)}
              sizes={Object.fromEntries(post.images.map((image) => [image.src, [image.w, image.h] as const]))}
              span={{ at: start, of: total }}
            />
          ) : undefined
        }
        pictures={post.voice ? <AudioPlayer src={post.voice.src} durationMs={post.voice.durationMs} peaks={post.voice.peaks} label="voice message" /> : undefined}
        actions={
          <LineActions
            onReply={() => onReply(post)}
            text={post.text}
            menu={[{ key: 'report', label: 'report post', onPick: () => onReport(post.id) }]}
          />
        }
        attrs={{ 'data-post': post.id }}
      />
    </div>
  )
}

export function ThreadPage() {
  const { board = '', slug = '' } = useParams()
  useBoardVersion()
  const shape = useAtomValue(chatStyleAtom)
  const me = useAtomValue(meAtom)
  const { filters } = useFilters()
  const found = getThread(board, slug).thread
  const lists = getThreads(board)
  const [listOpen, setListOpen] = useState(false)
  const [at, setAt] = useState<number | null>(null)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [report, setReport] = useState<number | null>(null)
  const follow = useRef(false)
  const meName = typeof me === 'string' ? me : null
  const tail = found?.posts[found.posts.length - 1]?.id

  useEffect(() => {
    const id = window.location.hash.replace('#', '')
    if (!id) return
    document.getElementById(id)?.scrollIntoView({ block: 'center' })
  }, [board, slug])

  useLayoutEffect(() => {
    if (!follow.current || tail === undefined) return
    follow.current = false
    document.getElementById(`p${tail}`)?.scrollIntoView({ block: 'nearest' })
  }, [tail])

  if (!found) return <Navigate to={`/board/${board}`} replace />
  const thread = found
  const byId = new Map(thread.posts.map((post) => [post.id, post]))
  const shots = thread.posts.flatMap((post) =>
    post.images.map((image) => ({
      image,
      sender: { from: labelOf(post), avatar: post.account?.avatar ?? null, at: post.at } satisfies Sender
    }))
  )
  const active = lists.active.filter((card) => card.slug === slug || kept(filters, board, `${card.subject} ${card.excerpt}`))
  const archived = lists.archived.filter((card) => card.slug === slug || kept(filters, board, card.subject))
  const closed = thread.closed || thread.archived

  const closeShot = () => setAt(null)
  const openMedia = (key: string) => {
    const index = shots.findIndex((shot) => pictureKey(shot.image.src) === key)
    if (index < 0) return false
    setAt(index)
    return true
  }
  const jump = (id: number) => {
    document.getElementById(`p${id}`)?.scrollIntoView({ block: 'center' })
  }
  const starts = thread.posts.map((_, index) => thread.posts.slice(0, index).reduce((sum, item) => sum + item.images.length, 0))

  return (
    <PageFrame
      wide
      shell
      fit
      titleId="thread-title"
      title={
        <button
          type="button"
          id="thread-list-open"
          className="min-w-0 max-w-full truncate rounded-control border border-transparent text-left outline-none focus-visible:border-primaryBlue lg:pointer-events-none"
          onClick={() => setListOpen(true)}
        >
          {thread.subject}
        </button>
      }
    >
      <OpenMediaContext.Provider value={openMedia}>
        <div className="flex h-full min-h-0 items-stretch gap-6 max-md:h-[calc(100dvh-var(--page-top,5.5rem))]">
          <ThreadSidebar board={board} active={active} archived={archived} currentSlug={slug} />
          <div className="flex min-h-0 min-w-0 max-w-3xl flex-1 flex-col">
            <div id="thread" data-style={shape} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 text-sm">
              {thread.posts.map((post, index) => {
                const quoted = post.replyTo ? (byId.get(post.replyTo) ?? null) : null
                return (
                  <PostLine
                    key={post.id}
                    post={post}
                    shape={shape}
                    me={meName}
                    quoted={quoted}
                    start={starts[index] ?? 0}
                    total={shots.length}
                    onReply={(item) =>
                      setReply({
                        id: item.id,
                        name: labelOf(item),
                        text: item.text,
                        images: item.images.length,
                        video: false,
                        audio: !!item.voice
                      })
                    }
                    onReport={setReport}
                    onJump={jump}
                  />
                )
              })}
            </div>
            {closed ? (
              <p className="shrink-0 py-4 text-center text-sm font-semibold text-textSecondary">comments closed</p>
            ) : (
              <div data-dock className={cn('shrink-0 border-t border-primaryStroke p-2 bubble:border-transparent', COMPOSER_BOTTOM)}>
                <ReplyComposer
                  key={`${board}:${slug}`}
                  board={board}
                  slug={slug}
                  reply={reply}
                  onClearReply={() => setReply(null)}
                  onSent={() => {
                    follow.current = true
                    setReply(null)
                  }}
                />
              </div>
            )}
          </div>
        </div>
        {listOpen && <ThreadListSheet board={board} active={active} archived={archived} currentSlug={slug} onClose={() => setListOpen(false)} />}
        {at !== null && (
          <MediaView
            items={shots.map((shot) => ({ kind: 'picture' as const, id: shot.image.src, sender: shot.sender }))}
            at={at}
            shown={shots.map((shot) => shot.image.src)}
            onStep={shots.length > 1 ? (by) => setAt((cur) => (cur === null ? cur : (cur + by + shots.length) % shots.length)) : undefined}
            onClose={closeShot}
          />
        )}
        {report !== null && (
          <ConfirmDialog
            id="report-post"
            title="report post"
            closable
            heroIcon={RiFlagLine}
            heroDanger
            yes="report"
            no="cancel"
            onYes={() => setReport(null)}
            onNo={() => setReport(null)}
          />
        )}
      </OpenMediaContext.Provider>
    </PageFrame>
  )
}
