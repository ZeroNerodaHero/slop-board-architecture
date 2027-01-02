import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { boldHeadsHtml, fitGap, htmlToMarkdown, httpUrl, levelSize, markdownToHtml, MD_MAX, openedHtml, SPANS_MAX } from '@/infra/about-blocks';
import { composedLine, drawnLine, dropsSpace, joinedLine, keepSplit, pickedLine, rowsOf, sameWords, seenHtml, type Split } from '@/infra/about-lines';
import { mendMarks } from '@/infra/about-mend';
import { fitInsert } from '@/infra/composer-state';
import { KNOWS_POPOVER } from '@/infra/popover';
import { type Full, leavesOut } from '@/infra/title-edit';
import { cn } from '@/utils/cn';

import { drawCheaply } from './cheap-drawing.ts';
import { copies, takeFrom, useDragSource } from './drag-source.ts';
import { tooDear, weightOf } from './drawing-cost.ts';
import { applySize, type Kit, NO_TOOLS, SIZE_EVENT, sizedCount, steppedSize, type Tool, toolState, type ToolState } from './format';
import { FormatTools, useLinkEdit } from './FormatTools';
import { SIZED } from './HtmlView';
import { heldViews, writeRows } from './long-paste.ts';
import { moveWords, ownMove } from './moved-words.ts';
import { ownSteps } from './own-steps';
import { useRoom } from './room';
import { signFace, signsIn, wrapSigns } from './sign-font.ts';
import { boxWords, deepSizes, wayOf } from './size-boxes.ts';
import {
  atEdge,
  breakOver,
  caretIntoLine,
  caretPastBreak,
  caretPastRedo,
  dropsLink,
  enterAtLink,
  firmSpace,
  firmStart,
  followLines,
  followSpace,
  freeSpace,
  GAP,
  gapAt,
  holdLast,
  holdLone,
  holdSpace,
  boxed,
  breakEdge,
  keepInText,
  keepLook,
  keepSpaces,
  keptSpace,
  keptSpot,
  lastText,
  type Left,
  lineAt,
  lineBack,
  lineSpot,
  linesOf,
  looksNew,
  type Lost,
  markedLink,
  mendSpaces,
  moveSpace,
  nodeAt,
  noteSpace,
  onlyBreak,
  overSpaces,
  type Picked,
  pickOver,
  placeCaret,
  plainRows,
  refindSpaces,
  roomIn,
  spaceBack,
  spacedBreak,
  spotIn,
  spotsAfter,
  spotUnder,
  type Times
} from './text-room';
import { useTypedCutWords } from './typed-cut-words.ts';
import { nameSizes, pastedSizes, refillSizes } from './typed-size.ts';
import { useUndoElsewhere } from './undo-elsewhere.ts';
import { halfShot, knows, oneStep, type Pick, type Place, shotOf, stepTo } from './undo-steps.ts';
import { numberRules } from './wide-numbers.ts';

export const RICH = `about-md flex flex-col gap-1.5 text-sm leading-relaxed text-textSecondary outline-none [overflow-wrap:anywhere] [&_a]:text-primaryBlue [&_a:not([href])]:text-inherit [&_b]:font-bold [&_b]:text-textPrimary [&_blockquote]:border-l-2 [&_blockquote]:border-primaryStroke [&_blockquote]:pl-3 [&_em]:italic [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-textPrimary [&_h3]:text-sm [&_h3]:font-bold [&_h3]:text-textPrimary [&_i]:italic [&_ol]:list-decimal [&_ol]:pl-5 [&_s]:line-through [&_strike]:line-through [&_strong]:font-bold [&_strong]:text-textPrimary [&_u]:underline [&_ul]:list-disc [&_ul]:pl-5 [.font-mono_&]:[--dot:1.3] [.font-serif_&]:[--dot:0.58] ${SIZED}`;

export const EMPTY_HINT = 'data-[empty]:before:pointer-events-none data-[empty]:before:opacity-50 data-[empty]:before:content-[attr(data-placeholder)]';

const FIRST_LINE = '<p><br></p>';
const HINT_ON_LINE = 'has-[>p]:data-[empty]:before:-mb-1.5 has-[>p]:data-[empty]:before:h-0';

const LINE_MARKS: readonly [string, string, string?][] = [
  ['### ', 'formatBlock', '<h3>'],
  ['- ', 'insertUnorderedList'],
  ['* ', 'insertUnorderedList'],
  ['1. ', 'insertOrderedList']
];

const INLINE_MARKS: readonly [Tool, RegExp, (m: RegExpExecArray) => HTMLElement | null][] = [
  ['bold', /\*\*([^*\n]+)\*\*$/, (m) => wrapped('b', m[1] ?? '')],
  ['italic', /(?<![*\w])\*([^*\s][^*\n]*)\*$/, (m) => wrapped('i', m[1] ?? '')],
  ['italic', /(?<![_\w])_([^_\s][^_\n]*)_$/, (m) => wrapped('i', m[1] ?? '')],
  ['strike', /~~([^~\n]+)~~$/, (m) => wrapped('s', m[1] ?? '')],
  [
    'link',
    /\[([^\]\n]+)\]\(([^)\s]+)\)$/,
    (m) => {
      const href = httpUrl(m[2] ?? '');
      if (!href) return null;
      const a = wrapped('a', m[1] ?? '');
      a.setAttribute('href', href);
      return a;
    }
  ]
];

const KIT_MARKS: Record<Kit, ReadonlySet<Tool>> = { full: new Set(['bold', 'italic', 'link']), marks: new Set(['bold', 'italic', 'strike']) };
const KIT_KEYS: Record<Kit, string> = { full: '*_)', marks: '*_~' };

function wrapped(tag: string, text: string): HTMLElement {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function caretText(): [Text, number] | null {
  const s = window.getSelection();
  const node = s?.anchorNode;
  if (!s || !s.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE) return null;
  return [node as Text, s.anchorOffset];
}

function lineShortcut(root: HTMLElement): boolean {
  const at = caretText();
  if (!at) return false;
  const [node, offset] = at;
  const block = node.parentElement?.closest<HTMLElement>('p,div,li,h2,h3');
  const host = block && block !== root && root.contains(block) ? block : root;
  const r = document.createRange();
  r.setStart(host, 0);
  r.setEnd(node, offset);
  const before = r.toString().replace(/\u00a0/g, ' ');
  const hit = LINE_MARKS.find(([mark]) => mark === before);
  if (!hit) return false;
  r.deleteContents();
  if (host !== root && !host.textContent) host.replaceChildren(document.createElement('br'));
  window.getSelection()?.collapse(host, 0);
  document.execCommand(hit[1], false, hit[2]);
  return true;
}

const mayEnd = (kit: Kit, { startContainer, startOffset }: StaticRange | Range, sign: string) =>
  KIT_KEYS[kit].includes(sign) &&
  (startContainer.nodeType !== Node.TEXT_NODE ||
    INLINE_MARKS.some(([tool, re]) => KIT_MARKS[kit].has(tool) && re.test((startContainer as Text).data.slice(0, startOffset) + sign)));

function typedMark(kit: Kit): (() => boolean) | null {
  const at = caretText();
  if (!at) return null;
  const [node, offset] = at;
  const before = node.data.slice(0, offset);
  for (const [tool, re, make] of INLINE_MARKS) {
    if (!KIT_MARKS[kit].has(tool)) continue;
    const m = re.exec(before);
    if (!m) continue;
    const el = make(m);
    if (!el) continue;
    return () => {
      const r = document.createRange();
      r.setStart(node, m.index);
      r.setEnd(node, offset);
      r.deleteContents();
      r.insertNode(el);
      const gap = document.createTextNode('\u200b');
      el.after(gap);
      window.getSelection()?.collapse(gap, 1);
      return true;
    };
  }
  return null;
}

const headsIn = (root: HTMLElement) => [...root.querySelectorAll('strong[data-head]')];

function dropHeads(heads: Element[]) {
  for (const el of heads) el.setAttribute('data-head', '0');
}

function resize(root: HTMLElement, level: number, full: () => void): boolean {
  const before = root.innerHTML;
  if (!applySize(root, levelSize(level)) || root.innerHTML === before || sizedCount(root) > SPANS_MAX) return false;
  if (htmlToMarkdown(root.innerHTML).length <= MD_MAX) return true;
  full();
  return false;
}

const ACCEPTED_MAX = 1000;
const keepable = (md: string) => md.length <= MD_MAX || [...md].length <= MD_MAX;

function takeBack(root: HTMLElement, html: string, further: false | ((md: string) => boolean), pickBack: (() => void) | null, finish: () => void, asStep: (change: () => boolean) => void) {
  const restore = pickBack ?? keptSpot(root);
  let was = '';
  do {
    was = root.innerHTML;
    document.execCommand('undo');
    finish();
    if (further && further(htmlToMarkdown(root.innerHTML))) return;
  } while (further && root.innerHTML !== was);
  if (root.innerHTML === html) return restore();
  asStep(() => {
    root.innerHTML = html;
    restore();
    return true;
  });
}

const sidesOf = (box: HTMLElement) => {
  const [before = '', after = ''] = box.innerHTML.split(`<!--${GAP}-->`);
  return { before, after };
};

function gapOf(root: HTMLElement, at: Parameters<typeof gapAt>[1], lost: Lost, text = ''): Parameters<typeof fitGap>[1] {
  const { copy, line, rows } = gapAt(root, at, text, !inChromium());
  const { before, after } = sidesOf(copy);
  const { before: open, after: close } = sidesOf(line);
  const spaced = pickOver(root, at, lost)?.spaced;
  const withSpace = (html: string) => (spaced && !/^(?:<[^>]*>)* /.test(html) ? ` ${html}` : html);
  const gap = { before, line: close + open, after: withSpace(after) };
  if (!rows) return gap;
  const next = sidesOf(rows.line);
  const left = sidesOf(rows.from).after.length + `</${rows.from.tagName}>`.length;
  const last = withSpace(sidesOf(rows.row).after) + after.slice(left);
  const sizes = next.before.split('data-size=').length - 1;
  const sized = rows.named && sizes ? Math.floor((SPANS_MAX - sizedCount(copy)) / sizes) : Infinity;
  return { ...gap, rows: { first: close + next.before, line: next.after + next.before, last, words: rows.words, sized } };
}

const fitText = (root: HTMLElement, at: Parameters<typeof gapAt>[1], text: string, lost: Lost) => fitGap(text, gapOf(root, at, lost));

function fitPaste(root: HTMLElement, at: Parameters<typeof gapAt>[1], text: string, lost: Lost, max: number): string {
  const cut = fitGap(text, gapOf(root, at, lost, text), max);
  const fits = dropsLink(text) === dropsLink(cut) ? cut : fitGap(cut, gapOf(root, at, lost, cut), max);
  return leavesOut(text, fits) && fits.includes('\n') ? fits.trimEnd() : fits;
}

function cutCommit(root: HTMLElement, text: string, lost: Lost): string {
  const at = caretText();
  if (!at || !text || !root.contains(at[0])) return '';
  const [node, end] = at;
  const start = end - text.length;
  const plain = (s: string) => s.replace(/\u00a0/g, ' ');
  if (start < 0 || plain(node.data.slice(start, end)) !== plain(text)) return '';
  const r = document.createRange();
  r.setStart(node, start);
  r.setEnd(node, end);
  const cut = fitText(root, r, text, lost);
  if (!cut) return '';
  window.getSelection()?.setBaseAndExtent(node, start, node, end);
  document.execCommand('insertText', false, cut);
  return cut;
}

const wordsOf = (...lines: HTMLElement[]) =>
  lines
    .map((line) => line.textContent ?? '')
    .join('')
    .replace(/[\s\u200b]+/g, '');

function splitAt(root: HTMLElement): (() => Split | null) | null {
  const at = spotIn(root);
  const line = at?.collapsed ? lineAt(root, at.startContainer) : null;
  if (!at || !line) return null;
  const whole = line.innerHTML;
  const words = wordsOf(line);
  const after = spotsAfter(line, at);
  return () => {
    const now = spotIn(root);
    const second = now && lineAt(root, now.startContainer);
    const first = second?.previousElementSibling;
    if (!second || !(first instanceof HTMLElement) || wordsOf(first, second) !== words) return null;
    return { first: first.innerHTML, second: second.innerHTML, whole, after };
  };
}

type Taken = { was: string; at: [number, number] | number };

function noteBreak(root: HTMLElement, taken: Taken[], over: Over) {
  const at = spotIn(root);
  if (!at?.collapsed) return;
  const bare = at.startContainer === root && root.childNodes[at.startOffset]?.nodeName === 'BR';
  if (!bare && !onlyBreak(root, over)) return;
  const was = seenHtml(root.innerHTML);
  const known = taken.findIndex((t) => t.was === was);
  if (known >= 0) taken.splice(known, 1);
  taken.push({ was, at: bare ? at.startOffset : spotOf(root, at.startContainer, at.startOffset) });
}

function forgetBare(root: HTMLElement, taken: Taken[]) {
  if (!taken.some((t) => typeof t.at === 'number') || (spotIn(root)?.collapsed ?? true)) return;
  const was = seenHtml(root.innerHTML);
  const known = taken.findIndex((t) => t.was === was && typeof t.at === 'number');
  if (known >= 0) taken.splice(known, 1);
}

function dropPick(root: HTMLElement, splits: readonly Split[], taken: readonly Taken[]) {
  const at = spotIn(root);
  if (!at || at.collapsed) return;
  const now = taken.length > 0 ? seenHtml(root.innerHTML) : null;
  const noted = taken.find((t) => t.was === now)?.at;
  const ends = [at.startContainer === root && at.startOffset, at.endContainer === root && at.endOffset];
  if (typeof noted === 'number' && ends.includes(noted)) {
    window.getSelection()?.collapse(root, noted);
    return;
  }
  const caret = typeof noted === 'object' && onlyBreak(root, at) ? noted : null;
  const line = caret && linesOf(root)[caret[0]];
  if (line) {
    placeCaret(line, caret[1]);
    return;
  }
  const first = lineAt(root, at.startContainer);
  const second = first?.nextElementSibling;
  if (!first || !(second instanceof HTMLElement) || lineAt(root, at.endContainer) !== second) return;
  if (splits.some((s) => s.first === first.innerHTML && s.second === second.innerHTML)) placeCaret(second, 0);
}

function keepsLine(root: HTMLElement): boolean {
  const [line, ...more] = root.childNodes;
  if (more.some((node) => node.nodeName !== 'P' || node.firstChild) || !line || !['P', 'BLOCKQUOTE'].includes(line.nodeName) || line.textContent || line.childNodes.length > 1) return false;
  if (line.firstChild && line.firstChild.nodeName !== 'BR') return false;
  if (line.nodeName === 'BLOCKQUOTE') document.execCommand('formatBlock', false, '<p>');
  return true;
}

function keepsLinkLine(root: HTMLElement, over: StaticRange) {
  const picked = document.createRange();
  picked.setStart(over.startContainer, over.startOffset);
  picked.setEnd(over.endContainer, over.endOffset);
  const links = [...root.querySelectorAll('a[href]')].map((link) => [link, link.getAttribute('href') ?? ''] as const);
  if (!links.length || picked.toString().replace(/[\s\u200b]+/g, '') !== wordsOf(root)) return;
  const put = () => {
    root.removeEventListener('input', put, { capture: true });
    for (const [link, address] of links) link.setAttribute('href', address);
  };
  for (const [link] of links) link.removeAttribute('href');
  root.addEventListener('input', put, { capture: true });
  setTimeout(put);
}

function copiesPlainLinks(root: HTMLElement) {
  const links = [...root.querySelectorAll('a[href^=" "]')].map((link) => [link, link.getAttribute('href') ?? ''] as const);
  if (!links.length) return;
  const put = () => {
    root.removeEventListener('beforeinput', put, { capture: true });
    for (const [link, address] of links.splice(0)) link.setAttribute('href', address);
  };
  for (const [link, address] of links) link.setAttribute('href', address.trim());
  root.addEventListener('beforeinput', put, { capture: true });
  setTimeout(put);
}

const TYPED = /^insert(Text|Paragraph|LineBreak|CompositionText|FromComposition)$/;

const DELETES = /^delete(Content|Word|SoftLine|HardLine)(Back|For)ward$|^deleteByCut$/;

const SIZE_INPUTS = new Set(['insertText', 'insertReplacementText', 'insertFromDrop', 'historyRedo']);

const KINDS = 'li,blockquote';

const spotOf = (root: HTMLElement, node: Node, offset: number): Place => {
  const line = lineAt(root, node);
  const at = document.createRange();
  at.setStart(node, offset);
  return line ? [linesOf(root).indexOf(line), lineSpot(line, at)] : [-1, 0];
};

function pickSpots(root: HTMLElement, from: Place, to: Place) {
  const lines = linesOf(root);
  const first = lines[from[0]];
  const last = lines[to[0]];
  if (first && last) window.getSelection()?.setBaseAndExtent(...nodeAt(first, from[1]), ...nodeAt(last, to[1]));
}

type Over = Parameters<typeof pickOver>[1];

function pickAgain(root: HTMLElement, spot: Over): () => void {
  const { startContainer, startOffset, endContainer, endOffset } = spot;
  const [from, to] = [spotOf(root, startContainer, startOffset), spotOf(root, endContainer, endOffset)];
  const stands = (node: Node, offset: number, place: Place) => root.contains(node) && offset <= (node instanceof Text ? node.length : node.childNodes.length) && `${spotOf(root, node, offset)}` === `${place}`;
  return () => {
    if (stands(startContainer, startOffset, from) && stands(endContainer, endOffset, to)) window.getSelection()?.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
    else pickSpots(root, from, to);
  };
}

function writeOver(
  root: HTMLElement,
  picks: Pick[],
  at: Range,
  over: Over,
  html: string,
  place: (line: HTMLElement) => void,
  spare: HTMLElement[] = [],
  command = 'insertHTML'
): HTMLElement | null {
  const start = picks.length;
  const was = shotOf(root.innerHTML);
  const from = spotOf(root, at.startContainer, at.startOffset);
  const to = spotOf(root, at.endContainer, at.endOffset);
  for (const br of spare) br.hidden = true;
  window.getSelection()?.setBaseAndExtent(over.startContainer, over.startOffset, over.endContainer, over.endOffset);
  document.execCommand(command, false, html);
  for (const br of spare) br.hidden = false;
  const now = spotIn(root);
  const joined = now && lineAt(root, now.startContainer);
  if (joined) place(joined);
  const caret = spotIn(root);
  picks.splice(start, Infinity, { was, now: shotOf(root.innerHTML), halves: [], from, to, at: caret ? spotOf(root, caret.startContainer, caret.startOffset) : from });
  return joined;
}

function writeLine(root: HTMLElement, picks: Pick[], at: Range, first: HTMLElement, last: HTMLElement, html: string, after: number) {
  const own = [...first.childNodes].findIndex((node) => node.nodeName !== 'BR');
  const breaks = /^(?:<br>)*/.exec(html)?.[0].length ?? 0;
  const kept = Math.max(0, Math.min(own, breaks / 4));
  const spare = own < 0 ? [...first.querySelectorAll('br')].slice(2) : [];
  const over = { startContainer: first, startOffset: kept, endContainer: last, endOffset: last.childNodes.length };
  return writeOver(root, picks, at, over, html.slice(kept * 4), (line) => placeCaret(line, Math.max(0, lineSpot(line) - after)), spare);
}

const LONG_ROWS = 100;

function putRow(root: HTMLElement, picks: Pick[], at: Range, line: HTMLElement, html: string, { before, after }: Picked): boolean {
  const nth = before.querySelectorAll('br').length - 1;
  const made = document.createElement('div');
  made.innerHTML = html;
  const above = made.querySelectorAll('br')[nth];
  const br = line.querySelectorAll('br')[nth];
  const row = document.createRange();
  row.selectNodeContents(line);
  if (br) row.setEndBefore(br);
  const stands = br && wordsOf(boxed(row.cloneContents())) === wordsOf(before);
  const edge = br && breakEdge(br, line);
  if (!above || !stands || !edge?.parentNode || (edge.parentNode !== line && nth < LONG_ROWS)) {
    if (!stands && nth >= LONG_ROWS) return false;
    writeLine(root, picks, at, line, line, html, lineSpot(after));
    return true;
  }
  row.selectNodeContents(made);
  row.setStartAfter(above);
  const put = boxed(row.cloneContents());
  const over = { startContainer: edge.parentNode, startOffset: [...edge.parentNode.childNodes].indexOf(edge as ChildNode) + 1, endContainer: line, endOffset: line.childNodes.length };
  writeOver(root, picks, at, over, put.innerHTML, (now) => placeCaret(now, Math.max(0, lineSpot(now) - lineSpot(after))), [], put.textContent ? 'insertHTML' : 'delete');
  return true;
}

function joinRow(root: HTMLElement, picks: Pick[], at: Range, html: string, picked: Picked) {
  const { first, last, rest } = picked;
  const start = picks.length;
  const end = lastText(first) ?? first;
  const to = rest?.parentNode ? { endContainer: rest.parentNode, endOffset: [...rest.parentNode.childNodes].indexOf(rest) } : { endContainer: last, endOffset: last.childNodes.length };
  const over = { startContainer: end, startOffset: end instanceof Text ? end.length : 0, ...to };
  const emptied = rowsOf(html).endsWith('\n');
  writeOver(root, picks, at, over, emptied ? 'x' : '', () => undefined, [], emptied ? 'insertText' : 'delete');
  putRow(root, picks, at, first, html, picked);
  oneStep(picks, start);
}

function joinLines(root: HTMLElement, splits: Split[], picks: Pick[], lost: Lost, back: boolean): boolean {
  const at = spotIn(root);
  const line = at?.collapsed ? lineAt(root, at.startContainer) : null;
  const other = back ? line?.previousElementSibling : line?.nextElementSibling;
  if (!at || !line || !(other instanceof HTMLElement) || other.tagName !== line.tagName || lineAt(root, other) !== other || !atEdge(line, at, back)) return false;
  const [first, second] = back ? [other, line] : [line, other];
  if (wordsOf(first) && !wordsOf(second)) return false;
  const spaced = wordsOf(first) ? spaceBack(first, second, lost) : second;
  const known = splits.findLast((s) => s.first === first.innerHTML && s.second === spaced.innerHTML);
  const html = drawnLine(known?.whole ?? joinedLine(first.innerHTML, spaced.innerHTML));
  const moved = wordsOf(first) ? [] : splits.filter((s) => s.second === second.innerHTML);
  const space = wordsOf(first) ? undefined : lost.get(second);
  const joined = writeLine(root, picks, at, first, second, html, known?.after ?? spotsAfter(spaced));
  if (joined && space) lost.set(joined, { ...space, above: joined.previousElementSibling, over: joined.previousElementSibling?.textContent ?? '', near: true });
  const now = joined?.innerHTML;
  if (now !== undefined) for (const s of moved) keepSplit(splits, { ...s, second: now });
  return true;
}

const headOf = ({ before, below }: Picked, text: string) => (below && !text ? `${before.innerHTML}<br>` : before.innerHTML);

const liftsLine = ({ first, last, before }: Omit<Picked, 'after' | 'soft' | 'spaced' | 'below' | 'rest'>) => !wordsOf(before) && last.matches(KINDS) && !first.matches(KINDS);

function joinPicked(root: HTMLElement, splits: readonly Split[], picks: Pick[], lost: Lost, spot: Over, text: string, pasted = false, ended = false): boolean {
  const picked = pickOver(root, spot, lost, pasted);
  const at = spotIn(root);
  if (!picked || !at) return false;
  const { first, last, spaced, below } = picked;
  if (ended && /^ +[^ \n]/.test(plainRows(picked.after))) firmStart(picked.after);
  const sides = [headOf(picked, text), picked.after.innerHTML, text] as const;
  const html = spaced || below ? composedLine(...sides) : pickedLine(...sides, picked.soft);
  if (html === null || liftsLine(picked)) return false;
  const fresh = spaced && first.nextElementSibling === last && splits.some((s) => sameWords(s, first.innerHTML, last.innerHTML));
  const second = fresh ? spotOf(root, last, 0) : null;
  const space = wordsOf(picked.before) ? null : keptSpace(root, spot, lost);
  if (below) joinRow(root, picks, at, html, picked);
  else writeLine(root, picks, at, first, last, html, lineSpot(picked.after));
  if (space) moveSpace(root, space, lost);
  const pick = picks.at(-1);
  if (pick && second) Object.assign(pick, { from: second, to: second });
  return true;
}

function joinSpaced(root: HTMLElement, picks: Pick[], spot: Over): boolean {
  const spaced = spacedBreak(root, spot);
  const at = spotIn(root);
  if (!spaced || !at) return false;
  writeLine(root, picks, at, spaced.line, spaced.line, spaced.copy.innerHTML, spaced.after);
  return true;
}

function dropWide(root: HTMLElement, picks: Pick[], over: Over, firm: Set<Text>, cut: boolean): boolean {
  const at = spotIn(root);
  const was = shotOf(root.innerHTML);
  const { endContainer: text, endOffset } = over;
  if (!at || !holdLast(root, over, firm) || !(text instanceof Text) || text.length - endOffset < 2) return false;
  const wide = { startContainer: over.startContainer, startOffset: over.startOffset, endContainer: text, endOffset: text.length - 1 };
  const endStep = () => {
    if (cut) window.getSelection()?.collapse(text, over.startOffset);
  };
  writeOver(root, picks, at, wide, '', endStep, [], 'delete');
  const pick = picks.at(-1);
  if (pick) pick.was = was;
  return true;
}

const MARKED = /^(?:\s|&nbsp;|<[^>]*>)*<(?:b|strong|i|em|s|strike|del|u)\b/;

const lineHtml = (line: HTMLElement, ...words: string[]) => {
  const tag = line.tagName.toLowerCase();
  const list = tag === 'li' ? line.parentElement?.tagName.toLowerCase() : null;
  const lines = words.map((html) => `<${tag}>${html}</${tag}>`).join('');
  return list ? `<${list}>${lines}</${list}>` : lines;
};

function keptLine(part: HTMLElement): string {
  if (!/[^ \n]/.test(part.textContent ?? '') && !part.querySelector('br')) ([...part.querySelectorAll('*')].at(-1) ?? part).append(document.createElement('br'));
  return part.innerHTML;
}

function keepBreak(root: HTMLElement, picks: Pick[], spot: Over): boolean {
  const over = breakOver(root, spot);
  const at = spotIn(root);
  if (!over || !at || !MARKED.test(over.after.innerHTML) || liftsLine(over)) return false;
  const { first, last, before, after, rest, end } = over;
  const next = linesOf(root).indexOf(first) + 1;
  const write = (startContainer: Node, startOffset: number, html: string) => {
    const spot = { startContainer, startOffset, endContainer: end.endContainer, endOffset: end.endOffset };
    writeOver(root, picks, at, spot, html, () => placeCaret(linesOf(root)[next] ?? root, 0));
    return true;
  };
  const below = first.nextElementSibling;
  if (first !== last && below?.tagName === last.tagName && first.tagName === last.tagName && (below === last || first.matches(KINDS))) return write(below, 0, after.innerHTML);
  if (first.matches(KINDS)) return write(spot.startContainer, spot.startOffset, lineHtml(first, after.innerHTML));
  if (rest && !wordsOf(rest)) return false;
  end.setEnd(last, last.childNodes.length);
  return write(first, 0, lineHtml(first, keptLine(before), after.innerHTML) + (rest ? lineHtml(last, rest.innerHTML) : ''));
}

type Held = { line: number; left: number; picked: Picked; gap: ReturnType<typeof gapOf> };

function heldPick(root: HTMLElement, lost: Lost): Held | null {
  const at = spotIn(root);
  const picked = at && !at.collapsed ? pickOver(root, at, lost) : null;
  if (!at || !picked || liftsLine(picked)) return null;
  const lines = linesOf(root);
  const line = lines.indexOf(picked.first);
  return { line, left: lines.length - lines.indexOf(picked.last) + line + (picked.rest ? 1 : 0), picked, gap: gapOf(root, at, lost) };
}

function joinComposed(root: HTMLElement, picks: Pick[], { line: spot, left, picked, gap }: Held, text: string, tooLong: (md: string) => boolean): boolean {
  const at = spotIn(root);
  const lines = linesOf(root);
  const line = lines[spot];
  const typed = document.createElement('div');
  typed.textContent = text;
  if (!at || !line || lines.length !== left || wordsOf(line) !== wordsOf(picked.before, typed, picked.after)) return false;
  const words = text && fitGap(text, gap);
  const sides = [headOf(picked, words), picked.after.innerHTML, words] as const;
  const html = picked.soft ? pickedLine(...sides, true) : composedLine(...sides);
  if (html === null) return false;
  const copy = root.cloneNode(true) as HTMLElement;
  const place = linesOf(copy)[spot];
  if (place) place.innerHTML = html;
  const next = htmlToMarkdown(copy.innerHTML);
  if (tooLong(next) || sizedCount(copy) > Math.max(SPANS_MAX, sizedCount(root)) || next === htmlToMarkdown(root.innerHTML)) return false;
  if (picked.below) return putRow(root, picks, at, line, html, picked);
  writeLine(root, picks, at, line, line, html, lineSpot(picked.after));
  return true;
}

const inChromium = () => /Chrom/i.test(navigator.userAgent);

function cutBreak(root: HTMLElement, picks: Pick[], lost: Lost): boolean {
  const at = inChromium() ? spotIn(root)?.cloneRange() : null;
  if (!at || at.collapsed) return false;
  const first = lineAt(root, at.startContainer);
  const last = lineAt(root, at.endContainer);
  const end = at.cloneRange();
  end.collapse(false);
  if (first === last || (first && last && !atEdge(first, at, false) && !atEdge(last, end, true) && !pickOver(root, at, lost)?.below)) return false;
  if (!joinPicked(root, [], picks, lost, at, '')) writeOver(root, picks, at, at, '', () => undefined, [], 'delete');
  return true;
}

function spotInLine(root: HTMLElement, atEnd: boolean): { from: Place; to: Place } | null {
  const at = spotIn(root);
  const line = at && lineAt(root, at.startContainer);
  if (!line || !lineAt(root, at.endContainer) || (at.collapsed && !atEnd && atEdge(line, at, false))) return null;
  return { from: spotOf(root, at.startContainer, at.startOffset), to: spotOf(root, at.endContainer, at.endOffset) };
}

function caretSpot(root: HTMLElement): Place | undefined {
  const at = spotIn(root);
  return at ? spotOf(root, at.startContainer, at.startOffset) : undefined;
}

function followStep(root: HTMLElement, picks: Pick[], ahead: Pick[], old: string, back: boolean): 'whole' | 'half' | 'past' | null {
  const step = stepTo(picks, ahead, old, root.innerHTML, back);
  if (!step || step === 'half') return step;
  const below = back && !step.to.from && !inChromium() && !spotIn(root)?.collapsed ? picks.at(-1) : undefined;
  const both = below?.from && below.was === below.now && below.now === step.to.was ? below : null;
  if (both) ahead.push(...picks.splice(-1));
  const { from, to, at } = both ?? step.to;
  const [start, end] = back ? [from, to] : [at, at];
  if (start && end) {
    pickSpots(root, start, end);
    return 'whole';
  }
  return back && step.passed.some((p) => p.from) ? 'past' : null;
}

function sameSpot(root: HTMLElement, change: () => boolean) {
  const picked = spotIn(root) && window.getSelection();
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = picked || {};
  if (change() && picked && anchorNode && focusNode) picked.setBaseAndExtent(anchorNode, Math.min(anchorOffset, roomIn(anchorNode)), focusNode, Math.min(focusOffset, roomIn(focusNode)));
}

type Spot = { x: number; y: number; min: number; max: number };

function FormatBar({ spot, state, link, onChange, kit }: { spot: Spot; state: ToolState; link: ReturnType<typeof useLinkEdit>; onChange: () => void; kit: Kit }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (KNOWS_POPOVER && !el.matches(':popover-open')) el.showPopover();
    const w = el.offsetWidth;
    el.style.left = `${Math.max(spot.min, Math.min(spot.x, spot.max - w))}px`;
    el.style.top = `${spot.y - el.offsetHeight - 6}px`;
  });
  return (
    <div
      ref={ref}
      id="about-format-bar"
      popover="manual"
      role="toolbar"
      aria-label="format"
      className="pointer-events-auto fixed inset-auto m-0 flex items-center rounded-control border border-secondaryStroke bg-background p-[3px] text-textPrimary"
    >
      <FormatTools state={state} big={false} link={link} onChange={onChange} kit={kit} />
    </div>
  );
}

export function RichText({
  id,
  md,
  label,
  placeholder,
  editable,
  bar,
  onChange,
  onFull,
  className,
  kit = 'full'
}: {
  id: string;
  md: string;
  label: string;
  placeholder: string;
  editable: boolean;
  bar: boolean;
  onChange: (md: string) => void;
  onFull?: (what: Full | null) => void;
  className?: string;
  kit?: Kit;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const room = useRoom();
  const face = useMemo(() => (editable ? 'as ever' : signsIn(md)), [editable, md]);
  const drawn = useRef('');
  const good = useRef('');
  const opened = useRef('');
  const stored = useRef('');
  const accepted = useRef(new Set<number>());
  const composing = useRef(false);
  const undoing = useRef(false);
  const splits = useRef<Split[]>([]);
  const split = useRef<ReturnType<typeof splitAt>>(null);
  const picks = useRef<Pick[]>([]);
  const ahead = useRef<Pick[]>([]);
  const lost = useRef<Lost>(new Map());
  const times = useRef<Times>({ at: 0, seen: [] });
  const kept = useRef<Left | null>(null);
  const firm = useRef(new Set<Text>());
  const lone = useRef(false);
  const taken = useRef<Taken[]>([]);
  const joining = useRef(false);
  const held = useRef<Held | null>(null);
  const inLine = useRef<ReturnType<typeof spotInLine>>(null);
  const entered = useRef<ReturnType<typeof spotInLine>>(null);
  const first = useRef('');
  const start = useRef({ was: 0, step: 0 });
  const inserting = useRef(false);
  const refusedAt = useRef(0);
  const dragged = useRef(false);
  const moving = useRef(false);
  const brought = useRef('');
  const stood = useRef<(() => void) | null>(null);
  const origin = useRef<(() => void) | null>(null);
  const source = useDragSource(editable);
  const half = useRef<{ html: string; back: boolean } | null>(null);
  const [views] = useState(heldViews);
  const rested = useRef(true);
  const steps = useRef<ReturnType<typeof ownSteps> | null>(null);
  const [pastes] = useState(pastedSizes);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [state, setState] = useState<ToolState>(NO_TOOLS);
  const tooLong = (next: string) => next.length > MD_MAX && next.length > htmlToMarkdown(good.current).length;
  const isOpened = (next: string) => next === htmlToMarkdown(opened.current);
  const wasAccepted = (next: string) => next.length <= MD_MAX || isOpened(next) || accepted.current.has(shotOf(next));
  const accept = (next: string) => {
    if (next.length <= MD_MAX) return;
    accepted.current.add(shotOf(next));
    const [oldest] = accepted.current;
    if (accepted.current.size > ACCEPTED_MAX && oldest !== undefined) accepted.current.delete(oldest);
  };
  const told = useRef<{ what: Full; size: number } | null>(null);
  const ended = useRef(new Map<number, Full>());
  const numbers = useRef<HTMLStyleElement>(null);
  const tellFull = (what: Full, again = false) => {
    const now = told.current?.what;
    const same = !again && now !== undefined && (now === 'look') === (what === 'look');
    if (what !== 'look') ended.current.set(shotOf(good.current), same ? now : what);
    if (same) return;
    told.current = { what, size: last.current?.length ?? 0 };
    onFull?.(what);
  };
  const hasRoom = () => {
    if (!told.current) return;
    told.current = null;
    onFull?.(null);
  };
  const tellStep = (look: boolean) => {
    const cut = ended.current.size ? ended.current.get(shotOf(good.current)) : undefined;
    if (cut) tellFull(cut);
    else if (look) tellFull('look');
    else hasRoom();
  };
  const emit = (later = false, further = false, what: Full | 'step' | 'redo' = 'look', read?: string) => {
    const el = ref.current;
    if (!el || undoing.current || inserting.current) return;
    let html = read ?? el.innerHTML;
    let next = htmlToMarkdown(html);
    const step = what === 'step' || what === 'redo';
    const refused = (what !== 'step' && tooLong(next)) || (step && !wasAccepted(next));
    if (!step && !refused) accept(next);
    refusedAt.current = refused ? next.length : 0;
    if (composing.current) {
      if (refused) return;
    } else {
      let look = false;
      if (refused) {
        if (later) {
          setTimeout(() => emit(false, further, what));
          return;
        }
        const tried = wordsOf(el);
        undoing.current = true;
        try {
          takeBack(el, good.current, further && wasAccepted, origin.current, finishStep, (change) => ownStep(el, change));
        } finally {
          undoing.current = false;
        }
        html = el.innerHTML;
        next = htmlToMarkdown(html);
        look = (!keepable(next) && !isOpened(next)) || wordsOf(el) === tried;
      }
      origin.current = null;
      good.current = html;
      if (step) tellStep(look);
      else if (refused) tellFull(what);
      else if (keepable(next) && told.current && (told.current.what === 'look' ? next !== last.current : next.length < told.current.size)) hasRoom();
      if (told.current) told.current.size = next.length;
      if (!step && (told.current || ended.current.size)) {
        if (told.current && told.current.what !== 'look') ended.current.set(shotOf(html), told.current.what);
        else ended.current.delete(shotOf(html));
      }
      keepSpaces(el, html, lost.current, times.current);
    }
    if (!keepable(next) && isOpened(next)) next = stored.current;
    if (next === last.current) return;
    if (!keepable(next)) {
      if (!composing.current && !refused) tellFull('look');
      return;
    }
    last.current = next;
    onChange(next);
  };
  const keepSizes = (el: HTMLElement, { again = false, pasted = false } = {}) => {
    if (kit !== 'marks' || composing.current || inserting.current) return;
    sameSpot(el, () => {
      const left = () => SPANS_MAX - sizedCount(el);
      const fits = () => !tooLong(htmlToMarkdown(el.innerHTML));
      return again ? refillSizes(el) : nameSizes(el, left, fits, pasted ? pastes : undefined);
    });
  };
  const noteStep = (el: HTMLElement, spot: ReturnType<typeof spotInLine> = null, typed: string | null = null): string => {
    const html = el.innerHTML;
    const [was, now] = [shotOf(good.current), shotOf(html)];
    const enter = picks.current.at(-1);
    if (!spot && was !== now && enter?.was === was && enter.now === now) return html;
    if (spot || was !== now) picks.current.push({ was, now, halves: [], ...spot, at: spot ? caretSpot(el) : undefined, still: spot !== null && was === now });
    if (typed && enter?.still && enter.at && `${caretSpot(el)}` === `${[enter.at[0], enter.at[1] + typed.length]}`) oneStep(picks.current, picks.current.indexOf(enter));
    return html;
  };
  const plainHeads = (el: HTMLElement, own: ReadonlySet<Element>): boolean => {
    const added = headsIn(el).filter((head) => !own.has(head));
    if (!added.length) return true;
    const marks = added.map((head) => head.getAttribute('data-head') ?? '');
    dropHeads(added);
    const plain = htmlToMarkdown(el.innerHTML).length;
    if (plain <= MD_MAX) return true;
    for (const [i, head] of added.entries()) head.setAttribute('data-head', marks[i] ?? '');
    if (plain > htmlToMarkdown(el.innerHTML).length) return false;
    dropHeads(added);
    return true;
  };
  const insert = (text: string, later = false, heads?: ReadonlySet<Element>, held = false): boolean => {
    const nested = inserting.current;
    let fits = true;
    let rows: number[] = [];
    let start: Place | undefined;
    inserting.current = true;
    try {
      const el = ref.current;
      if (el && inChromium() && !nested) {
        start = caretSpot(el);
        rows = writeRows(el, text, () => halfShot(el.innerHTML));
      } else document.execCommand('insertText', false, text);
    } finally {
      inserting.current = nested;
      if (ref.current && held) freeSpace(ref.current, !text.includes('\n'));
      if (ref.current && text.endsWith('\n')) noteSpace(ref.current, lost.current, false);
      if (ref.current) keepSizes(ref.current, { pasted: true });
      if (ref.current && heads) fits = plainHeads(ref.current, heads);
      const html = ref.current && !nested ? noteStep(ref.current) : undefined;
      const made = rows.length ? picks.current.at(-1) : undefined;
      if (made && html) Object.assign(made, { rows, ends: [halfShot(good.current), halfShot(html)], start, at: ref.current && caretSpot(ref.current) });
      emit(later, false, 'words', html);
    }
    return fits;
  };
  const putPaste = (el: HTMLElement, spot: Range, pasted: string, max = MD_MAX, tries = 4): [string, boolean] => {
    const heads = new Set(headsIn(el));
    const words = fitPaste(el, spot, pasted, lost.current, max);
    if (!words && (pasted || spot.collapsed)) return [words, true];
    const picked = words && !spot.collapsed ? pickOver(el, spot, lost.current) : null;
    const apart = words.includes('\n');
    if (picked?.spaced && !apart) {
      whole(() => joinPicked(el, splits.current, picks.current, lost.current, spot, words));
      return [words, true];
    }
    const noted = picks.current.length;
    const [head = ''] = words.split('\n');
    if (picked?.below && head && whole(() => joinPicked(el, splits.current, picks.current, lost.current, spot, head, true, words.endsWith('\n')))) {
      const at = apart ? spotIn(el) : null;
      if (!at) return [words, true];
      const [more, fits] = putPaste(el, at, pasted.slice(head.length), max, tries);
      oneStep(picks.current, noted, { at: caretSpot(el) });
      return [head + more, fits];
    }
    const pickBack = pickAgain(el, spot);
    const spaces = [...lost.current].map(([line, space]) => [line, { ...space }] as const);
    kept.current = spot.collapsed && !apart ? null : keptSpace(el, spot, lost.current, apart);
    const spaced = apart && !words.endsWith('\n') && picked?.spaced && (picked.after.textContent ?? '').startsWith(' ');
    const { startContainer, startOffset, endContainer, endOffset } = spot;
    const over = !spaced && /[^\n]\n+[^\n]+$/.test(words) ? overSpaces(el, spot, words, inChromium()) : null;
    const spots = over && { from: spotOf(el, startContainer, startOffset), to: spotOf(el, endContainer, endOffset) };
    if (over) window.getSelection()?.setBaseAndExtent(startContainer, startOffset, over.text, over.at);
    const wider = spaced ? ' ' : (over?.spaces ?? '');
    const holds = apart ? !wider && holdSpace(el, spot, words, firm.current) : inChromium() && holdLone(el, spot, words, firm.current);
    const fits = insert(`${words}${wider}`, false, heads, holds);
    if (words && refusedAt.current && tries > 1) {
      const less = Math.floor((max * MD_MAX) / refusedAt.current);
      picks.current.splice(noted);
      lost.current = new Map(spaces);
      pickBack();
      const again = spotIn(el);
      if (again) return putPaste(el, again, pasted, less, tries - 1);
    }
    const at = wider && !refusedAt.current ? spotIn(el) : null;
    const line = at && lineAt(el, at.startContainer);
    if (line) placeCaret(line, lineSpot(line, at) - wider.length);
    const made = picks.current.length > noted ? picks.current.at(-1) : undefined;
    if (spots && made && !refusedAt.current) Object.assign(made, spots, { at: caretSpot(el) });
    return [words, fits];
  };
  const putDrop = (el: HTMLElement, at: StaticRange | Range, dropped: string, back?: (() => void) | null): boolean => {
    window.getSelection()?.setBaseAndExtent(at.startContainer, at.startOffset, at.endContainer, at.endOffset);
    const spot = spotIn(el);
    if (!spot) return false;
    const was = el.innerHTML;
    const [words, fits] = putPaste(el, spot, dropped);
    if (!words) back?.();
    if (leavesOut(dropped, words)) tellFull('words', true);
    else if (!fits && !told.current) tellFull('look');
    return words === dropped && !refusedAt.current && el.innerHTML !== was;
  };
  const movedOut = () => {
    dragged.current = false;
    const el = ref.current;
    if (!el || !moving.current) return;
    moving.current = false;
    ahead.current = [];
    latest.current(false, false, 'look', noteStep(el));
  };
  const finishStep = () => {
    const el = ref.current;
    if (!el || !half.current) return;
    const undone = half.current.back;
    if (!rested.current) views.lookAgain();
    while (half.current) {
      const { html, back } = half.current;
      half.current = null;
      if (el.innerHTML !== html) break;
      pastes.takeRest(el, back);
      document.execCommand(back ? 'undo' : 'redo');
    }
    views.show(undone);
    emit(false, undone, undone ? 'step' : 'redo');
  };
  const putSizesOn = () => {
    const el = ref.current;
    if (el) sameSpot(el, () => pastes.putOn(el));
  };
  const ownStep = (el: HTMLElement, change: () => boolean) =>
    (steps.current ??= ownSteps(el, (back) => {
      putSizesOn();
      latest.current(false, back, 'step');
    })).press(change);
  const sizeTo = (el: HTMLElement, level: number) => {
    if (ownStep(el, () => resize(el, level, () => tellFull('look')))) emit();
  };
  const moveInside = (el: HTMLElement, pick: Range, spot: Range, copy: boolean) => {
    finishStep();
    el.focus({ preventScroll: true });
    window.getSelection()?.setBaseAndExtent(pick.startContainer, pick.startOffset, pick.endContainer, pick.endOffset);
    dragged.current = false;
    let full = false;
    const sizes = Math.max(SPANS_MAX, sizedCount(el));
    const moved = ownStep(el, () => {
      if (!moveWords(el, pick, spot, lost.current, copy)) return false;
      full = tooLong(htmlToMarkdown(el.innerHTML)) || sizedCount(el) > sizes;
      return !full;
    });
    if (full) tellFull('look');
    if (!moved) return;
    ahead.current = [];
    followLines(el, lost.current);
    emit();
  };
  const markTyped = (el: HTMLElement) => {
    const mark = typedMark(kit);
    return mark !== null && ownStep(el, mark);
  };
  const endMark = (el: HTMLElement, sign: string) => {
    inserting.current = true;
    try {
      document.execCommand('insertText', false, sign);
    } finally {
      inserting.current = false;
    }
    keepSizes(el);
    keepSpaces(el, noteStep(el), lost.current, times.current);
    markTyped(el);
    emit();
  };
  const latest = useRef(emit);
  useLayoutEffect(() => {
    latest.current = emit;
  });
  useEffect(() => () => steps.current?.forget(), []);
  const link = useLinkEdit(() => emit());
  const whole = (join: () => boolean) => {
    joining.current = true;
    try {
      return join();
    } finally {
      joining.current = false;
    }
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || (editable && last.current === md && drawn.current === '')) return;
    const mended = kit === 'marks' ? mendMarks(md) : md;
    const html = kit === 'marks' ? boldHeadsHtml(editable ? mended : md) : markdownToHtml(md);
    const cheap = !editable && tooDear(weightOf(html), room);
    const deep = !editable && deepSizes(html);
    const how = cheap ? `${room.wide} ${room.share} ${room.parts} ${room.rare}` : deep ? 'deep' : face === 'parts' ? 'signs' : editable || mended === md ? '' : 'raw';
    if (last.current === md && drawn.current === how) return;
    last.current = md;
    drawn.current = how;
    composing.current = false;
    held.current = null;
    inLine.current = null;
    entered.current = null;
    half.current = null;
    views.forget();
    picks.current = [];
    ahead.current = [];
    lost.current.clear();
    times.current = { at: 0, seen: [] };
    kept.current = null;
    firm.current.clear();
    steps.current?.forget();
    pastes.forget();
    hasRoom();
    ended.current.clear();
    accepted.current.clear();
    el.innerHTML = editable ? openedHtml(html) || FIRST_LINE : html;
    if (cheap) drawCheaply(el, weightOf(html), room, true);
    if (deep) boxWords(el, wayOf(html));
    if (face === 'parts') wrapSigns(el);
    good.current = el.innerHTML;
    opened.current = good.current;
    stored.current = md;
    if (editable) keepSpaces(el, good.current, lost.current, times.current);
  }, [md, kit, editable, room, face]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const rules = numberRules(el);
      if (numbers.current && numbers.current.textContent !== rules) numbers.current.textContent = rules;
    };
    fit();
    if (!editable) return;
    const changes = new MutationObserver(fit);
    changes.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['start'] });
    return () => changes.disconnect();
  }, [md, kit, editable, room, face]);

  const cut = useTypedCutWords(ref);

  useEffect(() => {
    const el = ref.current;
    if (!el || !editable) return;
    const cap = (e: InputEvent) => {
      if (joining.current) return;
      if (half.current === null && e.inputType.startsWith('history')) {
        const start = (e.inputType === 'historyUndo' ? picks : ahead).current.at(-1)?.start;
        rested.current = e.inputType === 'historyUndo' || `${start}` === `${caretSpot(el)}`;
        if (start) views.look(el);
        else views.forget();
      }
      if (e.inputType === 'historyUndo' && pastes.takeOff(el)) setTimeout(putSizesOn);
      if (e.inputType === 'deleteByDrag' && dragged.current) {
        moving.current = true;
        setTimeout(movedOut);
      }
      if (!e.inputType.startsWith('history')) forgetBare(el, taken.current);
      if ((e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') && !composing.current) keepLook(el);
      split.current = e.inputType === 'insertParagraph' ? splitAt(el) : null;
      entered.current = e.inputType === 'insertParagraph' && !composing.current ? spotInLine(el, true) : null;
      if (DELETES.test(e.inputType) && !composing.current && keepsLine(el)) return e.preventDefault();
      const range = e.getTargetRanges()[0];
      const bare = range && /^delete(Soft|Hard)LineBackward$/.test(e.inputType) ? lineBack(el, range) : null;
      const back = e.inputType === 'deleteContentBackward' || bare !== null;
      if ((back || e.inputType === 'deleteContentForward') && e.cancelable && !composing.current && whole(() => joinLines(el, splits.current, picks.current, lost.current, back))) {
        if (lost.current.size > 0) keepSpaces(el, el.innerHTML, lost.current, times.current);
        return e.preventDefault();
      }
      const over = e.cancelable && !composing.current ? (bare ?? range) : undefined;
      if (!composing.current && !inserting.current)
        kept.current = over && !e.inputType.startsWith('history') ? keptSpace(el, over, lost.current, e.inputType === 'insertParagraph' && lineAt(el, over.startContainer) === lineAt(el, over.endContainer)) : null;
      if (over && DELETES.test(e.inputType) && whole(() => joinPicked(el, splits.current, picks.current, lost.current, over, '') || joinSpaced(el, picks.current, over))) return e.preventDefault();
      if (over && DELETES.test(e.inputType)) noteBreak(el, taken.current, over);
      if (over && DELETES.test(e.inputType) && inChromium() && whole(() => dropWide(el, picks.current, over, firm.current, e.inputType === 'deleteByCut'))) return e.preventDefault();
      if (range && over && DELETES.test(e.inputType)) keepsLinkLine(el, range);
      if (!e.inputType.startsWith('insert') || !e.cancelable) return;
      if (composing.current && e.inputType === 'insertFromComposition') return;
      const breaks = e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak';
      const data = breaks ? '\n' : (e.data ?? e.dataTransfer?.getData('text/plain') ?? '');
      const spot = e.getTargetRanges()[0] ?? spotIn(el);
      if (e.inputType === 'insertFromDrop' && !dragged.current) {
        e.preventDefault();
        const words = brought.current || data;
        const back = stood.current;
        brought.current = '';
        stood.current = null;
        if (words && spot) putDrop(el, spot, words.replace(/\r\n?/g, '\n'), back);
        return;
      }
      dragged.current = false;
      if (e.inputType === 'insertFromDrop' && moving.current) return;
      if (!data || !spot) return;
      const noted = picks.current.length;
      if (over && breaks && whole(() => joinPicked(el, e.inputType === 'insertParagraph' ? [] : splits.current, picks.current, lost.current, over, ''))) {
        e.preventDefault();
        split.current = splitAt(el);
        const at = spotIn(el);
        if (at) firmSpace(el, at, firm.current);
        document.execCommand(e.inputType);
        oneStep(picks.current, noted);
        return;
      }
      const cut = inserting.current ? data : fitText(el, spot, data, lost.current);
      if (over && cut && e.inputType === 'insertParagraph' && whole(() => keepBreak(el, picks.current, over))) return e.preventDefault();
      const link = over && cut && e.inputType === 'insertParagraph' && (inChromium() || spotIn(el)?.collapsed) ? markedLink(el) : null;
      if (link) {
        e.preventDefault();
        whole(() => enterAtLink(el, link));
        return;
      }
      if (over && e.inputType === 'insertText' && cut && !cut.includes('\n') && whole(() => joinPicked(el, splits.current, picks.current, lost.current, over, cut))) {
        e.preventDefault();
        if (KIT_KEYS[kit].includes(cut) && markTyped(el)) emit();
        if (cut !== data) tellFull('words');
        return;
      }
      if (cut === data) {
        if (over && breaks) firmSpace(el, over, firm.current);
        if (e.inputType !== 'insertText' || inserting.current || composing.current) return;
        if (!mayEnd(kit, spot, data)) {
          lone.current = over !== undefined && inChromium() && holdLone(el, over, data, firm.current);
          return;
        }
        e.preventDefault();
        endMark(el, data);
        return;
      }
      e.preventDefault();
      if (cut) {
        window.getSelection()?.setBaseAndExtent(spot.startContainer, spot.startOffset, spot.endContainer, spot.endOffset);
        insert(cut, true, undefined, over !== undefined && inChromium() && holdLone(el, spot, cut, firm.current));
      }
      const typed = breaks || e.inputType === 'insertText';
      if (typed || leavesOut(data, cut)) tellFull(typed && !cut ? 'typed' : 'words', !typed);
    };
    el.addEventListener('beforeinput', cap);
    return () => el.removeEventListener('beforeinput', cap);
  });

  useUndoElsewhere(ref, editable, (el) => {
    const busy = composing.current || inserting.current || undoing.current || half.current !== null;
    return !busy && el.innerHTML !== good.current && htmlToMarkdown(el.innerHTML) !== htmlToMarkdown(good.current);
  });

  useEffect(() => {
    const el = ref.current;
    if (!el || !editable || kit !== 'marks') return;
    const size = (e: Event) => {
      if (e instanceof CustomEvent && typeof e.detail === 'number') sizeTo(el, e.detail);
    };
    el.addEventListener(SIZE_EVENT, size);
    return () => el.removeEventListener(SIZE_EVENT, size);
  });

  useEffect(() => {
    if (!editable) return;
    const track = () => {
      const el = ref.current;
      if (!el) return;
      if (document.activeElement?.closest('#about-format-bar')) return;
      const s = window.getSelection();
      const inside = s && s.rangeCount > 0 && el.contains(s.anchorNode);
      setState(inside ? toolState() : NO_TOOLS);
      if (!bar || !inside || s.isCollapsed) {
        setSpot(null);
        return;
      }
      const r = s.getRangeAt(0);
      const rect = r.getClientRects()[0] ?? r.getBoundingClientRect();
      const box = (el.closest('[data-block]') ?? el).getBoundingClientRect();
      setSpot({ x: rect.left, y: rect.top, min: box.left, max: box.right });
    };
    document.addEventListener('selectionchange', track);
    return () => document.removeEventListener('selectionchange', track);
  }, [editable, bar]);

  return (
    <>
      <div
        ref={ref}
        id={id}
        data-rich=""
        role={editable ? 'textbox' : undefined}
        aria-multiline={editable || undefined}
        aria-label={label}
        contentEditable={editable || undefined}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        data-empty={(editable || kit === 'marks') && !md.trim() ? '' : undefined}
        onFocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
        onInput={(e) => {
          const native = e.nativeEvent as InputEvent;
          if (native.inputType.startsWith('history')) {
            const el = e.currentTarget;
            keepInText();
            putSizesOn();
            mendSpaces(el, firm.current, () => knows(picks.current, ahead.current, el.innerHTML));
          }
          if (SIZE_INPUTS.has(native.inputType)) keepSizes(e.currentTarget, { again: native.inputType === 'historyRedo' });
          if (native.inputType === 'insertText' && native.data === ' ' && kit === 'full') lineShortcut(e.currentTarget);
          else if (native.inputType === 'insertParagraph') dropHeads(headsIn(e.currentTarget).filter((el) => !el.textContent?.replace(/\u200b/g, '').trim()));
          if (native.inputType === 'insertLineBreak') caretPastBreak(e.currentTarget);
          if (lone.current) freeSpace(e.currentTarget, true);
          lone.current = false;
          const made = native.inputType === 'insertParagraph' ? split.current?.() : null;
          if (made) keepSplit(splits.current, made);
          const moved = kept.current !== null && moveSpace(e.currentTarget, kept.current, lost.current);
          const back = native.inputType === 'historyUndo';
          const history = back || native.inputType === 'historyRedo';
          if (history) refindSpaces(e.currentTarget, e.currentTarget.innerHTML, lost.current, times.current, back);
          else if (!kept.current) followSpace(e.currentTarget, lost.current);
          kept.current = null;
          if (native.inputType === 'insertParagraph' && !moved) noteSpace(e.currentTarget, lost.current, made ? dropsSpace(made) : false);
          if (!history) followLines(e.currentTarget, lost.current);
          if (native.inputType === 'deleteByDrag' && moving.current) return;
          const own = native.inputType === 'insertFromDrop' && moving.current;
          if (own) moving.current = false;
          if (!history) {
            ahead.current = [];
            if (!composing.current && !inserting.current)
              noteStep(e.currentTarget, native.inputType === 'insertParagraph' ? entered.current : null, native.inputType === 'insertText' ? native.data : null);
          }
          const stepped = history && followStep(e.currentTarget, picks.current, ahead.current, good.current, back);
          if (stepped === 'half') {
            half.current = { html: e.currentTarget.innerHTML, back };
            good.current = half.current.html;
            requestAnimationFrame(finishStep);
            return;
          }
          if (back && stepped !== 'whole') dropPick(e.currentTarget, splits.current, taken.current);
          if (stepped === 'past') window.getSelection()?.collapseToStart();
          if (back) caretIntoLine(e.currentTarget);
          if (native.inputType === 'historyRedo' && !stepped) caretPastRedo(e.currentTarget, good.current);
          if (native.inputType === 'insertCompositionText' && composing.current) first.current ||= native.data ?? '';
          emit(true, back, back ? 'step' : history ? 'redo' : TYPED.test(native.inputType) ? 'typed' : native.inputType.startsWith('insert') && !own ? 'words' : 'look');
        }}
        onCompositionStart={(e) => {
          const el = e.currentTarget;
          const at = spotIn(el);
          kept.current = at && !at.collapsed ? keptSpace(el, at, lost.current) : null;
          const step = picks.current.length;
          const pick = heldPick(el, lost.current);
          const joined = whole(() => cutBreak(el, picks.current, lost.current));
          composing.current = true;
          first.current = '';
          start.current = { was: shotOf(el.innerHTML), step };
          held.current = joined && !pick?.picked.below ? null : pick;
          inLine.current = joined ? null : spotInLine(el, looksNew(el));
        }}
        onCompositionEnd={(e) => {
          const el = e.currentTarget;
          const pick = held.current;
          const { was, step } = start.current;
          held.current = null;
          let over = false;
          let part = '';
          ahead.current = [];
          picks.current.push({ was, now: shotOf(el.innerHTML), halves: [], ...inLine.current });
          inLine.current = null;
          try {
            if (pick && whole(() => joinComposed(el, picks.current, pick, e.data, tooLong))) {
              part = fitGap(e.data, pick.gap);
              over = part !== e.data;
            }
            if (tooLong(htmlToMarkdown(el.innerHTML))) {
              over = true;
              part = cutCommit(el, e.data, lost.current);
            }
          } finally {
            composing.current = false;
          }
          keepSizes(el);
          const { current: letter } = first;
          const word = letter && e.data && letter !== e.data ? { first: letter, words: e.data } : undefined;
          oneStep(picks.current, step, { now: shotOf(el.innerHTML), at: picks.current[step]?.from && caretSpot(el), word });
          const what = over && part ? 'words' : 'typed';
          emit(true, false, what);
          if (over) tellFull(what);
        }}
        onCopy={(e) => copiesPlainLinks(e.currentTarget)}
        onCut={(e) => copiesPlainLinks(e.currentTarget)}
        onDragStart={(e) => {
          const el = e.currentTarget;
          const at = spotIn(el);
          dragged.current = true;
          moving.current = false;
          origin.current = at && pickAgain(el, at);
          copiesPlainLinks(el);
        }}
        onDragEnd={() => {
          dragged.current = false;
          setTimeout(() => (origin.current = null));
        }}
        onDrop={(e) => {
          const el = e.currentTarget;
          const taken = source.current;
          const words = e.dataTransfer.getData('text/plain');
          const before = taken ? null : spotIn(el);
          brought.current = words;
          stood.current = before && pickAgain(el, before);
          const own = taken?.field === el ? taken.over : null;
          if (!taken || (own ? !ownMove(el, own) : !words || taken.field === el)) return;
          e.preventDefault();
          const copy = copies(e.nativeEvent, taken);
          const at = spotUnder(el, e.clientX, e.clientY);
          if (!at) return;
          if (own) return moveInside(el, own, at, copy);
          el.focus({ preventScroll: true });
          if (!putDrop(el, at, words) || copy) return;
          const caret = spotIn(el)?.cloneRange();
          takeFrom(taken, el);
          el.focus({ preventScroll: true });
          if (caret) window.getSelection()?.setBaseAndExtent(caret.startContainer, caret.startOffset, caret.endContainer, caret.endOffset);
        }}
        onBlur={finishStep}
        onKeyUp={finishStep}
        onKeyDown={(e) => {
          finishStep();
          const mod = (e.metaKey || e.ctrlKey) && !e.altKey;
          const k = e.key.toLowerCase();
          if ((k === 'backspace' || k === 'delete') && !composing.current && keepsLine(e.currentTarget)) {
            e.preventDefault();
            return;
          }
          if (mod && k === 'b') {
            e.preventDefault();
            document.execCommand('bold');
            emit();
            return;
          }
          if (kit === 'marks' && mod && (k === 'i' || (e.shiftKey && k === 'x'))) {
            e.preventDefault();
            document.execCommand(k === 'i' ? 'italic' : 'strikeThrough');
            emit();
            return;
          }
          const by = e.code === 'Period' || k === '>' ? 1 : e.code === 'Comma' || k === '<' ? -1 : 0;
          if (kit === 'marks' && mod && e.shiftKey && by) {
            e.preventDefault();
            sizeTo(e.currentTarget, steppedSize(e.currentTarget, by));
            return;
          }
          if (kit === 'marks' && mod && (k === 'u' || k === 'k')) {
            e.preventDefault();
            return;
          }
          if (mod && k === 'k') {
            e.preventDefault();
            if (bar && spot) link.open();
          }
        }}
        onPaste={(e) => {
          e.preventDefault();
          const el = e.currentTarget;
          const spot = spotIn(el);
          if (!spot) return;
          const html = e.clipboardData.getData('text/html');
          const text = e.clipboardData.getData('text/plain');
          if (html && kit === 'full')
            document.execCommand('insertHTML', false, markdownToHtml(fitInsert(htmlToMarkdown(el.innerHTML), 0, 0, htmlToMarkdown(html), MD_MAX)));
          else {
            const pasted = text.replace(/\r\n?/g, '\n');
            const [words, fits] = putPaste(el, spot, pasted);
            if (leavesOut(pasted, words)) tellFull('words', true);
            else if (!fits && !told.current) tellFull('look');
            if (text && KIT_KEYS[kit].includes(text) && markTyped(el)) emit();
          }
        }}
        className={cn(RICH, EMPTY_HINT, editable ? `${HINT_ON_LINE} pointer-events-auto cursor-text select-text` : signFace(face), className)}
      />
      <style ref={numbers} />
      <style ref={cut} />
      {editable && bar && (spot || link.linking) && (
        <FormatBar spot={spot ?? { x: 0, y: 0, min: 0, max: 0 }} state={state} link={link} onChange={() => emit()} kit={kit} />
      )}
    </>
  );
}
