import { spotIn } from './text-room.ts';

const MANY = 200;
const EDGE = 4;
const NEAR = 60;

type Run = { box: HTMLElement; kids: ChildNode[]; letters: string };

const runs = new WeakMap<HTMLElement, Run[]>();
const runsIn = (root: HTMLElement) => runs.get(root) ?? [];

const lettersIn = (root: HTMLElement) => (root.textContent ?? '').replace(/[\s\u200b]+/g, '');

const nodeAt = (node: Node, offset: number): Node => (node instanceof Element ? (node.childNodes[Math.max(0, offset)] ?? node.lastChild ?? node) : node);

function chainTo(common: Node, node: Node, offset: number): Node[] {
  const chain: Node[] = [];
  let at: Node | null = nodeAt(node, offset);
  while (at && at !== common) {
    chain.push(at);
    at = at.parentNode;
  }
  return at ? chain : [];
}

function between(from: Node | null, to: Node | null): ChildNode[] {
  const kids = [...((from ?? to)?.parentNode?.childNodes ?? [])];
  const start = from ? kids.indexOf(from as ChildNode) + 1 : 0;
  const end = to ? kids.indexOf(to as ChildNode) : kids.length;
  return kids.slice(start + EDGE, Math.max(start, end - EDGE));
}

function kidsIn({ commonAncestorContainer: common, startContainer, startOffset, endContainer, endOffset }: Range): ChildNode[][] {
  const head = chainTo(common, startContainer, startOffset);
  const tail = chainTo(common, endContainer, endOffset);
  const [first, last] = [head.pop(), tail.pop()];
  if (!first || !last) return [];
  return [...head.map((node) => between(node, null)), between(first, last), ...tail.map((node) => between(null, node))].filter((kids) => kids.length > 1);
}

function viewOf(root: HTMLElement): HTMLElement | null {
  let at: HTMLElement | null = root;
  while (at && (at.scrollHeight <= at.clientHeight || getComputedStyle(at).overflowY === 'visible')) at = at.parentElement;
  return at;
}

function restsTheSame(root: HTMLElement, start: Node, end: Node): boolean {
  const view = viewOf(root);
  if (!view) return true;
  const frame = view.getBoundingClientRect();
  const scale = frame.height / view.offsetHeight || 1;
  const topOf = (node: Node) => {
    const at = document.createRange();
    at.selectNode(node);
    return (at.getBoundingClientRect().top - frame.top) / scale;
  };
  return topOf(start) > -1 || view.scrollHeight - view.scrollTop - topOf(end) > view.clientHeight + NEAR;
}

type End = { node: Node; offset: number; next: ChildNode | null };

function endsOf(boxes: HTMLElement[]): End[] | null {
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = window.getSelection() ?? {};
  if (!anchorNode || !focusNode) return null;
  const endAt = (node: Node, offset: number): End => {
    const next = node.childNodes[offset] ?? null;
    return { node, offset, next: boxes.some((box) => box === next) ? (next?.firstChild ?? null) : next };
  };
  return [endAt(anchorNode, anchorOffset), endAt(focusNode, focusOffset)];
}

function pickEnds(ends: End[]) {
  const [from, to] = ends.map(({ node, offset, next }): [Node, number] => {
    if (node instanceof Text) return [node, offset];
    const at = next ? [...node.childNodes].indexOf(next) : -1;
    return [node, at < 0 ? node.childNodes.length : at];
  });
  if (from && to) window.getSelection()?.setBaseAndExtent(...from, ...to);
}

function boxIn({ box, kids }: Run) {
  kids[0]?.before(box);
  box.append(...kids);
}

const boxesIn = (root: HTMLElement) => runsIn(root).flatMap(({ box }) => (root.contains(box) ? [box] : []));

function openBoxes(boxes: HTMLElement[]) {
  for (const box of boxes) box.replaceWith(...box.childNodes);
}

export function boxPicked(root: HTMLElement) {
  const at = spotIn(root);
  if (!at || at.collapsed) return;
  const found = kidsIn(at);
  if (found.reduce((count, kids) => count + kids.length, 0) < MANY) return;
  if (!restsTheSame(root, nodeAt(at.startContainer, at.startOffset), nodeAt(at.endContainer, at.endOffset - 1))) return;
  const letters = lettersIn(root);
  const fresh = found.map((kids) => ({ box: document.createElement('span'), kids, letters }));
  const ends = endsOf([]);
  const moves = ends?.some(({ node }) => found.some(([kid]) => kid?.parentNode === node));
  for (const run of fresh) {
    run.box.style.display = 'contents';
    boxIn(run);
  }
  if (ends && moves) pickEnds(ends);
  runs.set(root, [...runsIn(root), ...fresh]);
  setTimeout(() => unboxPicked(root));
}

export function unboxPicked(root: HTMLElement) {
  const boxes = boxesIn(root);
  if (!boxes.length) return;
  const ends = endsOf(boxes);
  const moves = ends?.some(({ node }) => boxes.some((box) => box.parentNode === node || box.contains(node)));
  openBoxes(boxes);
  if (ends && moves) pickEnds(ends);
}

const stands = (root: HTMLElement, kids: ChildNode[]) => root.contains(kids[0] ?? null) && kids.every((kid, i) => i === 0 || kids[i - 1]?.nextSibling === kid);

export function boxAgain(root: HTMLElement) {
  const undone = runsIn(root).filter(({ box }) => !box.firstChild);
  const letters = undone.length ? lettersIn(root) : '';
  const back = undone.filter((run) => run.letters === letters && stands(root, run.kids));
  if (!back.length) return;
  back.forEach(boxIn);
  setTimeout(() => unboxPicked(root));
}

function stepQuietly(command: 'undo' | 'redo'): boolean {
  const quiet = (e: Event) => e.stopPropagation();
  window.addEventListener('input', quiet, { capture: true });
  try {
    return document.execCommand(command);
  } finally {
    window.removeEventListener('input', quiet, { capture: true });
  }
}

export function redone(root: HTMLElement) {
  const wrong = boxesIn(root);
  if (!wrong.length) return;
  const views: [Element, number, number][] = [];
  for (let el: Element | null = root; el; el = el.parentElement) views.push([el, el.scrollLeft, el.scrollTop]);
  if (!stepQuietly('undo')) return unboxPicked(root);
  openBoxes(wrong);
  stepQuietly('redo');
  for (const [el, left, top] of views) if (el.scrollLeft !== left || el.scrollTop !== top) el.scrollTo({ left, top, behavior: 'instant' });
}

export function redoStep(root: HTMLElement) {
  boxAgain(root);
  if (boxesIn(root).length && stepQuietly('redo')) {
    const wrong = boxesIn(root);
    stepQuietly('undo');
    openBoxes(wrong);
  }
  document.execCommand('redo');
  unboxPicked(root);
}

export function forgetUndone(root: HTMLElement) {
  if (runs.has(root)) runs.set(root, runsIn(root).filter(({ box }) => box.firstChild));
}

export const forgetPicked = (root: HTMLElement) => runs.delete(root);
