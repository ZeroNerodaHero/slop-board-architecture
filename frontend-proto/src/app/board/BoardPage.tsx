import { RiChat3Line, RiImageAddLine, RiImageLine } from '@remixicon/react'
import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { NewThreadDialog } from '@/app/board/compose'
import { readPostImage } from '@/app/board/image'
import { BoardMenu, kept, useFilters } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { getThreads } from '@/contracts/get-threads'
import { BOARDS } from '@/contracts/model'
import { imageFiles } from '@/infra/file-drop'
import { useFileDrop } from '@/shared-components/FileDrop'
import { PageFrame } from '@/shared-components/PageFrame'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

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
        <ul id="board-grid" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <li>
            <button
              id="board-new-thread"
              type="button"
              onClick={() => {
                setDropBad(false)
                setSeedFile(null)
                setComposerOpen(true)
              }}
              className={cn(
                'flex h-full min-h-[220px] w-full flex-col items-center justify-center gap-2 rounded-card border border-dashed p-4 text-center text-sm font-semibold transition-[border-color,background-color,color,transform] duration-100 focus-visible:border-primaryBlue focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100',
                drop.over
                  ? 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue'
                  : 'border-secondaryStroke bg-transparent text-textSecondary hover:border-primaryBlue hover:bg-backgroundSecondary/50 hover:text-textPrimary',
                dropBad && 'border-decrease motion-safe:animate-shake'
              )}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary">
                <RiImageAddLine aria-hidden size={20} />
              </span>
              <span>{drop.over ? 'drop image' : 'new thread'}</span>
              <span className="text-xs font-normal text-textTertiary">drop or pick</span>
            </button>
          </li>
          {active.map((card) => (
            <li key={card.slug} className="min-w-0">
              <Link
                to={`/board/${slug}/${card.slug}`}
                className="group flex h-full flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary transition-colors duration-100 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
              >
                <span className="relative block aspect-[4/3] w-full overflow-hidden bg-background">
                  {card.thumb && (
                    <img
                      src={card.thumb}
                      alt={card.subject}
                      width={card.thumbW}
                      height={card.thumbH}
                      className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.02] motion-reduce:group-hover:scale-100"
                    />
                  )}
                  {card.sunk && (
                    <span className="absolute left-2 top-2 rounded-control border border-white/10 bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold text-caution">
                      sunk
                    </span>
                  )}
                  <span className="absolute bottom-2 right-2 flex items-center gap-2 rounded-control border border-white/10 bg-black/75 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
                    <span className="inline-flex items-center gap-1">
                      <RiChat3Line aria-hidden size={12} />
                      {card.replies}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <RiImageLine aria-hidden size={12} />
                      {card.images}
                    </span>
                  </span>
                </span>
                <span className="flex flex-1 flex-col gap-1 px-3 py-2.5">
                  <span className="line-clamp-2 text-sm font-semibold leading-snug text-textPrimary">{card.subject}</span>
                  <span className="line-clamp-1 text-xs text-textTertiary">{card.excerpt}</span>
                  <span className="mt-auto pt-1 text-[11px] tabular-nums text-textTertiary">{ago(new Date(card.bumpedAt).toISOString(), now)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {archived.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-3 text-sm font-semibold text-textSecondary">archive</h2>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {archived.map((card) => (
                <li key={card.slug} className="min-w-0">
                  <Link
                    to={`/board/${slug}/${card.slug}`}
                    className="flex items-center gap-3 overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary p-2.5 transition-colors duration-100 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
                  >
                    <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-background">
                      {card.thumb && <img src={card.thumb} alt="" width={card.thumbW} height={card.thumbH} className="h-full w-full object-cover opacity-75" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-textPrimary">{card.subject}</span>
                      <span className="text-xs text-textTertiary">closed</span>
                    </span>
                  </Link>
                </li>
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
