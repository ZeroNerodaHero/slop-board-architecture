import { RiAddLine, RiCloseLine, RiDeleteBinLine, RiFolderOpenLine, RiSave3Line, RiSettings3Line } from '@remixicon/react';
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useId, useLayoutEffect, useRef, useState } from 'react';

import { GRID_PRESET_NAMES, GRID_PRESETS, type GridPreset, presetOf } from '@/infra/about-blocks';
import { asksToReplace, type PresetSlots, presetWord } from '@/infra/about-presets';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

import { TOOL } from './BlockTools';
import type { PageMeta } from './BlockView';
import { PresetLive } from './PresetParts';
import { ReplacePresetConfirm } from './ReplacePresetConfirm';

const PREVIEW_ROWS: Record<GridPreset, number> = { small: 3, normal: 5, large: 9 };
const CELL = 10;
const GAP = 3;

const KEYS: Record<string, (i: number, n: number) => number> = {
  ArrowLeft: (i, n) => (i - 1 + n) % n,
  ArrowUp: (i, n) => (i - 1 + n) % n,
  ArrowRight: (i, n) => (i + 1) % n,
  ArrowDown: (i, n) => (i + 1) % n,
  Home: () => 0,
  End: (_, n) => n - 1
};

interface SettingsProps {
  cols: number;
  onDensity: (p: GridPreset) => void;
  presets: PresetSlots;
  onLoadPreset: (i: number) => void;
  onSavePreset: (i: number) => void;
  onClearPreset: (i: number) => void;
  onRemoveAll: () => void;
  name: string;
  meta: PageMeta;
}

const CARD = 'flex w-full flex-col items-center gap-2 rounded-card border bg-background px-2.5 pb-2 pt-2.5 transition-colors';
const BODY = 'flex w-full flex-col items-center gap-2 rounded-control focus-visible:outline-none enabled:active:scale-[0.97] motion-reduce:active:scale-100';
const ICON =
  'flex size-6 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors focus-visible:border-primaryBlue focus-visible:outline-none enabled:active:scale-[0.97] motion-reduce:active:scale-100';

export function AboutSettings({ tool, ...props }: SettingsProps & { tool?: string }) {
  const [open, setOpen] = useState(false);
  const gear = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <Tooltip content={open ? null : 'settings'}>
        <button
          ref={gear}
          id="about-settings"
          type="button"
          aria-label="settings"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={cn(tool ?? TOOL, 'active:scale-[0.97] motion-reduce:active:scale-100', open && 'border-primaryBlue text-primaryBlue')}
        >
          <RiSettings3Line size={14} aria-hidden />
        </button>
      </Tooltip>
      {open && (
        <SettingsDialog
          {...props}
          onClosed={() => {
            setOpen(false);
            gear.current?.focus();
          }}
        />
      )}
    </>
  );
}

function SettingsDialog({
  cols,
  onDensity,
  presets,
  onLoadPreset,
  onSavePreset,
  onClearPreset,
  onRemoveAll,
  name,
  meta,
  onClosed
}: SettingsProps & { onClosed: () => void }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [asking, setAsking] = useState(false);
  const [replacing, setReplacing] = useState<number | null>(null);
  const pressedBackdrop = useRef(false);
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const current = presetOf(cols);
  const index = current ? GRID_PRESET_NAMES.indexOf(current) : -1;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const close = () => dialogRef.current?.close();
  useSheetBack(close);
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget;
  };
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) close();
  };
  const onCardKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const move = KEYS[e.key];
    if (!move) return;
    e.preventDefault();
    const next = move(index < 0 ? (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? -1 : 0) : index, GRID_PRESET_NAMES.length);
    const p = GRID_PRESET_NAMES[next];
    if (!p) return;
    onDensity(p);
    cards.current[next]?.focus();
  };

  return (
    <dialog
      ref={dialogRef}
      id="about-settings-dialog"
      data-sheet=""
      aria-labelledby="about-settings-title"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={(event) => {
        event.stopPropagation();
        onClosed();
      }}
      className={cn(
        'm-auto w-[min(420px,calc(100vw-3rem))] md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-5 text-base text-textPrimary backdrop:bg-black/30',
        SHEET_DIALOG
      )}
    >
      <SheetGrab onDismiss={close} />
      <h2 id="about-settings-title" className="border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight">
        settings
      </h2>
      <button id="about-settings-close" type="button" aria-label="close" onClick={close} className={cn(TOOL, 'absolute right-3.5 top-3.5')}>
        <RiCloseLine size={14} aria-hidden />
      </button>
      <h3 className="mt-4 mb-2 text-xs font-semibold text-textSecondary">grid size</h3>
      <div id="about-density" role="radiogroup" aria-label="grid size" onKeyDown={onCardKey} className="grid grid-cols-3 gap-2">
        {GRID_PRESET_NAMES.map((p, i) => {
          const on = i === index;
          return (
            <button
              key={p}
              ref={(el) => {
                cards.current[i] = el;
              }}
              id={`about-density-${p}`}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on || (index < 0 && i === 0) ? 0 : -1}
              onClick={() => onDensity(p)}
              className={cn(
                'flex flex-col items-center gap-2 rounded-card border bg-background px-2.5 pb-2 pt-2.5 transition-colors focus-visible:border-primaryBlue focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100',
                on ? 'border-primaryBlue' : 'border-primaryStroke hover:border-secondaryStroke'
              )}
            >
              <Preview cols={GRID_PRESETS[p]} rows={PREVIEW_ROWS[p]} on={on} />
              <span className={cn('text-xs font-semibold', on ? 'text-primaryBlue' : 'text-textPrimary')}>{p}</span>
            </button>
          );
        })}
      </div>
      <h3 className="mt-4 mb-2 text-xs font-semibold text-textSecondary">reset</h3>
      <Button id="about-remove-all" size="sm" variant="outline-danger" onClick={() => setAsking(true)}>
        remove all blocks
      </Button>
      <h3 className="mt-4 mb-2 text-xs font-semibold text-textSecondary">presets</h3>
      <div id="about-presets" className="grid grid-cols-3 gap-2">
        {presets.map((slot, i) => (
          <div
            key={i}
            id={`about-preset-${i + 1}-card`}
            className={cn(
              CARD,
              slot ? 'border-primaryStroke hover:border-secondaryStroke has-[>button:focus-visible]:border-primaryBlue' : 'border-dashed border-primaryStroke'
            )}
          >
            {slot ? (
              <button id={`about-preset-${i + 1}`} type="button" aria-label={`load ${presetWord(i)}`} onClick={() => onLoadPreset(i)} className={BODY}>
                <PresetLive doc={slot} name={name} meta={meta} className="h-11 w-full" />
                <span className="text-xs font-semibold text-textPrimary">{presetWord(i)}</span>
              </button>
            ) : (
              <button id={`about-preset-${i + 1}`} type="button" disabled aria-disabled className={BODY}>
                <span className="flex h-11 w-full items-center justify-center text-textTertiary">
                  <RiAddLine size={16} aria-hidden />
                </span>
                <span className="text-xs font-semibold text-textTertiary">empty</span>
              </button>
            )}
            <div className="flex h-6 items-center justify-center gap-1">
              <Tooltip content="save to preset">
                <button
                  id={`about-preset-${i + 1}-save`}
                  type="button"
                  aria-label={`save to ${presetWord(i)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (asksToReplace(presets, i)) setReplacing(i);
                    else onSavePreset(i);
                  }}
                  className={cn(ICON, 'hover:border-primaryBlue hover:text-primaryBlue')}
                >
                  <RiSave3Line size={12} aria-hidden />
                </button>
              </Tooltip>
              <Tooltip content="load preset">
                <button
                  id={`about-preset-${i + 1}-load`}
                  type="button"
                  aria-label={`load ${presetWord(i)} to profile`}
                  disabled={!slot}
                  onClick={(e) => {
                    e.stopPropagation();
                    onLoadPreset(i);
                  }}
                  className={cn(
                    ICON,
                    'hover:border-primaryBlue hover:text-primaryBlue disabled:opacity-40 disabled:hover:border-primaryStroke disabled:hover:text-textSecondary'
                  )}
                >
                  <RiFolderOpenLine size={12} aria-hidden />
                </button>
              </Tooltip>
              {slot ? (
                <Tooltip content="clear preset">
                  <button
                    id={`about-preset-${i + 1}-clear`}
                    type="button"
                    aria-label="clear preset"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClearPreset(i);
                    }}
                    className={cn(ICON, 'hover:border-decrease hover:text-decrease')}
                  >
                    <RiDeleteBinLine size={12} aria-hidden />
                  </button>
                </Tooltip>
              ) : (
                <span aria-hidden className="size-6" />
              )}
            </div>
          </div>
        ))}
      </div>
      {replacing !== null && presets[replacing] && (
        <ReplacePresetConfirm
          slot={replacing}
          doc={presets[replacing]}
          name={name}
          meta={meta}
          onConfirm={() => {
            setReplacing(null);
            onSavePreset(replacing);
          }}
          onCancel={() => setReplacing(null)}
        />
      )}
      {asking && (
        <ConfirmDialog
          id="about-remove-all-confirm"
          title="remove all blocks?"
          yes="remove all"
          no="cancel"
          onYes={() => {
            setAsking(false);
            onRemoveAll();
          }}
          onNo={() => setAsking(false)}
        />
      )}
      <div className="mt-5 flex justify-end">
        <Button id="about-settings-done" size="sm" variant="primary" onClick={close}>
          done
        </Button>
      </div>
    </dialog>
  );
}

function Preview({ cols, rows, on }: { cols: number; rows: number; on: boolean }) {
  const id = `about-settings-tiles-${useId().replace(/[^\w-]/g, '')}`;
  const pitch = CELL + GAP;
  const w = cols * pitch - GAP;
  const h = rows * pitch - GAP;
  const fill = on ? 'fill-primaryBlue/55' : 'fill-textTertiary/45';
  return (
    <svg aria-hidden viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet" className="h-11 w-full">
      <defs>
        <pattern id={id} patternUnits="userSpaceOnUse" width={pitch} height={pitch}>
          <rect width={CELL} height={CELL} className={cn(fill, 'soft:hidden bubble:hidden')} />
          <rect width={CELL} height={CELL} rx={0.22 * CELL} className={cn(fill, 'hidden soft:inline')} />
          <circle cx={CELL / 2} cy={CELL / 2} r={CELL * 0.42} className={cn(fill, 'hidden bubble:inline')} />
        </pattern>
      </defs>
      <rect width={w} height={h} fill={`url(#${id})`} />
    </svg>
  );
}
