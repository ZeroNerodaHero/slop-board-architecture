import { useMemo } from 'react'

import { markedPieces } from '@/shared-components/direction-marks'
import { type Signs, signsIn } from '@/shared-components/about/sign-font'
import { cardBound } from '@/shared-components/text-bound'
import { cn } from '@/utils/cn'
import { foundPieces } from '@/utils/found-words'

export const CARD_MARK = 'rounded-bubble-join px-0.5 -mx-0.5'

export function FoundText({ text, signs: own, words, mark = 'rounded-control', anywhere }: { text: string; signs?: Signs; words: string; mark?: string; anywhere?: boolean }) {
  const signs = useMemo(() => own ?? signsIn(text), [own, text])
  return foundPieces(text, words, anywhere).map((piece, i) =>
    piece.found ? (
      <mark key={i} className={cn('bg-primaryBlue/25 text-inherit', mark)}>
        {markedPieces(piece.text, signs)}
      </mark>
    ) : (
      <span key={i}>{markedPieces(piece.text, signs)}</span>
    )
  )
}

export function Marked({ text, words, className, mark }: { text: string; words: string; className?: string; mark?: string }) {
  const bound = useMemo(() => cardBound(text), [text])
  return (
    <span className={cn(className, bound.className)}>
      <FoundText text={bound.text} signs={bound.signs} words={words} mark={mark} />
    </span>
  )
}
