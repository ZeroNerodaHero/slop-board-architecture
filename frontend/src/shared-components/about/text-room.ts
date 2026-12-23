export const GAP = 'gap';
const LINES = 'p,div,li,h2,h3,blockquote';
const ARMED: readonly [string, string, string][] = [
  ['bold', 'b', 'b,strong'],
  ['italic', 'i', 'i,em'],
  ['strikeThrough', 's', 's,strike,del']
];

type Spot = Pick<Range, 'startContainer' | 'startOffset' | 'endContainer' | 'endOffset'>;

function twinOf(root: Node, copy: Node, node: Node): Node {
  if (node === root || !node.parentNode) return copy;
  return twinOf(root, copy, node.parentNode).childNodes[[...node.parentNode.childNodes].indexOf(node as ChildNode)] ?? copy;
}

function closest(node: Node, what: string, root: HTMLElement): HTMLElement | null {
  const el = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(what) ?? null;
  return el && el !== root && root.contains(el) ? el : null;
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

export function gapAt(root: HTMLElement, spot: Spot): { copy: HTMLElement; line: HTMLElement } {
  const copy = root.cloneNode(true) as HTMLElement;
  const at = document.createRange();
  at.setStart(twinOf(root, copy, spot.startContainer), spot.startOffset);
  at.setEnd(twinOf(root, copy, spot.endContainer), spot.endOffset);
  if (!at.collapsed) toText(at);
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
  at.insertNode(put);
  let chain: Node = document.createComment(GAP);
  for (let el = gap.parentElement; el && el !== copy; el = el.parentElement) {
    chain = inside(el.cloneNode(false), chain);
    if (el === from) break;
  }
  const line = document.createElement('div');
  line.append(from ? chain : inside(document.createElement('p'), chain));
  return { copy, line };
}

export function spotIn(root: HTMLElement): Range | null {
  const s = window.getSelection();
  const r = s && s.rangeCount > 0 ? s.getRangeAt(0) : null;
  return r && root.contains(r.commonAncestorContainer) ? r : null;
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

export function keptSpot(root: HTMLElement): () => void {
  const at = spotIn(root);
  if (!at) return () => undefined;
  const picked = at.toString().length;
  const after = document.createRange();
  after.selectNodeContents(root);
  after.setStart(at.endContainer, at.endOffset);
  const behind = after.toString().length;
  return () => {
    const end = (root.textContent ?? '').length - behind;
    window.getSelection()?.setBaseAndExtent(...placeAt(root, end - picked), ...placeAt(root, end));
  };
}
