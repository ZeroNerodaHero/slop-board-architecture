import { useMemo } from 'react';

import { cardBound, rowPieces } from '@/shared-components/text-bound';

export function RowText({ text }: { text: string }) {
  const bound = useMemo(() => cardBound(text), [text]);
  const pieces = rowPieces(bound.text);
  if (pieces.length === 1 && !bound.className) return <>{bound.text}</>;
  return (
    <span className={bound.className}>
      {pieces.map((piece, i) => (
        <span key={i}>{piece}</span>
      ))}
    </span>
  );
}
