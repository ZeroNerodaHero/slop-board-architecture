import { getBoardThreads, type GetBoardThreadsResponse } from '@/contracts/get-board-threads'
import { getThreads, type GetThreadsResponse } from '@/contracts/get-threads'
import type { ThreadCard } from '@/contracts/model'

type FirstPage = Pick<GetThreadsResponse, 'threads' | 'next'>

interface Ask {
  board: string
  answer: (page: FirstPage | null) => void
}

interface Early {
  pages: Promise<GetBoardThreadsResponse | null>
  goodUntil: number
}

const EARLY_FRESH_MS = 5000

let early: Early | null = null
let asks: Ask[] = []
const tried = new Set<string>()

export async function everyThread(board: string, first?: FirstPage, seen = 0): Promise<ThreadCard[]> {
  const cards = new Map<string, ThreadCard>()
  let page: FirstPage = first ?? (await getThreads(board, null, seen))
  for (;;) {
    for (const card of page.threads) if (!cards.has(card.slug)) cards.set(card.slug, card)
    if (!page.next) break
    page = await getThreads(board, page.next, seen)
  }
  return [...cards.values()]
}

export function freshRound() {
  tried.clear()
}

function firstPages(): Promise<GetBoardThreadsResponse | null> {
  return getBoardThreads()
    .then((answer) => (Array.isArray(answer?.boards) ? answer : null))
    .catch(() => null)
}

export function askEarly() {
  const asked: Early = { pages: firstPages(), goodUntil: Infinity }
  early = asked
  void asked.pages.then((pages) => {
    asked.goodUntil = pages ? Date.now() + EARLY_FRESH_MS : 0
  })
}

export function dropEarly() {
  early = null
}

function takeEarly(): Early['pages'] | null {
  const held = early
  early = null
  return held && Date.now() < held.goodUntil ? held.pages : null
}

function flush() {
  const batch = asks
  asks = []
  const held = takeEarly()
  if (!held && batch.length < 2) {
    for (const ask of batch) ask.answer(null)
    return
  }
  for (const ask of batch) tried.add(ask.board)
  void (held ?? firstPages()).then((pages) => {
    for (const ask of batch) {
      const entry = pages?.boards.find((item) => item.slug === ask.board)
      ask.answer(entry && Array.isArray(entry.threads) ? entry : null)
    }
  })
}

function firstPage(board: string): Promise<FirstPage | null> {
  return new Promise((answer) => {
    if (asks.length === 0) setTimeout(flush, 0)
    asks.push({ board, answer })
  })
}

export async function sharedThreads(board: string, filled: (board: string) => boolean): Promise<ThreadCard[]> {
  if (filled(board) || tried.has(board)) return everyThread(board)
  const page = await firstPage(board)
  const cards = page && !filled(board) ? await everyThread(board, page) : await everyThread(board)
  tried.delete(board)
  return cards
}
