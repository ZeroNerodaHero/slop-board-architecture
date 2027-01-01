import type { BoneSizes } from '@/app/board/bone-fill'

const WORDS = [['w-11/12', 'w-2/5'], ['w-4/5'], ['w-full', 'w-3/5'], ['w-2/3'], ['w-[95%]', 'w-1/4']] as const

export function wordsAt(i: number): readonly string[] {
  return WORDS[i % WORDS.length] ?? WORDS[0]
}

const lines = (i: number, tall: number) => wordsAt(i).length * tall

export const CATALOG_GRID = 'grid grid-cols-2 gap-x-1 gap-y-3 min-[420px]:grid-cols-3 lg:grid-cols-6'
export const TILE: BoneSizes = { cols: 2, gap: 12, tall: () => 222 }

export function tileCols(wide: number): number {
  return wide < 420 ? 2 : wide < 1024 ? 3 : 6
}

export const LIST = 'flex flex-col gap-2 pb-6 max-md:gap-1.5'
export const LIST_ROW = 'relative rounded-card border border-l-[3px] border-primaryStroke bg-backgroundSecondary py-2 pl-[9px] pr-2.5 max-md:p-2'
export const LIST_LEAD = 'flex items-start gap-2.5'
export const LIST_THUMB = 'h-[84px] w-[84px] max-md:h-16 max-md:w-16'
export const LIST_TEXT = 'mt-[3px] text-[13px] leading-[19px]'
export const LIST_FOOT = 'mt-[5px] flex items-center gap-2.5 max-md:gap-2'
export const LIST_LAST = 'ml-[94px] mt-1.5 flex flex-col gap-1 max-md:ml-0 max-md:mt-2'
export const LIST_REPLY = 'flex min-w-0 gap-2 rounded-card border border-primaryStroke bg-background px-2 py-1'

const LAST = [1, 0, 2, 0, 1] as const

export function lastAt(i: number): number {
  return LAST[i % LAST.length] ?? 0
}

export const LIST_SIZES: BoneSizes = { cols: 1, gap: 8, tall: (i) => 102 + (lastAt(i) ? 2 + lastAt(i) * 46 : 0) }

export const POST = 'border-b border-primaryStroke last:border-b-0'
export const POST_TEXT = 'mt-1 flex max-w-[65ch] flex-col gap-[0.5lh] break-words text-sm leading-relaxed'

export function postPad(op: boolean): string {
  return op ? 'py-2' : 'py-1.5'
}

export const POST_SIZES: BoneSizes = { cols: 1, gap: 0, tall: (i) => (i === 0 ? 42 : 38) + lines(i, 22.75) }

export const PHONE_SUBJECT = 'pb-2 pt-2.5 text-[19px] font-bold leading-[1.15] tracking-[-0.02em]'
export const PHONE_POST_WORDS = 'text-[13.5px] leading-[1.45]'
export const PHONE_POST_HEAD = 'flex h-[30px] items-center gap-1.5'

export function phonePost(op: boolean): string {
  return op ? 'pb-1.5' : 'mt-1.5 rounded-card border border-primaryStroke bg-backgroundSecondary px-2 pb-[9px]'
}

export const PHONE_POST_SIZES: BoneSizes = { cols: 1, gap: 0, tall: (i) => (i === 0 ? 76 : 47) + lines(i, 19.575) }

export const ROW = 'flex min-h-[88px] w-full gap-2.5 border-b border-primaryStroke p-2.5'
export const ROW_THUMB = 'h-[68px] w-[68px] shrink-0 rounded-card'
export const ROW_WORDS = 'flex min-w-0 flex-1 flex-col gap-[3px]'
export const ROW_TITLE = 'text-[15px] font-bold leading-[1.2]'
export const ROW_TEXT = 'text-[13px] leading-[1.42]'

export const ROW_SIZES: BoneSizes = { cols: 1, gap: 0, tall: (i) => Math.max(88, 59 + lines(i, 18.46)) }

export const CARDS = 'flex flex-col gap-2.5 p-2.5'
export const CARD = 'block overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary'
export const CARD_PICTURE = 'aspect-[3/2] w-full min-[560px]:aspect-[5/2]'
export const CARD_WORDS = 'flex flex-col gap-1.5 p-3'
export const CARD_TITLE = 'text-[1.0625rem] font-bold leading-[1.25]'
export const CARD_TEXT = 'text-sm leading-[1.45]'
export const COLUMNS = 'grid grid-cols-2 gap-x-2.5 gap-y-4 p-2.5'

export function cardSizes(wide: number): BoneSizes {
  const picture = (wide - 22) * (wide < 560 ? 2 / 3 : 2 / 5)
  return { cols: 1, gap: 10, tall: (i) => picture + 79 + lines(i, 20.3) }
}
