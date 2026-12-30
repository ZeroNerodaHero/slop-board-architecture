import { boxed, dropEmpty, lineAt, lineSpot, linesOf, type Lost, nodeAt, pickOver, plainRows } from './text-room.ts';

type Row = { line: HTMLElement; part: HTMLElement };

type End = { line: HTMLElement; node: Node; offset: number };

const KINDS = 'li,blockquote';
const TWINS: Record<string, string> = { B: 'STRONG', I: 'EM', STRIKE: 'S', DEL: 'S' };
const NAMES = ['href', 'data-size', 'data-head', 'style'];

const wordless = (part: Node) => !(part.textContent ?? '').replace(/\u200b/g, '');

const isEmpty = (part: HTMLElement) => wordless(part) && !part.querySelector('br');

const onlyBreak = (part: HTMLElement) => wordless(part) && part.querySelectorAll('br').length === 1;

const sizeOf = (part: HTMLElement) => (part.textContent ?? '').length + part.querySelectorAll('br').length;

const tagOf = (el: Element) => TWINS[el.tagName] ?? el.tagName;

const sameMark = (a: Element, b: Element) => tagOf(a) === tagOf(b) && a.nodeName !== 'BR' && NAMES.every((name) => a.getAttribute(name) === b.getAttribute(name));

function endAt(root: HTMLElement, node: Node, offset: number, last: boolean): End | null {
  const line = lineAt(root, node);
  if (line) return { line, node, offset };
  const lines = linesOf(root);
  const at = document.createRange();
  at.setStart(node, offset);
  at.collapse(true);
  const below = lines.find((one) => at.comparePoint(one, 0) > 0);
  const above = lines.findLast((one) => at.comparePoint(one, 0) < 0);
  const near = last ? (above ?? below) : (below ?? above);
  return near ? { line: near, node: near, offset: near === below ? 0 : near.childNodes.length } : null;
}

function partOf(line: HTMLElement, from: End | null, to: End | null): HTMLElement {
  const part = document.createRange();
  part.selectNodeContents(line);
  if (to) part.setEnd(to.node, to.offset);
  if (from) part.setStart(from.node, from.offset);
  let inner: Node = part.cloneContents();
  const box = part.commonAncestorContainer;
  for (let el = box instanceof Element ? box : box.parentElement; el && el !== line; el = el.parentElement) {
    const mark = el.cloneNode(false);
    mark.appendChild(inner);
    inner = mark;
  }
  return dropEmpty(boxed(inner));
}

function lastOf(part: Node): Node {
  let node = part;
  while (node.lastChild) node = node.lastChild;
  return node;
}

function firstText(part: HTMLElement): Text | null {
  const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!wordless(walk.currentNode)) return walk.currentNode as Text;
  return null;
}

function join(before: HTMLElement, after: HTMLElement): HTMLElement {
  const [a, b] = [before.lastChild, after.firstChild];
  if (a instanceof HTMLElement && b instanceof HTMLElement && sameMark(a, b)) {
    join(a, b);
    b.remove();
  }
  before.append(...after.childNodes);
  return before;
}

function close(before: HTMLElement, after: HTMLElement, spaced: boolean): HTMLElement {
  const first = firstText(after);
  const open = /(?:^|[ \n])\u200b*$/.test(plainRows(before));
  if (first && open) first.data = first.data.replace(/^(\u200b*)[ \u00a0]+/, '$1');
  else if (first && spaced && !/^\u200b*[ \u00a0]/.test(first.data)) first.data = ` ${first.data}`;
  return join(before, dropEmpty(after));
}

function rowsOf(part: HTMLElement, last: boolean): HTMLElement[] {
  const br = part.querySelector('br');
  if (!br || (!last && lastOf(part) === br)) return [part];
  const [above, below] = [document.createRange(), document.createRange()];
  above.selectNodeContents(part);
  above.setEndBefore(br);
  below.selectNodeContents(part);
  below.setStartAfter(br);
  return [dropEmpty(boxed(above.cloneContents())), ...rowsOf(dropEmpty(boxed(below.cloneContents())), last)];
}

const rowsFor = (line: HTMLElement, part: HTMLElement, last: boolean): Row[] => (line.matches('li') ? rowsOf(part, last) : [part]).map((one) => ({ line, part: one }));

function fillRows(rows: Row[], open: boolean): HTMLElement[] {
  const filled = new Map<HTMLElement, HTMLElement>();
  return rows.map(({ line, part }, i) => {
    const above = filled.get(line);
    const next = above ? (line.cloneNode(false) as HTMLElement) : line;
    above?.after(next);
    filled.set(line, next);
    if (isEmpty(part) || (open && i === rows.length - 1 && lastOf(part).nodeName === 'BR')) part.append(document.createElement('br'));
    next.replaceChildren(...part.childNodes);
    return next;
  });
}

function dropLine(root: HTMLElement, line: HTMLElement) {
  let gone: Element = line;
  while (gone.parentElement && gone.parentElement !== root && gone.parentElement.children.length === 1) gone = gone.parentElement;
  gone.remove();
}

export function ownMove(root: HTMLElement, pick: Range): boolean {
  const line = lineAt(root, pick.startContainer);
  if (!line || line !== lineAt(root, pick.endContainer) || pick.cloneContents().querySelector('br')) return true;
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const looks = new Set<Node | null>();
  while (walk.nextNode()) {
    const text = walk.currentNode as Text;
    const part = text.data.slice(text === pick.startContainer ? pick.startOffset : 0, text === pick.endContainer ? pick.endOffset : text.length);
    if (pick.intersectsNode(text) && part.replace(/\u200b/g, '')) looks.add(text.parentNode);
  }
  return looks.size > 1;
}

export function moveWords(root: HTMLElement, pick: Range, spot: Range, lost: Lost, copy: boolean): boolean {
  const from = endAt(root, pick.startContainer, pick.startOffset, false);
  const to = endAt(root, pick.endContainer, pick.endOffset, true);
  const at = endAt(root, spot.startContainer, spot.startOffset, true);
  if (!from || !to || !at || pick.collapsed) return false;
  const place = pick.comparePoint(at.node, at.offset);
  if (place === 0 && !copy) return false;
  const lines = linesOf(root);
  const picked = lines.slice(lines.indexOf(from.line), lines.indexOf(to.line) + 1);
  const lined = picked.map((line) => partOf(line, line === from.line ? from : null, line === to.line ? to : null));
  const end = lined.at(-1);
  if (!end) return false;
  const start = partOf(from.line, null, from);
  const rest = partOf(to.line, to, null);
  if (isEmpty(rest) && lastOf(end).nodeName === 'BR') lastOf(end).parentNode?.removeChild(lastOf(end));
  if (onlyBreak(rest)) rest.replaceChildren();
  const untouched = isEmpty(end);
  const spaced = !copy && pickOver(root, pick, lost)?.spaced === true;
  const behind = !copy && at.line === to.line && place > 0;
  const ahead = !copy && at.line === from.line && place < 0;
  const between = behind ? partOf(at.line, to, at) : ahead ? partOf(at.line, at, from) : null;
  if (between && isEmpty(between)) return false;
  const before = behind && between ? close(start, between, spaced) : partOf(at.line, null, at);
  const after = ahead && between ? close(between, rest, spaced) : partOf(at.line, at, null);
  if (onlyBreak(after)) after.replaceChildren();
  const inPlace = behind || ahead;
  if (!inPlace && !copy) {
    const lifts = untouched || (to.line.matches(KINDS) && !from.line.matches(KINDS));
    const kept = isEmpty(start) && lifts ? to.line : from.line;
    const open = isEmpty(rest);
    const left = close(start, rest, spaced);
    const gone = isEmpty(left);
    if (!gone) fillRows(rowsFor(kept, left, open), open);
    for (const line of picked) if (gone || line !== kept) dropLine(root, line);
  }
  const rows = lined.flatMap((part, i) => rowsFor((inPlace && picked[i]) || at.line, part, part === end));
  const [first, last] = [rows[0], rows.at(-1)];
  if (!first || !last) return false;
  const open = isEmpty(after);
  const above = rowsFor(first.line, before, true);
  const below = rowsFor(last.line, after, false);
  const [top, under] = [above.pop(), below.shift()];
  if (!top || !under) return false;
  const head = sizeOf(top.part);
  const tail = sizeOf(last.part) + (first === last ? head : 0);
  first.part = join(top.part, first.part);
  last.part = join(last.part, under.part);
  const put = fillRows([...above, ...rows, ...below], open);
  const [one, other] = [put[above.length], put[above.length + rows.length - 1]];
  if (one && other) window.getSelection()?.setBaseAndExtent(...nodeAt(one, head), ...nodeAt(other, Math.min(tail, lineSpot(other))));
  return true;
}
