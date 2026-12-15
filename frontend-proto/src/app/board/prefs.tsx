import { RiBookmarkFill, RiBookmarkLine, RiCloseLine, RiFilter3Line, RiMore2Fill } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { useState, useSyncExternalStore } from 'react'

import { allows, getFilters, putFilters, subscribeFilters, type BoardFilters } from '@/contracts/board-filters'
import { getWatch, putWatch, subscribeWatch, type WatchList } from '@/contracts/board-watch'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { Button, buttonClassName } from '@/shared-components/Button'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { INPUT } from '@/shared-components/input'
import { MenuButton, type MenuItem } from '@/shared-components/MenuButton'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const EMPTY_WATCH: WatchList = { threads: [] }
const EMPTY_FILTERS: BoardFilters = { hidden_boards: [], words: [] }

function authorOf(me: string | null | undefined): string | null {
  return typeof me === 'string' ? me : null
}

export function useWatchList() {
  const author = authorOf(useAtomValue(meAtom))
  const list = useSyncExternalStore(subscribeWatch, () => getWatch(author), () => EMPTY_WATCH)
  return { author, list }
}

export function useFilters() {
  const author = authorOf(useAtomValue(meAtom))
  const filters = useSyncExternalStore(subscribeFilters, () => getFilters(author), () => EMPTY_FILTERS)
  return { author, filters }
}

export function WatchButton({ board, slug }: { board: string; slug: string }) {
  const { author, list } = useWatchList()
  const on = list.threads.some((item) => item.board === board && item.slug === slug)
  return (
    <Button
      size="sm"
      className={cn('w-28 gap-1.5', on && 'border-primaryBlue text-primaryBlue')}
      aria-pressed={on}
      onClick={() => {
        const threads = on ? list.threads.filter((item) => item.board !== board || item.slug !== slug) : [...list.threads, { board, slug }]
        putWatch(author, { threads })
      }}
    >
      {on ? <RiBookmarkFill aria-hidden size={14} /> : <RiBookmarkLine aria-hidden size={14} />}
      {on ? 'watching' : 'watch'}
    </Button>
  )
}

function HideWordsDialog({ onClose }: { onClose: () => void }) {
  const { author, filters } = useFilters()
  const [word, setWord] = useState('')
  const next = word.trim().toLowerCase()
  return (
    <ConfirmDialog id="board-hide-words" title="hide words" closable alone yes="done" onYes={onClose} onNo={onClose}>
      <form
        className="relative flex w-full items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setWord('')
          if (!next || filters.words.includes(next)) return
          putFilters(author, { ...filters, words: [...filters.words, next] })
        }}
      >
        <label htmlFor="hide-word-input" className="sr-only">
          hide word
        </label>
        <input
          id="hide-word-input"
          value={word}
          placeholder="word"
          autoComplete="off"
          onChange={(e) => setWord(e.target.value)}
          className={cn(INPUT, 'h-9 min-w-0 flex-1 text-sm')}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!next}>
          hide
        </Button>
      </form>
      <div className="min-h-14 w-full">
        {filters.words.length === 0 ? (
          <p className="py-3 text-center text-xs text-textTertiary">no hidden words</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {filters.words.map((item) => (
              <li key={item} className="inline-flex items-center gap-1 rounded-control border border-primaryStroke bg-background py-1 pl-2.5 pr-1 text-xs text-textPrimary">
                <span>{item}</span>
                <Tooltip content="remove">
                  <button
                    type="button"
                    aria-label={`remove ${item}`}
                    onClick={() => putFilters(author, { ...filters, words: filters.words.filter((w) => w !== item) })}
                    className="flex h-5 w-5 items-center justify-center rounded-control text-textTertiary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
                  >
                    <RiCloseLine aria-hidden size={12} />
                  </button>
                </Tooltip>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ConfirmDialog>
  )
}

export function BoardMenu() {
  const { author, filters } = useFilters()
  const [wordsOpen, setWordsOpen] = useState(false)
  const count = filters.words.length
  const items: MenuItem[] = [
    {
      key: 'words',
      id: 'board-menu-words',
      label: 'hide words',
      icon: <RiFilter3Line aria-hidden size={16} className="text-textSecondary" />,
      trail: count > 0 ? <span className="text-xs font-semibold tabular-nums text-primaryBlue">{count}</span> : undefined,
      onPick: () => setWordsOpen(true)
    },
    ...(count > 0
      ? [
          {
            key: 'clear',
            id: 'board-menu-clear',
            label: 'clear hidden',
            divider: true,
            icon: <RiCloseLine aria-hidden size={16} className="text-textSecondary" />,
            onPick: () => putFilters(author, { ...filters, words: [] })
          }
        ]
      : [])
  ]
  return (
    <>
      <MenuButton
        id="board-menu"
        menuId="board-menu-list"
        label="more"
        items={items}
        className={buttonClassName('secondary', cn('relative h-9 w-9 p-0 max-md:h-11 max-md:w-11', count > 0 && 'border-primaryBlue text-primaryBlue'), 'sm')}
      >
        <RiMore2Fill aria-hidden size={18} />
        {count > 0 && (
          <span
            aria-hidden
            className="pointer-events-none absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-avatar bg-primaryBlue px-1 text-[10px] font-semibold leading-none tabular-nums text-background"
          >
            {count}
          </span>
        )}
      </MenuButton>
      {wordsOpen && <HideWordsDialog onClose={() => setWordsOpen(false)} />}
    </>
  )
}

export function kept(filters: BoardFilters, board: string, text: string): boolean {
  return allows(filters, board, text)
}
