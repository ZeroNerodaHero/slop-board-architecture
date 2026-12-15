import { RiCheckLine, RiExpandUpDownLine } from '@remixicon/react'
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/cn'

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  disabled?: boolean
}

const GAP = 4
const EDGE = 4
const TALLEST = 240
const BOX = 'inline-flex cursor-pointer select-none items-center gap-2 rounded-control border border-primaryStroke bg-background px-2 py-1.5 text-left text-sm text-textPrimary hover:border-secondaryStroke focus-visible:border-primaryBlue focus-visible:outline-none'
const LIST = 'fixed left-0 top-0 z-[60] w-max max-w-[calc(100vw-1rem)] overflow-y-auto overflow-x-hidden rounded-card border border-primaryStroke bg-backgroundSecondary p-1 soft:px-1 bubble:px-1'
const OPTION = 'flex cursor-pointer select-none items-center gap-2 rounded-control px-3 py-1.5'

function place(el: HTMLElement, anchor: HTMLElement) {
  const a = anchor.getBoundingClientRect()
  el.style.minWidth = `${a.width}px`
  el.style.maxHeight = `${TALLEST}px`
  const height = Math.min(el.scrollHeight, TALLEST)
  const under = window.innerHeight - EDGE - GAP - a.bottom
  const below = height <= under || under >= a.top - GAP - EDGE
  el.style.left = `${Math.max(EDGE, Math.min(a.left, window.innerWidth - el.offsetWidth - EDGE))}px`
  el.style.top = `${below ? a.bottom + GAP : Math.max(EDGE, a.top - GAP - height)}px`
}

export function Select<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  placeholder,
  disabled = false,
  className
}: {
  id: string
  label: string
  value: T
  options: readonly SelectOption<T>[]
  onChange: (value: T) => void
  placeholder?: string
  disabled?: boolean
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const chosen = options.findIndex((option) => option.value === value)
  const usable = options.flatMap((option, i) => (option.disabled ? [] : [i]))
  const shown = open && !disabled && usable.length > 0

  function show(at = usable.includes(chosen) ? chosen : (usable[0] ?? -1)) {
    const el = box.current
    if (!el || disabled || usable.length === 0) return
    setHost(el.closest<HTMLElement>('dialog[open]') ?? document.body)
    setActive(at)
    setOpen(true)
  }

  function pick(at: number) {
    const option = options[at]
    setOpen(false)
    if (option && !option.disabled && option.value !== value) onChange(option.value)
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    if (!shown) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        show()
      }
      return
    }
    const here = Math.max(0, usable.indexOf(active))
    const walk = (to: number) => setActive(usable[Math.max(0, Math.min(to, usable.length - 1))] ?? -1)
    if (e.key === 'ArrowDown') walk(here + 1)
    else if (e.key === 'ArrowUp') walk(here - 1)
    else if (e.key === 'Home') walk(0)
    else if (e.key === 'End') walk(usable.length - 1)
    else if (e.key === 'Enter' || e.key === ' ') pick(active)
    else if (e.key === 'Escape') {
      e.stopPropagation()
      setOpen(false)
    } else if (e.key === 'Tab') {
      pick(active)
      return
    } else return
    e.preventDefault()
  }

  useLayoutEffect(() => {
    if (shown && list.current && box.current) place(list.current, box.current)
  })

  useEffect(() => {
    if (!shown) return
    const onPress = (e: PointerEvent) => {
      const at = e.target as Node | null
      if (box.current?.contains(at) || list.current?.contains(at)) return
      setOpen(false)
    }
    const follow = () => {
      if (list.current && box.current) place(list.current, box.current)
    }
    window.addEventListener('pointerdown', onPress, true)
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    return () => {
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
    }
  }, [shown])

  return (
    <>
      <div
        ref={box}
        id={id}
        role="combobox"
        tabIndex={disabled ? undefined : 0}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={shown}
        aria-controls={shown ? `${id}-list` : undefined}
        aria-disabled={disabled || undefined}
        data-value={value}
        onClick={() => (shown ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        className={cn(BOX, shown && 'border-primaryBlue', disabled && 'cursor-default opacity-40', className)}
      >
        <span className={cn('min-w-0 flex-1 truncate', chosen < 0 && 'text-textTertiary')}>{options[chosen]?.label ?? placeholder ?? '\u00a0'}</span>
        <RiExpandUpDownLine aria-hidden size={16} className="shrink-0 text-textTertiary" />
      </div>
      {shown && host &&
        createPortal(
          <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} onMouseDown={(e) => e.preventDefault()} className={LIST}>
            {options.map((option, i) => (
              <li
                key={`${option.value}-${i}`}
                id={`${id}-option-${i}`}
                role="option"
                aria-selected={i === chosen}
                aria-disabled={option.disabled || undefined}
                data-value={option.value}
                onMouseEnter={() => {
                  if (!option.disabled) setActive(i)
                }}
                onClick={() => {
                  if (!option.disabled) pick(i)
                }}
                className={cn(OPTION, option.disabled && 'cursor-default opacity-40', i === active && !option.disabled && 'bg-backgroundTertiary', i === chosen ? 'text-primaryBlue' : 'text-textSecondary')}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {i === chosen && <RiCheckLine aria-hidden size={16} />}
              </li>
            ))}
          </ul>,
          host
        )}
    </>
  )
}
