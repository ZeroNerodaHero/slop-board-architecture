import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ImagePick, TripField } from '@/components/ImagePick'
import { fieldClass, SourceChip } from '@/components/Marks'
import { Select } from '@/components/Select'
import { boardOf, type PostImage } from '@/contracts/model'
import { getThreads } from '@/contracts/get-threads'
import { postThread } from '@/contracts/post-thread'
import { putFilters } from '@/contracts/put-filters'
import { ago } from '@/lib/time'
import { tripCode } from '@/lib/text'
import { cn } from '@/lib/cn'
import { useWorld } from '@/mocks/world'

export function BoardPage() {
  const { board: slug = '' } = useParams()
  const board = boardOf(slug)
  const snap = useWorld()
  const [open, setOpen] = useState(false)
  const [showHidden, setShowHidden] = useState(false)
  if (!board) return <Navigate to="/" replace />
  const lists = getThreads({ board: slug })
  const filter = snap.filters[slug] ?? { keyword: '', hidden: [] }
  const word = filter.keyword.trim().toLowerCase()
  const match = (subject: string, excerpt: string) => !word || `${subject} ${excerpt}`.toLowerCase().includes(word)
  const visible = (hidden: boolean) => (hidden ? showHidden : true)
  const active = lists.active.filter((card) => match(card.subject, card.excerpt) && visible(filter.hidden.includes(card.slug)))
  const archived = lists.archived.filter((card) => match(card.subject, card.excerpt))

  return (
    <div className="md:h-full md:overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 py-4">
        <header className="flex flex-wrap items-end gap-3">
          <div className="min-w-0">
            <h1 className="border-l-4 border-primaryBlue pl-3 text-2xl font-semibold">/{board.title}/</h1>
            <p className="mt-1 pl-4 text-sm text-textSecondary">{board.line}</p>
          </div>
          <SourceChip mocked />
          <span className="text-sm tabular-nums text-textTertiary">
            {lists.active.length} of {board.slots}
          </span>
          <Button className="ml-auto" variant="primary" size="sm" onClick={() => setOpen(true)}>
            new thread
          </Button>
        </header>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="board-filter">
            filter threads
          </label>
          <input
            id="board-filter"
            value={filter.keyword}
            placeholder="filter"
            onChange={(e) => putFilters({ board: slug, keyword: e.target.value })}
            className={cn(fieldClass, 'max-w-xs')}
          />
          <Button size="sm" aria-pressed={showHidden} disabled={filter.hidden.length === 0} onClick={() => setShowHidden((v) => !v)}>
            hidden {filter.hidden.length}
          </Button>
        </div>
        <ul id="board-grid" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {active.map((card) => (
            <Card key={card.slug} board={slug} slug={card.slug} subject={card.subject} excerpt={card.excerpt} replies={card.replies} images={card.images} bumpedAt={card.bumpedAt} thumb={card.thumb} sunk={card.sunk} hidden={filter.hidden.includes(card.slug)} />
          ))}
        </ul>
        {active.length === 0 && <p className="text-sm text-textTertiary">no threads</p>}
        <section aria-labelledby="archive-title" className="mt-2">
          <h2 id="archive-title" className="mb-2 text-sm font-semibold text-textSecondary">
            {board.sinkOnly ? 'nothing is archived' : 'archive'}
          </h2>
          {!board.sinkOnly && (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {archived.map((card) => (
                <Card key={card.slug} board={slug} slug={card.slug} subject={card.subject} excerpt={card.excerpt} replies={card.replies} images={card.images} bumpedAt={card.bumpedAt} thumb={card.thumb} sunk={false} hidden={false} archived />
              ))}
            </ul>
          )}
          {!board.sinkOnly && archived.length === 0 && <p className="text-sm text-textTertiary">no archive</p>}
        </section>
      </div>
      {open && <NewThread board={slug} chars={board.chars} onClose={() => setOpen(false)} />}
    </div>
  )
}

function Card(props: {
  board: string
  slug: string
  subject: string
  excerpt: string
  replies: number
  images: number
  bumpedAt: number
  thumb: string | null
  sunk: boolean
  hidden: boolean
  archived?: boolean
}) {
  return (
    <li className={cn('relative flex min-h-40 flex-col rounded-card border border-primaryStroke bg-backgroundSecondary', props.hidden && 'opacity-60')}>
      <Link to={`/board/${props.board}/${props.slug}`} className="flex min-h-0 flex-1 flex-col rounded-card border border-transparent p-3 pr-16 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
        <span className="relative mb-2 h-24 overflow-hidden rounded-card border border-primaryStroke bg-background">
          {props.thumb && <img src={props.thumb} alt="" className="h-full w-full object-cover" />}
        </span>
        <span className="line-clamp-2 text-sm font-semibold">{props.subject}</span>
        <span className="mt-1 line-clamp-2 text-xs text-textTertiary">{props.excerpt}</span>
        <span className="mt-auto flex gap-3 pt-2 text-xs tabular-nums text-textSecondary">
          <span>{props.replies} replies</span>
          <span>{props.images} images</span>
          <span>{ago(props.bumpedAt)}</span>
          {props.sunk && <span className="text-caution">sunk</span>}
          {props.archived && <span>closed</span>}
        </span>
      </Link>
      {props.hidden ? (
        <Button size="sm" className="absolute right-2 top-2" onClick={() => putFilters({ board: props.board, unhide: props.slug })}>
          unhide
        </Button>
      ) : (
        !props.archived && (
          <Button size="sm" className="absolute right-2 top-2" onClick={() => putFilters({ board: props.board, hide: props.slug })}>
            hide
          </Button>
        )
      )}
    </li>
  )
}

function NewThread({ board, chars, onClose }: { board: string; chars: number; onClose: () => void }) {
  const snap = useWorld()
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [badSubject, setBadSubject] = useState(false)
  const [badText, setBadText] = useState(false)
  const [image, setImage] = useState<PostImage | null>(null)
  const [badImage, setBadImage] = useState(false)
  const [tripOn, setTripOn] = useState(false)
  const [secret, setSecret] = useState('')
  const [continues, setContinues] = useState('')
  const options = snap.threads.filter((thread) => thread.board === board).map((thread) => ({ value: thread.slug, label: thread.subject }))

  function send() {
    const subjectOk = subject.trim().length > 0
    const textOk = text.trim().length > 0
    setBadSubject(!subjectOk)
    setBadText(!textOk)
    if (!subjectOk || !textOk) return
    const made = postThread({
      board,
      subject: subject.trim(),
      text: text.trim(),
      image,
      trip: tripOn && secret ? tripCode(secret) : null,
      continues: continues || null
    })
    if (made.thread) onClose()
  }

  return (
    <ConfirmDialog id="new-thread" title="new thread" yes="post" no="cancel" onYes={send} onNo={onClose}>
      <label className="sr-only" htmlFor="thread-subject">
        subject
      </label>
      <input
        id="thread-subject"
        value={subject}
        placeholder="subject"
        aria-invalid={badSubject || undefined}
        maxLength={80}
        onChange={(e) => {
          setSubject(e.target.value)
          setBadSubject(false)
        }}
        className={fieldClass}
      />
      <label className="sr-only" htmlFor="thread-text">
        text
      </label>
      <textarea
        id="thread-text"
        value={text}
        placeholder="text"
        rows={4}
        maxLength={chars}
        aria-invalid={badText || undefined}
        onChange={(e) => {
          setText(e.target.value)
          setBadText(false)
        }}
        className={fieldClass}
      />
      <span className="text-right text-xs tabular-nums text-textTertiary">
        {text.length}/{chars}
      </span>
      <ImagePick id="thread-image" image={image} bad={badImage} onImage={setImage} onBad={setBadImage} />
      <TripField id="thread-trip" on={tripOn} secret={secret} setOn={setTripOn} setSecret={setSecret} />
      <Select id="continues-thread" label="continues thread" value={continues} placeholder="none" options={[{ value: '', label: 'none' }, ...options]} onChange={setContinues} />
    </ConfirmDialog>
  )
}
