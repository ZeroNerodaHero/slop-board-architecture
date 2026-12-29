import { useEffect, useLayoutEffect, useRef } from 'react';

import { capLines, capText } from '@/infra/about-blocks';
import { shouldIgnore } from '@/infra/save-shortcut';
import { fitAdded } from '@/infra/title-edit';
import { countPoints } from '@/infra/whole-signs';
import { cn } from '@/utils/cn';

import { EMPTY_HINT } from './RichText';
import { keepInText, spotIn } from './text-room';

type Ends = Pick<Range, 'startContainer' | 'startOffset' | 'endContainer' | 'endOffset'>;

const STEPS_BACK = 5;
const SPACES_AROUND = 2;

const wordsOf = (el: HTMLElement) => el.textContent ?? '';

function rangeOf(ends: Ends): Range {
  const range = document.createRange();
  range.setStart(ends.startContainer, ends.startOffset);
  range.setEnd(ends.endContainer, ends.endOffset);
  return range;
}

function offsetsIn(el: HTMLElement, ends: Ends): [number, number] {
  const before = document.createRange();
  before.selectNodeContents(el);
  before.setEnd(ends.startContainer, ends.startOffset);
  const from = before.toString().length;
  return [from, from + rangeOf(ends).toString().length];
}

function nodeAt(el: HTMLElement, offset: number): [Node, number] {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = offset;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const size = node.textContent?.length ?? 0;
    if (left <= size) return [node, left];
    left -= size;
  }
  return [el, el.childNodes.length];
}

const pick = (el: HTMLElement, from: number, to: number) => window.getSelection()?.setBaseAndExtent(...nodeAt(el, from), ...nodeAt(el, to));

function spotUnder(el: HTMLElement, x: number, y: number): Range | null {
  const at = document.caretPositionFromPoint?.(x, y);
  const spot = at ? document.createRange() : (document.caretRangeFromPoint?.(x, y) ?? null);
  if (at) spot?.setStart(at.offsetNode, at.offset);
  return spot && el.contains(spot.startContainer) ? spot : null;
}

function replacesWord(e: InputEvent, el: HTMLElement, spot: Ends): boolean {
  if (e.inputType === 'insertReplacementText') return true;
  return e.inputType === 'insertText' && rangeOf(spot).toString() !== '' && Boolean(spotIn(el)?.collapsed);
}

export function InlineText({
  id,
  value,
  max,
  label,
  placeholder,
  editable,
  next,
  lines = false,
  onChange,
  className
}: {
  id: string;
  value: string;
  max: number;
  label: string;
  placeholder: string;
  editable: boolean;
  next?: string;
  lines?: boolean;
  onChange: (v: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const composing = useRef<{ was: string; at: [number, number] } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !composing.current && el.textContent !== value) el.textContent = value;
  }, [value]);
  const cutting = useRef(0);
  const settling = useRef(false);
  const cap = lines ? capLines : capText;
  const over = (el: HTMLElement) => countPoints(wordsOf(el)) > max;
  const roomAt = (el: HTMLElement, spot: Ends) => max - countPoints(wordsOf(el)) + countPoints(rangeOf(spot).toString());
  const emit = (el: HTMLElement) => {
    const words = wordsOf(el);
    if (words !== value) onChange(words);
  };
  const settle = (el: HTMLElement, change: () => void) => {
    settling.current = true;
    try {
      change();
    } finally {
      settling.current = false;
    }
    emit(el);
  };
  const rewrite = (el: HTMLElement, was: string, at: [number, number] | null) => {
    const now = wordsOf(el);
    const { from, to, cut } = fitAdded(was, now, at, max, cap);
    el.textContent = cap(now.slice(0, from) + cut + now.slice(to), max);
    const caret = Math.min(from + cut.length, wordsOf(el).length);
    pick(el, caret, caret);
  };
  const cutComposed = (el: HTMLElement, was: string, at: [number, number]) => {
    const now = wordsOf(el);
    const { from, to, cut } = fitAdded(was, now, at, max, cap);
    document.execCommand('undo');
    if (wordsOf(el) === was) {
      pick(el, from, was.length - (now.length - to));
      if (cut) document.execCommand('insertText', false, cut);
    } else {
      if (wordsOf(el) !== now) document.execCommand('redo');
      if (wordsOf(el) === now) {
        pick(el, from, to);
        document.execCommand(cut ? 'insertText' : 'delete', false, cut);
      }
    }
    if (over(el)) rewrite(el, was, at);
  };
  const endComposing = (el: HTMLElement, { was, at }: { was: string; at: [number, number] }) => {
    composing.current = null;
    if (!over(el)) emit(el);
    else settle(el, () => (el.isConnected ? cutComposed(el, was, at) : rewrite(el, was, at)));
  };
  const stepOn = (el: HTMLElement, back: boolean) => {
    if (!over(el)) return;
    settle(el, () => {
      if (!back) document.execCommand('redo');
      for (let i = 0; i < STEPS_BACK && over(el); i += 1) document.execCommand('undo');
      if (over(el)) rewrite(el, value, null);
      else keepInText();
    });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el || !editable) return;
    const guard = (e: InputEvent) => {
      if (composing.current || e.isComposing || !e.cancelable || !e.inputType.startsWith('insert')) return;
      const target = e.getTargetRanges()[0];
      const spot = target && el.contains(target.startContainer) && el.contains(target.endContainer) ? target : spotIn(el);
      const breaks = e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak';
      const data = breaks ? '\n' : (e.data ?? e.dataTransfer?.getData('text/plain') ?? '');
      if (!spot || !data) return;
      const cut = cap(data, roomAt(el, spot));
      if (cut === data) return;
      const whole = replacesWord(e, el, spot);
      e.preventDefault();
      if (!cut || whole) return;
      pick(el, ...offsetsIn(el, spot));
      document.execCommand('insertText', false, cut);
    };
    el.addEventListener('beforeinput', guard);
    return () => el.removeEventListener('beforeinput', guard);
  });
  const count = [...value].length;
  const near = editable && count >= max * 0.8;
  return (
    <span className={cn('relative block min-w-0', near && 'pb-3.5')}>
      <span
        ref={ref}
        id={id}
        role={editable ? 'textbox' : undefined}
        aria-label={label}
        contentEditable={editable ? 'plaintext-only' : undefined}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        data-empty={editable && !value ? '' : undefined}
        onInput={(e) => {
          if (settling.current) return;
          const type = (e.nativeEvent as Partial<InputEvent>).inputType ?? '';
          const history = type.startsWith('history');
          if (history) keepInText();
          const el = e.currentTarget;
          if (over(el)) {
            if (composing.current) return;
            if (history) {
              setTimeout(() => stepOn(el, type === 'historyUndo'));
              return;
            }
          }
          const raw = wordsOf(el);
          if (!composing.current && cap(raw, max) !== raw) rewrite(el, value, null);
          onChange(wordsOf(el));
        }}
        onCompositionStart={(e) => {
          clearTimeout(cutting.current);
          if (composing.current) return;
          const el = e.currentTarget;
          const spot = spotIn(el);
          const was = wordsOf(el);
          composing.current = { was, at: spot ? offsetsIn(el, spot) : [was.length, was.length] };
        }}
        onCompositionEnd={(e) => {
          const el = e.currentTarget;
          const start = composing.current;
          if (start && over(el)) {
            cutting.current = window.setTimeout(() => endComposing(el, start));
            return;
          }
          composing.current = null;
          emit(el);
        }}
        onDrop={(e) => {
          const el = e.currentTarget;
          const text = e.dataTransfer.getData('text/plain');
          const own = spotIn(el);
          if (!text || (own && !own.collapsed && own.toString() === text)) return;
          const room = max - countPoints(wordsOf(el));
          const cut = cap(text, room);
          const spot = cut === text && countPoints(text) + SPACES_AROUND <= room ? null : spotUnder(el, e.clientX, e.clientY);
          if (!spot) return;
          e.preventDefault();
          if (!cut) return;
          el.focus();
          const [at] = offsetsIn(el, spot);
          pick(el, at, at);
          document.execCommand('insertText', false, cut);
        }}
        onPaste={(e) => {
          e.preventDefault();
          const spot = spotIn(e.currentTarget);
          const cut = spot ? cap(e.clipboardData.getData('text/plain'), roomAt(e.currentTarget, spot)) : '';
          if (cut) document.execCommand('insertText', false, cut);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || shouldIgnore(e.nativeEvent)) return;
          e.preventDefault();
          if (lines) {
            if (count < max) document.execCommand('insertText', false, '\n');
            return;
          }
          const to = next ? document.getElementById(next) : null;
          if (to) {
            to.focus();
            const s = window.getSelection();
            s?.selectAllChildren(to);
            s?.collapseToEnd();
          } else e.currentTarget.closest<HTMLElement>('[data-block]')?.focus();
        }}
        className={cn(
          'block min-w-0 outline-none [overflow-wrap:anywhere]',
          EMPTY_HINT,
          editable && 'pointer-events-auto cursor-text select-text whitespace-pre-wrap focus:-mx-1 focus:rounded-control focus:bg-white/10 focus:px-1',
          className
        )}
      />
      {near && (
        <span aria-hidden className="pointer-events-none absolute right-0 bottom-0 text-[11px] leading-none font-normal text-textTertiary tabular-nums">
          {count}/{max}
        </span>
      )}
    </span>
  );
}
