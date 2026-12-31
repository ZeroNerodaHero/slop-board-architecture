import { pastEmoji } from '@/infra/whole-signs';

import { SIZED } from './format.ts';
import { rowsShot } from './undo-steps.ts';

export const GAP = 'gap';
const LINES = 'p,div,li,h2,h3,blockquote';
const ARMED: readonly [string, string, string, string][] = [
  ['bold', 'b', 'b,strong', 'font-weight: bold'],
  ['italic', 'i', 'i,em', 'font-style: italic'],
  ['strikeThrough', 's', 's,strike,del', 'line-through']
];

type Turn = { text: Text; spot: number; was: string; sign: string };
type Spot = Pick<Range, 'startContainer' | 'startOffset' | 'endContainer' | 'endOffset'>;

function twinOf(root: Node, copy: Node, node: Node): Node {
  if (node === root || !node.parentNode) return copy;
  return twinOf(root, copy, node.parentNode).childNodes[[...node.parentNode.childNodes].indexOf(node as ChildNode)] ?? copy;
}

function closest(node: Node, what: string, root: HTMLElement): HTMLElement | null {
  const el = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(what) ?? null;
  return el && el !== root && root.contains(el) ? el : null;
}

export function lineAt(root: HTMLElement, node: Node): HTMLElement | null {
  const line = closest(node, LINES, root);
  return line?.querySelector(LINES) ? null : line;
}

export const linesOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(LINES)].filter((el) => !el.querySelector(LINES));

function partOf(line: HTMLElement, at: Range, before: boolean): DocumentFragment {
  const part = document.createRange();
  part.selectNodeContents(line);
  if (before) part.setEnd(at.startContainer, at.startOffset);
  else part.setStart(at.startContainer, at.startOffset);
  return part.cloneContents();
}

export function atEdge(line: HTMLElement, at: Range, start: boolean): boolean {
  const part = partOf(line, at, start);
  return !/[^ \n\u200b]/.test(part.textContent ?? '') && part.querySelectorAll('br').length <= (start ? 0 : 1);
}

export function lineSpot(line: HTMLElement, at?: Range): number {
  const part = at ? partOf(line, at, true) : line;
  const breaks = [...part.querySelectorAll('br')];
  const last = lastText(line);
  const closing = !at && breaks.length > 0 && !(last && (breaks[breaks.length - 1] as Node).compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING);
  return (part.textContent ?? '').length + breaks.length - (closing ? 1 : 0);
}

export function spotsAfter(line: HTMLElement, at?: Range): number {
  const text = line.textContent ?? '';
  let end = text.length;
  while (end > 0 && ' \n'.includes(text[end - 1] ?? '')) end -= 1;
  return Math.max(0, lineSpot(line) - (at ? lineSpot(line, at) : 0) - (text.length - end));
}

export function nodeAt(line: HTMLElement, spot: number): [Node, number] {
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let left = spot;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n instanceof Text) {
      if (left <= n.length) return [n, left];
      left -= n.length;
    } else if (n.nodeName === 'BR' && n.parentNode) {
      if (left <= 0) return [n.parentNode, [...n.parentNode.childNodes].indexOf(n as ChildNode)];
      left -= 1;
    }
  }
  return [line, line.childNodes.length];
}

export function placeCaret(line: HTMLElement, spot: number) {
  window.getSelection()?.collapse(...nodeAt(line, spot));
}

export function caretToEnd(root: HTMLElement, of: Node = root) {
  let last = of;
  while (last.lastChild) last = last.lastChild;
  const line = lineAt(root, last) ?? root;
  placeCaret(line, lineSpot(line));
}

export function caretIntoLine(root: HTMLElement) {
  const at = spotIn(root);
  if (!at?.collapsed || !(at.startContainer instanceof Element) || lineAt(root, at.startContainer)) return;
  const [above, below] = [at.startOffset - 1, at.startOffset].map((spot) => at.startContainer.childNodes[spot]);
  const lined = (part: Node) => linesOf(root).some((line) => part.contains(line));
  if (above && lined(above) && (!below || lined(below))) caretToEnd(root, above);
}

export function caretPastBreak(root: HTMLElement) {
  const at = spotIn(root);
  const line = at?.collapsed ? lineAt(root, at.startContainer) : null;
  const br = at && line && [...line.querySelectorAll('br')].filter((one) => at.comparePoint(one, 0) < 0).at(-1);
  if (!line || !br) return;
  const past = document.createRange();
  past.setStartAfter(br);
  past.collapse(true);
  const spot = lineSpot(line, past);
  if (lineSpot(line, at) - spot > 1) return;
  const [node, offset] = nodeAt(line, spot);
  if (!(node instanceof Text) || offset > 0 || !/^[ \u00a0]/.test(node.data)) return;
  if (node.data === ' ') node.data = '\u00a0';
  window.getSelection()?.collapse(node, 0);
}

export function caretPastRedo(root: HTMLElement, before: string) {
  const at = spotIn(root);
  const line = at && lineAt(root, at.startContainer);
  if (line && lineSpot(line, at) > 0 && root.querySelectorAll('br').length >= before.split('<br').length) caretPastBreak(root);
}

function turnSpace(text: Text, sign: string, spot: number) {
  const s = window.getSelection();
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = s ?? {};
  text.replaceData(spot, sign.length, sign);
  if (s && anchorNode && focusNode && (anchorNode === text || focusNode === text)) s.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
}

function wordBehind(line: HTMLElement, text: Text): boolean {
  const past = document.createRange();
  past.setStart(text, text.length);
  return /^\u200b*[^ \n\u200b]/.test(plainRows(partOf(line, past, false)));
}

export function firmSpace(root: HTMLElement, spot: Spot, firm: Set<Text>, spaces = /^ $/): boolean {
  const { endContainer: text, endOffset } = spot;
  const line = lineAt(root, text);
  if (!line || !(text instanceof Text) || !spaces.test(text.data.slice(endOffset))) return false;
  if (!wordBehind(line, text)) return false;
  turnSpace(text, '\u00a0', endOffset);
  firm.add(text);
  return true;
}

export function signAfter(line: Node, node: Node, offset: number): [Text, number] | null {
  if (node instanceof Text && offset < node.length) return [node, offset];
  const from = document.createRange();
  from.setStart(node, offset);
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const next = walk.currentNode;
    if (next === node || from.comparePoint(next, 0) < 0) continue;
    if (next.nodeName === 'BR') return null;
    if (next instanceof Text && next.length) return [next, 0];
  }
  return null;
}

export function holdSpace(root: HTMLElement, spot: Spot, words: string, firm: Set<Text>): boolean {
  const { endContainer, endOffset } = spot;
  const line = lineAt(root, endContainer);
  const [text, at] = (line && signAfter(line, endContainer, endOffset)) ?? [];
  if (!line || !text || at === undefined || text.data[at] !== ' ') return false;
  const last = text === endContainer && at === text.length - 1;
  if (!last && (words.endsWith('\n') || (text === endContainer && at > 0))) return false;
  const past = document.createRange();
  past.setStart(text, at + 1);
  const next = /[ \t]$/.test(words) ? /^\u200b*[^ \n\u200b]/ : /^ *\u200b*[^ \n\u200b]/;
  if (!next.test(plainRows(partOf(line, past, false)))) return false;
  turnSpace(text, '\u00a0', at);
  firm.add(text);
  return true;
}

export function holdLone(root: HTMLElement, spot: Spot, words: string, firm: Set<Text>): boolean {
  const { startContainer, startOffset, endContainer, endOffset } = spot;
  if (startContainer !== endContainer || startOffset === endOffset || !/^[^\n]*[ \t][^\n]*$/.test(words)) return false;
  const line = lineAt(root, startContainer);
  return line !== null && startsRow(line, startContainer, startOffset) && firmSpace(root, spot, firm, /^ +$/);
}

export function holdLast(root: HTMLElement, { startContainer, startOffset, endContainer: text, endOffset }: Spot, firm: Set<Text>): boolean {
  if (!(text instanceof Text) || startContainer !== text || startOffset === endOffset || !/^ +$/.test(text.data.slice(endOffset))) return false;
  const line = lineAt(root, text);
  if (!line || !startsRow(line, text, startOffset) || !wordBehind(line, text)) return false;
  text.replaceData(text.length - 1, 1, '\u00a0');
  firm.add(text);
  return true;
}

function losesLink(line: HTMLElement, text: Text, at: number): boolean {
  const link = closest(text, 'a', line);
  return link !== null && (text.parentElement !== link || link.parentElement !== line) && startsRow(line, text, at);
}

export function overSpaces(root: HTMLElement, { startContainer, startOffset, endContainer, endOffset }: Spot, words: string, chromium = false): { text: Text; at: number; spaces: string } | null {
  const line = lineAt(root, endContainer);
  if (!line) return null;
  if (startContainer === endContainer) {
    const [first, from = 0] = signAfter(line, startContainer, startOffset) ?? [];
    const loose = /^(?:\n|[^\n]*[ \t])/.test(words) || (chromium && /^.\n/.test(words) && first !== undefined && losesLink(line, first, from));
    if (startOffset === endOffset || !loose) return null;
  }
  const [text, at = 0] = signAfter(line, endContainer, endOffset) ?? [];
  const spaces = text && text !== startContainer && /^([ \u00a0]+)\u200b*[^ \u00a0\n\u200b]/.exec(text.data.slice(at))?.[1];
  return spaces ? { text, at: at + spaces.length, spaces } : null;
}

export function freeSpace(root: HTMLElement, all = false) {
  const at = spotIn(root);
  const line = at && lineAt(root, at.endContainer);
  const [text, spot] = (line && signAfter(line, at.endContainer, at.endOffset)) ?? [];
  if (!line || !text || spot === undefined || text.data[spot] !== '\u00a0') return;
  if (/[^ \n\u200b]\u200b*$/.test(plainRows(partOf(line, at, true)))) turnSpace(text, all ? ' '.repeat(spacesAt(text, spot)) : ' ', spot);
}

const spacesAt = (text: Text, spot: number) => /^[ \u00a0]*/.exec(text.data.slice(spot))?.[0].length ?? 0;

export function mendSpaces(root: HTMLElement, firm: Set<Text>, known: () => boolean) {
  if (!firm.size || known()) return;
  const ends: Turn[] = [];
  const runs: Turn[] = [];
  for (const text of [...firm].reverse()) {
    const line = root.contains(text) ? lineAt(root, text) : null;
    if (!line) continue;
    const add = (to: Turn[], spot: number, size: number) => {
      const was = text.data.slice(spot, spot + size);
      const sign = (startsRow(line, text, spot) ? '\u00a0' : ' ').padEnd(size);
      if (/^[ \u00a0]+$/.test(was) && was !== sign) to.push({ text, spot, was, sign });
    };
    const from = text.data.trimEnd().length;
    for (const spot of new Set([text.length - 1, 0])) add(ends, spot, 1);
    if (text.length - from > 1) add(runs, from, text.length - from);
  }
  for (const turns of [...[...ends, ...runs].map((one) => [one]), ends, [...ends, ...runs]]) {
    for (const { text, spot, sign } of turns) turnSpace(text, sign, spot);
    if (known()) return;
    for (const { text, spot, was } of turns.toReversed()) turnSpace(text, was, spot);
  }
}

function startsRow(line: HTMLElement, text: Node, spot: number): boolean {
  const at = document.createRange();
  at.setStart(text, spot);
  return /(?:^|\n)\u200b*$/.test(plainRows(partOf(line, at, true)));
}

function breakBefore(root: HTMLElement): Spot | null {
  const at = spotIn(root);
  const line = at?.collapsed ? lineAt(root, at.startContainer) : null;
  if (!at || !line || !atEdge(line, at, true)) return null;
  const lines = linesOf(root);
  const above = lines[lines.indexOf(line) - 1];
  if (!above) return null;
  const [startContainer, startOffset] = nodeAt(above, lineSpot(above));
  return { startContainer, startOffset, endContainer: at.endContainer, endOffset: at.endOffset };
}

export function lineBack(root: HTMLElement, target: Spot): Spot | null {
  if (target.startContainer !== target.endContainer || target.startOffset !== target.endOffset) return target;
  const at = spotIn(root);
  const line = at?.collapsed ? lineAt(root, at.startContainer) : null;
  const br = at && line && [...line.querySelectorAll('br')].filter((one) => at.comparePoint(one, 0) < 0).at(-1);
  if (!at || !br) return breakBefore(root);
  const over = document.createRange();
  over.selectNode(br);
  const { startContainer, startOffset, endContainer, endOffset } = over;
  over.setEnd(at.startContainer, at.startOffset);
  return /[^ \n\u200b]/.test(over.toString()) ? null : { startContainer, startOffset, endContainer, endOffset };
}

export type Picked = { first: HTMLElement; last: HTMLElement; before: HTMLElement; after: HTMLElement; soft: boolean; spaced: boolean; below: boolean; rest: HTMLElement | null };

function trimmed(part: HTMLElement, end: boolean): HTMLElement {
  const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  let text: Text | null = null;
  while (walk.nextNode()) {
    if (!(walk.currentNode as Text).length) continue;
    text = walk.currentNode as Text;
    if (!end) break;
  }
  if (text) text.data = text.data.replace(end ? /[ \n]+$/ : /^[ \n]+/, '');
  return part;
}

function overBreak(line: HTMLElement, spot: Spot): boolean {
  const over = document.createRange();
  over.setStart(spot.startContainer, spot.startOffset);
  over.setEnd(spot.endContainer, spot.endOffset);
  return over.commonAncestorContainer === line && over.cloneContents().querySelector('br') !== null;
}

export function onlyBreak(root: HTMLElement, spot: Spot): boolean {
  const over = document.createRange();
  over.setStart(spot.startContainer, spot.startOffset);
  over.setEnd(spot.endContainer, spot.endOffset);
  if (/[^ \n\u200b]/.test(over.toString())) return false;
  return lineAt(root, spot.startContainer) !== lineAt(root, spot.endContainer) || over.cloneContents().querySelector('br') !== null;
}

export function dropEmpty(part: HTMLElement): HTMLElement {
  for (const el of [...part.querySelectorAll('*')].reverse()) if (el.nodeName !== 'BR' && !el.textContent && !el.querySelector('br')) el.remove();
  return part;
}

export const boxed = (part: Node) => inside(document.createElement('div'), part) as HTMLElement;

export function lastText(part: HTMLElement): Text | null {
  const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  while (walk.nextNode()) if ((walk.currentNode as Text).length) last = walk.currentNode as Text;
  return last;
}

export function breakEdge(br: Node, line: HTMLElement): Node {
  let edge = br;
  while (edge.parentNode && edge.parentNode !== line && !edge.nextSibling) edge = edge.parentNode;
  return edge;
}

function breakOut(part: HTMLElement): HTMLElement {
  const br = [...part.querySelectorAll('br')].at(-1);
  const edge = br && breakEdge(br, part);
  if (edge && edge !== br) edge.parentNode?.insertBefore(br, edge.nextSibling);
  return part;
}

function startsBelow(line: HTMLElement, at: Range, before: HTMLElement): boolean {
  if (!/\n *$/.test(plainRows(before))) return false;
  const rest = partOf(line, at, false);
  return /[^\u200b]/.test(rest.textContent ?? '');
}

function rowEnd(line: HTMLElement, at: Range): HTMLElement | null {
  const row = document.createRange();
  row.selectNodeContents(line);
  row.setStart(at.startContainer, at.startOffset);
  const br = [...line.querySelectorAll('br')].find((el) => row.comparePoint(el, 0) === 0);
  if (!br) return null;
  row.setStartAfter(br);
  const rest = partOf(line, row, false);
  return /[^\u200b]/.test(rest.textContent ?? '') || rest.querySelector('br') ? br : null;
}

export function pickOver(root: HTMLElement, spot: Spot, lost: Lost, pasted = false): Picked | null {
  const first = lineAt(root, spot.startContainer);
  const last = lineAt(root, spot.endContainer);
  const soft = first === last;
  if (!first || !last || (soft && !overBreak(first, spot))) return null;
  const at = document.createRange();
  at.setStart(spot.startContainer, spot.startOffset);
  const upTo = boxed(partOf(first, at, true));
  const below = !soft && startsBelow(first, at, upTo);
  if (below) toText(at);
  const before = below ? breakOut(boxed(partOf(first, at, true))) : upTo;
  if (atEdge(first, at, false)) trimmed(before, true);
  at.setStart(spot.endContainer, spot.endOffset);
  const spaced = soft || !/[^ \n\u200b]\u200b*$/.test(plainRows(before)) ? null : restSpaced(last, at, lost);
  if (spaced) return { first, last, before, after: spaced, soft, spaced: true, below, rest: null };
  const edge = atEdge(last, at, true);
  const all = boxed(partOf(last, at, false));
  const sized = [...all.querySelectorAll(SIZED)].some((el) => /[^ \n\u200b]/.test(el.textContent ?? ''));
  const rest = below && (pasted || !sized) ? rowEnd(last, at) : null;
  if (rest) at.setEndBefore(rest);
  const after = rest ? boxed(at.cloneContents()) : all;
  if (edge) trimmed(after, false);
  return { first, last, before, after: below ? dropEmpty(after) : after, soft, spaced: false, below, rest };
}

function rowsOf(part: HTMLElement, sign = '\n'): string {
  for (const br of part.querySelectorAll('br')) br.replaceWith(sign);
  return part.textContent ?? '';
}

export function firmStart(part: HTMLElement): HTMLElement {
  const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const text = walk.currentNode as Text;
    if (!text.length) continue;
    text.data = text.data.replace(/^ /, '\u00a0');
    break;
  }
  return part;
}

export function spacedBreak(root: HTMLElement, spot: Spot): { line: HTMLElement; copy: HTMLElement; after: number } | null {
  const line = lineAt(root, spot.startContainer);
  if (!line || line !== lineAt(root, spot.endContainer)) return null;
  const over = document.createRange();
  over.setStart(spot.startContainer, spot.startOffset);
  over.setEnd(spot.endContainer, spot.endOffset);
  if (over.collapsed || /[^\u200b]/.test(over.toString())) return null;
  const breaks = [...line.querySelectorAll('br')];
  const picked = breaks.filter((br) => over.intersectsNode(br));
  const [br] = picked;
  if (!br || picked.length > 1) return null;
  over.setStartAfter(br);
  const before = boxed(partOf(line, over, true));
  const after = boxed(partOf(line, over, false));
  const spots = lineSpot(after);
  const rows = `${rowsOf(before)}\n${rowsOf(after)}`;
  const first = /^ \n\n[^ \n]/.test(rows);
  if (!first && !/[^ \n](?: \n\n|\n\n )[^ \n]/.test(rows)) return null;
  const copy = line.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('br')[breaks.indexOf(br)]?.remove();
  return first ? { line, copy: firmStart(copy), after: spots + 1 } : { line, copy, after: spots };
}

export type Left = { words: string; to: number; bare: boolean; headless: boolean; own: number };

type Space = Left & { shown: boolean; above: Element | null; over: string; near: boolean };

export type Lost = Map<HTMLElement, Space>;

type Seen = { rows: number; spaces: { spot: number; held: boolean; space: Omit<Space, 'words' | 'above' | 'near' | 'shown'> }[] };

export type Times = { at: number; seen: Seen[] };

export const plainRows = (part: Node) => rowsOf(boxed(part.cloneNode(true))).replace(/\u00a0/g, ' ');

const wordRows = (line: Node) => plainRows(line).replace(/[ \n]+$/, '');

const showsSpace = (line: HTMLElement) => /^\u200b*\u00a0/.test(line.textContent ?? '');

const standsThere = (line: HTMLElement, { to, own }: Pick<Left, 'to' | 'own'>) => to === 0 && own === 0 && showsSpace(line);

export function noteSpace(root: HTMLElement, lost: Lost, dropped: boolean) {
  const at = spotIn(root);
  const line = at && lineAt(root, at.startContainer);
  const words = line ? wordRows(line) : '';
  const above = line?.previousElementSibling ?? null;
  const bare = !dropped && line !== null && nodeAt(line, 1)[0].parentNode === line;
  if (line && above && (dropped || /^ +[^ \n]/.test(words))) lost.set(line, { words: words.trimStart(), to: 0, bare, headless: false, own: 0, shown: showsSpace(line), above, over: wordRows(above), near: true });
}

function seenNow(root: HTMLElement, lost: Lost, rows: number): Seen {
  const lines = lost.size > 0 ? linesOf(root) : [];
  for (const line of lost.keys()) if (!root.contains(line)) lost.delete(line);
  const spaces = [...lost].flatMap(([line, { words, to, bare, headless, own, over }]) => {
    const spot = lines.indexOf(line);
    return spot < 0 || words !== wordRows(line).trimStart() ? [] : [{ spot, held: heldSpace(line, lost) !== null, space: { to, bare, headless, own, over } }];
  });
  return { rows, spaces };
}

export function keepSpaces(root: HTMLElement, html: string, lost: Lost, times: Times) {
  const now = seenNow(root, lost, rowsShot(html));
  const known = times.seen[times.at]?.rows === now.rows;
  times.seen.splice(known ? times.at : times.at + 1, known ? 1 : Infinity, now);
  if (!known) times.at = times.seen.length - 1;
}

function sharedStart(a: string, b: string): number {
  let same = 0;
  while (same < Math.min(a.length, b.length) && a[same] === b[same]) same += 1;
  return same;
}

const sharedEnd = (a: string, b: string) => sharedStart([...a].reverse().join(''), [...b].reverse().join(''));

export function followSpace(root: HTMLElement, lost: Lost) {
  const caret = lost.size > 0 ? spotIn(root)?.cloneRange() : null;
  const line = caret ? lineAt(root, caret.endContainer) : null;
  const was = line && lost.get(line);
  if (!caret || !line || !was) return;
  caret.collapse(false);
  const row = wordRows(line);
  const shown = row.trimStart();
  const typed = Math.max(0, Math.min(plainRows(partOf(line, caret, true)).length, row.length) - (row.length - shown.length));
  const words = ' '.repeat(was.own) + was.words;
  const own = typed === 0 && words.endsWith(shown) ? (/ *$/.exec(words.slice(0, words.length - shown.length))?.[0].length ?? 0) : 0;
  const now = ' '.repeat(own) + shown;
  const old = words.length - (now.length - typed);
  const same = old >= 0 && words.endsWith(now.slice(typed));
  const alike = sharedStart(words, now);
  const start = Math.min(old, typed, alike);
  if (!same && was.to >= 0 && words.length - sharedEnd(words, now) <= was.to) was.to += now.length - words.length;
  else if (!same) was.to = alike > was.to ? was.to : -1;
  else if (old > was.to && start < was.to) was.to = -1;
  else if (old > was.to) was.headless = start > was.to ? was.headless : typed === start;
  else if (was.headless && start === was.to) was.headless = typed === start;
  else was.to += typed - old;
  if (was.to > 0) was.to = Math.max(0, was.to - own);
  was.words = shown;
  was.own = was.headless ? own : 0;
}

function caretInside(root: HTMLElement, line: Element): boolean {
  const caret = spotIn(root)?.cloneRange();
  caret?.collapse(false);
  return caret !== undefined && line instanceof HTMLElement && line.contains(caret.startContainer) && !atEdge(line, caret, false);
}

export function followLines(root: HTMLElement, lost: Lost) {
  for (const [line, was] of lost) {
    const above = root.contains(line) ? line.previousElementSibling : null;
    if (!above) continue;
    const words = wordRows(line).trimStart();
    if ((was.shown && !showsSpace(line)) || (words !== was.words && sharedStart(was.words, words) <= was.to)) {
      lost.delete(line);
      continue;
    }
    was.words = words;
    if (above === was.above) {
      was.near = true;
      continue;
    }
    const over = wordRows(above);
    const same = over !== '' && over === was.over;
    was.near = same || (was.near && (!root.contains(was.above) || (over !== '' && caretInside(root, above))));
    if (was.near) Object.assign(was, { above, over });
  }
}

export function refindSpaces(root: HTMLElement, html: string, lost: Lost, times: Times, back: boolean) {
  const rows = rowsShot(html);
  const same = times.seen.flatMap((one, at) => (one.rows === rows ? [{ ...one, at }] : []));
  const found = back ? same.findLast(({ at }) => at <= times.at) : same.find(({ at }) => at >= times.at);
  if (!found) {
    followSpace(root, lost);
    if (!back) times.at += 1;
    times.seen.splice(times.at, 0, seenNow(root, lost, rows));
    return;
  }
  const lines = linesOf(root);
  times.at = found.at;
  lost.clear();
  for (const { spot, held, space } of found.spaces) {
    const line = lines[spot];
    const unsure = same.some(({ spaces }) => spaces.some((other) => other.spot === spot && other.space.to !== space.to));
    if (line && !unsure) lost.set(line, { ...space, words: wordRows(line).trimStart(), shown: standsThere(line, space), above: held ? line.previousElementSibling : null, near: held });
  }
}

function heldSpace(line: HTMLElement, lost: Lost) {
  const was = lost.get(line);
  const above = line.previousElementSibling;
  return was && above && (was.above === above || was.over === wordRows(above)) ? was : null;
}

const ownSpace = (line: HTMLElement, lost: Lost) => (lost.get(line)?.to ? lost.get(line) : heldSpace(line, lost));

function withSpace(line: HTMLElement, { at, bare }: { at: number; bare: boolean }): HTMLElement {
  const copy = line.cloneNode(true) as HTMLElement;
  if (plainRows(copy)[at] === ' ') return copy;
  let [node, offset] = nodeAt(copy, at || 1);
  if (at === 0) offset = 0;
  if (at === 0 && bare) while (node.parentNode && node.parentNode !== copy) node = node.parentNode;
  if (node instanceof Text) node.data = `${node.data.slice(0, offset)} ${node.data.slice(offset)}`;
  else node.parentNode?.insertBefore(document.createTextNode(' '), node);
  return copy;
}

export function spaceBack(first: HTMLElement, line: HTMLElement, lost: Lost): HTMLElement {
  const was = ownSpace(line, lost);
  const row = wordRows(line);
  const words = row.trimStart();
  if (!was || was.words !== words || (was.to === 0 && (row !== words || / \n?$|\n\n$/.test(plainRows(first))))) return line;
  const bare = trimmed(line.cloneNode(true) as HTMLElement, false);
  return was.to < 0 || /\s/.test(words[was.to - 1] ?? '') ? bare : withSpace(bare, { at: wordRows(bare).length - words.length + was.to, bare: was.bare });
}

function restSpaced(line: HTMLElement, end: Range, lost: Lost): HTMLElement | null {
  const was = ownSpace(line, lost);
  const row = wordRows(line);
  if (!was || (was.to === 0 && showsSpace(line)) || was.words !== row.trimStart()) return null;
  const left = Math.max(0, plainRows(partOf(line, end, true)).length - (row.length - was.words.length));
  if (left > was.to || (left < was.to && was.words[was.to - 1] === ' ')) return null;
  const part = boxed(partOf(line, end, false));
  const rest = dropEmpty(left > 0 ? part : trimmed(part, false));
  return withSpace(rest, { at: wordRows(rest).length - was.words.length + was.to, bare: was.bare });
}

export function keptSpace(root: HTMLElement, spot: Spot, lost: Lost, apart = false): Left | null {
  const first = lineAt(root, spot.startContainer);
  const last = lineAt(root, spot.endContainer);
  if (!first || !last || (first === last && !apart)) return null;
  const at = document.createRange();
  at.setStart(spot.startContainer, spot.startOffset);
  if (!apart && /[^ \n\u200b]/.test(plainRows(partOf(first, at, true)))) return null;
  at.setStart(spot.endContainer, spot.endOffset);
  const was = apart || wordRows(first) ? ownSpace(last, lost) : lost.get(last);
  const now = wordRows(last);
  if (!was || standsThere(last, was) || was.words !== now.trimStart()) return null;
  const left = Math.max(0, plainRows(partOf(last, at, true)).length - (now.length - was.words.length));
  return left > was.to ? null : { words: was.words.slice(left), to: was.to - left, bare: was.bare, headless: was.headless, own: left > 0 ? 0 : was.own };
}

export function moveSpace(root: HTMLElement, kept: Left, lost: Lost): boolean {
  const at = spotIn(root);
  const line = at && lineAt(root, at.endContainer);
  const above = line?.previousElementSibling;
  const row = line ? wordRows(line) : '';
  const words = row.trimStart();
  const typed = words.length - kept.words.length;
  const anew = kept.headless && kept.to === 0 && typed > 0;
  const to = anew ? 0 : typed + kept.to;
  if (!line || !above || !words.endsWith(kept.words)) return false;
  const own = typed > 0 ? 0 : kept.own;
  lost.set(line, { ...kept, headless: kept.headless && !anew, own, words, to, shown: standsThere(line, { to, own }), above, over: wordRows(above), near: true });
  return true;
}

export type Broken = { first: HTMLElement; last: HTMLElement; before: HTMLElement; after: HTMLElement; rest: HTMLElement | null; end: Range };

function kept(end: Range, cut: boolean): HTMLElement {
  const part = boxed(end.cloneContents());
  if (!cut) return part;
  dropEmpty(part);
  return firmStart(part);
}

export function breakOver(root: HTMLElement, spot: Spot): Broken | null {
  const first = lineAt(root, spot.startContainer);
  const last = lineAt(root, spot.endContainer);
  if (!first || !last) return null;
  const start = document.createRange();
  start.setStart(spot.startContainer, spot.startOffset);
  const end = document.createRange();
  end.setStart(spot.endContainer, spot.endOffset);
  end.setEnd(last, last.childNodes.length);
  const soft = first === last;
  if (soft) start.setEnd(spot.endContainer, spot.endOffset);
  const words = soft ? rowsOf(boxed(start.cloneContents()), '\r') : '';
  if (soft ? !/^[ \n\u200b]*\r/.test(words) : !atEdge(first, start, false)) return null;
  const cut = soft ? /[^ \n\r\u200b]/.test(words) : !atEdge(last, end, true);
  if (!soft && !cut) end.setStart(last, 0);
  const before = boxed(partOf(first, start, true));
  const br = first.tagName === last.tagName ? null : [...last.querySelectorAll('br')].find((el) => end.comparePoint(el, 0) === 0);
  if (!br) return { first, last, before, after: kept(end, cut), rest: null, end };
  const tail = document.createRange();
  tail.setStartAfter(br);
  end.setEndBefore(br);
  return { first, last, before, after: kept(end, cut), rest: boxed(partOf(last, tail, false)), end };
}

function inside(outer: Node, inner: Node): Node {
  outer.appendChild(inner);
  return outer;
}

function toText(at: Range) {
  let node: Node | undefined = at.startContainer;
  let offset = at.startOffset;
  while (node instanceof Element && node.childNodes[offset]) {
    node = node.childNodes[offset] as Node;
    offset = 0;
  }
  if (node instanceof Text) at.setStart(node, offset);
}

const LINK = 'a';

function outOfLink(from: Node, line: Node, inner: Node, marked: boolean): Node {
  let put = inner;
  for (let el = from.parentElement; el && el !== line; el = el.parentElement) {
    if (!el.matches(LINK)) put = inside(el.cloneNode(false), put);
    else if (!marked) put = inner;
  }
  return put;
}

function chainOf(gap: Node, line: Node | null, root: Node): Node {
  let chain: Node = document.createComment(GAP);
  for (let el = gap.parentElement; el && el !== root; el = el.parentElement) {
    chain = inside(el.cloneNode(false), chain);
    if (el === line) break;
  }
  return chain;
}

function lastRow(line: HTMLElement, gap: Node, marked: boolean): { row: HTMLElement; next: Node; words: boolean } {
  const rest = document.createRange();
  rest.setStartAfter(gap);
  rest.setEnd(line, line.childNodes.length);
  const row = inside(line.cloneNode(false), rest.cloneContents()) as HTMLElement;
  dropEmpty(row);
  const next = document.createComment(GAP);
  const [text] = signAfter(row, row, 0) ?? [];
  const link = text && closest(text, LINK, row);
  if (link) link.parentNode?.insertBefore(marked ? outOfLink(text, link, next, true) : next, link);
  else if (text) text.parentNode?.insertBefore(next, text);
  else row.insertBefore(outOfLink(gap, line, next, marked), row.firstChild);
  return { row, next, words: text !== undefined };
}

type GapAt = { copy: HTMLElement; line: HTMLElement; rows: { from: HTMLElement; row: HTMLElement; line: HTMLElement; words: boolean; named: boolean } | null };

export const dropsLink = (text: string) => /^[^\n]*[ \t]/.test(text);

export function gapAt(root: HTMLElement, spot: Spot, text = '', marked = true): GapAt {
  const copy = root.cloneNode(true) as HTMLElement;
  const at = document.createRange();
  at.setStart(twinOf(root, copy, spot.startContainer), spot.startOffset);
  at.setEnd(twinOf(root, copy, spot.endContainer), spot.endOffset);
  const picked = !at.collapsed;
  if (picked) toText(at);
  const { startContainer, startOffset } = at;
  const from = closest(startContainer, LINES, copy);
  const to = closest(at.endContainer, LINES, copy);
  at.deleteContents();
  if (from && to && from !== to) {
    from.append(...to.childNodes);
    to.remove();
  }
  at.setStart(startContainer, startOffset);
  at.collapse(true);
  const gap = document.createComment(GAP);
  let put: Node = gap;
  for (const [command, tag, tags] of ARMED)
    if (document.queryCommandState(command) && !closest(spot.startContainer, tags, root)) put = inside(document.createElement(tag), put);
  const link = startContainer instanceof Text && text.length > 1 && (!picked || dropsLink(text)) ? closest(startContainer, LINK, copy) : null;
  if (link && !partOf(link, at, true).textContent) {
    const empty = !link.textContent;
    link.parentNode?.insertBefore(empty || marked ? outOfLink(startContainer, link, put, true) : put, link);
    if (empty) link.remove();
  } else at.insertNode(put);
  const boxOf = (chain: Node) => inside(document.createElement('div'), chain) as HTMLElement;
  const line = boxOf(from ? chainOf(gap, from, copy) : inside(document.createElement('p'), chainOf(gap, from, copy)));
  if (!from || !text.includes('\n')) return { copy, line, rows: null };
  const { row, next, words } = lastRow(from, gap, marked);
  const sized = closest(gap, SIZED, copy);
  const other = closest(spot.endContainer, SIZED, root);
  const oneSize = !other || other === closest(spot.startContainer, SIZED, root);
  const before = document.createRange();
  before.selectNodeContents(from);
  before.setStartAfter(gap);
  const wholeHead = from.querySelector('[data-head]') !== null && !partOf(from, before, true).textContent;
  return { copy, line, rows: { from, row: boxOf(row), line: boxOf(chainOf(next, row, copy)), words, named: picked && oneSize && !wholeHead && sized !== null && !sized.textContent } };
}

export function spotIn(root: HTMLElement): Range | null {
  const s = window.getSelection();
  const r = s && s.rangeCount > 0 ? s.getRangeAt(0) : null;
  return r && root.contains(r.commonAncestorContainer) ? r : null;
}

export function spotUnder(el: HTMLElement, x: number, y: number): Range | null {
  const at = document.caretPositionFromPoint?.(x, y);
  const spot = at ? document.createRange() : (document.caretRangeFromPoint?.(x, y) ?? null);
  if (at) spot?.setStart(at.offsetNode, at.offset);
  return spot && el.contains(spot.startContainer) ? spot : null;
}

export const roomIn = (node: Node) => (node instanceof Text ? node.length : node.childNodes.length);

const besideSign = (node: Node, offset: number) => (node instanceof Text ? pastEmoji(node.data, Math.min(offset, node.length)) : Math.min(offset, roomIn(node)));

export function keepInText() {
  const s = window.getSelection();
  if (!s?.anchorNode || !s.focusNode) return;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = s;
  const [from, to] = [besideSign(anchorNode, anchorOffset), besideSign(focusNode, focusOffset)];
  if (from !== anchorOffset || to !== focusOffset) s.setBaseAndExtent(anchorNode, from, focusNode, to);
}

export function keepLook(root: HTMLElement) {
  const at = spotIn(root)?.cloneRange();
  if (!at?.collapsed) return;
  toText(at);
  const word = at.startContainer;
  if (!(word instanceof Text) || !word.length || at.startOffset !== 0) return;
  const looks = ARMED.filter(([, , tags, style]) => closest(word, `${tags},[style*="${style}"]`, root));
  const line = lineAt(root, word);
  const broken = line !== null && partOf(line, at, true).querySelector('br') !== null;
  if (looks.some(([command]) => broken || !document.queryCommandState(command))) window.getSelection()?.collapse(word, 0);
}

export function looksNew(root: HTMLElement): boolean {
  const at = spotIn(root);
  return at !== null && ARMED.some(([command, , tags, style]) => document.queryCommandState(command) !== (closest(at.startContainer, `${tags},[style*="${style}"]`, root) !== null));
}

export function markedLink(root: HTMLElement): HTMLElement | null {
  const at = spotIn(root)?.cloneRange();
  if (!at) return null;
  const end = at.cloneRange();
  end.collapse(false);
  toText(at);
  const word = at.startContainer;
  const link = closest(word, 'a[href]', root);
  const line = lineAt(root, word);
  if (!(word instanceof Text) || !link || !line || partOf(link, at, true).textContent) return null;
  if (at.collapsed) {
    if (!ARMED.some(([, , tags, style]) => closest(word, `${tags},[style*="${style}"]`, link))) return null;
  } else {
    if (!link.contains(end.startContainer)) return null;
    const left = boxed(partOf(link, end, false));
    if (!ARMED.some(([, , tags, style]) => [...left.querySelectorAll(`${tags},[style*="${style}"]`)].some((el) => el.textContent))) return null;
  }
  return /\r[ \n\u200b]*$/.test(rowsOf(boxed(partOf(line, at, true)), '\r')) ? link : null;
}

export function enterAtLink(root: HTMLElement, link: HTMLElement): boolean {
  const address = link.getAttribute('href') ?? '';
  const put = () => {
    const at = spotIn(root);
    const moved = at && !link.textContent ? closest(at.startContainer, 'a', root) : null;
    (moved ?? link).setAttribute('href', address);
  };
  root.addEventListener('input', put, { capture: true, once: true });
  link.removeAttribute('href');
  try {
    return document.execCommand('insertParagraph');
  } finally {
    root.removeEventListener('input', put, { capture: true });
    put();
  }
}

function placeAt(root: HTMLElement, offset: number): [Node, number] {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = Math.max(0, offset);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const size = (n as Text).length;
    if (left <= size) return [n, left];
    left -= size;
  }
  return [root, root.childNodes.length];
}

function spotAgain(root: HTMLElement, node: Node, offset: number): () => [Node, number] {
  const at = document.createRange();
  const line = lineAt(root, node);
  if (line) {
    at.setStart(node, offset);
    const lines = linesOf(root);
    const below = lines.length - lines.indexOf(line);
    const behind = lineSpot(line) - lineSpot(line, at);
    return () => {
      const again = linesOf(root).at(-below);
      return again ? nodeAt(again, Math.max(0, lineSpot(again) - behind)) : [root, root.childNodes.length];
    };
  }
  at.selectNodeContents(root);
  at.setStart(node, offset);
  const behind = at.toString().length;
  return () => placeAt(root, (root.textContent ?? '').length - behind);
}

export function keptSpot(root: HTMLElement): () => void {
  const at = spotIn(root);
  if (!at) return () => undefined;
  const start = spotAgain(root, at.startContainer, at.startOffset);
  const end = spotAgain(root, at.endContainer, at.endOffset);
  return () => window.getSelection()?.setBaseAndExtent(...start(), ...end());
}
