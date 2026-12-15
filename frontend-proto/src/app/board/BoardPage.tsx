import { useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { NewThreadDialog } from '@/app/board/compose'
import { readPostImage } from '@/app/board/image'
import { BoardMenu, kept, useFilters } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { StreamRow } from '@/app/board/stream-row'
import { getThreads } from '@/contracts/get-threads'
import { BOARDS } from '@/contracts/model'
import { imageFiles } from '@/infra/file-drop'
import { Button } from '@/shared-components/Button'
import { useFileDrop } from '@/shared-components/FileDrop'
import { PageFrame } from '@/shared-components/PageFrame'
import { cn } from '@/utils/cn'

export function BoardPage() {
  const { board: slug = '' } = useParams()
  const board = BOARDS.find((item) => item.slug === slug)
  useBoardVersion()
  const now = useNow()
  const { filters } = useFilters()
  const [composerOpen, setComposerOpen] = useState(false)
  const [seedFile, setSeedFile] = useState<File | null>(null)
  const [dropBad, setDropBad] = useState(false)

  const drop = useFileDrop((files) => {
    const first = imageFiles(files)[0]
    if (!first) return
    readPostImage(first).then(
      (next) => {
        URL.revokeObjectURL(next.src)
        setDropBad(false)
        setSeedFile(first)
        setComposerOpen(true)
      },
      () => setDropBad(true)
    )
  })

  if (!board) return <Navigate to="/" replace />
  const lists = getThreads(slug)
  const active = lists.active.filter((card) => kept(filters, slug, `${card.subject} ${card.excerpt}`))
  const archived = lists.archived.filter((card) => kept(filters, slug, card.subject))

  return (
    <PageFrame wide shell title={`/${board.title}/`} titleId="board-title" aside={<BoardMenu />}>
      <div className="relative" {...drop.handlers}>
        <div className="mb-2 flex items-center">
          <Button
            id="board-new-thread"
            size="sm"
            variant="outline"
            aria-invalid={dropBad || undefined}
            onClick={() => {
              setDropBad(false)
              setSeedFile(null)
              setComposerOpen(true)
            }}
            className={cn(drop.over && 'border-primaryBlue text-primaryBlue', dropBad && 'border-decrease motion-safe:animate-shake')}
          >
            {drop.over ? 'drop image' : 'new thread'}
          </Button>
        </div>
        <ul id="board-list">
          {active.map((card) => (
            <StreamRow
              key={card.slug}
              href={`/board/${slug}/${card.slug}`}
              board={slug}
              at={card.bumpedAt}
              now={now}
              subject={card.subject}
              body={card.excerpt}
              thumb={card.thumb ? { src: card.thumb, w: card.thumbW, h: card.thumbH } : null}
              replies={card.replies}
              images={card.images}
              note={card.sunk ? 'sunk' : undefined}
            />
          ))}
        </ul>
        {archived.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-textTertiary">archive</h2>
            <ul>
              {archived.map((card) => (
                <StreamRow
                  key={card.slug}
                  href={`/board/${slug}/${card.slug}`}
                  board={slug}
                  at={card.bumpedAt}
                  now={now}
                  subject={card.subject}
                  body={card.excerpt}
                  thumb={card.thumb ? { src: card.thumb, w: card.thumbW, h: card.thumbH } : null}
                  replies={card.replies}
                  images={card.images}
                  note="closed"
                />
              ))}
            </ul>
          </section>
        )}
      </div>
      {composerOpen && (
        <NewThreadDialog
          board={slug}
          initialFile={seedFile}
          onClose={() => {
            setComposerOpen(false)
            setSeedFile(null)
          }}
        />
      )}
    </PageFrame>
  )
}
