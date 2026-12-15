import { RiShieldCheckFill, RiSkull2Fill } from '@remixicon/react'

import { cn } from '@/lib/cn'
import { Tooltip } from '@/components/Tooltip'

export function hueOf(name: string): number {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h + name.charCodeAt(i) * (i + 3)) % 360
  return h
}

export function Face({ name, version, className }: { name: string; version?: number | null; className?: string }) {
  if (version != null) {
    return <img src={`/api/streamers/${encodeURIComponent(name)}/avatar?v=${version}`} alt="" className={cn('rounded-avatar border border-primaryStroke object-cover', className)} />
  }
  return (
    <span aria-hidden className={cn('inline-flex items-center justify-center rounded-avatar border border-primaryStroke text-sm font-semibold uppercase text-white', className)} style={{ backgroundColor: `hsl(${hueOf(name)} 45% 36%)` }}>
      {name.slice(0, 1)}
    </span>
  )
}

export function GroupIcon({ name, color, icon, className }: { name: string; color: string; icon?: number | null; className?: string }) {
  if (icon != null) {
    return <img src={`/api/groups/${encodeURIComponent(name)}/icon?v=${icon}`} alt="" className={cn('rounded-avatar object-cover', className)} />
  }
  return (
    <span aria-hidden className={cn('inline-flex items-center justify-center rounded-avatar text-xs font-semibold uppercase', className)} style={{ backgroundColor: color, color: '#0f1115' }}>
      {name.slice(0, 1)}
    </span>
  )
}

export function Verified({ erased = false }: { erased?: boolean }) {
  if (erased) {
    return (
      <Tooltip content="identity erased">
        <span role="img" aria-label="identity erased" className="inline-flex text-decrease">
          <RiSkull2Fill aria-hidden size={16} />
        </span>
      </Tooltip>
    )
  }
  return (
    <Tooltip content="has an account">
      <span role="img" aria-label="has an account" className="inline-flex text-increase">
        <RiShieldCheckFill aria-hidden size={16} />
      </span>
    </Tooltip>
  )
}

export function SourceChip({ mocked }: { mocked: boolean }) {
  return (
    <span className={cn('inline-flex h-5 w-12 shrink-0 items-center justify-center rounded-control text-[10px] font-semibold', mocked ? 'border border-caution text-caution' : 'invisible')} aria-hidden={mocked ? undefined : true}>
      mock
    </span>
  )
}

export const fieldClass = 'w-full rounded-control border border-primaryStroke bg-background px-3 py-2 text-sm text-textPrimary outline-none placeholder:text-textTertiary focus-visible:border-primaryBlue aria-invalid:animate-shake aria-invalid:border-decrease'
