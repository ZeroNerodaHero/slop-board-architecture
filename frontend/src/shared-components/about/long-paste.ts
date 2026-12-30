import { lineAt, lineSpot, looksNew, nodeAt, placeCaret, signAfter, spotIn } from './text-room.ts';

const MOVES_MAX = 500;

type Side = { line: HTMLElement; at: Range; first: Node };

function sideOf(root: HTMLElement, spot: Range, start: boolean): Side | null {
  const at = spot.cloneRange();
  at.collapse(start);
  const line = lineAt(root, at.startContainer);
  return line?.parentElement === root ? { line, at, first: signAfter(line, at.startContainer, at.startOffset)?.[0] ?? at.startContainer } : null;
}

const rowsBelow = ({ line, at }: Side) => [...line.querySelectorAll('br')].filter((br) => at.comparePoint(br, 0) >= 0).length;

const byLink = ({ at, first }: Side) => [at.startContainer, first].some((node) => (node instanceof Element ? node : node.parentElement)?.closest('a'));

function lookOf(line: Element, node: Node | undefined): string {
  let look = '';
  for (let el = node?.parentElement; el && el !== line; el = el.parentElement) look += `${el.tagName} ${el.getAttribute('data-size')} ${el.getAttribute('style')} `;
  return look;
}

const write = (rows: string[]) => document.execCommand('insertText', false, rows.join('\n'));

function quietly(root: HTMLElement, change: () => void) {
  const quiet = (e: Event) => e.stopPropagation();
  root.addEventListener('input', quiet);
  try {
    change();
  } finally {
    root.removeEventListener('input', quiet);
  }
}

export function writeRows(root: HTMLElement, text: string, shot: () => number): number[] {
  const at = spotIn(root);
  const start = at && sideOf(root, at, true);
  const end = at && sideOf(root, at, false);
  const picked = at?.collapsed === false;
  const rows = text.split('\n');
  const last = rows.length - 1;
  const full = rows.flatMap((row, i) => (i > 0 && i < last && row.trim() !== '' ? [i] : []));
  const turns = picked && start && end && lookOf(start.line, start.first) !== lookOf(end.line, end.first);
  const from = (full[turns ? 1 : 0] ?? last) + 1;
  const to = full.at(-1) ?? 0;
  const moves = end && to > from ? (to - from) * rowsBelow(end) : 0;
  const linked = start && end && (byLink(start) || byLink(end)) && !(picked && full.length === last - 1);
  if (!at || !start || !end || moves < MOVES_MAX || linked || (!picked && looksNew(root))) {
    write(rows);
    return [];
  }
  quietly(root, () => write([...rows.slice(0, from), ...rows.slice(to, last)]));
  const ends = shot();
  const { startContainer, startOffset } = spotIn(root) ?? at;
  let next = lineAt(root, startContainer) as Element | null;
  for (let i = to + 1; i < last; i += 1) next = next?.previousElementSibling ?? null;
  const above = next?.previousElementSibling;
  if (!next || !(above instanceof HTMLElement) || (picked && lookOf(above, nodeAt(above, 1)[0]) !== lookOf(next, nodeAt(next as HTMLElement, 1)[0]))) {
    quietly(root, () => document.execCommand('undo'));
    write(rows);
    return [];
  }
  placeCaret(above, lineSpot(above));
  quietly(root, () => write(['', ...rows.slice(from, to)]));
  const most = shot();
  window.getSelection()?.collapse(startContainer, startOffset);
  write(['', rows[last] ?? '']);
  return [ends, most];
}

type View = { el: Element; left: number; top: number; cut: boolean };

type Cut = { el: Element; top: number; at: number };

export function heldViews() {
  let views: View[] = [];
  let cuts: Cut[] = [];
  const onScroll = () => {
    if (cuts.some(({ el, at }) => Math.abs(el.scrollTop - at) >= 1)) drop();
  };
  const drop = () => {
    for (const { el } of cuts) el.removeEventListener('scroll', onScroll);
    cuts = [];
  };
  return {
    forget() {
      views = [];
    },
    look(root: HTMLElement) {
      views = [];
      for (let el: Element | null = root; el; el = el.parentElement) {
        const cut = cuts.find((c) => c.el === el);
        views.push({ el, left: el.scrollLeft, top: cut?.top ?? el.scrollTop, cut: cut !== undefined });
      }
      drop();
    },
    lookAgain() {
      views = views.map((v) => (v.cut ? v : { ...v, left: v.el.scrollLeft, top: v.el.scrollTop }));
    },
    show(back: boolean) {
      for (const { el, left, top } of views) if (el.scrollLeft !== left || el.scrollTop !== top) el.scrollTo({ left, top, behavior: 'instant' });
      if (back) cuts = views.filter(({ el, top }) => top - el.scrollTop >= 1).map(({ el, top }) => ({ el, top, at: el.scrollTop }));
      for (const { el } of cuts) el.addEventListener('scroll', onScroll);
      views = [];
    },
  };
}
