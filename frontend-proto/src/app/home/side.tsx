import { useAtomValue } from 'jotai'
import { type ReactNode, useEffect } from 'react'
import { Link } from 'react-router-dom'

import { boardStore, useBoardVersion } from '@/app/board/store'
import { BOARDS, type Board } from '@/contracts/model'
import { groupWords } from '@/infra/api'
import { loadMyServers, myServersAtom } from '@/infra/atoms/groups-atoms'
import { groupPath } from '@/infra/group-slugs'
import { GroupMark } from '@/shared-components/GroupMark'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const GROUPS: { name: string; slugs: string[] }[] = [
  { name: 'japanese culture', slugs: ['anime'] },
  { name: 'video games', slugs: ['games'] },
  { name: 'interests', slugs: ['tech', 'auto', 'music'] },
  { name: 'other', slugs: ['soc'] },
  { name: 'misc', slugs: ['meta', 'random'] }
]

const BOX = 'rounded-panel border border-primaryStroke bg-backgroundSecondary'
const HEAD = 'flex h-9 items-center border-b border-primaryStroke px-3 font-code text-xs text-textSecondary'
const FOCUS = 'rounded-control outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

function accent(board: Board): string {
  return `rgb(${board.accent.join(' ')})`
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={cn(BOX, 'min-w-0 overflow-hidden')}>
      <h2 className={HEAD}>{title}</h2>
      {children}
    </section>
  )
}

function BoardsBox({ counts }: { counts: Map<string, number> }) {
  const byslug = new Map(BOARDS.map((board) => [board.slug, board]))
  return (
    <Box title="boards">
      <dl className="divide-y divide-primaryStroke">
        {GROUPS.map((group) => (
          <div key={group.name} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-2 px-3 py-1 max-sm:grid-cols-1 max-sm:py-2">
            <dt className="flex min-h-9 items-center font-code text-xs text-textTertiary max-sm:min-h-6">{group.name}</dt>
            <dd className="flex min-w-0 flex-wrap gap-x-1">
              {group.slugs.map((slug) => {
                const board = byslug.get(slug)
                if (!board) return null
                return (
                  <Tooltip key={slug} content={`${counts.get(slug) ?? 0} threads`}>
                    <Link
                      to={`/board/${slug}`}
                      className={cn(
                        'flex min-h-11 items-center rounded-control border border-transparent px-2 font-code text-sm hover:border-primaryStroke hover:bg-backgroundTertiary sm:min-h-9',
                        FOCUS
                      )}
                      style={{ color: accent(board) }}
                    >
                      /{board.title}/
                    </Link>
                  </Tooltip>
                )
              })}
            </dd>
          </div>
        ))}
      </dl>
    </Box>
  )
}

function StatsBox({ stats }: { stats: { label: string; value: number }[] }) {
  return (
    <Box title="stats">
      <dl className="divide-y divide-primaryStroke">
        {stats.map((stat) => (
          <div key={stat.label} className="flex min-h-9 items-center justify-between gap-3 px-3 py-1 font-code text-xs">
            <dt className="text-textTertiary">{stat.label}</dt>
            <dd className="tabular-nums text-textPrimary">{stat.value.toLocaleString('en-US')}</dd>
          </div>
        ))}
      </dl>
    </Box>
  )
}

function GroupsBox() {
  const servers = useAtomValue(myServersAtom)
  useEffect(() => {
    void loadMyServers()
  }, [])
  return (
    <Box title="groups">
      {servers === undefined ? (
        <div className="h-36" />
      ) : servers.length === 0 ? (
        <p className="flex min-h-9 items-center px-3 font-code text-xs text-textTertiary">no groups yet</p>
      ) : (
        <ul className="divide-y divide-primaryStroke">
          {servers.map((server) => {
            const words = groupWords(server)
            return (
              <li key={server.name}>
                <Link
                  to={groupPath(server.name)}
                  className={cn(
                    'flex min-h-11 items-center justify-between gap-3 px-3 py-1 hover:bg-backgroundTertiary sm:min-h-9',
                    FOCUS
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <GroupMark name={server.name} color={server.color} icon={server.icon} className="h-6 w-6 rounded-avatar" />
                    <span className="truncate font-code text-xs text-textPrimary">{words.title}</span>
                  </span>
                  <span className="shrink-0 font-code text-xs tabular-nums text-textTertiary">{server.members}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Box>
  )
}

export function HomeSide() {
  useBoardVersion()
  const counts = new Map<string, number>()
  let threads = 0
  let posts = 0
  let images = 0
  let archived = 0
  for (const board of BOARDS) {
    const list = boardStore.threadsFor(board.slug)
    counts.set(board.slug, list.active.length)
    threads += list.active.length
    archived += list.archived.length
    for (const card of list.active) {
      posts += card.replies + 1
      images += card.images
    }
  }
  const stats = [
    { label: 'boards', value: BOARDS.length },
    { label: 'threads', value: threads },
    { label: 'posts', value: posts },
    { label: 'images', value: images },
    { label: 'archive', value: archived }
  ]
  return (
    <aside className="flex min-h-0 min-w-0 flex-col gap-4 md:overflow-y-auto">
      <BoardsBox counts={counts} />
      <StatsBox stats={stats} />
      <GroupsBox />
    </aside>
  )
}
