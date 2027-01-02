import { type CSSProperties, type KeyboardEvent, memo, type MouseEvent, type PointerEvent } from 'react';

import { type AboutBlock, blockPx, blockWord, hMax, type Rect, sideOf } from '@/infra/about-blocks';
import { type UploadState } from '@/infra/upload';
import { DropTarget } from '@/shared-components/FileDrop';
import { UploadProgress } from '@/shared-components/UploadProgress';
import { cn } from '@/utils/cn';

import { cellStyle } from './AboutGrid';
import { BlockView, type PageMeta } from './BlockView';
import { EDGES, Resizer, SizePill } from './GridParts';
import { CellRoom } from './room';
import type { Limits } from './drawing-cost';
import { editorWidth } from './editor-room';

export type CellHandlers = {
  startMove: (e: PointerEvent<HTMLElement>, id: string) => void;
  contextMenu: (e: MouseEvent<HTMLDivElement>) => void;
  click: (e: MouseEvent<HTMLDivElement>, b: AboutBlock) => void;
  keyDown: (e: KeyboardEvent<HTMLDivElement>, b: AboutBlock, on: boolean) => void;
  gripBlur: (b: AboutBlock) => void;
  patch: (id: string, part: Partial<AboutBlock>) => void;
  remove: (id: string) => void;
  duplicate: (id: string) => void;
  pitch: () => number;
  sizeTo: (id: string, r: Rect) => void;
  sizeFits: (id: string, r: Rect) => boolean;
  sizeHeld: (id: string, stop: (() => void) | null) => void;
  tapAt: (x: number, y: number, at: number) => void;
};

const NO_PATCH = () => undefined;

export const EditorCell = memo(function EditorCell({
  b,
  name,
  meta,
  cols,
  rows,
  on,
  ghost,
  keyMove,
  tools,
  roomW,
  roomH,
  landed,
  born,
  dropOn,
  busy,
  pill,
  docked,
  side,
  limits,
  h
}: {
  b: AboutBlock;
  name: string;
  meta: PageMeta;
  cols: number;
  rows: number;
  on: boolean;
  ghost: boolean;
  keyMove: boolean;
  tools: boolean;
  roomW: number;
  roomH: number;
  landed: boolean;
  born: boolean;
  dropOn: boolean;
  busy: UploadState | null;
  pill: boolean | null;
  docked: boolean;
  side: number;
  limits: Limits;
  h: CellHandlers;
}) {
  const room = roomW > 0 && roomH > 0;
  const onHeld = (stop: (() => void) | null) => h.sizeHeld(b.id, stop);
  return (
    <div
      data-block={b.id}
      data-kind={b.kind}
      data-ghost={ghost || keyMove || undefined}
      style={{ ...cellStyle(b), ...(side < b.pad && { '--most-side': `${side}px` }) } as CSSProperties}
      className={cn(
        'group/block relative min-w-0',
        ghost && 'pointer-events-none opacity-0',
        keyMove && 'opacity-40',
        landed && 'motion-safe:animate-[about-land_160ms_ease-out]',
        born && 'motion-safe:animate-[about-new_200ms_ease-out]'
      )}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={`edit ${blockWord(b)}`}
        aria-haspopup="dialog"
        aria-pressed={on}
        aria-keyshortcuts="e m Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowRight Alt+Shift+ArrowDown"
        onPointerDown={(e) => h.startMove(e, b.id)}
        onContextMenu={h.contextMenu}
        onClick={(e) => h.click(e, b)}
        onKeyDown={(e) => h.keyDown(e, b, on)}
        onBlur={() => h.gripBlur(b)}
        className={cn(
          'select-none rounded-card outline-offset-2 [-webkit-touch-callout:none] focus-visible:outline focus-visible:outline-1 focus-visible:outline-primaryBlue',
          'h-full cursor-grab active:cursor-grabbing',
          keyMove
            ? 'outline-dashed outline-1 outline-primaryBlue'
            : on
              ? 'outline outline-2 outline-primaryBlue'
              : 'hover:outline hover:outline-1 hover:outline-secondaryStroke'
        )}
      >
        <div data-fit className="pointer-events-none h-full overflow-hidden">
          <UploadProgress kind="bucket" state={busy} className="h-full">
            <CellRoom width={editorWidth(docked)} share={b.w / cols} pad={sideOf(b, blockPx(editorWidth(docked), cols, b.w))} limits={limits}>
              <BlockView b={b} name={name} meta={meta} edit ink={{ id: `about-ink-${b.id}`, on: false, editable: false, bar: false, onPatch: NO_PATCH }} />
            </CellRoom>
          </UploadProgress>
        </div>
      </div>
      <DropTarget id={`about-drop-${b.id}`} shown={dropOn} className="rounded-card" />
      {tools && (
        <>
          {room &&
            EDGES.map((edge) => (
              <Resizer
                key={edge}
                edge={edge}
                rect={b}
                cols={cols}
                maxH={hMax(cols)}
                rows={rows}
                pitch={h.pitch}
                fits={(r) => h.sizeFits(b.id, r)}
                onSize={(r) => h.patch(b.id, { col: r.col, row: r.row, w: r.w, h: r.h })}
                onPreview={(r) => h.sizeTo(b.id, r)}
                onHeld={onHeld}
                onTap={h.tapAt}
                big={docked}
              />
            ))}
        </>
      )}
      {pill !== null && <SizePill w={b.w} h={b.h} on={pill} big={docked} />}
    </div>
  );
});
