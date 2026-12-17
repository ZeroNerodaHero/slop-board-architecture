import { useState } from 'react'
import { Link } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { postsOf } from '@/app/board/seed-images'
import { boardStore, useBoardVersion } from '@/app/board/store'
import { BOARDS, type Board } from '@/contracts/model'
import { PageFrame } from '@/shared-components/PageFrame'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

interface Sample {
  at: number
  subject: string
  weight: number
}

interface Channel {
  samples: Sample[]
  posts: number
  thumbs: { src: string; w: number; h: number }[]
  live: boolean
  start: number
  end: number
}

const SPAN = 3 * 60 * 60_000
const LIVE = 10 * 60_000
const W = 600
const H = 72
const PAD = 6
const COLS = 'md:grid md:grid-cols-[11.75rem_minmax(0,1fr)_auto] md:items-center'

function shortWhen(at: number, now: number): string {
  const mins = Math.max(0, Math.floor((now - at) / 60000))
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function seedNo(board: string, no: number): number {
  const names = ['tech', 'meta', 'games', 'anime', 'music', 'soc', 'auto', 'random']
  const bi = names.indexOf(board)
  return bi < 0 ? no : no - (bi + 1) * 1_000_000_000
}

function channelOf(board: Board, now: number): Channel {
  const seed = new Map(postsOf(board.slug).map((item) => [item.no, item.replies]))
  const { active, archived } = boardStore.threadsFor(board.slug)
  const cards = active.concat(archived)
  const samples: Sample[] = []
  let posts = 0
  for (const card of cards) {
    const thread = boardStore.thread(board.slug, card.slug)
    if (!thread) continue
    const listed = seed.get(seedNo(board.slug, card.no)) ?? 0
    const replies = Math.max(card.replies, listed)
    posts += replies + 1
    samples.push({ at: thread.createdAt, subject: card.subject, weight: replies + 1 })
  }
  samples.sort((a, b) => a.at - b.at)
  const thumbs = active
    .filter((card) => card.thumb)
    .slice(0, 6)
    .map((card) => ({ src: card.thumb as string, w: card.thumbW || 40, h: card.thumbH || 40 }))
  const last = cards.reduce((max, card) => Math.max(max, card.bumpedAt), 0)
  const end = Math.max(now, last)
  return { samples, posts, thumbs, live: last > 0 && now - last < LIVE, start: end - SPAN, end }
}

function traceOf(channel: Channel) {
  const pts = channel.samples
    .filter((s) => s.at >= channel.start && s.at <= channel.end)
    .map((s) => ({
      x: ((s.at - channel.start) / (channel.end - channel.start)) * W,
      y: s.weight,
      subject: s.subject
    }))
  const peak = Math.max(1, ...pts.map((p) => p.y))
  const scale = (v: number) => H - PAD - (Math.sqrt(v) / Math.sqrt(peak)) * (H - PAD * 2)
  return { pts: pts.map((p) => ({ ...p, y: scale(p.y) })), peak }
}

function Trace({ channel, color, id }: { channel: Channel; color: string; id: string }) {
  const { pts } = traceOf(channel)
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

function Pulse({ live, color }: { live: boolean; color: string }) {
  return (
    <span className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center" aria-hidden>
      <span className={cn('relative h-1.5 w-1.5 rounded-avatar', !live && 'bg-textTertiary')} style={live ? { background: color } : undefined} />
    </span>
  )
}

function Thumbs({ thumbs }: { thumbs: Channel['thumbs'] }) {
  return (
    <span className="flex shrink-0 gap-1">
      {Array.from({ length: 6 }).map((_, i) => {
        const shot = thumbs[i]
        return (
          <span key={i} className="block h-9 w-9 overflow-hidden rounded-control bg-backgroundTertiary md:h-10 md:w-10">
            {shot && <img src={shot.src} alt="" width={shot.w} height={shot.h} className="h-full w-full object-cover opacity-80 group-hover:opacity-100" />}
          </span>
        )
      })}
    </span>
  )
}

function Counts({ threads, posts, when }: { threads: number; posts: number; when: string }) {
  return (
    <span className="flex shrink-0 items-baseline gap-1.5 font-code text-xs tabular-nums text-textTertiary">
      <Tooltip content={`${threads} threads`}>
        <span>{threads}</span>
      </Tooltip>
      <span aria-hidden>·</span>
      <Tooltip content={`${posts} posts`}>
        <span className="w-10 text-right text-textSecondary">{posts}</span>
      </Tooltip>
      <time className="w-8 text-right">{when}</time>
    </span>
  )
}

export function BoardIndex() {
  const now = useNow()
  useBoardVersion()
  const [tick] = useState(now)
  const rows = BOARDS.map((board, i) => {
    const { active } = boardStore.threadsFor(board.slug)
    const last = active.reduce((max, card) => Math.max(max, card.bumpedAt), 0)
    return {
      board,
      n: String(i + 1).padStart(2, '0'),
      threads: active.length,
      when: last ? shortWhen(last, tick) : 'now',
      color: `rgb(${board.accent.join(' ')})`,
      channel: channelOf(board, tick)
    }
  })
  return (
    <PageFrame wide shell title="boards" titleId="board-index-title">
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
        <ul>
          {rows.map((row) => (
            <li key={row.board.slug} className="border-b border-primaryStroke last:border-b-0">
              <Link
                to={`/board/${row.board.slug}`}
                className={cn(
                  'group flex min-h-11 flex-col gap-2 rounded-control border-l-2 border-l-transparent px-3 py-2.5 outline-none hover:border-l-[color:var(--scope)] hover:bg-backgroundTertiary/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue md:h-[84px] md:gap-0 md:py-0',
                  COLS
                )}
                style={{ ['--scope' as string]: row.color }}
              >
                <span className="flex items-center gap-2.5 md:w-auto">
                  <Pulse live={row.channel.live} color={row.color} />
                  <span className="w-6 shrink-0 font-code text-xs tabular-nums text-textTertiary">{row.n}</span>
                  <span className="min-w-0 flex-1 truncate font-code text-sm" style={{ color: row.color }}>
                    /{row.board.title}/
                  </span>
                  <span className="md:hidden">
                    <Counts threads={row.threads} posts={row.channel.posts} when={row.when} />
                  </span>
                </span>
                <span className="block h-14 min-w-0 overflow-hidden md:mx-3 md:h-[60px]">
                  <Trace channel={row.channel} color={row.color} id={row.board.slug} />
                </span>
                <span className="flex items-center justify-between gap-3 md:justify-end md:pr-3">
                  <Thumbs thumbs={row.channel.thumbs} />
                  <span className="hidden md:block">
                    <Counts threads={row.threads} posts={row.channel.posts} when={row.when} />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </PageFrame>
  )
}
