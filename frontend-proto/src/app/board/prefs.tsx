import { useAtomValue } from 'jotai'
import { useState, useSyncExternalStore } from 'react'

import { allows, getFilters, putFilters, subscribeFilters, type BoardFilters } from '@/contracts/board-filters'
import { getWatch, putWatch, subscribeWatch, type WatchList } from '@/contracts/board-watch'
import { BOARDS } from '@/contracts/model'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { Button } from '@/shared-components/Button'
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
      className="w-24"
      aria-pressed={on}
      onClick={() => {
        const threads = on ? list.threads.filter((item) => item.board !== board || item.slug !== slug) : [...list.threads, { board, slug }]
        putWatch(author, { threads })
      }}
    >
      {on ? 'watching' : 'watch'}
    </Button>
  )
}

export function FiltersBar() {
  const { author, filters } = useFilters()
  const [word, setWord] = useState('')
  return (
    <div className="mb-4 flex max-w-3xl flex-col gap-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label="filters">
        {BOARDS.map((board) => {
          const hidden = filters.hidden_boards.includes(board.slug)
          return (
            <button
              key={board.slug}
              type="button"
              aria-pressed={!hidden}
              onClick={() => {
                const hidden_boards = hidden ? filters.hidden_boards.filter((slug) => slug !== board.slug) : [...filters.hidden_boards, board.slug]
                putFilters(author, { ...filters, hidden_boards })
              }}
              className={cn(
                'rounded-control border px-2 py-1 text-xs font-semibold outline-none focus-visible:border-primaryBlue',
                hidden ? 'border-primaryStroke text-textTertiary' : 'border-primaryBlue text-textPrimary'
              )}
            >
              /{board.title}/
            </button>
          )
        })}
      </div>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const next = word.trim().toLowerCase()
          setWord('')
          if (!next || filters.words.includes(next)) return
          putFilters(author, { ...filters, words: [...filters.words, next] })
        }}
      >
        <input
          value={word}
          placeholder="hide word"
          aria-label="hide word"
          onChange={(e) => setWord(e.target.value)}
          className="h-8 w-40 rounded-control border border-primaryStroke bg-background px-2 text-sm outline-none focus-visible:border-primaryBlue"
        />
        <Button type="submit" size="sm">
          hide
        </Button>
      </form>
      <div className="flex h-8 items-center gap-1 overflow-x-auto">
        {filters.words.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => putFilters(author, { ...filters, words: filters.words.filter((word) => word !== item) })}
            className="shrink-0 rounded-control border border-primaryStroke px-2 py-1 text-xs outline-none hover:border-primaryBlue focus-visible:border-primaryBlue"
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  )
}

export function kept(filters: BoardFilters, board: string, text: string): boolean {
  return allows(filters, board, text)
}
