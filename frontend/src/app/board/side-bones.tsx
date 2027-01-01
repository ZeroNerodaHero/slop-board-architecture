import { useSearchParams } from 'react-router-dom'

import { fillCount, useBoneRoom } from '@/app/board/bone-fill'
import { bandAt, layoutOf, type ListVariant, manualVariant, SIDE_BAR, SIDE_BODY, SIDE_FRAME, SIDE_LINK, SIDE_PICTURE, SIDE_TITLE, type SideLayout, sideList, sideRow, sideSizes, sideTitle, storedListWidth } from '@/app/board/side-shape'
import { Bone, PULSE, Skeleton } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'

function Title({ variant, i }: { variant: ListVariant; i: number }) {
  return (
    <span className="block min-w-0 flex-1">
      {sideTitle(variant, i).map((wide) => (
        <span key={wide} className={cn('flex items-center', variant === 'd' ? 'h-5' : 'h-4')}>
          <Bone still className={cn('h-3', wide)} />
        </span>
      ))}
    </span>
  )
}

function Item({ variant, i }: { variant: ListVariant; i: number }) {
  const title = <Title variant={variant} i={i} />
  const count = (
    <span className="flex h-4 shrink-0 items-center self-start">
      <Bone still className="h-3 w-4" />
    </span>
  )
  if (variant === 'e' || variant === 'f') {
    return (
      <>
        <Bone still className={cn(SIDE_PICTURE[variant], variant === 'e' && 'rounded-none')} />
        <span className={SIDE_TITLE[variant]}>{title}</span>
      </>
    )
  }
  if (variant === 'b') {
    return (
      <>
        <Bone still className={SIDE_PICTURE.b} />
        {title}
      </>
    )
  }
  if (variant === 'c') {
    return (
      <>
        {title}
        <span className="flex h-4 items-center">
          <Bone still className="h-3 w-12" />
        </span>
      </>
    )
  }
  return (
    <>
      {variant === 'd' && <Bone still className="h-3 w-8 shrink-0 self-center" />}
      {title}
      {variant === 'a' && count}
    </>
  )
}

export function SideBones({ layout, width, threads }: { layout: SideLayout; width: number; threads: number | null }) {
  const { ref, room, rem } = useBoneRoom<HTMLDivElement>()
  const { count } = fillCount(room, sideSizes(layout, width, rem), threads)
  return (
    <div ref={ref} className="flex flex-col gap-2">
      <ul aria-hidden data-side-bones={layout.variant} className={cn(sideList(layout), PULSE)}>
        {Array.from({ length: count }, (_, i) => (
          <li key={i} className={sideRow(layout.variant)}>
            <span className={cn(SIDE_LINK[layout.variant], 'border-transparent')}>
              <Item variant={layout.variant} i={i} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function SidebarBones() {
  const width = storedListWidth()
  const [params] = useSearchParams()
  const layout = layoutOf(manualVariant(params.get('list')), bandAt(width))
  return (
    <Skeleton id="board-skeleton-sidebar" style={{ width }} className={cn('h-full min-h-0 overflow-hidden', SIDE_FRAME)}>
      <div data-bone-room className="h-full overflow-hidden">
        <div data-list-start>
          <div className={SIDE_BAR}>
            <span className="min-w-0 flex-1">
              <Bone className="h-3 w-10" />
            </span>
            <Bone className="h-7 w-7" />
            <Bone className="h-7 w-7" />
          </div>
          <div className={SIDE_BODY}>
            <SideBones layout={layout} width={width} threads={null} />
          </div>
        </div>
      </div>
    </Skeleton>
  )
}
