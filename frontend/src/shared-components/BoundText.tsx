import { useMemo } from 'react';

import { ClosedText } from '@/shared-components/ClosedText';
import { markedPieces } from '@/shared-components/direction-marks';
import { wordsBound } from '@/shared-components/text-bound';
import { cn } from '@/utils/cn';

export function BoundText({ text }: { text: string }) {
  const bound = useMemo(() => wordsBound(text), [text]);
  if (!bound) return <ClosedText text={text}>{markedPieces(text)}</ClosedText>;
  return (
    <span className={cn('block', bound.className)} style={bound.style}>
      {markedPieces(bound.text)}
    </span>
  );
}
