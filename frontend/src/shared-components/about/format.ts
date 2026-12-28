import { httpUrl, sameSize, sizeLevel, STYLE_SIZES, textSize, type TextSize } from '@/infra/about-blocks';

export type Tool = 'bold' | 'italic' | 'strike' | 'list' | 'link';
export type ToolState = Record<Tool, boolean>;
export type Kit = 'full' | 'marks';

export const NO_TOOLS: ToolState = { bold: false, italic: false, strike: false, list: false, link: false };

export const IS_MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.userAgent);

export function shortcut(key: string, shift = false): string {
  if (IS_MAC) return shift ? `⇧⌘${key}` : `⌘${key}`;
  return shift ? `ctrl+shift+${key}` : `ctrl+${key}`;
}

export function saveRange(): Range | null {
  const s = window.getSelection();
  return s && s.rangeCount > 0 ? s.getRangeAt(0).cloneRange() : null;
}

function hostOf(node: Node | null): HTMLElement | null {
  const el = node instanceof Element ? node : (node?.parentElement ?? null);
  return el?.closest<HTMLElement>('[data-rich]') ?? null;
}

export function restoreRange(r: Range | null) {
  if (!r) return;
  hostOf(r.startContainer)?.focus({ preventScroll: true });
  const s = window.getSelection();
  s?.removeAllRanges();
  s?.addRange(r);
}

function anchorAt(): HTMLAnchorElement | null {
  const n = window.getSelection()?.anchorNode ?? null;
  const el = n instanceof Element ? n : (n?.parentElement ?? null);
  return el?.closest('a') ?? null;
}

export function toolState(): ToolState {
  return {
    bold: document.queryCommandState('bold'),
    italic: document.queryCommandState('italic'),
    strike: document.queryCommandState('strikeThrough'),
    list: document.queryCommandState('insertUnorderedList'),
    link: anchorAt() !== null
  };
}

const COMMAND: Record<Exclude<Tool, 'link'>, string> = { bold: 'bold', italic: 'italic', strike: 'strikeThrough', list: 'insertUnorderedList' };

export function runTool(tool: Exclude<Tool, 'link'>) {
  document.execCommand(COMMAND[tool]);
}

export const SIZED = 'span[data-size]';
const DRAWN_SIZE = `${SIZED},[style*="font-size"]`;
const INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'A', 'SPAN', 'FONT']);

function sizeSpan(node: Node, root: HTMLElement): HTMLElement | null {
  const el = node instanceof Element ? node : node.parentElement;
  const span = el?.closest<HTMLElement>(SIZED) ?? null;
  return span && span !== root && root.contains(span) ? span : null;
}

function sizeBox(node: Node, root: HTMLElement): HTMLElement | null {
  const el = node instanceof Element ? node : node.parentElement;
  const box = el?.closest<HTMLElement>(DRAWN_SIZE) ?? null;
  return box && box !== root && root.contains(box) ? box : null;
}

const boxSize = (box: HTMLElement | null): TextSize | null => (box ? (textSize(box.dataset.size) ?? STYLE_SIZES[box.style.fontSize] ?? null) : null);

const sizeOf = (node: Node, root: HTMLElement) => boxSize(sizeBox(node, root));

function texts(root: Node): Text[] {
  const out: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if ((n as Text).length > 0) out.push(n as Text);
  return out;
}

function touched(root: HTMLElement, r: Range): Text[] {
  return texts(root).filter((t) => r.intersectsNode(t) && !(t === r.endContainer && r.endOffset === 0) && !(t === r.startContainer && r.startOffset >= t.length));
}

function selected(root: HTMLElement): Range | null {
  const s = window.getSelection();
  if (!s || s.rangeCount === 0) return null;
  const r = s.getRangeAt(0);
  return root.contains(r.commonAncestorContainer) ? r : null;
}

export function selectionSize(root: HTMLElement): TextSize | null {
  const at = selected(root);
  if (!at) return null;
  const r = at.cloneRange();
  if (r.collapsed) r.selectNodeContents(root);
  return sameSize(
    touched(root, r)
      .filter((t) => /[^\s​]/.test(t.data))
      .map((t) => sizeOf(t, root))
  );
}

function splitEdges(r: Range) {
  let start = r.startContainer;
  let from = r.startOffset;
  let end = r.endContainer;
  let to = r.endOffset;
  if (end instanceof Text && to > 0 && to < end.length) end.splitText(to);
  if (start instanceof Text && from > 0 && from < start.length) {
    const tail = start.splitText(from);
    if (end === start) {
      end = tail;
      to -= from;
    }
    start = tail;
    from = 0;
  }
  r.setStart(start, from);
  r.setEnd(end, to);
}

function unwrap(el: Element) {
  el.replaceWith(...el.childNodes);
}

function dropSize(box: HTMLElement) {
  const twin = box.cloneNode() as HTMLElement;
  twin.style.removeProperty('font-size');
  if (!twin.getAttribute('style')) twin.removeAttribute('style');
  if (box.matches(SIZED) || (box.matches('span') && !twin.hasAttributes())) return unwrap(box);
  twin.append(...box.childNodes);
  box.replaceWith(twin);
}

function covered(el: Element, picked: ReadonlySet<Text>): boolean {
  return !el.querySelector('br,p,div,li,ul,ol,h2,h3,blockquote') && texts(el).every((t) => picked.has(t));
}

function wrapRuns(root: HTMLElement, list: readonly Text[], size: TextSize) {
  const picked = new Set(list);
  const tops: Node[] = [];
  for (const t of list) {
    let top: Node = t;
    for (let p = t.parentElement; p && p !== root && INLINE.has(p.tagName) && !p.matches(SIZED) && covered(p, picked); p = p.parentElement) top = p;
    if (!tops.includes(top)) tops.push(top);
  }
  const runs: Node[][] = [];
  for (const top of tops) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (run && last && last.nextSibling === top) run.push(top);
    else runs.push([top]);
  }
  for (const run of runs) {
    const span = document.createElement('span');
    span.dataset.size = size;
    run[0]?.parentNode?.insertBefore(span, run[0]);
    span.append(...run);
  }
}

function tidy(root: HTMLElement) {
  for (const span of root.querySelectorAll<HTMLElement>(SIZED)) {
    if (!span.isConnected) continue;
    const outer = span.parentElement ? sizeSpan(span.parentElement, root) : null;
    if (!span.textContent || !textSize(span.dataset.size) || (outer && outer.dataset.size === span.dataset.size)) {
      unwrap(span);
      continue;
    }
    for (let next = span.nextSibling; next; next = span.nextSibling) {
      if (next instanceof Text && next.length === 0) next.remove();
      else if (next instanceof HTMLElement && next.matches(SIZED) && next.dataset.size === span.dataset.size) {
        span.append(...next.childNodes);
        next.remove();
      } else break;
    }
  }
}

export const SIZE_EVENT = 'about-size';

export function sizedCount(root: HTMLElement): number {
  return root.querySelectorAll(SIZED).length;
}

function edgeText(from: Node | undefined, end: boolean): Text | null {
  let node: Node | null = from ?? null;
  while (node?.firstChild) node = end ? node.lastChild : node.firstChild;
  return node instanceof Text && node.length > 0 ? node : null;
}

function heldCaret(at: Range, size: TextSize | null): () => [Node, number] {
  const { startContainer: box, startOffset: offset } = at;
  if (box instanceof Text && box.length > 0) return () => [box, offset];
  const before = box instanceof Text ? null : edgeText(box.childNodes[offset - 1], true);
  if (before) return () => [before, before.length];
  const after = box instanceof Text ? null : edgeText(box.childNodes[offset], false);
  if (after) return () => [after, 0];
  const pin = document.createComment('');
  at.cloneRange().insertNode(pin);
  return () => {
    const host = pin.parentElement;
    if (!host) return [box, 0];
    const rest = pin.nextSibling;
    if (size && !host.textContent && rest?.nodeName === 'BR') {
      const span = document.createElement('span');
      span.dataset.size = size;
      pin.replaceWith(span);
      span.append(rest);
      return [span, 0];
    }
    const spot = [...host.childNodes].indexOf(pin);
    pin.remove();
    return [host, spot];
  };
}

export function applySize(root: HTMLElement, size: TextSize | null): boolean {
  const at = selected(root);
  if (!at) return false;
  const r = at.cloneRange();
  if (at.collapsed) r.selectNodeContents(root);
  else splitEdges(r);
  const picked = texts(root).filter((t) => r.comparePoint(t, 0) >= 0 && r.comparePoint(t, t.length) <= 0);
  const first = picked[0];
  const last = picked[picked.length - 1];
  if (!first || !last) return false;
  const caret = at.collapsed ? heldCaret(at, size) : null;
  const chosen = new Set(picked);
  const boxes = new Set<HTMLElement>();
  for (const t of picked) for (let el = t.parentElement; el && el !== root; el = el.parentElement) if (el.matches(DRAWN_SIZE)) boxes.add(el);
  const kept = new Map<TextSize, Text[]>();
  for (const box of boxes) {
    for (const t of texts(box)) {
      const own = sizeBox(t, root);
      const was = own && boxes.has(own) ? boxSize(own) : null;
      if (chosen.has(t) || !was) continue;
      const group = kept.get(was) ?? [];
      if (!group.includes(t)) group.push(t);
      kept.set(was, group);
    }
  }
  for (const box of boxes) dropSize(box);
  for (const [was, group] of kept) wrapRuns(root, group, was);
  if (size) wrapRuns(root, picked, size);
  tidy(root);
  const s = window.getSelection();
  if (caret) s?.collapse(...caret());
  else s?.setBaseAndExtent(first, 0, last, last.length);
  return true;
}

export function steppedSize(root: HTMLElement, by: number): number {
  return sizeLevel(selectionSize(root)) + by;
}

export function linkOf(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  return httpUrl(v) ?? (/^[\w-]+(\.[\w-]+)+/.test(v) ? httpUrl(`https://${v}`) : null);
}

export function currentLink(): string {
  return anchorAt()?.getAttribute('href') ?? '';
}

export function applyLink(r: Range | null, url: string) {
  restoreRange(r);
  document.execCommand('createLink', false, url);
}

export function dropLink(r: Range | null) {
  restoreRange(r);
  const a = anchorAt();
  if (a && window.getSelection()?.isCollapsed) {
    const whole = document.createRange();
    whole.selectNodeContents(a);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(whole);
  }
  document.execCommand('unlink');
}
