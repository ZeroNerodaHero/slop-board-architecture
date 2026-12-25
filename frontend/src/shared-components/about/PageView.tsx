import { type CSSProperties, memo, useMemo, useState } from 'react';

import { type AboutBlock, gridded, readingOrder, shownBlocks, usedRows } from '@/infra/about-blocks';
import { cn } from '@/utils/cn';

import { cellStyle, GridFrame, PHONE_AT } from './AboutGrid';
import { BlockView, type PageMeta } from './BlockView';
import { useSteadyWidth } from './useBarShift';
import { guessedHeight, waits } from './waiting';

function stackStyle(b: AboutBlock, cols: number): CSSProperties {
  if (b.kind !== 'image') return {};
  return { aspectRatio: String(Math.max(b.w / b.h, 0.75)), width: `${Math.round(Math.max(0.5, b.w / cols) * 100)}%` };
}

const LAZY = '[content-visibility:auto] focus-within:[content-visibility:visible]';

const PageCell = memo(function PageCell({
  b,
  meta,
  name,
  id,
  stack,
  cols,
  lazy
}: {
  b: AboutBlock;
  meta: PageMeta;
  name: string;
  id?: string;
  stack: boolean;
  cols: number;
  lazy: number;
}) {
  return (
    <div
      id={id ? `${id}-${b.id}` : undefined}
      data-kind={b.kind}
      style={{ ...(stack ? stackStyle(b, cols) : cellStyle(b)), ...(lazy > 0 && { containIntrinsicHeight: `auto ${lazy}px` }) }}
      className={cn(stack ? 'flex min-w-0 flex-col [&>*]:flex-1' : 'min-w-0', lazy > 0 && LAZY)}
    >
      <BlockView b={b} name={name} meta={meta} />
    </div>
  );
});

export function PageView({ blocks, cols, meta, name, id }: { blocks: readonly AboutBlock[]; cols: number; meta: PageMeta; name: string; id?: string }) {
  const links = meta.socials.links.length;
  const shown = useMemo(() => shownBlocks(gridded(blocks, cols), links), [blocks, cols, links]);
  const waiting = useMemo(() => new Set(shown.filter(waits)), [shown]);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const width = useSteadyWidth(frame, true);
  const stack = width > 0 && width < PHONE_AT;
  const lazyOf = (b: AboutBlock) => (waiting.has(b) ? guessedHeight(b.md.length, stack ? width : ((width || 1000) * b.w) / cols) : 0);
  return (
    <div ref={setFrame} data-stack={stack || undefined}>
      {stack ? (
        <div className="flex flex-col gap-2">
          {readingOrder(shown).map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack cols={cols} lazy={lazyOf(b)} />
          ))}
        </div>
      ) : (
        <GridFrame rows={usedRows(shown)} cols={cols}>
          {shown.map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack={false} cols={cols} lazy={lazyOf(b)} />
          ))}
        </GridFrame>
      )}
    </div>
  );
}
