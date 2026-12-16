import { useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'

import { BoardHead, CatalogGrid } from '@/app/board/catalog'
import { useNow } from '@/app/board/clock'
import { NewThreadDialog } from '@/app/board/compose'
import { readPostImage } from '@/app/board/image'
import { BoardMenu, kept, useFilters } from '@/app/board/prefs'
import { boardStore, useBoardVersion } from '@/app/board/store'
import { StreamRow } from '@/app/board/stream-row'
import { getThreads } from '@/contracts/get-threads'
import { BOARDS } from '@/contracts/model'
import { imageFiles } from '@/infra/file-drop'
import { Button } from '@/shared-components/Button'
import { useFileDrop } from '@/shared-components/FileDrop'
import { PageFrame } from '@/shared-components/PageFrame'
import { Segmented } from '@/shared-components/Segmented'
import { cn } from '@/utils/cn'

const VIEW_KEY = 'boards:view'
type BoardView = 'catalog' | 'list'

const VIEWS = [
  { value: 'catalog', label: 'catalog', id: 'board-view-catalog' },
  { value: 'list', label: 'list', id: 'board-view-list' }
] as const

function readView(): BoardView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'catalog'
  } catch {
    return 'catalog'
  }
}

export function BoardPage() {
  const { board: slug = '' } = useParams()
  const board = BOARDS.find((item) => item.slug === slug)
  useBoardVersion()
  const now = useNow()
  const { filters } = useFilters()
  const [composerOpen, setComposerOpen] = useState(false)
  const [seedFile, setSeedFile] = useState<File | null>(null)
  const [dropBad, setDropBad] = useState(false)
  const [view, setView] = useState<BoardView>(readView)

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
  const pick = (next: BoardView) => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      return
    }
  }

  return (
    <PageFrame wide shell title={`/${board.title}/`} titleId="board-title" aside={<BoardMenu />}>
      <div className="relative" {...drop.handlers}>
        <BoardHead board={board} fallback={boardStore.fallbackPics()} />
        <div className="mb-3 flex items-center gap-2">
          <Button
            id="board-new-thread"
            size="sm"
            variant="outline"
            aria-invalid={dropBad || undefined}
            onAnimationEnd={() => setDropBad(false)}
            onClick={() => {
              setDropBad(false)
              setSeedFile(null)
              setComposerOpen(true)
            }}
            className={cn(drop.over && 'border-primaryBlue text-primaryBlue', dropBad && 'border-decrease motion-safe:animate-shake')}
          >
            {drop.over ? 'drop image' : 'new thread'}
          </Button>
          <Segmented id="board-view" label="view" options={VIEWS} value={view} onChange={pick} />
        </div>
        {view === 'catalog' ? (
          <CatalogGrid id="board-catalog" cards={active} accent={board.accent} />
        ) : (
          <ul id="board-list">
            {active.map((card) => (
              <StreamRow
                key={card.slug}
                href={`/board/${slug}/${card.slug}`}
                at={card.bumpedAt}
                now={now}
                subject={card.subject}
                body={card.excerpt}
                thumb={card.thumb ? { src: card.thumb, w: card.thumbW, h: card.thumbH } : null}
                replies={card.replies}
                note={card.sunk ? 'sunk' : undefined}
              />
            ))}
          </ul>
        )}
        {archived.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-textTertiary">archive</h2>
            {view === 'catalog' ? (
              <CatalogGrid id="board-archive" cards={archived} accent={board.accent} />
            ) : (
              <ul>
                {archived.map((card) => (
                  <StreamRow
                    key={card.slug}
                    href={`/board/${slug}/${card.slug}`}
                    at={card.bumpedAt}
                    now={now}
                    subject={card.subject}
                    body={card.excerpt}
                    thumb={card.thumb ? { src: card.thumb, w: card.thumbW, h: card.thumbH } : null}
                    replies={card.replies}
                  />
                ))}
              </ul>
            )}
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
