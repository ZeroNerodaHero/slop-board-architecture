import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ImagePick, TripField } from '@/components/ImagePick'
import { fieldClass, SourceChip } from '@/components/Marks'
import { Tooltip } from '@/components/Tooltip'
import type { Post, PostImage, Thread } from '@/contracts/model'
import { getThread } from '@/contracts/get-thread'
import { postReply } from '@/contracts/post-reply'
import { putWatched } from '@/contracts/put-watched'
import { ago, exact } from '@/lib/time'
import { tripCode } from '@/lib/text'
import { cn } from '@/lib/cn'
import { useWorld, world } from '@/mocks/world'

export function ThreadPage() {
  const { board = '', slug = '' } = useParams()
  const snap = useWorld()
  const found = getThread({ board, slug })
  const thread = found.thread
  const [quote, setQuote] = useState<{ id: number; top: number; left: number; width: number } | null>(null)
  const [openImage, setOpenImage] = useState<number | null>(null)
  useEffect(() => {
    if (!thread) return
    world.ensureAnon(board, slug)
    world.seen(slug)
    const id = window.location.hash.replace('#', '')
    if (!id) return
    document.getElementById(id)?.scrollIntoView({ block: 'center' })
  }, [board, slug, thread])
  if (!thread) return <Navigate to={`/board/${board}`} replace />
  const yours = snap.anons[`${board}/${slug}`] ?? ''
  const watched = slug in snap.watched
  const from = thread.continuesFrom ? snap.threads.find((item) => item.slug === thread.continuesFrom) : undefined
  const next = thread.continuedIn ? snap.threads.find((item) => item.slug === thread.continuedIn) : undefined

  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-primaryStroke px-4 py-3">
        <Link to={`/board/${board}`} className="rounded-control border border-transparent px-2 py-1 text-sm text-textSecondary hover:border-primaryStroke hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none">
          /{board}/
        </Link>
        <h1 className="min-w-0 flex-1 truncate border-l-4 border-primaryBlue pl-3 text-lg font-semibold">{thread.subject}</h1>
        <SourceChip mocked />
        {thread.sunk && <span className="text-xs font-semibold text-caution">sunk</span>}
        <Button size="sm" className="w-24" aria-pressed={watched} variant={watched ? 'outline' : 'secondary'} onClick={() => putWatched({ slug, on: !watched })}>
          {watched ? 'watching' : 'watch'}
        </Button>
      </header>
      {(from || next) && (
        <p className="flex shrink-0 flex-wrap gap-3 border-b border-primaryStroke px-4 py-2 text-sm">
          {from && (
            <Link to={`/board/${from.board}/${from.slug}`} className="rounded-control border border-transparent text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
              continued from {from.subject}
            </Link>
          )}
          {next && (
            <Link to={`/board/${next.board}/${next.slug}`} className="rounded-control border border-transparent text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
              continued in {next.subject}
            </Link>
          )}
        </p>
      )}
      <div id="thread" className="overflow-anchor-none min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <ol className="mx-auto flex max-w-[860px] flex-col gap-3">
          {thread.posts.map((post, index) => (
            <PostView
              key={post.id}
              post={post}
              op={index === 0}
              yours={post.you || post.anon === yours}
              expanded={openImage === post.id}
              thread={thread}
              onImage={() => setOpenImage((id) => (id === post.id ? null : post.id))}
              onQuote={setQuote}
            />
          ))}
        </ol>
      </div>
      <footer className="shrink-0 border-t border-primaryStroke px-4 py-3">
        {thread.closed || thread.archived ? (
          <div className="mx-auto flex min-h-[88px] max-w-[860px] items-center justify-center gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary">
            <p className="text-sm font-semibold text-textSecondary">comments closed</p>
          </div>
        ) : (
          <Reply board={board} slug={slug} max={boardChars(board)} />
        )}
      </footer>
      {quote && <QuoteCard thread={thread} quote={quote} onClose={() => setQuote(null)} />}
    </div>
  )
}

function boardChars(board: string): number {
  if (board === 'meta') return 4000
  if (board === 'soc') return 1500
  return 2000
}

function backlinks(thread: Thread, id: number): number[] {
  const needle = `>>${id}`
  return thread.posts.filter((post) => post.id !== id && post.text.includes(needle)).map((post) => post.id)
}

function PostView({
  post,
  op,
  yours,
  expanded,
  thread,
  onImage,
  onQuote
}: {
  post: Post
  op: boolean
  yours: boolean
  expanded: boolean
  thread: Thread
  onImage: () => void
  onQuote: (quote: { id: number; top: number; left: number; width: number } | null) => void
}) {
  const links = backlinks(thread, post.id)
  return (
    <li id={`p${post.id}`} className={cn('scroll-mt-4 rounded-card border border-primaryStroke bg-backgroundSecondary p-3', op && 'border-l-4 border-l-primaryBlue')}>
      <header className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono text-textSecondary">{post.anon}</span>
        {post.trip && <span className="font-mono text-textTertiary">!!{post.trip}</span>}
        {yours && <span className="text-primaryBlue">(you)</span>}
        <Tooltip content={exact(post.at)}>
          <time dateTime={new Date(post.at).toISOString()} className="text-textTertiary">
            {ago(post.at)}
          </time>
        </Tooltip>
        <span className="ml-auto font-mono text-textTertiary">#{post.id}</span>
      </header>
      {post.image && (
        <button
          type="button"
          aria-label={expanded ? 'collapse image' : 'expand image'}
          onClick={onImage}
          className="mt-2 overflow-hidden rounded-card border border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none"
        >
          <img src={post.image.src} alt={post.image.alt} className={cn(expanded ? 'max-h-[70vh] w-full object-contain' : 'h-36 w-48 object-cover')} />
        </button>
      )}
      <p className="mt-2 whitespace-pre-wrap text-sm">
        <PostText text={post.text} onQuote={onQuote} />
      </p>
      {links.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-2 text-xs" aria-label="backlinks">
          {links.map((id) => (
            <a key={id} href={`#p${id}`} className="rounded-control border border-transparent font-mono text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
              {`>>${id}`}
            </a>
          ))}
        </p>
      )}
      <MessageAnon post={post} />
    </li>
  )
}

function PostText({ text, onQuote }: { text: string; onQuote: (quote: { id: number; top: number; left: number; width: number } | null) => void }) {
  const parts = text.split(/(>>\d+)/g)
  return (
    <>
      {parts.map((part, index) => {
        const match = /^>>(\d+)$/.exec(part)
        if (!match) return <span key={index}>{part}</span>
        const id = Number(match[1])
        return (
          <a
            key={index}
            href={`#p${id}`}
            className="rounded-control border border-transparent font-mono text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
            onPointerEnter={(e) => {
              if (e.pointerType === 'touch') return
              const box = e.currentTarget.getBoundingClientRect()
              onQuote({ id, top: box.top, left: box.left, width: box.width })
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== 'touch') onQuote(null)
            }}
            onFocus={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              onQuote({ id, top: box.top, left: box.left, width: box.width })
            }}
            onBlur={() => onQuote(null)}
            onClick={(e) => {
              if (!window.matchMedia('(hover: none)').matches) return
              const open = (e.currentTarget.getAttribute('data-open') ?? '') === '1'
              if (!open) {
                e.preventDefault()
                e.currentTarget.setAttribute('data-open', '1')
                const box = e.currentTarget.getBoundingClientRect()
                onQuote({ id, top: box.top, left: box.left, width: box.width })
              }
            }}
          >
            {part}
          </a>
        )
      })}
    </>
  )
}

function QuoteCard({ thread, quote, onClose }: { thread: Thread; quote: { id: number; top: number; left: number; width: number }; onClose: () => void }) {
  const post = thread.posts.find((item) => item.id === quote.id)
  const top = Math.max(8, quote.top - 8)
  const flip = top < 140
  return (
    <span
      id="quote-preview"
      role="tooltip"
      className="pointer-events-none fixed z-[60] w-72 rounded-card border border-primaryStroke bg-backgroundSecondary p-3 text-left"
      style={{ left: Math.max(8, Math.min(quote.left, window.innerWidth - 296)), top: flip ? quote.top + 24 : undefined, bottom: flip ? undefined : window.innerHeight - quote.top + 8 }}
    >
      {post ? (
        <>
          <span className="font-mono text-xs text-textTertiary">#{post.id}</span>
          {post.image && <img src={post.image.src} alt="" className="mt-1 h-16 w-full rounded-card object-cover" />}
          <span className="mt-1 line-clamp-4 block text-sm">{post.text}</span>
        </>
      ) : (
        <span className="text-sm text-textSecondary">no such post</span>
      )}
      <button type="button" className="sr-only" onClick={onClose}>
        close
      </button>
    </span>
  )
}

function MessageAnon({ post }: { post: Post }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const [sent, setSent] = useState(false)
  return (
    <div className="mt-3">
      <Button
        size="sm"
        onClick={() => {
          setSent(false)
          setOpen(true)
        }}
      >
        message this anon
      </Button>
      {open && (
        <ConfirmDialog
          id={`anon-${post.id}`}
          title="message this anon"
          yes={sent ? 'ok' : 'send'}
          no={sent ? null : 'cancel'}
          alone={sent}
          onNo={() => setOpen(false)}
          onYes={() => {
            if (sent) {
              setOpen(false)
              return
            }
            if (!text.trim()) {
              setBad(true)
              return
            }
            world.createRequest({ board: post.board, threadSlug: post.threadId, postId: post.id, toAnon: post.anon, text: text.trim() })
            setSent(true)
          }}
        >
          {sent ? (
            <p className="text-sm">request sent</p>
          ) : (
            <>
              <p className="text-sm text-textSecondary">anon to anon</p>
              <textarea
                value={text}
                placeholder="message"
                rows={3}
                aria-label="message"
                aria-invalid={bad || undefined}
                onChange={(e) => {
                  setText(e.target.value)
                  setBad(false)
                }}
                className={fieldClass}
              />
            </>
          )}
        </ConfirmDialog>
      )}
    </div>
  )
}

function Reply({ board, slug, max }: { board: string; slug: string; max: number }) {
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const [image, setImage] = useState<PostImage | null>(null)
  const [badImage, setBadImage] = useState(false)
  const [tripOn, setTripOn] = useState(false)
  const [secret, setSecret] = useState('')

  function send() {
    if (!text.trim()) {
      setBad(true)
      return
    }
    postReply({ board, slug, text: text.trim(), image, trip: tripOn && secret ? tripCode(secret) : null })
    setText('')
    setImage(null)
    setSecret('')
    setTripOn(false)
  }

  return (
    <form
      className="mx-auto flex max-w-[860px] flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <label className="sr-only" htmlFor="reply-text">
        text
      </label>
      <textarea
        id="reply-text"
        value={text}
        placeholder="text"
        rows={3}
        maxLength={max}
        aria-invalid={bad || undefined}
        onChange={(e) => {
          setText(e.target.value)
          setBad(false)
        }}
        className={fieldClass}
      />
      <div className="flex flex-wrap items-center gap-2">
        <ImagePick id="reply-image" image={image} bad={badImage} onImage={setImage} onBad={setBadImage} />
        <span className="ml-auto w-20 text-right text-xs tabular-nums text-textTertiary">
          {text.length}/{max}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <TripField id="reply-trip" on={tripOn} secret={secret} setOn={setTripOn} setSecret={setSecret} />
        <Button type="submit" variant="primary" size="sm" className="ml-auto">
          reply
        </Button>
      </div>
    </form>
  )
}
