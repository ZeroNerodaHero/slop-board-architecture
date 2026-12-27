import { RiCloseLine, RiFilter3Line } from '@remixicon/react'
import { useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { SMALL_SQUARE } from '@/app/board/catalog'
import { boardKeys, COMES_BACK } from '@/app/board/data'
import { BoardError, failureOf } from '@/app/board/failure'
import {
  type BoardFilters,
  FILTERS_WAIT_MS,
  getFilters,
  hideWord,
  NO_FILTERS,
  readLocalFilters,
  knownFilters,
  readSeenFilters,
  showWord,
  subscribeLocalFilters,
  wordOk,
  writeLocalFilters,
  writeSeenFilters
} from '@/contracts/board-filters'
import { meAtom, sameAccount, viewerIs } from '@/infra/atoms/auth-atoms'
import { quietAgain, useFirstLoad } from '@/infra/first-load'
import { useLastWho } from '@/infra/last-who'
import { dropOnSignChange, PRIVATE_READ } from '@/infra/private-read'
import { queryClient } from '@/infra/query-client'
import { Button, buttonClassName } from '@/shared-components/Button'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { INPUT } from '@/shared-components/input'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

dropOnSignChange({ queryKey: boardKeys.filters })

export function useFilters(asks = true) {
  const me = useAtomValue(meAtom)
  const signedIn = typeof me === 'string'
  const local = useSyncExternalStore(subscribeLocalFilters, readLocalFilters, () => NO_FILTERS)
  const queryKey = [...boardKeys.filters, me ?? '']
  const remote = useQuery({ queryKey, queryFn: () => getFilters(quietAgain(queryKey)), enabled: () => asks && signedIn && viewerIs(me), ...PRIVATE_READ, meta: COMES_BACK })
  const { failure } = useFirstLoad(queryKey, remote.refetch)
  const seen = useMemo(() => readSeenFilters(), [me])
  const [gaveUp, setGaveUp] = useState<{ me: string | null | undefined } | null>(null)
  useEffect(() => {
    if (me === null) writeSeenFilters({ me: null, words: [] })
    else if (me && remote.data) writeSeenFilters({ me, words: remote.data.words, hiddenBoards: remote.data.hiddenBoards })
  }, [me, remote.data])
  const known = knownFilters(me, local, { data: remote.data, isError: remote.isError || !!failure }, seen, gaveUp !== null && gaveUp.me === me)
  const waiting = known === null
  useEffect(() => {
    if (!waiting) return
    const timer = window.setTimeout(() => setGaveUp({ me }), FILTERS_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [me, waiting])
  const filters: BoardFilters = known ?? NO_FILTERS
  const change = async (word: string, on: boolean) => {
    if (!signedIn) {
      writeLocalFilters({ words: on ? [...filters.words, word] : filters.words.filter((item) => item !== word) })
      return
    }
    const same = sameAccount()
    try {
      await (on ? hideWord(word) : showWord(word))
    } catch (err) {
      if (same()) throw err
      return
    }
    await queryClient.invalidateQueries({ queryKey: boardKeys.filters })
  }
  const hiddenBoards = remote.data?.hiddenBoards ?? (signedIn && seen?.me === me ? seen.hiddenBoards : undefined)
  return { filters, hiddenBoards, ready: known !== null, change }
}

export function useEarlyFilters(): Pick<ReturnType<typeof useFilters>, 'filters' | 'hiddenBoards' | 'ready'> {
  const asked = useFilters()
  const who = useLastWho()
  const local = readLocalFilters()
  return useMemo(() => {
    const seen = who && readSeenFilters()
    if (!who || (who.name !== null && !seen?.hiddenBoards)) return asked
    const filters = knownFilters(who.name, local, { isError: false }, seen ?? null)
    return filters ? { filters, hiddenBoards: who.name === null ? undefined : seen?.hiddenBoards, ready: true } : asked
  }, [who, local, asked.filters, asked.hiddenBoards, asked.ready])
}

function HideWordsDialog({ onClose, onFailed }: { onClose: () => void; onFailed: (message: string) => void }) {
  const { filters, change } = useFilters()
  const [word, setWord] = useState('')
  const next = word.trim().toLowerCase()
  const ok = wordOk(next)
  const run = (target: string, on: boolean) =>
    change(target, on).catch((err: unknown) => {
      const words = failureOf(err)
      if (words) onFailed(words)
    })
  return (
    <ConfirmDialog id="board-hide-words" title="hide words" closable alone yes="done" onYes={onClose} onNo={onClose}>
      <form
        className="relative flex w-full items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ok) return
          setWord('')
          if (filters.words.includes(next)) return
          void run(next, true)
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
        <Button type="submit" size="sm" variant="outline" disabled={!ok}>
          hide
        </Button>
      </form>
      <div className="h-24 w-full overflow-y-auto">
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
                    onClick={() => void run(item, false)}
                    className="relative flex h-5 w-5 items-center justify-center rounded-control text-textTertiary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue max-md:after:absolute max-md:after:-inset-2.5 max-md:after:content-['']"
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

export function HideWordsButton({ id = 'board-hide-words' }: { id?: string }) {
  const [wordsOpen, setWordsOpen] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const count = useFilters().filters.words.length
  return (
    <>
      <Tooltip content="hide words">
        <button
          type="button"
          id={id}
          aria-label="hide words"
          onClick={() => setWordsOpen(true)}
          className={buttonClassName('secondary', cn(SMALL_SQUARE, count > 0 && 'border-primaryBlue text-primaryBlue'), 'sm')}
        >
          <RiFilter3Line aria-hidden size={14} />
        </button>
      </Tooltip>
      {wordsOpen && (
        <HideWordsDialog
          onClose={() => setWordsOpen(false)}
          onFailed={(message) => {
            setWordsOpen(false)
            setFailed(message)
          }}
        />
      )}
      {failed && <BoardError id={`${id}-failed`} words={failed} onClose={() => setFailed(null)} />}
    </>
  )
}
