import { RiCloseLine, RiSearchLine } from '@remixicon/react'
import { type ChangeEvent, useEffect, useLayoutEffect, useRef } from 'react'

import { shouldIgnore } from '@/infra/save-shortcut'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export interface SearchChip {
  name: string
  color: string
  onDrop?: () => void
}

const GUARD = '\u200b'

function Chip({ id, chip, onDrop }: { id: string; chip: SearchChip; onDrop?: () => void }) {
  const box = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => el.parentElement?.style.setProperty('--chip', `${el.offsetWidth}px`)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return (
    <span ref={box} id={`${id}-chip`} data-search-words="" className="pointer-events-none absolute inset-y-0 left-8 flex max-w-[45%] items-center">
      <span className={cn('flex h-7 min-w-0 md:h-[22px] items-center rounded-control border border-secondaryStroke bg-backgroundTertiary pl-2 font-code text-xs font-semibold', !onDrop && 'pr-2')} style={{ color: chip.color }}>
        <span className="min-w-0 truncate">{chip.name}</span>
        {onDrop && (
          <Tooltip content="remove">
            <button
              id={`${id}-chip-drop`}
              type="button"
              aria-label={`remove ${chip.name}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onDrop}
              className="pointer-events-auto relative flex h-full w-6 shrink-0 items-center justify-center rounded-control text-textTertiary outline-none after:absolute max-md:after:-inset-y-[9px] after:-inset-y-1 after:-left-1 after:-right-1.5 after:content-[''] hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
            >
              <RiCloseLine aria-hidden size={14} />
            </button>
          </Tooltip>
        )}
      </span>
    </span>
  )
}

export function SearchBox({ id, label, value, onChange, onClose, chip, maxLength, className }: { id: string; label: string; value: string; onChange: (value: string) => void; onClose?: () => void; chip?: SearchChip; maxLength?: number; className?: string }) {
  const field = useRef<HTMLInputElement>(null)
  const drop = chip?.onDrop
  const guard = drop ? GUARD : ''
  const clear = onClose ? 'close search' : 'clear'
  const onType = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value
    const words = drop ? next.replaceAll(GUARD, '') : next
    const put = (e.nativeEvent as InputEvent).inputType?.startsWith('insert')
    if (drop && !next.startsWith(GUARD) && words === value && !put) drop()
    else onChange(words)
  }
  useEffect(() => {
    if (!guard) return
    const behindGuard = () => {
      const el = field.current
      if (el && el === document.activeElement && el.selectionStart === 0) el.setSelectionRange(1, Math.max(1, el.selectionEnd ?? 1), el.selectionDirection ?? undefined)
    }
    document.addEventListener('selectionchange', behindGuard)
    return () => document.removeEventListener('selectionchange', behindGuard)
  }, [guard])
  return (
    <div id={`${id}-box`} className={cn('relative min-w-0 flex-1', className)}>
      <RiSearchLine aria-hidden size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-textTertiary" />
      <input
        ref={field}
        id={id}
        type="search"
        value={guard + value}
        placeholder="search"
        aria-label={label}
        autoComplete="off"
        enterKeyHint="search"
        maxLength={maxLength && maxLength + guard.length}
        onChange={onType}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !value) return
          e.preventDefault()
          if (!shouldIgnore(e.nativeEvent)) onChange('')
        }}
        className={cn(
          'h-full w-full min-w-0 appearance-none md:block rounded-control border border-primaryStroke bg-backgroundSecondary pl-8 pr-8 text-sm text-textPrimary outline-none placeholder:text-textTertiary hover:border-secondaryStroke focus:border-primaryBlue max-md:pr-11 max-md:text-base [&::-webkit-search-cancel-button]:hidden',
          chip && 'pl-[calc(2.375rem+var(--chip,0px))]'
        )}
      />
      {chip && (
        <Chip
          key={chip.name}
          id={id}
          chip={chip}
          onDrop={
            drop &&
            (() => {
              drop()
              field.current?.focus()
            })
          }
        />
      )}
      {drop && !value && (
        <span aria-hidden data-search-words="" className="pointer-events-none absolute inset-y-0 left-[calc(2.375rem+var(--chip,0px))] flex items-center text-sm text-textTertiary max-md:text-base">
          search
        </span>
      )}
      {(value || onClose) && (
        <Tooltip content={clear}>
          <button
            id={`${id}-clear`}
            type="button"
            aria-label={clear}
            onClick={() => {
              if (onClose) onClose()
              else onChange('')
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
