import type { CSSProperties, ReactNode } from 'react';

import { cn } from '@/utils/cn';

export const PULSE = 'animate-pulse motion-reduce:animate-none';

const PLATE = 'rounded-control bg-backgroundTertiary';

export const BONE = cn(PULSE, PLATE);

export function Bone({ className, still = false }: { className?: string; still?: boolean }) {
  return <span aria-hidden className={cn('block', still ? PLATE : BONE, className)} />;
}

interface SkeletonProps {
  id?: string;
  label?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

export function Skeleton({ id, label = 'loading', className, style, children }: SkeletonProps) {
  return (
    <div id={id} aria-busy="true" aria-label={label} className={className} style={style}>
      {children}
    </div>
  );
}
