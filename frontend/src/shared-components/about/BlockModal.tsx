import { RiCloseLine } from '@remixicon/react';
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { type AboutBlock, kindWord } from '@/infra/about-blocks';
import { BOX_FULL, END_LEFT_OUT } from '@/infra/about-finish';
import { shouldIgnore } from '@/infra/save-shortcut';
import { useSheetBack } from '@/shared-components/MobileSheet';
import { closesFirst, useLooseEscape } from '@/shared-components/useLooseEscape';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';

import { BlockSettings, type Size } from './BlockTools';
import { TOOL } from './tool';
import { BlockView, type PageMeta } from './BlockView';
import { MarkRow } from './FormatTools';
import { KIND_ICON } from './GridParts';
import type { Full } from './RichText';
import { caretToEnd } from './text-room';

type Fit = { w: number; h: number; k: number };

const MOST = 1.75;
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea, a[href], [contenteditable="true"], [tabindex="0"]';
const POP_MS = 220;
const LIVE = 'input, textarea, button, a, [contenteditable="true"], [role=slider]';

const shown = (el: HTMLElement) => el.getClientRects().length > 0;

function typeIn(host: HTMLElement | null): boolean {
  const editable = host?.querySelector<HTMLElement>('[contenteditable="true"]');
  if (!editable) return false;
  editable.focus({ preventScroll: true });
  caretToEnd(editable);
  return true;
}

function FullNote({ what }: { what: Full }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const tall = () => el.offsetHeight > 2.5 * parseFloat(getComputedStyle(el).lineHeight);
    setShort(tall());
    const watch = new ResizeObserver(() => flushSync(() => setShort(tall())));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <>
      <span ref={ref} className={cn('block', short && 'pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 opacity-0')}>
        {what === 'words' ? END_LEFT_OUT : BOX_FULL}
      </span>
      {short && <span aria-hidden>{BOX_FULL}</span>}
    </>
  );
}

export function BlockModal({
  b,
  name,
  meta,
  small,
  cell,
  size,
  onPatch,
  onPicture,
  onDuplicate,
  onRemove,
  onClose
}: {
  b: AboutBlock;
  name: string;
  meta: PageMeta;
  small: boolean;
  cell: () => HTMLElement | null;
  size?: Size;
  onPatch: (part: Partial<AboutBlock>) => void;
  onPicture: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const played = useRef(false);
  const [fit, setFit] = useState<Fit | null>(null);
  const [full, setFull] = useState<{ what: Full | null; nth: number }>({ what: null, nth: 0 });
  useStackedWindow(root, 'about-block');
  useLooseEscape(root, 'about-block', onClose);
  useSheetBack(onClose, true, 'about-block');

  useLayoutEffect(() => {
    const el = root.current;
    return () => {
      const s = window.getSelection();
      if (s?.anchorNode && el?.contains(s.anchorNode)) s.removeAllRanges();
    };
  }, []);

  useLayoutEffect(() => {
    const at = cell()?.querySelector<HTMLElement>('[data-fit]');
    const room = stage.current;
    if (!at || !room) return;
    let held = false;
    const measure = () => {
      const w = at.offsetWidth;
      const h = at.offsetHeight;
      if (!w || !h) return;
      const cs = getComputedStyle(room);
      const sides = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const roomH = small ? window.innerHeight * 0.42 : room.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const scale = (wide: number) => Math.max(0.3, Math.min(MOST, (wide - sides) / w, roomH / h));
      const block = pop.current;
      const scroller = small ? room.parentElement : null;
      let k = scale(room.clientWidth);
      held = false;
      if (block && scroller) {
        const bar = () => scroller.offsetWidth - scroller.clientWidth;
        const widest = scale(room.clientWidth + bar());
        const tryAt = (tall: string) => {
          block.style.minHeight = tall;
          block.style.maxHeight = tall;
        };
        tryAt(`${h * widest}px`);
        k = scale(room.clientWidth);
        if (k < widest) {
          tryAt(`${h * k}px`);
          held = bar() === 0;
        }
        tryAt('');
      }
      setFit((now) => (now && now.w === w && now.h === h && Math.abs(now.k - k) < 0.001 ? now : { w, h, k }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(at);
    watch.observe(room);
    const again = () => {
      if (held) measure();
    };
    const around = new ResizeObserver(again);
    if (box.current) around.observe(box.current);
    window.addEventListener('resize', again);
    return () => {
      watch.disconnect();
      around.disconnect();
      window.removeEventListener('resize', again);
    };
  }, [cell, small]);

  useLayoutEffect(() => {
    if (!fit || played.current) return;
    played.current = true;
    const el = pop.current;
    const panel = box.current;
    const from = cell()?.getBoundingClientRect();
    if (!typeIn(el)) root.current?.querySelector<HTMLElement>('#about-modal-close')?.focus({ preventScroll: true });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !el || !from || !panel) return;
    const to = el.getBoundingClientRect();
    if (!to.width || !to.height || !from.width || !from.height) return;
    const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
    el.animate(
      [
        {
          transformOrigin: 'top left',
          transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`
        },
        { transformOrigin: 'top left', transform: 'none' }
      ],
      { duration: POP_MS, easing: ease }
    );
    panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: POP_MS, easing: ease });
    shade.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: POP_MS, easing: ease });
  }, [fit, cell]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (e.defaultPrevented || closesFirst('about-block') || shouldIgnore(e.nativeEvent)) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(shown);
    const first = all[0];
    const last = all[all.length - 1];
    if (!first || !last) return;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !box.current?.contains(at))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (at === last || !box.current?.contains(at))) {
      e.preventDefault();
      first.focus();
    }
  };

  const word = kindWord(b.kind);
  const onFull = (what: Full | null) => setFull(({ nth }) => ({ what, nth: nth + 1 }));

  return createPortal(
    <div
      ref={root}
      id="about-block-modal"
      data-modal-layer=""
      onKeyDown={onKey}
      className={cn('fixed inset-0 flex justify-center', small ? 'items-end' : 'items-center p-4')}
    >
      <div ref={shade} id="about-modal-backdrop" data-window-shade="" aria-hidden onClick={onClose} className="absolute inset-0 select-none bg-black/60" />
      <div aria-hidden className="pointer-events-none absolute inset-0" />
      <section
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        className={cn(
          'relative flex flex-col overflow-hidden border border-primaryStroke bg-background text-textPrimary',
          small ? 'max-h-[92dvh] w-full rounded-t-panel border-x-0 border-b-0' : 'h-[min(640px,calc(100dvh-2rem))] w-[min(980px,calc(100vw-2rem))] rounded-panel'
        )}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-primaryStroke px-3 py-2">
          <h2 id="about-modal-title" className="flex shrink-0 items-center gap-1.5 border-l-4 border-primaryBlue pl-3 text-sm font-semibold">
            <span id="about-modal-kind" className="flex size-5 shrink-0 items-center justify-center">
              {KIND_ICON[b.kind]}
            </span>
            <span>{word}</span>
          </h2>
          <span id="about-box-full" role="status" className="relative min-w-0 flex-1 text-right font-code text-[0.6875rem] leading-tight text-decrease">
            {full.what && <FullNote key={full.nth} what={full.what} />}
          </span>
          <button id="about-modal-close" type="button" aria-label="close" onClick={onClose} className={TOOL}>
            <RiCloseLine size={16} aria-hidden />
          </button>
        </header>
        <div className={cn('flex min-h-0 flex-1', small ? 'flex-col overflow-y-auto overscroll-contain' : 'flex-row')}>
          <div
            ref={stage}
            className={cn('flex min-w-0 justify-center bg-backgroundSecondary', small ? 'shrink-0 p-4' : 'flex-1 items-center overflow-auto overscroll-contain p-8')}
          >
            {fit && (
              <div
                ref={pop}
                id="about-modal-block"
                onClick={(e) => {
                  if (e.target instanceof Element && e.target.closest(LIVE)) return;
                  typeIn(pop.current);
                }}
                style={{ width: fit.w * fit.k, height: fit.h * fit.k }}
                className="shrink-0"
              >
                <div
                  id="about-modal-face"
                  style={{ width: fit.w, height: fit.h, transform: `scale(${fit.k})`, transformOrigin: 'top left' }}
                  className="overflow-hidden"
                >
                  <BlockView b={b} name={name} meta={meta} edit ink={{ id: `about-modal-ink-${b.id}`, on: true, editable: true, bar: false, onPatch, onFull }} />
                </div>
              </div>
            )}
          </div>
          <aside
            aria-label="settings"
            className={cn(
              'shrink-0 p-3',
              small
                ? 'border-t border-primaryStroke pb-[max(0.75rem,env(safe-area-inset-bottom))]'
                : 'w-72 overflow-y-auto overscroll-contain border-l border-primaryStroke'
            )}
          >
            <BlockSettings
              block={b}
              onPatch={onPatch}
              size={size}
              onDuplicate={onDuplicate}
              onPicture={onPicture}
              onRemove={onRemove}
              format={b.kind === 'text' ? <MarkRow root={pop} /> : undefined}
            />
          </aside>
        </div>
      </section>
    </div>,
    document.body
  );
}
