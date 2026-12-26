import { useMemo } from 'react';

import { signsIn } from '@/shared-components/about/sign-font';
import { markedPieces } from '@/shared-components/direction-marks';
import { drawnWhole, textBound } from '@/shared-components/text-bound';

import { cn } from './cn';

export function PostText({ text }: { text: string }) {
  const bound = useMemo(() => textBound(text), [text]);
  const signs = useMemo(() => signsIn(text), [text]);
  const drawn = useMemo(() => (bound ? drawnWhole(text) : undefined), [bound, text]);
  return (
    <p ref={drawn} className={cn('max-w-full whitespace-pre-wrap break-words', bound?.className)} style={bound?.style}>
      {markedPieces(bound?.text ?? text, signs)}
    </p>
  );
}
