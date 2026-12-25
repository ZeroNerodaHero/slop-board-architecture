import { useMemo } from 'react';

import { wordsBound } from '@/shared-components/text-bound';
import { cn } from '@/utils/cn';

export function BoundText({ text }: { text: string }) {
  const bound = useMemo(() => wordsBound(text), [text]);
  if (!bound) return <>{text}</>;
  return (
    <span className={cn('block', bound.className)} style={bound.style}>
      {bound.text}
    </span>
  );
}
