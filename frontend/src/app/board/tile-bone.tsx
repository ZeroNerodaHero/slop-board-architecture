import { Bone } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'

export function TileBone() {
  return (
    <>
      <Bone still className="mb-1 h-[150px] w-full rounded-none" />
      <Bone still className="h-4 w-20" />
      <Bone still className="mt-0.5 h-[19px] w-3/4" />
      <Bone still className="mt-0.5 h-[29px] w-full" />
    </>
  )
}

export function WordBones({ lines, className }: { lines: readonly string[]; className?: string }) {
  return (
    <span aria-hidden className={cn('block', className)}>
      {lines.map((wide) => (
        <span key={wide} className="relative block">
          {'\u00a0'}
          <Bone still className={cn('absolute inset-y-[15%] left-0', wide)} />
        </span>
      ))}
    </span>
  )
}
