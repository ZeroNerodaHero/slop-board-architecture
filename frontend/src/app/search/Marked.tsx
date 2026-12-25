import { markedPieces } from '@/shared-components/direction-marks'
import { cardBound } from '@/shared-components/text-bound'
import { cn } from '@/utils/cn'
import { foundPieces } from '@/utils/found-words'

export function Marked({ text, words, className }: { text: string; words: string; className?: string }) {
  const bound = cardBound(text)
  return (
    <span className={cn(className, bound.className)}>
      {foundPieces(bound.text, words).map((piece, i) =>
        piece.found ? (
          <mark key={i} className="rounded-control bg-primaryBlue/25 text-inherit">
            {markedPieces(piece.text, bound.signs)}
          </mark>
        ) : (
          <span key={i}>{markedPieces(piece.text, bound.signs)}</span>
        )
      )}
    </span>
  )
}
