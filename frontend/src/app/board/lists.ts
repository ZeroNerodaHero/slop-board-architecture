import { getBoardThreads, type GetBoardThreadsResponse } from '@/contracts/get-board-threads'
import { getThreads, type GetThreadsResponse } from '@/contracts/get-threads'
import type { ThreadCard } from '@/contracts/model'

type FirstPage = Pick<GetThreadsResponse, 'threads' | 'next'>

let shared: Promise<GetBoardThreadsResponse | null> | null = null

export async function everyThread(board: string, first?: FirstPage): Promise<ThreadCard[]> {
  const cards = new Map<string, ThreadCard>()
  let page: FirstPage = first ?? (await getThreads(board, null))
  for (;;) {
    for (const card of page.threads) if (!cards.has(card.slug)) cards.set(card.slug, card)
    if (!page.next) break
    page = await getThreads(board, page.next)
  }
  return [...cards.values()]
}

function firstPages(): Promise<GetBoardThreadsResponse | null> {
  if (!shared) {
    shared = getBoardThreads()
      .then((answer) => (Array.isArray(answer?.boards) ? answer : null))
      .catch(() => null)
      .finally(() => {
        shared = null
      })
  }
  return shared
}

export async function sharedThreads(board: string): Promise<ThreadCard[]> {
  const pages = await firstPages()
  const entry = pages?.boards.find((item) => item.slug === board)
  return entry && Array.isArray(entry.threads) ? everyThread(board, entry) : everyThread(board)
}
