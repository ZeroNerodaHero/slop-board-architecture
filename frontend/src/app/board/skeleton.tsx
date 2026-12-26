import type { ReactNode } from 'react'

import { SideBones, storedListWidth } from '@/app/board/ThreadSidebar'
import { DeskArea } from '@/app/search/desk-search'
import type { Board } from '@/contracts/model'
import { PageFrame } from '@/shared-components/PageFrame'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'

export const STAGE = 'flex h-full min-h-0 items-stretch gap-6 overflow-clip max-md:block max-md:h-[calc(var(--vvh,100dvh)-var(--banner-h,0px)-var(--title-row,3.5rem)-1rem)]'

export const PHONE_STAGE = 'relative h-[calc(var(--vvh,100dvh)-var(--banner-h,0px)-var(--title-row,3.5rem))] overflow-hidden'

const TILES = 12
const ROWS = 8
const POSTS = 6

function listView(): boolean {
  try {
    return localStorage.getItem('boards:view') === 'list'
  } catch {
    return false
  }
}

function TitleBone() {
  return (
    <span className="inline-flex h-8 items-center">
      <Bone className="h-5 w-36 max-md:w-28" />
    </span>
  )
}

function ToolbarBones() {
  return (
    <div id="board-skeleton-toolbar" className="flex items-center justify-end gap-2 bg-background pb-2">
      <Bone className="h-[34px] w-[34px] shrink-0 rounded-control" />
      <Bone className="h-[34px] w-[34px] shrink-0 rounded-control" />
    </div>
  )
}

function TileBones() {
  return (
    <div className="p-1">
      <ul id="board-skeleton-grid" className="grid grid-cols-2 gap-x-1 gap-y-3 min-[420px]:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: TILES }, (_, i) => (
          <li key={i} className="min-w-0">
            <Bone className="h-[150px] w-full rounded-none" />
            <Bone className="mt-1 h-4 w-20" />
            <Bone className="mt-0.5 h-[19px] w-3/4" />
            <Bone className="mt-0.5 h-[29px] w-full" />
          </li>
        ))}
      </ul>
    </div>
  )
}

function RowBones() {
  return (
    <ul id="board-skeleton-grid">
      {Array.from({ length: ROWS }, (_, i) => (
        <li key={i} className="border-b border-primaryStroke last:border-b-0">
          <div className="border border-transparent px-2 py-3">
            <Bone className="h-5 w-1/2" />
            <Bone className="mt-1 h-6 w-full" />
            <Bone className="ml-auto mt-1 h-4 w-16" />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function PhoneThreadBones() {
  return (
    <Skeleton id="thread-skeleton" className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden p-2">
        <Bone className="my-0.5 h-[22px] w-3/4" />
        <Bone className="mt-2 h-4 w-32" />
        <Bone className="mb-3 mt-2 h-16 w-full rounded-card" />
        {Array.from({ length: POSTS }, (_, i) => (
          <Bone key={i} className="h-[60px] w-full shrink-0 rounded-card" />
        ))}
      </div>
      <div className="shrink-0 border-t border-primaryStroke bg-backgroundSecondary p-2">
        <Bone className="h-10 w-full" />
      </div>
    </Skeleton>
  )
}

export function ThreadBones() {
  return (
    <Skeleton id="thread-skeleton" className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden px-1 pt-2">
        {Array.from({ length: POSTS }, (_, i) => (
          <div key={i}>
            <Bone className="h-4 w-32" />
            <Bone className="mt-2 h-4 w-3/4" />
            <Bone className="mt-1.5 h-4 w-1/2" />
          </div>
        ))}
      </div>
      <div className="shrink-0 border-t border-primaryStroke px-2 py-1.5 bubble:border-transparent max-md:pb-2">
        <Bone className="h-11 w-full max-md:h-10" />
      </div>
    </Skeleton>
  )
}

export function BoardSkeleton({
  title,
  titleId,
  open,
  archive,
  mobile,
  board,
  search
}: {
  title?: ReactNode
  titleId: string
  open: boolean
  archive: boolean
  mobile: boolean
  board: Board | null
  search: ReactNode
}) {
  return (
    <PageFrame wide shell fit boardHead titleId={titleId} title={title ?? <TitleBone />} search={search}>
      <div className={cn(STAGE, 'relative')}>
        {open ? (
          <>
            {!mobile && (
              <div className="relative flex h-full min-h-0 min-w-0 shrink-0 flex-col max-lg:hidden">
                <Skeleton
                  id="board-skeleton-sidebar"
                  style={{ width: storedListWidth() }}
                  className="h-full min-h-0 overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary px-1 pt-1"
                >
                  <Bone className="mx-1 mb-3 h-4 w-16" />
                  <SideBones />
                </Skeleton>
              </div>
            )}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col max-md:h-full">
              <ThreadBones />
            </div>
          </>
        ) : (
          <Skeleton className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <ToolbarBones />
            {!archive && listView() ? <RowBones /> : <TileBones />}
          </Skeleton>
        )}
        {board && !mobile && <DeskArea over page={board} />}
      </div>
    </PageFrame>
  )
}
