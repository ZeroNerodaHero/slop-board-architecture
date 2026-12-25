import type { HTMLAttributes } from 'react';

import { cn } from '@/utils/cn';

const VEIL = {
  thin: 'bg-[rgb(var(--background)/max(0.45,var(--picture-veil)))]',
  thick: 'bg-[rgb(var(--background)/max(0.6,var(--picture-veil)))]'
} as const;
const CAP = {
  thin: '[display:var(--picture-cap-thin)]',
  thick: '[display:var(--picture-cap-thick)]'
} as const;

export function PictureLabel({ veil = 'thick', className, children, ...rest }: { veil?: keyof typeof VEIL } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span {...rest} className={cn('pointer-events-none absolute inset-0 flex items-center justify-center text-[rgb(var(--picture-ink))]', VEIL[veil], className)}>
      <span aria-hidden className={cn('absolute inset-0 bg-[rgb(118_118_118)] mix-blend-darken', CAP[veil])} />
      {children}
    </span>
  );
}
