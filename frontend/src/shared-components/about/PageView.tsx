import { type CSSProperties, memo, useMemo, useState } from 'react';

import { type AboutBlock, gridded, readingOrder, shownBlocks, usedRows } from '@/infra/about-blocks';

import { cellStyle, GridFrame, PHONE_AT } from './AboutGrid';
import { BlockView, type PageMeta } from './BlockView';
import { useSteadyWidth } from './useBarShift';

function stackStyle(b: AboutBlock, cols: number): CSSProperties {
  if (b.kind !== 'image') return {};
  return { aspectRatio: String(Math.max(b.w / b.h, 0.75)), width: `${Math.round(Math.max(0.5, b.w / cols) * 100)}%` };
}

const FULL_PAGE = 60_000;
const LONG_BLOCK = 3_000;

function lazyStyle(b: AboutBlock, full: boolean): CSSProperties {
  if (!full || b.md.length < LONG_BLOCK) return {};
  return { contentVisibility: 'auto', containIntrinsicHeight: `auto ${Math.round(b.md.length / 2)}px` };
}

const PageCell = memo(function PageCell({
  b,
  meta,
  name,
  id,
  stack,
  cols,
  full
}: {
  b: AboutBlock;
  meta: PageMeta;
  name: string;
  id?: string;
  stack: boolean;
  cols: number;
  full: boolean;
}) {
  return (
    <div
      id={id ? `${id}-${b.id}` : undefined}
      data-kind={b.kind}
      style={{ ...(stack ? stackStyle(b, cols) : cellStyle(b)), ...lazyStyle(b, full) }}
      className={stack ? 'flex min-w-0 flex-col [&>*]:flex-1' : 'min-w-0'}
    >
      <BlockView b={b} name={name} meta={meta} />
    </div>
  );
});

export function PageView({ blocks, cols, meta, name, id }: { blocks: readonly AboutBlock[]; cols: number; meta: PageMeta; name: string; id?: string }) {
  const links = meta.socials.links.length;
  const shown = useMemo(() => shownBlocks(gridded(blocks, cols), links), [blocks, cols, links]);
  const full = useMemo(() => shown.reduce((sum, b) => sum + b.md.length, 0) > FULL_PAGE, [shown]);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const width = useSteadyWidth(frame, true);
  const stack = width > 0 && width < PHONE_AT;
  return (
    <div ref={setFrame} data-stack={stack || undefined}>
      {stack ? (
        <div className="flex flex-col gap-2">
          {readingOrder(shown).map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack cols={cols} full={full} />
          ))}
        </div>
      ) : (
        <GridFrame rows={usedRows(shown)} cols={cols}>
          {shown.map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack={false} cols={cols} full={full} />
          ))}
        </GridFrame>
      )}
    </div>
  );
}
