import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { boldHeadsHtml, fitGap, htmlToMarkdown, httpUrl, levelSize, markdownToHtml, MD_MAX, SPANS_MAX } from '@/infra/about-blocks';
import { type Composed, composedLine, drawnLine, dropsSpace, isHalfComposed, joinedLine, keepSplit, pickedLine, sameWords, seenHtml, type Split } from '@/infra/about-lines';
import { mendMarks } from '@/infra/about-mend';
import { fitInsert } from '@/infra/composer-text';
import { cn } from '@/utils/cn';

import { drawCheaply } from './cheap-drawing.ts';
import { tooDear, weightOf } from './drawing-cost.ts';
import { applySize, type Kit, NO_TOOLS, SIZE_EVENT, sizedCount, steppedSize, type Tool, toolState, type ToolState } from './format';
import { FormatTools, useLinkEdit } from './FormatTools';
import { SIZED } from './HtmlView';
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
  enterAtLink,
  followSpace,
  GAP,
  gapAt,
  keepInText,
  keepLook,
  keptSpace,
  keptSpot,
  type Left,
  lineAt,
  lineBack,
  lineSpot,
  linesOf,
  looksNew,
  type Lost,
  markedLink,
  moveSpace,
  nodeAt,
  noteSpace,
  onlyBreak,
  type Picked,
  pickOver,
  placeCaret,
  refindSpace,
  roomIn,
  spaceBack,
  spacedBreak,
  spotIn,
  spotsAfter
} from './text-room';
import { nameSizes, pastedSizes, refillSizes } from './typed-size.ts';

export const RICH = `about-md flex flex-col gap-1.5 text-sm leading-relaxed text-textSecondary outline-none [overflow-wrap:anywhere] [&_a]:text-primaryBlue [&_a:not([href])]:text-inherit [&_b]:font-bold [&_b]:text-textPrimary [&_blockquote]:border-l-2 [&_blockquote]:border-primaryStroke [&_blockquote]:pl-3 [&_em]:italic [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-textPrimary [&_h3]:text-sm [&_h3]:font-bold [&_h3]:text-textPrimary [&_i]:italic [&_ol]:list-decimal [&_ol]:pl-5 [&_s]:line-through [&_strike]:line-through [&_strong]:font-bold [&_strong]:text-textPrimary [&_u]:underline [&_ul]:list-disc [&_ul]:pl-5 ${SIZED}`;

export const EMPTY_HINT = 'data-[empty]:before:pointer-events-none data-[empty]:before:opacity-50 data-[empty]:before:content-[attr(data-placeholder)]';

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

export type Full = 'words' | 'look';

const leavesOut = (words: string, cut: string) => words !== cut && (!cut || words.slice(cut.length).trim() !== '');

function takeBack(root: HTMLElement, html: string, further: boolean) {
  const restore = keptSpot(root);
  document.execCommand('undo');
  if (further && htmlToMarkdown(root.innerHTML).length <= MD_MAX) return;
  if (root.innerHTML !== html) root.innerHTML = html;
  restore();
}

function gapOf(root: HTMLElement, at: Parameters<typeof gapAt>[1], lost: Lost): Parameters<typeof fitGap>[1] {
  const { copy, line } = gapAt(root, at);
  const [before = '', after = ''] = copy.innerHTML.split(`<!--${GAP}-->`);
  const [open = '', close = ''] = line.innerHTML.split(`<!--${GAP}-->`);
  const space = pickOver(root, at, lost)?.spaced && !/^(?:<[^>]*>)* /.test(after) ? ' ' : '';
  return { before, line: close + open, after: space + after };
}

const fitText = (root: HTMLElement, at: Parameters<typeof gapAt>[1], text: string, lost: Lost) => fitGap(text, gapOf(root, at, lost));

function cutCommit(root: HTMLElement, text: string, lost: Lost) {
  const at = caretText();
  if (!at || !text || !root.contains(at[0])) return;
  const [node, end] = at;
  const start = end - text.length;
  const plain = (s: string) => s.replace(/\u00a0/g, ' ');
  if (start < 0 || plain(node.data.slice(start, end)) !== plain(text)) return;
  const r = document.createRange();
  r.setStart(node, start);
  r.setEnd(node, end);
  const cut = fitText(root, r, text, lost);
  if (!cut) return;
  window.getSelection()?.setBaseAndExtent(node, start, node, end);
  document.execCommand('insertText', false, cut);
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

type Pick = { was: string; joined: string; tip: string; split: string; composed?: boolean; inLine?: boolean; undone?: boolean; from: [number, number]; to: [number, number]; at: [number, number] };

const DELETES = /^delete(Content|Word|SoftLine|HardLine)(Back|For)ward$|^deleteByCut$/;

const SIZE_INPUTS = new Set(['insertText', 'insertReplacementText', 'insertFromDrop', 'historyRedo']);

const KINDS = 'li,blockquote';

const spotOf = (root: HTMLElement, node: Node, offset: number): [number, number] => {
  const line = lineAt(root, node);
  const at = document.createRange();
  at.setStart(node, offset);
  return line ? [linesOf(root).indexOf(line), lineSpot(line, at)] : [-1, 0];
};

function pickSpots(root: HTMLElement, from: [number, number], to: [number, number]) {
  const lines = linesOf(root);
  const first = lines[from[0]];
  const last = lines[to[0]];
  if (first && last) window.getSelection()?.setBaseAndExtent(...nodeAt(first, from[1]), ...nodeAt(last, to[1]));
}

type Over = Parameters<typeof pickOver>[1];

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
  const was = seenHtml(root.innerHTML);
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
  const written = seenHtml(root.innerHTML);
  picks.push({ was, joined: written, tip: written, split: '', from, to, at: caret ? spotOf(root, caret.startContainer, caret.startOffset) : from });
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
  if (joined && space) lost.set(joined, { ...space, above: joined.previousElementSibling, over: joined.previousElementSibling?.textContent ?? '' });
  const now = joined?.innerHTML;
  if (now !== undefined) for (const s of moved) keepSplit(splits, { ...s, second: now });
  return true;
}

const liftsLine = ({ first, last, before }: Omit<Picked, 'after' | 'soft' | 'spaced'>) => !wordsOf(before) && last.matches(KINDS) && !first.matches(KINDS);

function joinPicked(root: HTMLElement, splits: readonly Split[], picks: Pick[], lost: Lost, spot: Over, text: string): boolean {
  const picked = pickOver(root, spot, lost);
  const at = spotIn(root);
  if (!picked || !at) return false;
  const { first, last, spaced } = picked;
  const sides = [picked.before.innerHTML, picked.after.innerHTML, text] as const;
  const html = spaced ? composedLine(...sides) : pickedLine(...sides, picked.soft);
  if (html === null || liftsLine(picked)) return false;
  const fresh = spaced && first.nextElementSibling === last && splits.some((s) => sameWords(s, first.innerHTML, last.innerHTML));
  const second = fresh ? spotOf(root, last, 0) : null;
  writeLine(root, picks, at, first, last, html, lineSpot(picked.after));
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

const MARKED = /^(?:\s|&nbsp;|<[^>]*>)*<(?:b|strong|i|em|s|strike|del|u)\b/;

const lineHtml = (line: HTMLElement, ...words: string[]) => {
  const tag = line.tagName.toLowerCase();
  const list = tag === 'li' ? line.parentElement?.tagName.toLowerCase() : null;
  const lines = words.map((html) => `<${tag}>${html}</${tag}>`).join('');
  return list ? `<${list}>${lines}</${list}>` : lines;
};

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
  if (first !== last && first.tagName === last.tagName && first.nextElementSibling === last) return write(last, 0, after.innerHTML);
  if (first.matches(KINDS)) return write(spot.startContainer, spot.startOffset, lineHtml(first, after.innerHTML));
  if (rest && !wordsOf(rest)) return false;
  end.setEnd(last, last.childNodes.length);
  return write(first, 0, lineHtml(first, before.innerHTML || '<br>', after.innerHTML) + (rest ? lineHtml(last, rest.innerHTML) : ''));
}

type Held = { was: string; from: [number, number]; to: [number, number]; left: number; picked: Picked; gap: ReturnType<typeof gapOf> };

function heldPick(root: HTMLElement, lost: Lost): Held | null {
  const at = spotIn(root);
  const picked = at && !at.collapsed ? pickOver(root, at, lost) : null;
  if (!at || !picked || liftsLine(picked)) return null;
  const from = spotOf(root, at.startContainer, at.startOffset);
  const to = spotOf(root, at.endContainer, at.endOffset);
  return { was: seenHtml(root.innerHTML), from, to, left: linesOf(root).length - to[0] + from[0], picked, gap: gapOf(root, at, lost) };
}

function joinComposed(root: HTMLElement, picks: Pick[], { was, from, to, left, picked, gap }: Held, text: string, tooLong: (md: string) => boolean): boolean {
  const at = spotIn(root);
  const lines = linesOf(root);
  const line = lines[from[0]];
  const typed = document.createElement('div');
  typed.textContent = text;
  if (!at || !line || lines.length !== left || wordsOf(line) !== wordsOf(picked.before, typed, picked.after)) return false;
  const sides = [picked.before.innerHTML, picked.after.innerHTML, text && fitGap(text, gap)] as const;
  const html = picked.soft ? pickedLine(...sides, true) : composedLine(...sides);
  if (html === null) return false;
  const copy = root.cloneNode(true) as HTMLElement;
  const place = linesOf(copy)[from[0]];
  if (place) place.innerHTML = html;
  const next = htmlToMarkdown(copy.innerHTML);
  if (tooLong(next) || sizedCount(copy) > Math.max(SPANS_MAX, sizedCount(root)) || next === htmlToMarkdown(root.innerHTML)) return false;
  const joined = seenHtml(root.innerHTML);
  writeLine(root, picks, at, line, line, html, lineSpot(picked.after));
  const pick = picks.at(-1);
  if (pick) Object.assign(pick, { was, joined, split: pick.joined, composed: true, from, to });
  return true;
}

const inChromium = () => /Chrom/i.test(navigator.userAgent);

function cutBreak(root: HTMLElement, picks: Pick[], lost: Lost): Pick | null {
  const at = inChromium() ? spotIn(root)?.cloneRange() : null;
  if (!at || at.collapsed) return null;
  const first = lineAt(root, at.startContainer);
  const last = lineAt(root, at.endContainer);
  const end = at.cloneRange();
  end.collapse(false);
  if (first === last || (first && last && !atEdge(first, at, false) && !atEdge(last, end, true))) return null;
  if (!joinPicked(root, [], picks, lost, at, '')) writeOver(root, picks, at, at, '', () => undefined, [], 'delete');
  return picks.at(-1) ?? null;
}

const IN_LINE_MAX = 300;

function spotInLine(root: HTMLElement, atEnd: boolean): Omit<Pick, 'joined' | 'tip' | 'at'> | null {
  const at = spotIn(root);
  const line = at && lineAt(root, at.startContainer);
  if (!line || !lineAt(root, at.endContainer) || (at.collapsed && !atEnd && atEdge(line, at, false))) return null;
  return { was: seenHtml(root.innerHTML), split: '', inLine: true, from: spotOf(root, at.startContainer, at.startOffset), to: spotOf(root, at.endContainer, at.endOffset) };
}

function noteInLine(root: HTMLElement, picks: Pick[], spot: ReturnType<typeof spotInLine>) {
  const caret = spotIn(root);
  if (!spot || !caret) return;
  const now = seenHtml(root.innerHTML);
  picks.push({ ...spot, joined: now, tip: now, at: spotOf(root, caret.startContainer, caret.startOffset) });
  const old = picks.filter((p) => p.inLine);
  if (old[IN_LINE_MAX] && old[0]) picks.splice(picks.indexOf(old[0]), 1);
}

type Word = Composed & { was: string; done: string; undone?: boolean };

function halfWord(words: readonly Word[], before: string, now: string, back: boolean): boolean {
  const there = words.find((w) => w.undone && w.done === now);
  if (there) there.undone = false;
  const word = back ? words.findLast((w) => !w.undone && w.done === before) : undefined;
  if (!word) return false;
  const half = word.was !== now && isHalfComposed(before, now, [word]);
  word.undone = half || word.was === now;
  return half;
}

function splitAgain(root: HTMLElement, picks: Pick[], old: string): boolean {
  if (!picks.length) return false;
  const before = seenHtml(old);
  if (!picks.some((p) => p.joined === before)) return false;
  const now = seenHtml(root.innerHTML);
  const caret = spotIn(root);
  if (!caret || !picks.some((p) => p.joined === before && p.split === now)) return false;
  const at = spotOf(root, caret.startContainer, caret.startOffset);
  const join = picks.findLast((p) => p.joined === before)?.at ?? at;
  picks.push({ was: before, joined: now, tip: now, split: '', from: join, to: join, at });
  return true;
}

function followTip(picks: readonly Pick[], old: string, root: HTMLElement) {
  const pick = picks.at(-1);
  if (pick && pick.was !== pick.joined && pick.tip === seenHtml(old)) pick.tip = seenHtml(root.innerHTML);
}

function stepPick(root: HTMLElement, picks: readonly Pick[], old: string, back: boolean): 'whole' | 'half' | null {
  if (!picks.length) return null;
  const before = seenHtml(old);
  const now = seenHtml(root.innerHTML);
  const forth = (p: Pick) => (p.was === before && p.joined === now) || (p.composed && p.split === now && [p.was, p.joined].includes(before));
  const again = back ? undefined : picks.find((p) => p.undone && p.inLine && p.was === before && p.tip === now && p.joined !== now);
  if (again) {
    again.undone = false;
    return null;
  }
  const pick = back
    ? picks.findLast((p) => {
        const after = [p.tip, p.split].includes(before);
        return !p.undone && ((p.was === now && (p.joined === before || (after && p.split !== now))) || (p.joined === now && p.split !== '' && after));
      })
    : (picks.find((p) => p.undone && forth(p)) ?? picks.findLast(forth));
  if (!pick) {
    const typed = picks.findLast((p) => !p.undone && p.tip === before && p.joined !== now && (p.was !== now || p.split === now));
    if (typed) typed.tip = now;
    if (back && typed?.inLine && typed.joined === before) window.getSelection()?.collapseToStart();
    return null;
  }
  if (back && before !== now && pick.was === pick.joined && !pick.inLine && (inChromium() || spotIn(root)?.collapsed)) return null;
  pick.undone = back && now === pick.was;
  if (back && now === pick.was) pickSpots(root, pick.from, pick.to);
  else if (pick.split && (pick.split !== now || (back && before === now))) return 'half';
  else pickSpots(root, pick.at, pick.at);
  return 'whole';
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
    if (!el.matches(':popover-open')) el.showPopover();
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
  const composing = useRef(false);
  const undoing = useRef(false);
  const splits = useRef<Split[]>([]);
  const split = useRef<ReturnType<typeof splitAt>>(null);
  const picks = useRef<Pick[]>([]);
  const lost = useRef<Lost>(new Map());
  const kept = useRef<Left | null>(null);
  const taken = useRef<Taken[]>([]);
  const joining = useRef(false);
  const held = useRef<Held | null>(null);
  const cut = useRef<Pick | null>(null);
  const inLine = useRef<ReturnType<typeof spotInLine>>(null);
  const entered = useRef<ReturnType<typeof spotInLine>>(null);
  const first = useRef('');
  const start = useRef('');
  const composed = useRef<Word[]>([]);
  const halves = useRef<string[]>([]);
  const inserting = useRef(false);
  const half = useRef<{ html: string; back: boolean } | null>(null);
  const steps = useRef<ReturnType<typeof ownSteps> | null>(null);
  const [pastes] = useState(pastedSizes);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [state, setState] = useState<ToolState>(NO_TOOLS);
  const tooLong = (next: string) => next.length > Math.max(MD_MAX, htmlToMarkdown(good.current).length);
  const told = useRef<{ what: Full; size: number } | null>(null);
  const tellFull = (what: Full, again = false) => {
    if (!again && told.current?.what === what) return;
    told.current = { what, size: last.current?.length ?? 0 };
    onFull?.(what);
  };
  const hasRoom = () => {
    if (!told.current) return;
    told.current = null;
    onFull?.(null);
  };
  const emit = (later = false, further = false, what: Full = 'look') => {
    const el = ref.current;
    if (!el || undoing.current || inserting.current) return;
    let next = htmlToMarkdown(el.innerHTML);
    if (composing.current) {
      if (next.length > MD_MAX) return;
    } else {
      if (tooLong(next)) {
        if (later) {
          setTimeout(() => emit(false, further, what));
          return;
        }
        undoing.current = true;
        try {
          takeBack(el, good.current, further);
        } finally {
          undoing.current = false;
        }
        next = htmlToMarkdown(el.innerHTML);
        tellFull(what);
        if (told.current) told.current.size = next.length;
      } else if (told.current && (told.current.what === 'look' ? next !== last.current : next.length < told.current.size)) hasRoom();
      good.current = el.innerHTML;
      if (next.length > MD_MAX) return;
    }
    if (next === last.current) return;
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
  const insert = (text: string, later = false) => {
    const nested = inserting.current;
    inserting.current = true;
    try {
      document.execCommand('insertText', false, text);
    } finally {
      inserting.current = nested;
      if (ref.current) keepSizes(ref.current, { pasted: true });
      emit(later, false, 'words');
    }
  };
  const finishStep = () => {
    const el = ref.current;
    const step = half.current;
    half.current = null;
    if (!el || !step) return;
    if (el.innerHTML === step.html) document.execCommand(step.back ? 'undo' : 'redo');
    if (!half.current) emit();
  };
  const stepComposed = (html: string, back: boolean) => {
    const now = seenHtml(html);
    const raw = halfWord(composed.current, seenHtml(good.current), now, back);
    if (raw) halves.current.push(now);
    return raw || (!back && halves.current.includes(now));
  };
  const putSizesOn = () => {
    const el = ref.current;
    if (el) sameSpot(el, () => pastes.putOn(el));
  };
  const ownStep = (el: HTMLElement, change: () => boolean) =>
    (steps.current ??= ownSteps(el, () => {
      putSizesOn();
      latest.current();
    })).press(change);
  const sizeTo = (el: HTMLElement, level: number) => {
    if (ownStep(el, () => resize(el, level, () => tellFull('look')))) emit();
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
    cut.current = null;
    inLine.current = null;
    entered.current = null;
    half.current = null;
    composed.current = [];
    halves.current = [];
    lost.current.clear();
    kept.current = null;
    steps.current?.forget();
    pastes.forget();
    hasRoom();
    el.innerHTML = html;
    if (cheap) drawCheaply(el, weightOf(html), room, true);
    if (deep) boxWords(el, wayOf(html));
    if (face === 'parts') wrapSigns(el);
    good.current = el.innerHTML;
  }, [md, kit, editable, room, face]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !editable) return;
    const cap = (e: InputEvent) => {
      if (joining.current) return;
      if (e.inputType === 'historyUndo' && pastes.takeOff(el)) setTimeout(putSizesOn);
      if (!e.inputType.startsWith('history')) forgetBare(el, taken.current);
      if ((e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') && !composing.current) keepLook(el);
      split.current = e.inputType === 'insertParagraph' ? splitAt(el) : null;
      entered.current = e.inputType === 'insertParagraph' && !composing.current ? spotInLine(el, true) : null;
      const range = e.getTargetRanges()[0];
      const bare = range && /^delete(Soft|Hard)LineBackward$/.test(e.inputType) ? lineBack(el, range) : null;
      const back = e.inputType === 'deleteContentBackward' || bare !== null;
      if ((back || e.inputType === 'deleteContentForward') && e.cancelable && !composing.current && whole(() => joinLines(el, splits.current, picks.current, lost.current, back)))
        return e.preventDefault();
      const over = e.cancelable && !composing.current ? (bare ?? range) : undefined;
      if (!composing.current && !inserting.current)
        kept.current = over && !e.inputType.startsWith('history') ? keptSpace(el, over, lost.current, e.inputType === 'insertParagraph' && lineAt(el, over.startContainer) === lineAt(el, over.endContainer)) : null;
      if (over && DELETES.test(e.inputType) && whole(() => joinPicked(el, splits.current, picks.current, lost.current, over, '') || joinSpaced(el, picks.current, over))) return e.preventDefault();
      if (over && DELETES.test(e.inputType)) noteBreak(el, taken.current, over);
      if (!e.inputType.startsWith('insert') || !e.cancelable) return;
      if (composing.current && e.inputType === 'insertFromComposition') return;
      const breaks = e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak';
      const data = breaks ? '\n' : (e.data ?? e.dataTransfer?.getData('text/plain') ?? '');
      const spot = e.getTargetRanges()[0] ?? spotIn(el);
      if (!data || !spot) return;
      if (over && breaks && whole(() => joinPicked(el, e.inputType === 'insertParagraph' ? [] : splits.current, picks.current, lost.current, over, ''))) {
        e.preventDefault();
        split.current = splitAt(el);
        const pick = picks.current.at(-1);
        document.execCommand(e.inputType);
        if (pick) {
          pick.split = pick.tip = seenHtml(el.innerHTML);
          picks.current.splice(picks.current.indexOf(pick) + 1);
        }
        return;
      }
      const cut = fitText(el, spot, data, lost.current);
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
        if (e.inputType !== 'insertText' || inserting.current || composing.current || !mayEnd(kit, spot, data)) return;
        e.preventDefault();
        endMark(el, data);
        return;
      }
      e.preventDefault();
      if (cut) {
        window.getSelection()?.setBaseAndExtent(spot.startContainer, spot.startOffset, spot.endContainer, spot.endOffset);
        insert(cut, true);
      }
      const typed = breaks || e.inputType === 'insertText';
      if (typed || leavesOut(data, cut)) tellFull('words', !typed);
    };
    el.addEventListener('beforeinput', cap);
    return () => el.removeEventListener('beforeinput', cap);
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
            keepInText();
            putSizesOn();
            if (!undoing.current) hasRoom();
          }
          if (SIZE_INPUTS.has(native.inputType)) keepSizes(e.currentTarget, { again: native.inputType === 'historyRedo' });
          if (native.inputType === 'insertText' && native.data === ' ' && kit === 'full') lineShortcut(e.currentTarget);
          else if (native.inputType === 'insertParagraph') dropHeads(headsIn(e.currentTarget).filter((el) => !el.textContent?.replace(/\u200b/g, '').trim()));
          if (native.inputType === 'insertLineBreak') caretPastBreak(e.currentTarget);
          const made = native.inputType === 'insertParagraph' ? split.current?.() : null;
          if (made) keepSplit(splits.current, made);
          const moved = kept.current !== null && moveSpace(e.currentTarget, kept.current, lost.current);
          if (native.inputType === 'historyUndo' || native.inputType === 'historyRedo') refindSpace(e.currentTarget, lost.current);
          if (!kept.current) followSpace(e.currentTarget, lost.current);
          kept.current = null;
          if (native.inputType === 'insertParagraph' && !moved) noteSpace(e.currentTarget, lost.current, made ? dropsSpace(made) : false);
          const back = native.inputType === 'historyUndo';
          if (!native.inputType.startsWith('history')) {
            halves.current = [];
            composed.current = composed.current.filter((w) => !w.undone);
          }
          if (!native.inputType.startsWith('history')) picks.current.splice(0, Infinity, ...picks.current.filter((p) => !p.undone));
          if (native.inputType === 'insertParagraph') {
            if (!splitAgain(e.currentTarget, picks.current, good.current)) noteInLine(e.currentTarget, picks.current, entered.current);
            entered.current = null;
          }
          const stepped = (back || native.inputType === 'historyRedo') && stepPick(e.currentTarget, picks.current, good.current, back);
          const raw = native.inputType.startsWith('history') && stepComposed(e.currentTarget.innerHTML, back);
          if (stepped === 'half' || raw) {
            half.current = { html: e.currentTarget.innerHTML, back };
            if (back || raw) good.current = half.current.html;
            requestAnimationFrame(finishStep);
            return;
          }
          if (back && !stepped) dropPick(e.currentTarget, splits.current, taken.current);
          if (back) caretIntoLine(e.currentTarget);
          if (native.inputType === 'historyRedo' && !stepped) caretPastRedo(e.currentTarget, good.current);
          if (native.inputType === 'insertText') followTip(picks.current, good.current, e.currentTarget);
          if (native.inputType === 'insertCompositionText' && composing.current) first.current ||= native.data ?? '';
          emit(true, native.inputType === 'historyUndo', native.inputType.startsWith('insert') ? 'words' : 'look');
        }}
        onCompositionStart={(e) => {
          const el = e.currentTarget;
          const at = spotIn(el);
          kept.current = at && !at.collapsed ? keptSpace(el, at, lost.current) : null;
          whole(() => (cut.current = cutBreak(el, picks.current, lost.current)) !== null);
          composing.current = true;
          first.current = '';
          start.current = seenHtml(el.innerHTML);
          held.current = heldPick(el, lost.current);
          inLine.current = cut.current ? null : spotInLine(el, looksNew(el));
        }}
        onCompositionEnd={(e) => {
          const el = e.currentTarget;
          const pick = held.current;
          held.current = null;
          let over = false;
          try {
            if (pick && whole(() => joinComposed(el, picks.current, pick, e.data, tooLong))) {
              inLine.current = null;
              over = fitGap(e.data, pick.gap) !== e.data;
            }
            if (tooLong(htmlToMarkdown(el.innerHTML))) {
              over = true;
              cutCommit(el, e.data, lost.current);
            }
          } finally {
            composing.current = false;
          }
          keepSizes(el);
          followTip(picks.current, good.current, el);
          const caret = spotIn(el);
          if (cut.current && caret) Object.assign(cut.current, { split: cut.current.tip, composed: true, at: spotOf(el, caret.startContainer, caret.startOffset) });
          cut.current = null;
          noteInLine(el, picks.current, inLine.current);
          inLine.current = null;
          const { current: letter } = first;
          if (letter && letter !== e.data && e.data)
            composed.current = [...composed.current.slice(1 - IN_LINE_MAX), { first: letter, words: e.data, was: start.current, done: seenHtml(el.innerHTML) }];
          emit(true, false, 'words');
          if (over) tellFull('words');
        }}
        onBlur={finishStep}
        onKeyUp={finishStep}
        onKeyDown={(e) => {
          finishStep();
          const mod = (e.metaKey || e.ctrlKey) && !e.altKey;
          const k = e.key.toLowerCase();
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
            let heads = new Set(headsIn(el));
            const pasted = text.replace(/\r\n?/g, '\n');
            const words = fitText(el, spot, pasted, lost.current);
            const picked = words && !spot.collapsed ? pickOver(el, spot, lost.current) : null;
            const apart = words.includes('\n');
            if (picked?.spaced && !apart) {
              whole(() => joinPicked(el, splits.current, picks.current, lost.current, spot, words));
              heads = new Set(headsIn(el));
            } else {
              kept.current = spot.collapsed ? null : keptSpace(el, spot, lost.current, apart);
              const spaced = apart && !words.endsWith('\n') && picked?.spaced && (picked.after.textContent ?? '').startsWith(' ');
              insert(spaced ? `${words} ` : words);
              const at = spaced ? spotIn(el) : null;
              const line = at && lineAt(el, at.startContainer);
              if (line) placeCaret(line, lineSpot(line, at) - 1);
            }
            if (leavesOut(pasted, words)) tellFull('words', true);
            if (text && KIT_KEYS[kit].includes(text) && markTyped(el)) emit();
            const added = headsIn(el).filter((head) => !heads.has(head));
            if (!added.length) return;
            dropHeads(added);
            emit();
          }
        }}
        className={cn(RICH, EMPTY_HINT, editable ? 'pointer-events-auto cursor-text select-text' : signFace(face), className)}
      />
      {editable && bar && (spot || link.linking) && (
        <FormatBar spot={spot ?? { x: 0, y: 0, min: 0, max: 0 }} state={state} link={link} onChange={() => emit()} kit={kit} />
      )}
    </>
  );
}
