import { fillCount, useBoneRoom } from '@/app/board/bone-fill'
import {
  CATALOG_GRID,
  lastAt,
  LIST,
  LIST_FOOT,
  LIST_LAST,
  LIST_LEAD,
  LIST_REPLY,
  LIST_ROW,
  LIST_SIZES,
  LIST_TEXT,
  LIST_THUMB,
  PHONE_POST_HEAD,
  PHONE_POST_SIZES,
  PHONE_POST_WORDS,
  PHONE_SUBJECT,
  phonePost,
  POST,
  POST_SIZES,
  POST_TEXT,
  postPad,
  TILE,
  tileCols,
  wordsAt
} from '@/app/board/shapes'
import { SidebarBones } from '@/app/board/side-bones'
import { TileBone, WordBones } from '@/app/board/tile-bone'
import { useViewPrefs } from '@/app/board/view-prefs'
import { Bone, PULSE, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'

export const STAGE = 'flex h-full min-h-0 items-stretch gap-6 overflow-clip max-md:block max-md:h-[calc(var(--vvh,100dvh)-var(--banner-h,0px)-var(--title-row,3.5rem)-1rem)]'

export const PHONE_STAGE = 'relative h-[calc(var(--vvh,100dvh)-var(--banner-h,0px)-var(--title-row,3.5rem))] overflow-hidden'

export function TitleBone() {
  return (
    <span className="inline-flex h-8 items-center">
      <Bone className="h-5 w-36 max-md:w-28" />
    </span>
  )
}

const PANE = 'h-full overflow-hidden'
const BAR = 'pointer-events-none overflow-y-scroll [&::-webkit-scrollbar-thumb]:bg-transparent'

function TileBones({ threads }: { threads: number | null }) {
  const { ref, room, wide, rem } = useBoneRoom<HTMLDivElement>()
  const { count, over } = fillCount(room / Math.min(1, rem), { ...TILE, cols: tileCols(wide) }, threads)
  return (
    <div ref={ref} data-bone-room className={cn(PANE, over && BAR)}>
      <div className="p-1">
        <ul id="board-skeleton-grid" className={cn(CATALOG_GRID, PULSE)}>
          {Array.from({ length: count }, (_, i) => (
            <li key={i} className="min-w-0">
              <TileBone />
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function ReplyBone() {
  return (
    <div className={LIST_REPLY}>
      <div className={cn('min-w-0 flex-1', PULSE)}>
        <span className="flex h-4 items-center">
          <Bone still className="h-3 w-32" />
        </span>
        <span className="mt-px flex h-[17px] items-center">
          <Bone still className="h-3 w-1/3" />
        </span>
      </div>
    </div>
  )
}

function RowBones({ threads }: { threads: number | null }) {
  const { ref, room, rem } = useBoneRoom<HTMLDivElement>()
  const { count, over } = fillCount(room / Math.min(1, rem), LIST_SIZES, threads)
  return (
    <div ref={ref} data-bone-room className={cn(PANE, over && BAR)}>
      <ul id="board-skeleton-grid" className={LIST}>
        {Array.from({ length: count }, (_, i) => (
          <li key={i}>
            <div className={cn(LIST_ROW, 'border-l-secondaryStroke')}>
              <div className={cn(LIST_LEAD, PULSE)}>
                <Bone still className={cn('shrink-0 rounded-card', LIST_THUMB)} />
                <div className="min-w-0 flex-1">
                  <span className="flex h-[18px] items-center">
                    <Bone still className="h-3.5 w-1/3" />
                  </span>
                  <WordBones lines={['w-2/5', 'w-1/4']} className={LIST_TEXT} />
                  <span className={LIST_FOOT}>
                    <Bone still className="my-0.5 h-3 w-20" />
                    <Bone still className="ml-auto h-3 w-32" />
                  </span>
                </div>
              </div>
              {lastAt(i) > 0 && (
                <div className={LIST_LAST}>
                  {Array.from({ length: lastAt(i) }, (_, at) => (
                    <ReplyBone key={at} />
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function PhoneThreadBones() {
  const { ref, room, rem } = useBoneRoom<HTMLDivElement>()
  const { count } = fillCount(room / Math.min(1, rem), PHONE_POST_SIZES)
  return (
    <Skeleton id="thread-skeleton" className="flex h-full min-h-0 flex-col overflow-hidden">
      <div data-bone-room className="min-h-0 flex-1 overflow-hidden px-2">
        <WordBones lines={['w-3/4']} className={cn(PHONE_SUBJECT, PULSE)} />
        <div ref={ref}>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className={cn(PHONE_POST_WORDS, phonePost(i === 0))}>
              <div className={PULSE}>
                <span className={PHONE_POST_HEAD}>
                  <Bone still className="h-3 w-24" />
                  <Bone still className="ml-auto h-3 w-10" />
                </span>
                <WordBones lines={wordsAt(i)} />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="shrink-0 border-t border-primaryStroke bg-backgroundSecondary p-2">
        <Bone className="h-10 w-full" />
      </div>
    </Skeleton>
  )
}

export function ThreadBones() {
  const { ref, room, rem } = useBoneRoom<HTMLDivElement>()
  const { count } = fillCount(room / Math.min(1, rem), POST_SIZES)
  return (
    <Skeleton id="thread-skeleton" className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div ref={ref} data-bone-room className={cn('min-h-0 flex-1 px-1', BAR)}>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className={cn(POST, postPad(i === 0))}>
            <div className={PULSE}>
              <span className="flex h-[21px] items-center gap-1.5 pr-[6.5rem]">
                <Bone still className="h-5 w-5" />
                <Bone still className="h-3.5 w-20" />
                <Bone still className="ml-auto h-3 w-[70px]" />
              </span>
              <WordBones lines={wordsAt(i)} className={cn(POST_TEXT, 'block')} />
            </div>
          </div>
        ))}
      </div>
      <div className="shrink-0 border-t border-primaryStroke px-2 pb-2 pt-1.5 bubble:border-transparent">
        <Bone className="h-[42px] w-full bubble:rounded-bubble" />
      </div>
    </Skeleton>
  )
}

export function BoardBones({ open, archive, threads }: { open: boolean; archive: boolean; threads: number | null }) {
  const { view } = useViewPrefs()
  if (!open) {
    return (
      <Skeleton className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {!archive && view === 'list' ? <RowBones threads={threads} /> : <TileBones threads={threads} />}
      </Skeleton>
    )
  }
  return (
    <>
      <div className="relative flex h-full min-h-0 min-w-0 shrink-0 flex-col max-lg:hidden">
        <SidebarBones />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col max-md:h-full">
        <ThreadBones />
      </div>
    </>
  )
}
