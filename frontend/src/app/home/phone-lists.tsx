import { useMemo } from 'react'
import { Link } from 'react-router-dom'

import { boardColor, useBoards } from '@/app/board/data'
import { LEDGER, Sum } from '@/app/home/phone-bulletin'
import { UNFILED } from '@/app/home/treemap'
import type { Board } from '@/contracts/model'
import { Button } from '@/shared-components/Button'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { compactCount, counted } from '@/utils/count'

const ROW_FOCUS = 'rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'

function filed(boards: readonly Board[]): [string, Board[]][] {
  const groups = new Map<string, Board[]>()
  for (const board of boards) {
    const name = board.category?.trim() || UNFILED
    groups.set(name, [...(groups.get(name) ?? []), board])
  }
  return [...groups]
}

export function Failed({ id, words, retry }: { id: string; words: string; retry: () => void }) {
  return (
    <div id={id} aria-live="polite" className="flex h-72 flex-col items-center justify-center gap-3 text-center">
      <p className="text-textSecondary">{words}</p>
      <Button size="sm" onClick={retry}>
        try again
      </Button>
    </div>
  )
}

function RowBones({ id, className }: { id: string; className: string }) {
  return (
    <Skeleton id={id} className="flex flex-col gap-2 pt-2">
      {Array.from({ length: 10 }, (_, at) => (
        <Bone key={at} className={cn('w-full rounded-card', className)} />
      ))}
    </Skeleton>
  )
}

export function PhoneBoards() {
  const { data, failure, retry } = useBoards()
  const groups = useMemo(() => filed(data?.boards ?? []), [data])
  if (!data) return failure ? <Failed id="home-boards-failed" words="boards did not load" retry={() => void retry()} /> : <RowBones id="home-boards-loading" className="h-11" />
  return (
    <>
      {groups.map(([name, boards]) => (
        <section key={name} aria-label={name}>
          <h2 className="flex h-7 items-end border-b border-secondaryStroke px-0.5 pb-[5px] font-code text-[10px] leading-[13px] tracking-[0.06em] text-textTertiary">{name}</h2>
          <ul>
            {boards.map((board) => (
              <li key={board.slug} className="border-b border-primaryStroke">
                <Link
                  to={`/board/${board.slug}`}
                  aria-label={`/${board.slug}/ ${counted(board.threads, 'thread', 'threads')}`}
                  className={cn('flex h-[51px] items-center gap-2.5 px-0.5', ROW_FOCUS)}
                >
                  <span className="min-w-[70px] shrink-0 font-code text-[13px] font-semibold" style={{ color: boardColor(board.hue) }}>
                    /{board.slug}/
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-textSecondary">{board.title}</span>
                  <span className="shrink-0 font-code text-xs text-textTertiary">
                    <b className="font-semibold text-textPrimary">{compactCount(board.threads)}</b> thr
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className={LEDGER}>
        <Sum value={data.totals.posts} word="posts" />
        <Sum value={data.totals.threads} word="threads" />
        <Sum value={data.totals.images} word="images" />
        <Sum value={data.boards.length} word="boards" />
        <Sum value={data.totals.archived} word="archived" />
      </div>
    </>
  )
}
