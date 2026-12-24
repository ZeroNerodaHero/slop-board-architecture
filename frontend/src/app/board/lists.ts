import { newestCard } from '@/app/board/patch'
import { getBoardThreads, type GetBoardThreadsResponse } from '@/contracts/get-board-threads'
import { getThreads, type GetThreadsResponse } from '@/contracts/get-threads'
import type { ThreadCard } from '@/contracts/model'
import type { RequestOptions } from '@/infra/api'
import { worthAsking } from '@/infra/first-load'

type FirstPage = Pick<GetThreadsResponse, 'threads' | 'next'>

interface Ask {
  board: string
  seen: number
  answer: (page: FirstPage | null) => void
  again?: { options: RequestOptions; missed: (err: unknown) => void }
}

interface Early {
  pages: Promise<GetBoardThreadsResponse | null>
  goodUntil: number
}

const EARLY_FRESH_MS = 5000

let early: Early | null = null
let asks: Ask[] = []
const tried = new Set<string>()

export async function everyThread(board: string, seen = 0, options?: RequestOptions, first?: FirstPage): Promise<ThreadCard[]> {
  const cards = new Map<string, ThreadCard>()
  let page: FirstPage = first ?? (await getThreads(board, null, seen, options))
  for (;;) {
    for (const card of page.threads) if (!cards.has(card.slug)) cards.set(card.slug, card)
    if (!page.next) break
    page = await getThreads(board, page.next, seen, options)
  }
  return [...cards.values()]
}

export function freshRound() {
  tried.clear()
}

function firstPages(seen = 0): Promise<GetBoardThreadsResponse | null> {
  return getBoardThreads(seen)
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

function answerAll(batch: Ask[], pages: GetBoardThreadsResponse | null) {
  for (const ask of batch) {
    const entry = pages?.boards.find((item) => item.slug === ask.board)
    ask.answer(entry && Array.isArray(entry.threads) ? entry : null)
  }
}

async function askAgain(batch: Ask[]) {
  const [first, ...rest] = batch
  if (!first) return
  const options = first.again?.options
  if (rest.length > 0) {
    const pages = await getBoardThreads(Math.max(...batch.map((ask) => ask.seen)), options).catch(() => null)
    if (Array.isArray(pages?.boards)) return answerAll(batch, pages)
  }
  try {
    first.answer(await getThreads(first.board, null, first.seen, options))
    answerAll(rest, null)
  } catch (err) {
    if (worthAsking(err)) for (const ask of batch) ask.again?.missed(err)
    else answerAll(batch, null)
  }
}

function flush() {
  const again = asks.filter((ask) => ask.again)
  const batch = asks.filter((ask) => !ask.again)
  asks = []
  void askAgain(again)
  if (batch.length === 0) return
  const held = takeEarly()
  if (!held && batch.length < 2) {
    for (const ask of batch) ask.answer(null)
    return
  }
  for (const ask of batch) tried.add(ask.board)
  void (held ?? firstPages(Math.max(...batch.map((ask) => ask.seen)))).then((pages) => answerAll(batch, pages))
}

function firstPage(board: string, seen: number, options?: RequestOptions): Promise<FirstPage | null> {
  return new Promise((answer, missed) => {
    if (asks.length === 0) setTimeout(flush, 0)
    asks.push({ board, seen, answer, again: options && { options, missed } })
  })
}

export async function sharedThreads(board: string, seen: number, filled: (board: string) => boolean, options?: RequestOptions): Promise<ThreadCard[]> {
  if (tried.has(board) && !options) return everyThread(board, seen)
  const held = filled(board)
  if (held) dropEarly()
  const page = await firstPage(board, seen, options)
  const current = page && newestCard(page.threads) >= seen && (held || !filled(board))
  const cards = await everyThread(board, seen, options, current ? page : undefined)
  tried.delete(board)
  return cards
}
