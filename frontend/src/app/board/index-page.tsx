import { RiChat3Line, RiStackLine } from '@remixicon/react'
import { Link } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { boardColor, useBoards, useEveryBoardThreads, useFeedFrames } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import { RowThumb } from '@/app/board/lead-thumb'
import { boardHue } from '@/app/home/board-hue'
import { DeskPage, DeskSearch } from '@/app/search/desk-search'
import type { ThreadCard } from '@/contracts/model'
import { useTabTitle } from '@/infra/use-tab-title'
import { PageFrame } from '@/shared-components/PageFrame'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'
import { counted } from '@/utils/count'

interface Sample {
  at: number
  subject: string
  weight: number
}

interface Activity {
  samples: Sample[]
  thumbs: string[]
  recent: boolean
  start: number
  end: number
}

const SPAN = 3 * 60 * 60_000
const RECENT = 10 * 60_000
const W = 600
const H = 72
const PAD = 6
const COLS = 'md:grid md:grid-cols-[11.75rem_minmax(0,1fr)_auto] md:items-center'
const ROW = 'flex min-h-11 flex-col gap-2 py-2.5 pl-3.5 pr-3 md:h-[84px] md:gap-0 md:py-0'
const BONE_ROWS = 6

function shortWhen(at: number, now: number): string {
  const mins = Math.max(0, Math.floor((now - at) / 60000))
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function activityOf(cards: ThreadCard[], now: number): Activity {
  const samples: Sample[] = cards.map((card) => ({ at: card.createdAt, subject: card.subject, weight: card.replies + 1 })).sort((a, b) => a.at - b.at)
  const thumbs = cards.flatMap((card) => (card.thumb ? [card.thumb] : [])).slice(0, 6)
  const last = cards.reduce((max, card) => Math.max(max, card.bumpedAt), 0)
  const end = Math.max(now, last)
  return { samples, thumbs, recent: last > 0 && now - last < RECENT, start: end - SPAN, end }
}

function traceOf(activity: Activity) {
  const pts = activity.samples
    .filter((s) => s.at >= activity.start && s.at <= activity.end)
    .map((s) => ({
      x: ((s.at - activity.start) / (activity.end - activity.start)) * W,
      y: s.weight,
      subject: s.subject
    }))
  const peak = Math.max(1, ...pts.map((p) => p.y))
  const scale = (v: number) => H - PAD - (Math.sqrt(v) / Math.sqrt(peak)) * (H - PAD * 2)
  return { pts: pts.map((p) => ({ ...p, y: scale(p.y) })), peak }
}

function Trace({ activity, color, id }: { activity: Activity; color: string; id: string }) {
  const { pts } = traceOf(activity)
  const base = H - PAD
  let line = `M0 ${base}`
  let bars = ''
  for (const p of pts) {
    line += ` L${p.x.toFixed(1)} ${base} L${p.x.toFixed(1)} ${p.y.toFixed(1)} L${(p.x + 1.6).toFixed(1)} ${p.y.toFixed(1)} L${(p.x + 1.6).toFixed(1)} ${base}`
    bars += `M${p.x.toFixed(1)} ${base} L${p.x.toFixed(1)} ${p.y.toFixed(1)} `
  }
  line += ` L${W} ${base}`
  const last = pts[pts.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`scope-fill-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.38" />
          <stop offset="1" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
        <pattern id={`scope-grid-${id}`} width={W / 12} height={H / 4} patternUnits="userSpaceOnUse">
          <path d={`M${W / 12} 0 V${H / 4} M0 ${H / 4} H${W / 12}`} stroke="rgb(255 255 255 / 0.045)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill={`url(#scope-grid-${id})`} />
      <path d={`${line} Z`} fill={`url(#scope-fill-${id})`} />
      <path d={bars} stroke={color} strokeOpacity="0.55" strokeWidth="1" vectorEffect="non-scaling-stroke" fill="none" />
      <path d={line} stroke={color} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" fill="none" />
      <path d={`M0 ${base} H${W}`} stroke={color} strokeOpacity="0.25" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      {last && <path d={`M${W} 0 V${H}`} stroke={color} strokeOpacity="0.35" strokeWidth="1" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />}
    </svg>
  )
}

function Pulse({ recent, color }: { recent: boolean; color: string }) {
  return (
    <Tooltip content={recent ? 'new posts' : 'no new posts'}>
      <span role="img" aria-label={recent ? 'new posts' : 'no new posts'} className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center">
        <span className={cn('relative h-1.5 w-1.5 rounded-avatar', !recent && 'bg-textTertiary')} style={recent ? { background: color } : undefined} />
      </span>
    </Tooltip>
  )
}

function Thumbs({ thumbs }: { thumbs: Activity['thumbs'] }) {
  return (
    <span className="flex shrink-0 gap-1">
      {Array.from({ length: 6 }).map((_, i) => {
        const shot = thumbs[i]
        return (
          <span key={i} className="block h-9 w-9 overflow-hidden rounded-control bg-backgroundTertiary group-hover:bg-[color-mix(in_srgb,var(--board-picture)_50%,transparent)] md:h-10 md:w-10">
            {shot && <RowThumb src={shot} className="opacity-80 group-hover:opacity-100" />}
          </span>
        )
      })}
    </span>
  )
}

function Counts({ threads, posts, when }: { threads: number; posts: number; when: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 font-code text-xs tabular-nums text-textTertiary group-hover:text-textSecondary">
      <Tooltip content={counted(threads, 'thread', 'threads')}>
        <span role="img" aria-label={counted(threads, 'thread', 'threads')} className="inline-flex w-9 items-center justify-end gap-0.5">
          <RiStackLine aria-hidden size={12} />
          {threads}
        </span>
      </Tooltip>
      <span aria-hidden>·</span>
      <Tooltip content={counted(posts, 'post', 'posts')}>
        <span role="img" aria-label={counted(posts, 'post', 'posts')} className="inline-flex w-12 items-center gap-0.5 text-textSecondary">
          <RiChat3Line aria-hidden size={12} />
          {posts}
        </span>
      </Tooltip>
      <time className="w-8 text-right">{when}</time>
    </span>
  )
}

function RowBones() {
  return (
    <Skeleton id="board-index-skeleton">
      <ul>
        {Array.from({ length: BONE_ROWS }, (_, i) => (
          <li key={i} className={cn('border-b border-primaryStroke last:border-b-0', ROW, COLS)}>
            <span className="flex h-5 items-center gap-2.5">
              <Bone className="h-4 w-28" />
            </span>
            <span className="block h-14 md:mx-3 md:h-[60px]">
              <Bone className="h-full w-full" />
            </span>
            <span className="flex items-center gap-3 md:pr-3">
              <span className="flex gap-1">
                {Array.from({ length: 6 }, (_, j) => (
                  <Bone key={j} className="h-9 w-9 md:h-10 md:w-10" />
                ))}
              </span>
              <Bone className="hidden h-4 w-[141px] md:block" />
            </span>
          </li>
        ))}
      </ul>
    </Skeleton>
  )
}

export function BoardIndex() {
  const now = useNow()
  const listed = useBoards()
  const threads = useEveryBoardThreads(listed.data?.boards)
  useFeedFrames()
  useTabTitle('boards')
  const error = listed.failure ?? threads.failure
  const failure = error ? failureOf(error) : null
  const rows = threads.lists.map(({ board, cards: active }, i) => {
    const last = active.reduce((max, card) => Math.max(max, card.bumpedAt), 0)
    return {
      board,
      n: String(i + 1).padStart(2, '0'),
      when: last ? shortWhen(last, now) : '',
      activity: activityOf(active, now)
    }
  })
  return (
    <PageFrame wide shell phoneYou title="boards" titleId="board-index-title" search={<DeskSearch page={null} />}>
      <DeskPage>
      <div className="overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary/40">
        <div className={cn('hidden h-7 border-b border-primaryStroke px-3 font-code text-[11px] tabular-nums text-textTertiary md:grid', COLS)}>
          <span />
          <span className="flex min-w-0 justify-between px-3">
            <span>-3h</span>
            <span>-2h</span>
            <span>-1h</span>
            <span>now</span>
          </span>
          <span />
        </div>
        {!listed.data ? (
          <RowBones />
        ) : rows.length === 0 ? (
          <p id="board-index-empty" className="flex h-[84px] items-center justify-center text-sm text-textTertiary">
            no boards yet
          </p>
        ) : (
        <ul>
          {rows.map((row) => (
            <li key={row.board.slug} className="border-b border-primaryStroke last:border-b-0">
              <Link
                to={`/board/${row.board.slug}`}
                className={cn(
                  'group outline-none [--scope:var(--board)] hover:bg-[color:var(--board-row)] hover:[--scope:var(--board-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue',
                  'max-md:[li:first-child>&]:rounded-t-[calc(var(--r-panel)-1px)] [li:last-child>&]:rounded-b-[calc(var(--r-panel)-1px)]',
                  ROW,
                  COLS
                )}
                style={{ ...boardHue(row.board.hue), ['--board' as string]: boardColor(row.board.hue) }}
              >
                <span className="flex items-center gap-2.5 md:w-auto">
                  <Pulse recent={row.activity.recent} color="var(--scope)" />
                  <span className="w-6 shrink-0 font-code text-xs tabular-nums text-textTertiary group-hover:text-textSecondary">{row.n}</span>
                  <span className="min-w-0 flex-1 truncate font-code text-sm text-[color:var(--scope)]">
                    /{row.board.title}/
                  </span>
                  <span className="md:hidden">
                    <Counts threads={row.board.threads} posts={row.board.posts} when={row.when} />
                  </span>
                </span>
                <span className="block h-14 min-w-0 overflow-hidden md:mx-3 md:h-[60px]">
                  <Trace activity={row.activity} color="var(--scope)" id={row.board.slug} />
                </span>
                <span className="flex items-center justify-between gap-3 md:justify-end md:pr-3">
                  <Thumbs thumbs={row.activity.thumbs} />
                  <span className="hidden md:block">
                    <Counts threads={row.board.threads} posts={row.board.posts} when={row.when} />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        )}
      </div>
      </DeskPage>
      {failure && (
        <BoardError
          id="boards-failed"
          retry
          words={failure}
          onClose={() => {
            void listed.retry()
            threads.retry()
          }}
        />
      )}
    </PageFrame>
  )
}
