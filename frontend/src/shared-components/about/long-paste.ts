import { lineAt, lineSpot, looksNew, placeCaret, signAfter, spotIn } from './text-room.ts';

const MOVES_MAX = 500;

function rowsBelow(line: HTMLElement, at: Range): number {
  return [...line.querySelectorAll('br')].filter((br) => at.comparePoint(br, 0) >= 0).length;
}

function byLink(line: HTMLElement, { startContainer, startOffset }: Range): boolean {
  const next = signAfter(line, startContainer, startOffset)?.[0];
  return [startContainer, next].some((node) => (node instanceof Element ? node : node?.parentElement)?.closest('a'));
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
  const line = at?.collapsed ? lineAt(root, at.startContainer) : null;
  const rows = text.split('\n');
  const last = rows.length - 1;
  const from = rows.findIndex((row, i) => i > 0 && row.trim() !== '') + 1;
  const to = rows.findLastIndex((row, i) => i < last && row.trim() !== '');
  const moves = at && line?.parentElement === root && from > 0 && to > from ? (to - from) * rowsBelow(line, at) : 0;
  if (!at || !line || moves < MOVES_MAX || byLink(line, at) || looksNew(root)) {
    write(rows);
    return [];
  }
  quietly(root, () => write([...rows.slice(0, from), ...rows.slice(to, last)]));
  const ends = shot();
  const { startContainer, startOffset } = spotIn(root) ?? at;
  let above: Element | null = lineAt(root, startContainer);
  for (let i = to; i < last; i += 1) above = above?.previousElementSibling ?? null;
  if (!(above instanceof HTMLElement)) {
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
