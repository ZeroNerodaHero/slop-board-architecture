import { useMemo } from 'react'

import { useBoards, useEveryBoardThreads } from '@/app/board/data'
import { boardsCopy, threadsCopy } from '@/app/board/last-lists'
import type { Board, ThreadCard } from '@/contracts/model'
import { useLastCopy } from '@/infra/last-copy'

export interface HomeList {
  board: Board
  cards: ThreadCard[]
  known: boolean
}

const NO_CARDS: ThreadCard[] = []

export function useHomeBoards() {
  const last = useLastCopy(boardsCopy)
  const boards = useBoards()
  const data = boards.data ?? last
  return { data, asked: boards.data, failure: data ? null : boards.failure, retry: boards.retry }
}

export function useHomeLists() {
  const last = useLastCopy(threadsCopy)
  const { data, asked, failure: boardsFailure, retry: retryBoards } = useHomeBoards()
  const listed = data?.boards
  const threads = useEveryBoardThreads(asked?.boards)
  const lists = useMemo<HomeList[]>(() => {
    const answers = new Map(threads.lists.map((one) => [one.board.slug, one]))
    return (listed ?? []).map((board) => {
      const own = answers.get(board.slug)
      if (own?.known) return { board, cards: own.cards, known: true }
      const kept = last?.[board.slug]
      return { board, cards: kept ?? NO_CARDS, known: kept !== undefined }
    })
  }, [listed, threads.lists, last])
  const kept = lists.some((list) => list.cards.length > 0)
  return {
    boards: listed,
    lists,
    boardsFailure,
    retryBoards,
    settled: (!!asked && threads.settled) || (!!listed && kept && lists.every((list) => list.known)),
    answered: !!asked && !threads.asking && threads.lists.every((list) => list.known),
    asking: threads.asking,
    failure: threads.lists.some((list) => list.failed && !list.known && !last?.[list.board.slug]) ? threads.failure : null,
    retry: threads.retry
  }
}
