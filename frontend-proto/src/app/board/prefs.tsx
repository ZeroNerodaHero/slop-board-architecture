import { RiBookmarkFill, RiBookmarkLine, RiCloseLine, RiEyeOffLine, RiMoreFill } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { useState, useSyncExternalStore } from 'react'

import { allows, getFilters, putFilters, subscribeFilters, type BoardFilters } from '@/contracts/board-filters'
import { getWatch, putWatch, subscribeWatch, type WatchList } from '@/contracts/board-watch'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { Button, buttonClassName } from '@/shared-components/Button'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { INPUT } from '@/shared-components/input'
import { MenuButton } from '@/shared-components/MenuButton'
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
      id="thread-watch"
      size="sm"
      variant={on ? 'outline' : 'secondary'}
      className="gap-1.5"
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

function HiddenWordsDialog({ onClose }: { onClose: () => void }) {
  const { author, filters } = useFilters()
  const [word, setWord] = useState('')
  const trimmed = word.trim().toLowerCase()
  const add = () => {
    if (!trimmed || filters.words.includes(trimmed)) {
      setWord('')
      return
    }
    putFilters(author, { ...filters, words: [...filters.words, trimmed] })
    setWord('')
  }
  return (
    <ConfirmDialog id="board-hidden-words" title="hidden words" closable alone yes="done" onYes={onClose} onNo={onClose}>
      <form
        className="relative flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <label htmlFor="board-hide-word" className="sr-only">
          hide word
        </label>
        <input
          id="board-hide-word"
          value={word}
          placeholder="word"
          autoComplete="off"
          onChange={(e) => setWord(e.target.value)}
          className={cn(INPUT, 'h-9 min-w-0 flex-1 text-sm')}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!trimmed}>
          hide
        </Button>
      </form>
      {filters.words.length === 0 ? (
        <p className="text-sm text-textTertiary">no hidden words</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {filters.words.map((item) => (
            <li key={item}>
              <button
                type="button"
                aria-label={`unhide ${item}`}
                onClick={() => putFilters(author, { ...filters, words: filters.words.filter((w) => w !== item) })}
                className="inline-flex items-center gap-1 rounded-control border border-primaryStroke bg-background px-2.5 py-1 text-xs font-medium text-textPrimary transition-colors duration-100 hover:border-decrease hover:text-decrease focus-visible:border-primaryBlue focus-visible:outline-none max-md:min-h-9"
              >
                <span>{item}</span>
                <RiCloseLine aria-hidden size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </ConfirmDialog>
  )
}

export function BoardMenu() {
  const { filters } = useFilters()
  const [openWords, setOpenWords] = useState(false)
  const count = filters.words.length
  return (
    <>
      <MenuButton
        id="board-more"
        menuId="board-more-menu"
        label="board menu"
        className={buttonClassName('secondary', cn('relative h-9 w-9 p-0 max-md:h-11 max-md:w-11', count > 0 && 'text-primaryBlue'), 'sm')}
        items={[
          {
            key: 'words',
            id: 'board-more-words',
            label: 'hidden words',
            icon: <RiEyeOffLine aria-hidden size={16} className="text-textSecondary" />,
            trail: count > 0 ? <span className="font-code text-xs tabular-nums text-primaryBlue">{count}</span> : undefined,
            onPick: () => setOpenWords(true)
          }
        ]}
      >
        <RiMoreFill aria-hidden size={18} />
        {count > 0 && <span aria-hidden className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-avatar bg-primaryBlue" />}
      </MenuButton>
      {openWords && <HiddenWordsDialog onClose={() => setOpenWords(false)} />}
    </>
  )
}

export function kept(filters: BoardFilters, board: string, text: string): boolean {
  return allows(filters, board, text)
}
