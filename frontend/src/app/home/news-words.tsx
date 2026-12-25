import { useMemo } from 'react'

import { newsLine } from '@/app/home/news-line'
import { markedPieces } from '@/shared-components/direction-marks'
import { previewBound } from '@/shared-components/text-bound'
import { cn } from '@/utils/cn'

export function NewsWords({ body }: { body: string }) {
  const bound = useMemo(() => previewBound(newsLine(body)), [body])
  return <span className={cn('block truncate text-textSecondary', bound.className)}>{markedPieces(bound.text, bound.signs)}</span>
}
