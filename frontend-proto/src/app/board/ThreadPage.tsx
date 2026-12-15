import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { readPostImage } from '@/app/board/image'
import { useAuthor, useTrip } from '@/app/board/compose'
import { WatchButton } from '@/app/board/prefs'
import { postReply } from '@/contracts/post-reply'
import { getThread } from '@/contracts/get-thread'
import type { PostImage } from '@/contracts/model'
import { Button, buttonClassName } from '@/shared-components/Button'
import { PageFrame } from '@/shared-components/PageFrame'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

export function ThreadPage() {
  const { board = '', slug = '' } = useParams()
  const found = getThread(board, slug).thread
  const [text, setText] = useState('')
  const [image, setImage] = useState<PostImage | null>(null)
  const [bad, setBad] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const author = useAuthor()
  const trip = useTrip()
  useEffect(() => {
    const id = window.location.hash.replace('#', '')
    if (!id) return
    const el = document.getElementById(id)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.dataset.hit = '1'
    const timer = window.setTimeout(() => {
      delete el.dataset.hit
    }, 1600)
    return () => window.clearTimeout(timer)
  }, [board, slug])
  if (!found) return <Navigate to={`/board/${board}`} replace />
  const thread = found
  return (
    <PageFrame wide shell title={thread.subject} titleId="thread-title">
      <div className="mb-3 flex items-center gap-3 text-sm">
        <Link to={`/board/${board}`} className="rounded-control border border-transparent text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
          /{board}/
        </Link>
        <WatchButton board={board} slug={slug} />
      </div>
      <ol id="thread" className="flex max-w-3xl flex-col gap-3">
        {thread.posts.map((post, index) => (
          <li
            key={post.id}
            id={`p${post.id}`}
            className={cn(
              'scroll-mt-24 rounded-card border border-primaryStroke bg-backgroundSecondary p-3 data-[hit]:bg-primaryBlue/10',
              index === 0 && 'border-l-4 border-l-primaryBlue'
            )}
          >
            <header className="flex flex-wrap items-center gap-2 text-xs text-textTertiary">
              <span className="font-mono text-textSecondary">{post.anon}</span>
              {post.trip && <span className="font-mono">!!{post.trip}</span>}
              {post.you && <span className="text-primaryBlue">(you)</span>}
              <time dateTime={new Date(post.at).toISOString()}>{ago(new Date(post.at).toISOString(), Date.now())}</time>
              <span className="ml-auto font-mono">#{post.id}</span>
            </header>
            {post.image && (
              <button
                type="button"
                aria-label={open === post.id ? 'collapse image' : 'expand image'}
                onClick={() => setOpen((id) => (id === post.id ? null : post.id))}
                className="mt-2 overflow-hidden rounded-card border border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none"
              >
                <img src={post.image.src} alt={post.image.alt} className={cn(open === post.id ? 'max-h-[70vh] w-full object-contain' : 'h-36 w-48 object-cover')} />
              </button>
            )}
            <p className="mt-2 whitespace-pre-wrap text-sm">{post.text}</p>
          </li>
        ))}
      </ol>
      <div className="mt-4 max-w-3xl">
        {thread.closed || thread.archived ? (
          <p className="rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-6 text-center text-sm font-semibold text-textSecondary">comments closed</p>
        ) : (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!text.trim()) {
                setBad(true)
                return
              }
              postReply({
                board,
                slug,
                text: text.trim(),
                image,
                ...(author ? { author } : {}),
                ...(trip.tripcode ? { tripcode: trip.tripcode } : {})
              })
              setText('')
              setImage(null)
              trip.clear()
            }}
          >
            <label className="sr-only" htmlFor="reply-text">
              text
            </label>
            <textarea
              id="reply-text"
              value={text}
              rows={3}
              placeholder="text"
              aria-invalid={bad || undefined}
              onChange={(e) => {
                setText(e.target.value)
                setBad(false)
              }}
              className="w-full rounded-control border border-primaryStroke bg-background px-3 py-2 text-sm outline-none focus-visible:border-primaryBlue aria-invalid:border-decrease aria-invalid:animate-shake"
            />
            {trip.field}
            <div className="flex items-center gap-2">
              <label className={buttonClassName('secondary', 'relative cursor-pointer has-[:focus-visible]:border-primaryBlue', 'sm')}>
                image
                <input
                  type="file"
                  accept="image/*"
                  className="absolute inset-0 cursor-pointer opacity-0"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file) return
                    readPostImage(file).then(
                      (next) => setImage(next),
                      () => setImage(null)
                    )
                  }}
                />
              </label>
              <span className="h-8 w-8 shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-background">
                {image && <img src={image.src} alt="" className="h-full w-full object-cover" />}
              </span>
              <Button type="submit" variant="primary" size="sm" className="ml-auto">
                reply
              </Button>
            </div>
          </form>
        )}
      </div>
    </PageFrame>
  )
}