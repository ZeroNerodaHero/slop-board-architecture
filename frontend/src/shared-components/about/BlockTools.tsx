import {
  RiAddLine,
  RiAlignBottom,
  RiAlignCenter,
  RiAlignLeft,
  RiAlignRight,
  RiAlignTop,
  RiAlignVertically,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFileCopyLine,
  RiImageEditLine,
  RiSubtractLine
} from '@remixicon/react';
import { type ChangeEvent, type KeyboardEvent, type ReactNode, useRef, useState } from 'react';

import {
  type AboutBlock,
  ALIGNS,
  type BlockKind,
  FONT_WORD,
  FONTS,
  PAD_MAX,
  PAD_MIN,
  PAD_STEP,
  RETIRED_KINDS,
  type FileKind,
  VALIGNS,
  WANTS,
  cleanLink,
  fileSrc,
  isVideo
} from '@/infra/about-blocks';
import { Button } from '@/shared-components/Button';
import { INPUT } from '@/shared-components/input';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { Segmented } from '@/shared-components/Segmented';
import { Select } from '@/shared-components/Select';
import { uploadBusy, type UploadState } from '@/infra/upload';
import { Tooltip } from '@/shared-components/Tooltip';
import { UploadProgress } from '@/shared-components/UploadProgress';
import { cn } from '@/utils/cn';

import { ColorPick } from './ColorPick';
import { ColorPop, popFocusables } from './ColorPop';
import { canLess, canMore, clampStep, stepTo } from './step';

export const TOOL =
  'flex size-7 max-md:size-11 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors hover:border-primaryBlue hover:text-textPrimary disabled:opacity-40 disabled:hover:border-primaryStroke';

const ACCEPT: Record<FileKind, string> = { image: 'image/*', video: 'video/mp4,video/webm', sound: 'audio/*' };
const FILE_WORD: Record<FileKind, string> = { image: 'picture', video: 'clip', sound: 'sound' };
const ROW = 'grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2';
const KEY = 'text-xs text-textTertiary';
const SECTION = 'flex flex-col gap-2.5 border-t border-primaryStroke pt-2.5 first:border-t-0 first:pt-0';
const HEAD = 'text-xs font-semibold text-textSecondary';
const ICON_BUTTON =
  'flex size-7 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors hover:border-primaryBlue hover:text-textPrimary disabled:opacity-40 disabled:hover:border-primaryStroke';

type Chip = 'paint' | 'ink' | 'edge';
const FALLBACK: Record<Chip, string> = { paint: '#1b1b24', ink: '#ffffff', edge: '#3a3a4a' };
const COLOR_WORD: Record<Chip, string> = { paint: 'fill', ink: 'text', edge: 'border' };
const BARE: ReadonlySet<BlockKind> = new Set(['image', 'clip', 'divider']);
const FONT_LOOK: Record<AboutBlock['font'], string> = {
  geist: 'font-sans',
  mono: 'font-mono',
  serif: 'font-serif',
  display: 'font-sans font-extrabold tracking-wide'
};
const MORE: ReadonlySet<BlockKind> = new Set(['sound', 'stats']);
const UNSTYLED: ReadonlySet<BlockKind> = new Set(['image']);
const ALIGN_ICON: Record<AboutBlock['align'], ReactNode> = {
  left: <RiAlignLeft size={15} aria-hidden />,
  center: <RiAlignCenter size={15} aria-hidden />,
  right: <RiAlignRight size={15} aria-hidden />
};
const VALIGN_ICON: Record<AboutBlock['valign'], ReactNode> = {
  top: <RiAlignTop size={15} aria-hidden />,
  middle: <RiAlignVertically size={15} aria-hidden />,
  bottom: <RiAlignBottom size={15} aria-hidden />
};
const TILE = 'relative size-3.5 shrink-0 overflow-hidden rounded-[min(var(--r-control),3px)] max-md:size-4';
const STEP =
  'flex w-7 shrink-0 items-center justify-center rounded-control text-textSecondary outline-none transition-colors hover:text-textPrimary focus-visible:text-primaryBlue active:scale-[0.97] disabled:opacity-40 disabled:hover:text-textSecondary max-md:w-10';

export type Upload = (kind: FileKind, file: File, key?: string) => Promise<number | null>;
export type Size = { w: number; h: number; maxW: number; maxH: number };

function Stepper({
  id,
  word,
  value,
  max,
  onChange,
  min = 1,
  step = 1,
  disabled = false
}: {
  id: string;
  word: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
  min?: number;
  step?: number;
  disabled?: boolean;
}) {
  const set = (n: number) => onChange(clampStep(n, max, min));
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (disabled) return;
    const next = stepTo(e.key, value, max, min, step);
    if (next === null) return;
    e.preventDefault();
    if (next !== value) onChange(next);
  };
  return (
    <div className="flex h-7 shrink-0 items-stretch rounded-control border border-primaryStroke bg-backgroundSecondary max-md:h-10">
      <Tooltip content={`less ${word}`}>
        <button
          id={`${id}-less`}
          type="button"
          aria-label={`less ${word}`}
          disabled={disabled || !canLess(value, min)}
          onClick={() => set(value - step)}
          className={STEP}
        >
          <RiSubtractLine size={14} aria-hidden />
        </button>
      </Tooltip>
      <span
        id={id}
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={word}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        className="flex min-w-6 items-center justify-center text-sm tabular-nums text-textPrimary outline-none focus-visible:text-primaryBlue"
      >
        {value}
      </span>
      <Tooltip content={`more ${word}`}>
        <button
          id={`${id}-more`}
          type="button"
          aria-label={`more ${word}`}
          disabled={disabled || !canMore(value, max)}
          onClick={() => set(value + step)}
          className={STEP}
        >
          <RiAddLine size={14} aria-hidden />
        </button>
      </Tooltip>
    </div>
  );
}

function PadBox({ id, b, disabled, onPatch }: { id: (part: string) => string; b: AboutBlock; disabled: boolean; onPatch: (part: Partial<AboutBlock>) => void }) {
  return (
    <div id={id('pad')} role="group" aria-label="padding" className={cn('flex items-center gap-1.5', disabled && 'opacity-50')}>
      <span aria-hidden className="text-xs text-textTertiary">
        padding
      </span>
      <Stepper id={id('pad-value')} word="padding" value={b.pad} min={PAD_MIN} max={PAD_MAX} step={PAD_STEP} disabled={disabled} onChange={(pad) => onPatch({ pad })} />
    </div>
  );
}

function SizeBox({ id, b, size, onPatch }: { id: (part: string) => string; b: AboutBlock; size: Size; onPatch: (part: Partial<AboutBlock>) => void }) {
  return (
    <div id={id('size')} role="group" aria-label="size" className="flex items-center gap-1">
      <Stepper id={id('w')} word="width" value={b.w} max={size.maxW} onChange={(w) => onPatch({ w })} />
      <span aria-hidden className="text-xs text-textTertiary">
        ×
      </span>
      <Stepper id={id('h')} word="height" value={b.h} max={size.maxH} onChange={(h) => onPatch({ h })} />
    </div>
  );
}

function Swatch({ chip, b, none }: { chip: Chip; b: AboutBlock; none: boolean }) {
  const paint = b.paint ?? '';
  if (chip === 'edge') {
    const edge = b.edge ?? '';
    return <span aria-hidden className={cn(TILE, 'border-[3px]', !edge && 'border-secondaryStroke')} style={edge ? { borderColor: edge } : undefined} />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        TILE,
        'flex items-center justify-center border border-secondaryStroke',
        !paint && 'bg-backgroundSecondary',
        none && 'after:absolute after:-top-1/4 after:left-1/2 after:h-[150%] after:w-[1.5px] after:rotate-45 after:bg-decrease'
      )}
      style={paint ? { background: paint } : undefined}
    >
      {chip === 'ink' && (
        <span className={cn('text-[10px] font-extrabold leading-none', !b.ink && 'text-textPrimary')} style={b.ink ? { color: b.ink } : undefined}>
          A
        </span>
      )}
    </span>
  );
}

function colorAria(chip: Chip, value: string, none: boolean): string {
  return `${COLOR_WORD[chip]} color${none ? ', none' : value ? ` ${value}` : ', theme'}`;
}

function Row({ id, label, htmlFor, children }: { id?: string; label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div id={id} className={ROW}>
      {htmlFor ? (
        <label htmlFor={htmlFor} className={KEY}>
          {label}
        </label>
      ) : (
        <span className={KEY}>{label}</span>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function LinkInput({ id, value, onChange, label = 'link' }: { id: string; value: string; onChange: (v: string) => void; label?: string }) {
  const bad = cleanLink(value) === null;
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <input
        id={id}
        aria-label={label}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? `${id}-error` : undefined}
        value={value}
        maxLength={500}
        placeholder="link"
        onChange={(e) => onChange(e.target.value)}
        className={cn(INPUT, 'h-7 min-w-0 flex-1 py-0 text-sm max-md:h-10', bad && 'border-decrease pr-7 focus:border-decrease')}
      />
      {bad && (
        <>
          <span id={`${id}-error`} className="sr-only">
            needs http or https
          </span>
          <Tooltip content="needs http or https">
            <span className="absolute right-2 flex text-decrease">
              <RiErrorWarningLine size={15} aria-hidden />
            </span>
          </Tooltip>
        </>
      )}
    </div>
  );
}

function FilePick({
  id,
  name,
  kind,
  value,
  upload = null,
  onPick,
  onClear
}: {
  id: string;
  name: string;
  kind: FileKind;
  value: number;
  upload?: UploadState | null;
  onPick: (file: File) => void;
  onClear: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onPick(file);
  };
  const thumb = kind === 'image' && (value > 0 || uploadBusy(upload));
  return (
    <div className="flex items-center gap-2">
      {thumb && (
        <UploadProgress kind="bucket" round="control" state={upload} onRetry={() => ref.current?.click()} className="size-7 shrink-0">
          {value > 0 ? (
            <img src={fileSrc(name, value)} alt="" className="size-7 shrink-0 rounded-control border border-primaryStroke object-cover" />
          ) : (
            <span className="block size-7 rounded-control border border-primaryStroke" />
          )}
        </UploadProgress>
      )}
      <Button id={id} size="sm" className="px-2 py-1 text-xs max-md:min-h-0" onClick={() => ref.current?.click()}>
        {value > 0 ? `replace ${FILE_WORD[kind]}` : `add ${FILE_WORD[kind]}`}
      </Button>
      {value > 0 && (
        <Tooltip content={`remove the ${FILE_WORD[kind]}`}>
          <button id={`${id}-clear`} type="button" aria-label={`remove the ${FILE_WORD[kind]}`} onClick={onClear} className={ICON_BUTTON}>
            <RiDeleteBinLine size={14} aria-hidden />
          </button>
        </Tooltip>
      )}
      <input ref={ref} type="file" accept={ACCEPT[kind]} className="hidden" onChange={onFile} />
    </div>
  );
}

export function BlockSettings({
  block: b,
  name,
  onPatch,
  upload,
  uploads,
  size,
  onDuplicate,
  onPicture,
  onRemove
}: {
  block: AboutBlock;
  name: string;
  onPatch: (part: Partial<AboutBlock>) => void;
  upload: Upload;
  uploads: Readonly<Record<string, UploadState>>;
  size?: Size;
  onDuplicate: () => void;
  onPicture: () => void;
  onRemove: () => void;
}) {
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [color, setColor] = useState<Chip | null>(null);
  const [open, setOpen] = useState(false);
  const targets = useRef<HTMLDivElement>(null);
  const wants = WANTS[b.kind];

  const id = (part: string) => `about-set-${part}`;
  const paintTo = (hex: string) => onPatch(hex && b.fill !== 'card' ? { paint: hex, fill: 'card' } : { paint: hex });
  const shown: Chip[] = [];
  if (b.fill === 'card' || !(BARE.has(b.kind) || RETIRED_KINDS.has(b.kind))) shown.push('paint');
  shown.push('ink');
  if (b.fill !== 'none' || b.kind === 'divider') shown.push('edge');
  const target = color && shown.includes(color) ? color : null;
  const picking = open && target !== null ? target : null;
  if (open && target === null) setOpen(false);
  const chipId = (chip: Chip) => id(`color-${chip}-chip`);
  const press = (chip: Chip) => {
    if (chip === picking) {
      setOpen(false);
      return;
    }
    setColor(chip);
    setOpen(true);
  };
  const shut = (back: boolean) => {
    setOpen(false);
    if (back && target) document.getElementById(chipId(target))?.focus();
  };
  const onTargetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!picking) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      shut(true);
      return;
    }
    if (e.key !== 'Tab' || e.shiftKey || e.target !== document.getElementById(chipId(picking))) return;
    const first = popFocusables(id('color-pop'))[0];
    if (!first) return;
    e.preventDefault();
    e.stopPropagation();
    first.focus();
  };
  const key = (slot: string) => `${b.id}:${slot}`;
  const send = async (kind: FileKind, file: File, slot: string, done: (fileId: number) => void) => {
    if (kind === 'image') {
      const saved = await upload(kind, file, key(slot));
      if (saved !== null) done(saved);
      return;
    }
    setBusy(`uploading ${FILE_WORD[kind]}…`);
    try {
      const saved = await upload(kind, file);
      if (saved !== null) done(saved);
      setBusy('');
    } catch (err: unknown) {
      setBusy('');
      setFailed(err instanceof Error ? err.message : 'could not upload');
    }
  };
  const status = busy && (
    <p role="status" className="text-xs text-textTertiary">
      {busy}
    </p>
  );

  const style = (
    <>
      <div ref={targets} id={id('colors')} onKeyDown={onTargetKey}>
        <Segmented
          id={id('color-target')}
          label="color"
          labeled
          value={target}
          open={picking}
          className="w-full"
          options={shown.map((chip) => {
            const none = chip === 'paint' && b.fill === 'none';
            const value = b[chip] ?? '';
            return {
              value: chip,
              label: COLOR_WORD[chip],
              id: chipId(chip),
              icon: <Swatch chip={chip} b={b} none={none} />,
              tip: none ? 'none' : value || 'theme',
              aria: colorAria(chip, value, none)
            };
          })}
          onChange={setColor}
          onPress={press}
        />
      </div>
      <div id={id('box')} className="flex items-center gap-2">
        <Segmented
          id={id('align')}
          label="align"
          value={b.align}
          options={ALIGNS.map((a) => ({ value: a, label: a, icon: ALIGN_ICON[a] }))}
          onChange={(align) => onPatch({ align })}
        />
        <span className="flex-1" />
        {b.kind === 'text' && (
          <Segmented
            id={id('valign')}
            label="vertical align"
            value={b.valign}
            options={VALIGNS.map((v) => ({ value: v, label: v, icon: VALIGN_ICON[v] }))}
            disabled={b.fill === 'none'}
            onChange={(valign) => onPatch({ valign })}
          />
        )}
      </div>
      {b.kind === 'text' && <PadBox id={id} b={b} disabled={b.fill === 'none'} onPatch={onPatch} />}
      {picking && (
        <ColorPop key={picking} id={id('color-pop')} label={`${COLOR_WORD[picking]} color`} anchorId={chipId(picking)} keep={targets} onClose={shut}>
          <ColorPick
            bare
            presets
            id={id(`color-${picking}`)}
            label={COLOR_WORD[picking]}
            value={b[picking] ?? ''}
            fallback={FALLBACK[picking]}
            alpha={picking === 'edge'}
            onChange={(hex) => (picking === 'paint' ? paintTo(hex) : onPatch({ [picking]: hex }))}
          />
        </ColorPop>
      )}
      <Select
        id={id('font')}
        label="font"
        value={b.font}
        options={FONTS.map((f) => ({ value: f, label: FONT_WORD[f], className: FONT_LOOK[f] }))}
        onChange={(font) => onPatch({ font })}
        className="w-full text-sm max-md:h-10 max-md:text-base"
      />
    </>
  );

  const link = wants.href && !RETIRED_KINDS.has(b.kind) && !isVideo(b);
  const settings = !UNSTYLED.has(b.kind) && (
    <section aria-label="style" className={SECTION}>
      {style}
    </section>
  );

  const more = (
    <>
      {wants.file && (
        <Row label={FILE_WORD[wants.file]}>
          <FilePick
            id={id('file')}
            name={name}
            kind={wants.file}
            value={b.file}
            upload={uploads[key('file')]}
            onPick={(f) => void send(wants.file ?? 'image', f, 'file', (file) => onPatch({ file }))}
            onClear={() => onPatch({ file: 0 })}
          />
        </Row>
      )}
      {b.kind === 'stats' && (
        <Row label="socials">
          <Segmented
            id={id('socials')}
            label="show socials"
            value={b.socials ? 'on' : 'off'}
            options={[
              { value: 'on', label: 'show' },
              { value: 'off', label: 'hide' }
            ]}
            onChange={(v) => onPatch({ socials: v === 'on' })}
            className="w-full"
          />
        </Row>
      )}
    </>
  );

  return (
    <div id="about-block-settings" className="flex min-h-full flex-col gap-2.5">
      {settings}
      {MORE.has(b.kind) && (
        <section aria-label="content" className={SECTION}>
          <h3 className={HEAD}>content</h3>
          {more}
        </section>
      )}
      {status}
      <TextNotice id={id('upload-failed')} text={failed} onClose={() => setFailed('')} />
      {b.kind === 'image' && (
        <div className={SECTION}>
          <Button id="about-change-image" size="sm" className="w-full gap-1.5" onClick={onPicture}>
            <RiImageEditLine size={14} aria-hidden />
            {isVideo(b) ? 'change' : 'crop or change'}
          </Button>
        </div>
      )}
      <section id="about-block-footer" aria-label="block" className={cn(SECTION, 'mt-auto')}>
        {link && (
          <Row id={id('link-row')} label="link" htmlFor={id('href')}>
            <LinkInput id={id('href')} value={b.href} onChange={(href) => onPatch({ href })} />
          </Row>
        )}
        {size && (
          <Row id={id('size-row')} label="size">
            <SizeBox id={id} b={b} size={size} onPatch={onPatch} />
          </Row>
        )}
        <div id="about-block-actions" className="flex flex-wrap gap-2.5">
          {!RETIRED_KINDS.has(b.kind) && (
            <Button id="about-duplicate" size="sm" className="flex-1 gap-1.5" onClick={onDuplicate}>
              <RiFileCopyLine size={14} aria-hidden />
              duplicate
            </Button>
          )}
          <Button id="about-modal-delete" size="sm" variant="outline-danger" className="flex-1 gap-1.5" onClick={onRemove}>
            <RiDeleteBinLine size={14} aria-hidden />
            delete
          </Button>
        </div>
      </section>
    </div>
  );
}
