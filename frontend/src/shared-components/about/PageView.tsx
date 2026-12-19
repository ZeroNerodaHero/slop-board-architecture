import { type CSSProperties, memo, useMemo, useState } from 'react';

import { type AboutBlock, gridded, readingOrder, shownBlocks, usedRows } from '@/infra/about-blocks';

import { cellStyle, GridFrame, PHONE_AT, useLocalWidth } from './AboutGrid';
import { BlockView, type PageMeta } from './BlockView';

function stackStyle(b: AboutBlock): CSSProperties {
  if (b.kind === 'image') return { aspectRatio: String(Math.max(b.w / b.h, 0.75)) };
  return { minHeight: '4rem' };
}

const PageCell = memo(function PageCell({ b, meta, name, id, stack }: { b: AboutBlock; meta: PageMeta; name: string; id?: string; stack: boolean }) {
  return (
    <div
      id={id ? `${id}-${b.id}` : undefined}
      data-kind={b.kind}
      style={stack ? stackStyle(b) : cellStyle(b)}
      className={stack ? 'flex min-w-0 flex-col [&>*]:flex-1' : 'min-w-0'}
    >
      <BlockView b={b} name={name} meta={meta} />
    </div>
  );
});

export function PageView({ blocks, cols, meta, name, id }: { blocks: readonly AboutBlock[]; cols: number; meta: PageMeta; name: string; id?: string }) {
  const links = meta.socials.links.length;
  const shown = useMemo(() => shownBlocks(gridded(blocks, cols), links), [blocks, cols, links]);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const width = useLocalWidth(frame);
  const stack = width > 0 && width < PHONE_AT;
  return (
    <div ref={setFrame} data-stack={stack || undefined}>
      {stack ? (
        <div className="flex flex-col gap-2">
          {readingOrder(shown).map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack />
          ))}
        </div>
      ) : (
        <GridFrame rows={usedRows(shown)} cols={cols}>
          {shown.map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack={false} />
          ))}
        </GridFrame>
      )}
    </div>
  );
}
