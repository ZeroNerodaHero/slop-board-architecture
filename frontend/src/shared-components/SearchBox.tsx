import { RiCloseLine, RiSearchLine } from '@remixicon/react'
import { useRef } from 'react'

import { shouldIgnore } from '@/infra/save-shortcut'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export function SearchBox({ id, label, value, onChange, maxLength, className }: { id: string; label: string; value: string; onChange: (value: string) => void; maxLength?: number; className?: string }) {
  const field = useRef<HTMLInputElement>(null)
  return (
    <div id={`${id}-box`} className={cn('relative min-w-0 flex-1', className)}>
      <RiSearchLine aria-hidden size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-textTertiary" />
      <input
        ref={field}
        id={id}
        type="search"
        value={value}
        placeholder="search"
        aria-label={label}
        autoComplete="off"
        enterKeyHint="search"
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !value) return
          e.preventDefault()
          if (!shouldIgnore(e.nativeEvent)) onChange('')
        }}
        className="h-full w-full min-w-0 appearance-none rounded-control border border-primaryStroke bg-backgroundSecondary pl-8 pr-8 text-sm text-textPrimary outline-none placeholder:text-textTertiary hover:border-secondaryStroke focus:border-primaryBlue max-md:pr-11 max-md:text-base [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <Tooltip content="clear">
          <button
            id={`${id}-clear`}
            type="button"
            aria-label="clear"
            onClick={() => {
              onChange('')
              field.current?.focus()
            }}
            className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-control border border-transparent text-textTertiary outline-none hover:text-textPrimary focus-visible:border-primaryBlue max-md:w-11"
          >
            <RiCloseLine aria-hidden size={14} />
          </button>
        </Tooltip>
      )}
    </div>
  )
}
