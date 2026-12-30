import {
  RiAlignBottom,
  RiAlignCenter,
  RiAlignLeft,
  RiAlignRight,
  RiAlignTop,
  RiAlignVertically,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFileCopyLine,
  RiImageEditLine
} from '@remixicon/react';
import { type DragEvent, type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { type AboutBlock, ALIGNS, type BlockKind, FONT_WORD, FONTS, PAD_MAX, PAD_MIN, PAD_STEP, VALIGNS, WANTS, isVideo, LINK_MAX, heldLink, linkFault, ownDrop, shownLink } from '@/infra/about-blocks';
import { givesBackTo } from '@/infra/notice-focus';
import { shouldIgnore } from '@/infra/save-shortcut';
import { Button } from '@/shared-components/Button';
import { INPUT } from '@/shared-components/input';
import { useSheetBack } from '@/shared-components/MobileSheet';
import { Segmented } from '@/shared-components/Segmented';
import { Select } from '@/shared-components/Select';
import { Stepper } from '@/shared-components/Stepper';
import { TIP_CARD, Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

import { ColorPick } from './ColorPick';
import { ColorPop, popFocusables } from './ColorPop';
import { copies, takeFrom, useDragSource } from './drag-source.ts';
import { LinkSteps } from './link-steps.ts';

const ROW = 'grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2';
const KEY = 'text-xs text-textTertiary';
const SECTION = 'flex flex-col gap-2.5 border-t border-primaryStroke pt-2.5 first:border-t-0 first:pt-0';

type Chip = 'paint' | 'ink' | 'edge';
const FALLBACK: Record<Chip, string> = { paint: '#1b1b24', ink: '#ffffff', edge: '#3a3a4a' };
const COLOR_WORD: Record<Chip, string> = { paint: 'fill', ink: 'text', edge: 'border' };
const BARE: ReadonlySet<BlockKind> = new Set(['image']);
const FONT_LOOK: Record<AboutBlock['font'], string> = {
  geist: 'font-sans',
  mono: 'font-mono',
  serif: 'font-serif',
  display: 'font-sans font-extrabold tracking-wide'
};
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
const LINK_FAULT = {
  start: 'needs http or https',
  begin: 'check the start',
  twice: 'the start is there twice',
  user: 'take out the name before @',
  space: 'no spaces in the site name',
  port: 'check the port',
  empty: 'add the site name',
  site: 'check the site name',
  long: `too long: ${LINK_MAX} characters at most`
};
const WHY = `pointer-events-none absolute bottom-full right-0 mb-[0.09375rem] whitespace-nowrap ${TIP_CARD} py-0`;
export type Size = { w: number; h: number; maxW: number; maxH: number };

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

const FINGER = '(hover: none) and (pointer: coarse)';

type LinkPart = Pick<AboutBlock, 'href' | 'held'>;

function LinkInput({ id, value, held, small, onChange, label = 'link' }: { id: string; value: string; held?: string; small: boolean; onChange: (part: LinkPart) => void; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const source = useDragSource(true);
  const dropped = useRef<LinkPart | null>(null);
  const inside = useRef(false);
  const dragged = useRef(false);
  const [steps] = useState(() => new LinkSteps(shownLink(value)));
  const show = (el: HTMLInputElement, text: string) => {
    if (el.value === text) return;
    el.value = text;
    steps.wrote(text);
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || (el.value === value && (inside.current || dragged.current))) return;
    if (!inside.current) dragged.current = false;
    show(el, inside.current ? value : shownLink(value));
  }, [value]);
  const leave = () => {
    if (document.activeElement === ref.current || givesBackTo(ref.current)) return;
    inside.current = false;
    setTimeout(() => {
      const el = ref.current;
      if (!el || inside.current || dragged.current) return;
      show(el, shownLink(el.value));
      steps.rests(el.value);
    });
  };
  const enter = () => {
    inside.current = true;
  };
  const byHand = () => {
    dragged.current = false;
  };
  const change = (href: string) => onChange({ href, held: heldLink(href, dropped.current?.href === href ? dropped.current.held : held) });
  const fault = linkFault(value);
  const onDrop = (e: DragEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const from = source.current;
    if (from?.field === el) return;
    const spot = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    const at = spot?.offsetNode === el ? spot.offset : el.value.length;
    const drop = ownDrop(el.value, at, e.dataTransfer.getData('text/plain'), held);
    if (!drop) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    el.setSelectionRange(at, at);
    dropped.current = drop;
    document.execCommand('insertText', false, drop.words);
    if (!drop.faulty && from && !copies(e.nativeEvent, from)) {
      takeFrom(from, el);
      el.focus({ preventScroll: true });
    }
    el.setSelectionRange(at, at + drop.words.length);
  };
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <input
        ref={ref}
        id={id}
        aria-label={label}
        aria-invalid={fault ? true : undefined}
        aria-describedby={fault ? `${id}-error` : undefined}
        defaultValue={value}
        placeholder="link"
        onInput={(e) => {
          const el = e.currentTarget;
          const { inputType } = e.nativeEvent as InputEvent;
          if (inputType !== 'historyUndo' && inputType !== 'historyRedo') return steps.typed(el.value);
          const text = steps.stepped(inputType === 'historyUndo' ? 'undo' : 'redo', el.value);
          if (text === null) return;
          el.value = text;
          change(text);
        }}
        onChange={({ target, nativeEvent }) => {
          const { value: href } = target;
          const { inputType = '' } = nativeEvent as InputEvent;
          if (!inside.current || source.current?.field === target || inputType === 'deleteByDrag') dragged.current = true;
          else if (!inputType.startsWith('history')) dragged.current = false;
          change(href);
        }}
        onFocus={enter}
        onBlur={leave}
        onPointerDown={byHand}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey) return;
          byHand();
          if (e.key === 'Enter' && !shouldIgnore(e.nativeEvent) && window.matchMedia(FINGER).matches) e.currentTarget.blur();
        }}
        onDrop={onDrop}
        className={cn(INPUT, 'h-7 min-w-0 flex-1 py-0 text-sm max-md:h-10', fault && 'border-decrease pr-7 focus:border-decrease')}
      />
      {fault && (
        <>
          <span id={`${id}-error`} className="sr-only">
            {LINK_FAULT[fault]}
          </span>
          <Tooltip content={LINK_FAULT[fault]}>
            <span className="absolute right-2 flex text-decrease">
              <RiErrorWarningLine size={15} aria-hidden />
            </span>
          </Tooltip>
          <span id={`${id}-why`} aria-hidden className={cn(WHY, !small && 'hidden [@media(hover:none)_and_(pointer:coarse)]:block')}>
            {LINK_FAULT[fault]}
          </span>
        </>
      )}
    </div>
  );
}

export function BlockSettings({
  block: b,
  onPatch,
  size,
  small,
  onDuplicate,
  onPicture,
  onRemove,
  format
}: {
  block: AboutBlock;
  onPatch: (part: Partial<AboutBlock>) => void;
  size?: Size;
  small: boolean;
  onDuplicate: () => void;
  onPicture: () => void;
  onRemove: () => void;
  format?: ReactNode;
}) {
  const [color, setColor] = useState<Chip | null>(null);
  const [open, setOpen] = useState(false);
  const targets = useRef<HTMLDivElement>(null);
  const wants = WANTS[b.kind];

  const id = (part: string) => `about-set-${part}`;
  const paintTo = (hex: string) => onPatch(hex && b.fill !== 'card' ? { paint: hex, fill: 'card' } : { paint: hex });
  const shown: Chip[] = [];
  if (b.fill === 'card' || !BARE.has(b.kind)) shown.push('paint');
  shown.push('ink');
  if (b.fill !== 'none') shown.push('edge');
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
  useSheetBack(() => shut(true), picking !== null, 'about-block');
  const onTargetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!picking) return;
    if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) {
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
      {format}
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

  const link = wants.href && !isVideo(b);
  const settings = !UNSTYLED.has(b.kind) && (
    <section aria-label="style" className={SECTION}>
      {style}
    </section>
  );

  return (
    <div id="about-block-settings" className="flex min-h-full flex-col gap-2.5">
      {settings}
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
            <LinkInput id={id('href')} value={b.href} held={b.held} small={small} onChange={onPatch} />
          </Row>
        )}
        {size && (
          <Row id={id('size-row')} label="size">
            <SizeBox id={id} b={b} size={size} onPatch={onPatch} />
          </Row>
        )}
        <div id="about-block-actions" className="flex flex-wrap gap-2.5">
          <Button id="about-duplicate" size="sm" className="flex-1 gap-1.5" onClick={onDuplicate}>
            <RiFileCopyLine size={14} aria-hidden />
            duplicate
          </Button>
          <Button id="about-modal-delete" size="sm" variant="outline-danger" className="flex-1 gap-1.5" onClick={onRemove}>
            <RiDeleteBinLine size={14} aria-hidden />
            delete
          </Button>
        </div>
      </section>
    </div>
  );
}
