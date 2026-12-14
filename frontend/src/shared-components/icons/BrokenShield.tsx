import { cn } from '@/utils/cn';

const CRACK = 'L22 44 L27 36 L21 28 L27 20 L21 13 Z';

export function BrokenShield({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="-4 0 56 56"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('h-14 w-14 shrink-0', className)}
    >
      <path d={`M24 4 L6 10 V26 C6 38 14 47 24 52 ${CRACK}`} transform="translate(-3 0) rotate(-6 24 52)" />
      <path d={`M24 4 L42 10 V26 C42 38 34 47 24 52 ${CRACK}`} transform="translate(3 0) rotate(6 24 52)" />
      <path d="M24 7 L23 3 M26.5 11 L28.5 9 M21.5 17 L19.5 16" />
    </svg>
  );
}
