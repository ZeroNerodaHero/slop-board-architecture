import type { ReactNode } from 'react';

import { OpText } from '@/app/board/catalog';
import { opLines } from '@/app/board/post-format';
import { ClosedText } from '@/shared-components/ClosedText';
import { signPieces } from '@/shared-components/direction-marks';
import { Tooltip, type TooltipAt } from '@/shared-components/Tooltip';

const SIDES = { below: ['bottom', 'right', 'left'], beside: ['right', 'top', 'bottom'] } satisfies Record<string, TooltipAt[]>;

interface PreviewWords {
  title: string;
  text: string;
  most: number;
  quote?: string | null;
}

function PreviewBody({ title, text, most, quote }: PreviewWords) {
  return (
    <span data-preview="" className="flex flex-col gap-0.5 font-sans font-normal leading-[1.4] text-textSecondary">
      {title && <span className="text-sm font-semibold leading-snug text-textPrimary">{signPieces(title)}</span>}
      {quote && (
        <span className="line-clamp-2 text-textTertiary">
          <ClosedText text={`> ${quote}`} />
        </span>
      )}
      <span className="line-clamp-5 empty:hidden">
        <OpText text={text} most={most} />
      </span>
    </span>
  );
}

export function ThreadPreviewCard({ place, off = false, children, ...words }: PreviewWords & { place: keyof typeof SIDES; off?: boolean; children: ReactNode }) {
  const filled = !off && (!!words.title || !!words.quote || opLines(words.text, words.most).length > 0);
  return (
    <Tooltip content={filled && <PreviewBody {...words} />} sides={SIDES[place]} alone className="max-w-72 whitespace-normal px-3 py-2 [overflow-wrap:anywhere]">
      {children}
    </Tooltip>
  );
}
