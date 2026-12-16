import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { boardStore, useBoardVersion } from '@/app/board/store'
import { BOARDS, type Board } from '@/contracts/model'
import { PageFrame } from '@/shared-components/PageFrame'
import { Tooltip } from '@/shared-components/Tooltip'

type Look = 'a' | 'b' | 'c'

function lookOf(raw: string | null): Look {
  return raw === 'b' || raw === 'c' ? raw : 'a'
}

function shortWhen(at: number, now: number): string {
  const mins = Math.max(0, Math.floor((now - at) / 60000))
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function layer(n: number): string {
  return String(n).padStart(2, '0')
}

function facts(slug: string) {
  const { active, archived } = boardStore.threadsFor(slug)
  const all = active.concat(archived)
  let last = 0
  let image: string | null = null
  let w = 16
  let h = 9
  for (const card of all) {
    if (card.bumpedAt >= last) {
      last = card.bumpedAt
      if (card.thumb) {
        image = card.thumb
        w = card.thumbW || 16
        h = card.thumbH || 9
      }
    }
  }
  return { threads: active.length, last, image, w, h }
}

const SCAN =
  'pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(to_bottom,transparent_0_2px,rgb(255_255_255/0.035)_2px_3px)]'
const ROW =
  'flex min-h-11 items-baseline gap-3 rounded-control border-l-2 border-l-transparent px-2 py-2 font-code text-sm outline-none hover:border-l-primaryBlue hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function Directory({ rows }: { rows: { board: Board; n: string; threads: number; when: string }[] }) {
  return (
    <ul className="relative font-code">
      {rows.map((row) => (
        <li key={row.board.slug} className="border-b border-primaryStroke last:border-b-0">
          <Link to={`/board/${row.board.slug}`} className={ROW}>
            <span className="w-8 shrink-0 text-textTertiary">{row.n}</span>
            <span className="shrink-0 text-primaryBlue">/{row.board.title}/</span>
            <span className="min-w-0 flex-1 truncate text-textPrimary">{row.board.title}</span>
            <span className="shrink-0 tabular-nums text-textTertiary">{row.threads}</span>
            <time className="w-10 shrink-0 text-right tabular-nums text-textTertiary">{row.when}</time>
          </Link>
        </li>
      ))}
      <span aria-hidden className={SCAN} />
    </ul>
  )
}

function Nodes({ rows }: { rows: { board: Board; threads: number }[] }) {
  return (
    <ul className="grid grid-cols-1 gap-px bg-primaryStroke md:grid-cols-4">
      {rows.map((row) => (
        <li key={row.board.slug} className="min-w-0 bg-background">
          <Tooltip content={`${row.threads} threads`}>
            <Link
              to={`/board/${row.board.slug}`}
              className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-transparent px-3 py-3 font-code text-sm outline-none hover:border-primaryBlue focus-visible:border-primaryBlue md:min-h-24 md:justify-center"
            >
              <span className="text-primaryBlue">/{row.board.title}/</span>
              <span className="tabular-nums text-textTertiary md:hidden">{row.threads}</span>
            </Link>
          </Tooltip>
        </li>
      ))}
    </ul>
  )
}

function Panes({
  rows
}: {
  rows: { board: Board; when: string; image: string | null; w: number; h: number; color: string }[]
}) {
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {rows.map((row) => (
        <li key={row.board.slug} className="min-w-0">
          <Link
            to={`/board/${row.board.slug}`}
            className="flex min-h-11 flex-col overflow-hidden rounded-card border border-primaryStroke outline-none hover:border-primaryBlue focus-visible:border-primaryBlue"
          >
            <span className="flex h-8 items-center gap-2 border-b border-primaryStroke px-2 font-code text-xs">
              <span className="min-w-0 flex-1 truncate text-primaryBlue">/{row.board.title}/</span>
              <time className="shrink-0 tabular-nums text-textTertiary">{row.when}</time>
            </span>
            <span className="relative aspect-video bg-backgroundTertiary">
              {row.image && (
                <img src={row.image} alt="" width={row.w} height={row.h} className="h-full w-full object-cover grayscale contrast-150" />
              )}
              <span aria-hidden className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(45deg,transparent_0_1px,rgb(0_0_0/0.55)_1px_2px)]" />
              <span aria-hidden className="pointer-events-none absolute inset-0 mix-blend-color" style={{ background: row.color }} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function BoardIndex() {
  const [params] = useSearchParams()
  const look = lookOf(params.get('look'))
  const now = useNow()
  useBoardVersion()
  const [tick] = useState(now)
  const rows = BOARDS.map((board, i) => {
    const fact = facts(board.slug)
    return {
      board,
      n: layer(i + 1),
      threads: fact.threads,
      when: fact.last ? shortWhen(fact.last, tick) : 'now',
      image: fact.image,
      w: fact.w,
      h: fact.h,
      color: `rgb(${board.accent.join(' ')})`
    }
  })
  return (
    <PageFrame wide shell title="boards" titleId="board-index-title">
      <div className="relative">
        {look === 'b' ? <Nodes rows={rows} /> : look === 'c' ? <Panes rows={rows} /> : <Directory rows={rows} />}
        {look !== 'a' && <span aria-hidden className={SCAN} />}
      </div>
    </PageFrame>
  )
}
