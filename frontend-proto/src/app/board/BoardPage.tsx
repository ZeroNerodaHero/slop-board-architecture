import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'

import { readPostImage } from '@/app/board/image'
import { useAuthor, useTrip } from '@/app/board/compose'
import { FiltersBar, kept, useFilters } from '@/app/board/prefs'
import { openThread } from '@/contracts/open-thread'
import { useTurnstile } from '@/shared-components/Turnstile'
import { getThreads } from '@/contracts/get-threads'
import { BOARDS, type PostImage } from '@/contracts/model'
import { Button, buttonClassName } from '@/shared-components/Button'
import { PageFrame } from '@/shared-components/PageFrame'
import { ago } from '@/utils/since'

function NewThread({ board }: { board: string }) {
  const navigate = useNavigate()
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [image, setImage] = useState<PostImage | null>(null)
  const [bad, setBad] = useState(false)
  const author = useAuthor()
  const trip = useTrip()
  const human = useTurnstile('thread-turnstile')
  return (
    <form
      className="mb-4 flex max-w-3xl flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!image) {
          setBad(true)
          return
        }
        const slug = openThread({
          board,
          subject: subject.trim() || image.alt || 'image',
          text: text.trim(),
          image,
          ...(author ? { author } : {}),
          ...(trip.tripcode ? { tripcode: trip.tripcode } : {}),
          ...(human.token ? { turnstile_token: human.token } : {})
        }).slug
        human.spent()
        navigate(`/board/${board}/${slug}`)
      }}
    >
      <label className="sr-only" htmlFor="thread-subject">
        subject
      </label>
      <input
        id="thread-subject"
        value={subject}
        placeholder="subject"
        onChange={(e) => setSubject(e.target.value)}
        className="w-full rounded-control border border-primaryStroke bg-background px-3 py-2 text-sm outline-none focus-visible:border-primaryBlue"
      />
      <label className="sr-only" htmlFor="thread-text">
        text
      </label>
      <textarea
        id="thread-text"
        value={text}
        rows={3}
        placeholder="text"
        onChange={(e) => setText(e.target.value)}
        className="w-full rounded-control border border-primaryStroke bg-background px-3 py-2 text-sm outline-none focus-visible:border-primaryBlue"
      />
      {trip.field}
      {human.widget}
      <div className="flex items-center gap-2">
        <label className={buttonClassName('secondary', 'relative cursor-pointer has-[:focus-visible]:border-primaryBlue has-[[aria-invalid=true]]:animate-shake has-[[aria-invalid=true]]:border-decrease', 'sm')}>
          image
          <input
            type="file"
            accept="image/*"
            aria-invalid={bad || undefined}
            className="absolute inset-0 cursor-pointer opacity-0"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              readPostImage(file).then(
                (next) => {
                  setImage(next)
                  setBad(false)
                },
                () => setBad(true)
              )
            }}
          />
        </label>
        <span className="h-8 w-8 shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-background">
          {image && <img src={image.src} alt="" className="h-full w-full object-cover" />}
        </span>
        <Button type="submit" variant="primary" size="sm" disabled={!image} className="ml-auto">
          post
        </Button>
      </div>
    </form>
  )
}

export function BoardPage() {
  const { board: slug = '' } = useParams()
  const board = BOARDS.find((item) => item.slug === slug)
  if (!board) return <Navigate to="/" replace />
  const lists = getThreads(slug)
  const { filters } = useFilters()
  const active = lists.active.filter((card) => kept(filters, slug, `${card.subject} ${card.excerpt}`))
  const archived = lists.archived.filter((card) => kept(filters, slug, card.subject))
  return (
    <PageFrame wide shell title={`/${board.title}/`} titleId="board-title">
      <NewThread board={slug} />
      <FiltersBar />
      <ul id="board-grid" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {active.map((card) => (
          <li key={card.slug}>
            <Link to={`/board/${slug}/${card.slug}`} className="flex min-h-36 flex-col rounded-card border border-primaryStroke bg-backgroundSecondary p-3 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
              <span className="relative mb-2 h-24 overflow-hidden rounded-card border border-primaryStroke bg-background">
                {card.thumb && <img src={card.thumb} alt="" className="h-full w-full object-cover" />}
              </span>
              <span className="line-clamp-2 text-sm font-semibold">{card.subject}</span>
              <span className="mt-1 line-clamp-2 text-xs text-textTertiary">{card.excerpt}</span>
              <span className="mt-auto flex gap-3 pt-2 text-xs tabular-nums text-textSecondary">
                <span>{card.replies} replies</span>
                <span>{card.images} images</span>
                <span>{ago(new Date(card.bumpedAt).toISOString(), Date.now())}</span>
                {card.sunk && <span className="text-caution">sunk</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {archived.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold text-textSecondary">archive</h2>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {archived.map((card) => (
              <li key={card.slug}>
                <Link to={`/board/${slug}/${card.slug}`} className={buttonClassName('secondary', 'h-auto w-full flex-col items-start px-3 py-3 text-left font-normal', 'sm')}>
                  <span className="font-semibold">{card.subject}</span>
                  <span className="text-xs text-textTertiary">closed</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageFrame>
  )
}
