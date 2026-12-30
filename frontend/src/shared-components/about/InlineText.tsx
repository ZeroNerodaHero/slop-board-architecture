import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { capLines, capText } from '@/infra/about-blocks';
import { shouldIgnore } from '@/infra/save-shortcut';
import { fitAdded, fullTeller, leavesOut } from '@/infra/title-edit';
import { countPoints } from '@/infra/whole-signs';
import { cn } from '@/utils/cn';

import { copies, takeFrom, undoSkips, useDragSource } from './drag-source.ts';
import { COUNTED, FullLine, PLATE, useFull } from './FullLine';
import { EMPTY_HINT } from './RichText';
import { keepInText, spotIn, spotUnder } from './text-room';
import { useUndoElsewhere } from './undo-elsewhere.ts';

type Ends = Pick<Range, 'startContainer' | 'startOffset' | 'endContainer' | 'endOffset'>;

const STEPS_BACK = 5;
const SPACES_AROUND = 2;
const ELSEWHERE = ['focusin', 'pointerdown', 'input'] as const;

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
  painted = false,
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
  painted?: boolean;
  onChange: (v: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const composing = useRef<{ was: string; at: [number, number] } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !composing.current && el.textContent !== value) el.textContent = value;
  }, [value]);
  const [full, onFull] = useFull();
  const [teller] = useState(() => fullTeller(onFull));
  const cutting = useRef(0);
  const settling = useRef(false);
  const tellCut = useRef<(() => void) | null>(null);
  const source = useDragSource(editable);
  const cap = lines ? capLines : capText;
  const over = (el: HTMLElement) => countPoints(wordsOf(el)) > max;
  const roomAt = (el: HTMLElement, spot: Ends) => max - countPoints(wordsOf(el)) + countPoints(rangeOf(spot).toString());
  const emit = (el: HTMLElement) => {
    const words = wordsOf(el);
    if (words === value) return;
    teller.room(words);
    onChange(words);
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
    return cut;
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
    return cut;
  };
  const endComposing = (el: HTMLElement, { was, at }: { was: string; at: [number, number] }) => {
    composing.current = null;
    if (!over(el)) {
      emit(el);
      return;
    }
    let cut = '';
    settle(el, () => {
      cut = el.isConnected ? cutComposed(el, was, at) : rewrite(el, was, at);
    });
    teller.typed(wordsOf(el), cut);
  };
  const stepOn = (el: HTMLElement, back: boolean) => {
    if (!over(el)) return;
    settle(el, () => {
      if (!back) document.execCommand('redo');
      for (let i = 0; i < STEPS_BACK && over(el); i += 1) document.execCommand('undo');
      if (over(el)) rewrite(el, value, null);
      else keepInText();
    });
    teller.stepped(wordsOf(el));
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
      const put = replacesWord(e, el, spot) ? '' : cut;
      const typed = breaks || e.inputType === 'insertText' || e.inputType === 'insertReplacementText';
      e.preventDefault();
      const all = cap(data, Infinity);
      const tell = () => {
        if (!typed) teller.put(wordsOf(el), all, put);
        else if (put !== all) teller.typed(wordsOf(el), put);
      };
      if (put) {
        pick(el, ...offsetsIn(el, spot));
        tellCut.current = tell;
        if (document.execCommand('insertText', false, put)) return;
        tellCut.current = null;
      }
      tell();
    };
    el.addEventListener('beforeinput', guard);
    return () => el.removeEventListener('beforeinput', guard);
  });
  useUndoElsewhere(ref, editable, (el) => !settling.current && !composing.current && wordsOf(el) !== value);
  useEffect(() => {
    if (!full.what) return;
    const leave = (e: Event) => {
      const el = ref.current;
      if (document.activeElement !== el && !el?.contains(e.target as Node)) teller.room();
    };
    for (const type of ELSEWHERE) document.addEventListener(type, leave, true);
    return () => {
      for (const type of ELSEWHERE) document.removeEventListener(type, leave, true);
    };
  }, [full.what, teller]);
  const count = [...value].length;
  const near = editable && (count >= max * 0.8 || Boolean(full.what));
  const plate = painted && near;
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
          const refused = !composing.current && over(el);
          const cut = !composing.current && cap(raw, max) !== raw ? rewrite(el, value, null) : '';
          const words = wordsOf(el);
          if (history) teller.stepped(words);
          else if (words !== value || !(refused || composing.current)) teller.room(words);
          if (refused) teller.typed(words, cut);
          tellCut.current?.();
          tellCut.current = null;
          onChange(words);
        }}
        onBlur={(e) => {
          if (document.activeElement !== e.currentTarget) teller.room();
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
          const taken = source.current;
          const browsers = !taken || !undoSkips(taken);
          const spot = browsers && cut === text && countPoints(text) + SPACES_AROUND <= room ? null : spotUnder(el, e.clientX, e.clientY);
          if (!spot) return;
          e.preventDefault();
          const all = cap(text, Infinity);
          const was = wordsOf(el);
          if (cut) {
            el.focus();
            const [at] = offsetsIn(el, spot);
            pick(el, at, at);
            document.execCommand('insertText', false, cut);
            if (taken && taken.field !== el && wordsOf(el) !== was && !leavesOut(all, cut) && !copies(e.nativeEvent, taken)) {
              takeFrom(taken, el);
              el.focus({ preventScroll: true });
              pick(el, at + cut.length, at + cut.length);
            }
          }
          teller.put(wordsOf(el), all, cut);
        }}
        onPaste={(e) => {
          e.preventDefault();
          const spot = spotIn(e.currentTarget);
          if (!spot) return;
          const text = e.clipboardData.getData('text/plain');
          const cut = cap(text, roomAt(e.currentTarget, spot));
          if (cut) document.execCommand('insertText', false, cut);
          teller.put(wordsOf(e.currentTarget), cap(text, Infinity), cut);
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
      {editable && (
        <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-end gap-1.5 leading-none">
          <span data-plate={plate ? '' : undefined} className={plate ? PLATE : 'contents'}>
            <FullLine id={`${id}-full`} full={full} lines={1} hug={plate} className="leading-none" />
            {near && (
              <span aria-hidden className={cn(COUNTED, 'shrink-0 leading-none', plate ? '!text-textTertiary' : 'text-textTertiary')}>
                {count}/{max}
              </span>
            )}
          </span>
        </span>
      )}
    </span>
  );
}
