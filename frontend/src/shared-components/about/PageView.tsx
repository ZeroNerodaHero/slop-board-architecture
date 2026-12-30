import { type CSSProperties, memo, useMemo, useState } from 'react';

import { type AboutBlock, blockPx, gridded, markdownToHtml, readingOrder, shownBlocks, sideOf, usedRows } from '@/infra/about-blocks';
import { cn } from '@/utils/cn';

import { cellStyle, GridFrame, PHONE_AT } from './AboutGrid';
import { BlockView, type PageMeta } from './BlockView';
import { calm, costOf, heaviestOf, type Limits, limitsOf, plainWeight, type Room, roomOf, tallOf, tooDear, tooMuch, waitOf, type Weight, weightOf } from './drawing-cost.ts';
import { CellRoom } from './room';
import { useSteadyWidth } from './useBarShift';

const SHELL_PAD = 12;

function stackStyle(b: AboutBlock, cols: number): CSSProperties {
  if (b.kind !== 'image') return {};
  return { aspectRatio: String(Math.max(b.w / b.h, 0.75)), width: `${Math.round(Math.max(0.5, b.w / cols) * 100)}%` };
}

const sideIn = (b: AboutBlock, wide: number) => (b.kind !== 'text' ? SHELL_PAD : b.fill === 'none' ? 0 : sideOf(b, wide));

const LAZY = '[content-visibility:auto] focus-within:[content-visibility:visible]';

const PageCell = memo(function PageCell({
  b,
  meta,
  name,
  id,
  stack,
  cols,
  lazy,
  width,
  side,
  limits
}: {
  b: AboutBlock;
  meta: PageMeta;
  name: string;
  id?: string;
  stack: boolean;
  cols: number;
  lazy: number;
  width: number;
  side: number;
  limits: Limits;
}) {
  return (
    <div
      id={id ? `${id}-${b.id}` : undefined}
      data-kind={b.kind}
      style={{ ...(stack ? stackStyle(b, cols) : cellStyle(b)), ...(lazy > 0 && { containIntrinsicHeight: `auto ${lazy}px` }), ...(side < b.pad && { '--most-side': `${side}px` }) } as CSSProperties}
      className={cn(stack ? 'flex min-w-0 flex-col [&>*]:flex-1' : 'min-w-0', lazy > 0 && LAZY)}
    >
      <CellRoom width={width} share={stack ? 1 : b.w / cols} pad={side} limits={limits}>
        <BlockView b={b} name={name} meta={meta} />
      </CellRoom>
    </div>
  );
});

function weightFor(b: AboutBlock): Weight {
  const days = b.kind === 'schedule' ? (b.days ?? []).filter((day) => day.trim() !== '') : [];
  return heaviestOf(days.map(plainWeight)) ?? weightOf(b.html ?? markdownToHtml(b.md));
}

function waitingHeights(blocks: readonly AboutBlock[], roomFor: (b: AboutBlock) => Room): Map<AboutBlock, number> {
  const texts = blocks.map((b) => ({ b, room: roomFor(b), weight: weightFor(b) }));
  const dear = texts.filter(({ weight, room }) => tooDear(weight, { ...room, calm: false }));
  const rest = texts.filter((text) => !dear.includes(text));
  const late = tooMuch(rest.map(({ weight, room }) => waitOf(weight, room.wide))).map((i) => rest[i]!);
  return new Map([...dear, ...late].map(({ b, room, weight }) => [b, tallOf(weight, room.wide) + 2 * b.pad]));
}

export function PageView({ blocks, cols, meta, name, id }: { blocks: readonly AboutBlock[]; cols: number; meta: PageMeta; name: string; id?: string }) {
  const links = meta.socials.links.length;
  const shown = useMemo(() => shownBlocks(gridded(blocks, cols), links), [blocks, cols, links]);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const width = useSteadyWidth(frame, true);
  const room = width || Math.min(window.innerWidth, 1000);
  const stack = room < PHONE_AT;
  const wide = Math.floor(room / 20) * 20;
  const sides = useMemo(() => new Map(shown.map((b) => [b, sideIn(b, stack ? room : blockPx(room, cols, b.w))])), [shown, room, stack, cols]);
  const limits = useMemo(() => {
    const weights = shown.map(weightFor);
    const costs = weights.map((weight, i) => costOf(weight, roomOf(wide, stack ? 1 : shown[i]!.w / cols, sides.get(shown[i]!)!).wide));
    return { ...limitsOf(weights), calm: calm(costs) };
  }, [shown, wide, stack, cols, sides]);
  const waits = useMemo(() => waitingHeights(shown, (b) => roomOf(wide, stack ? 1 : b.w / cols, sides.get(b)!, limits)), [shown, wide, stack, cols, sides, limits]);
  return (
    <div ref={setFrame}>
      {stack ? (
        <div className="flex flex-col gap-2">
          {readingOrder(shown).map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack cols={cols} lazy={waits.get(b) ?? 0} width={wide} side={sides.get(b)!} limits={limits} />
          ))}
        </div>
      ) : (
        <GridFrame rows={usedRows(shown)} cols={cols}>
          {shown.map((b) => (
            <PageCell key={b.id} b={b} meta={meta} name={name} id={id} stack={false} cols={cols} lazy={waits.get(b) ?? 0} width={wide} side={sides.get(b)!} limits={limits} />
          ))}
        </GridFrame>
      )}
    </div>
  );
}
