import { boardKeys } from '@/app/board/keys'
import { boardsCopy, threadsCopy } from '@/app/board/last-lists'
import type { GetBoardsResponse } from '@/contracts/get-boards'
import type { ThreadCard } from '@/contracts/model'
import { answered } from '@/infra/last-copy'

export type ThreadPlace = Pick<ThreadCard, 'board' | 'slug'>

export function knownCard({ board, slug }: ThreadPlace): ThreadCard | undefined {
  const cards = answered<ThreadCard[]>(boardKeys.threads(board))?.data ?? threadsCopy.read()?.[board]
  return cards?.find((card) => card.slug === slug)
}

export function knownHue(board: string): number | undefined {
  const known = answered<GetBoardsResponse>(boardKeys.boards)?.data ?? boardsCopy.read()
  return known?.boards.find(({ slug }) => slug === board)?.hue
}
