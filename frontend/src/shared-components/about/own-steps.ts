type Spot = [Node, number] | null;
type Part = [Node, ChildNode[] | string];
type Shot = { parts: Part[]; from: Spot; to: Spot };

const holds = (node: Node, kids: readonly ChildNode[]) => node.childNodes.length === kids.length && kids.every((kid, i) => node.childNodes[i] === kid);

const isStill = ([node, was]: Part) => (typeof was === 'string' ? (node as Text).data === was : holds(node, was));

function partsOf(root: HTMLElement, last: Part[]): Part[] {
  const known = new Map(last.map((part) => [part[0], part]));
  const parts: Part[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n: Node | null = root; n; n = walk.nextNode()) {
    const part = known.get(n);
    parts.push(part && isStill(part) ? part : [n, n instanceof Text ? n.data : [...n.childNodes]]);
  }
  return parts.length === last.length && parts.every((part, i) => part === last[i]) ? last : parts;
}

function shotOf(root: HTMLElement, last: Part[] = []): Shot {
  const parts = partsOf(root, last);
  const s = window.getSelection();
  const spot = (node: Node | null | undefined, offset = 0): Spot => (node && root.contains(node) ? [node, offset] : null);
  return { parts, from: spot(s?.anchorNode, s?.anchorOffset), to: spot(s?.focusNode, s?.focusOffset) };
}

function pick({ from, to }: Shot) {
  if (from && to) window.getSelection()?.setBaseAndExtent(...from, ...to);
}

function show(shot: Shot) {
  for (const part of shot.parts) {
    const [node, was] = part;
    if (isStill(part)) continue;
    if (typeof was === 'string') (node as Text).data = was;
    else (node as HTMLElement).replaceChildren(...was);
  }
  pick(shot);
}

function hiddenBox(): HTMLElement {
  const box = document.createElement('div');
  box.contentEditable = 'true';
  box.tabIndex = -1;
  box.spellcheck = false;
  box.setAttribute('aria-hidden', 'true');
  box.className = 'pointer-events-none fixed left-0 top-0 size-px overflow-hidden opacity-0 outline-none';
  return box;
}

export function ownSteps(root: HTMLElement, onStep: (back: boolean) => void) {
  let steps: { was: Shot; now: Shot }[] = [];
  let box: HTMLElement | null = null;
  let at = 0;

  const count = () => box?.textContent?.length ?? 0;
  const step = (e: Event) => {
    e.stopPropagation();
    const next = count();
    if (!(e instanceof InputEvent) || !e.inputType.startsWith('history') || next === at) return;
    const back = next < at;
    const shot = back ? steps[next]?.was : steps[next - 1]?.now;
    at = next;
    if (!shot) return;
    root.focus({ preventScroll: true });
    show(shot);
    onStep(back);
  };
  const note = (now: Shot) => {
    const active = document.activeElement;
    if (!box) {
      box = hiddenBox();
      box.addEventListener('input', step);
      box.addEventListener('beforeinput', (e) => e.stopPropagation());
      root.parentElement?.append(box);
    }
    box.focus({ preventScroll: true });
    window.getSelection()?.selectAllChildren(box);
    window.getSelection()?.collapseToEnd();
    document.execCommand('insertText', false, 'x');
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    pick(now);
  };

  return {
    press(change: () => boolean): boolean {
      const was = shotOf(root, steps[at - 1]?.now.parts);
      if (!change()) {
        show(was);
        return false;
      }
      const now = shotOf(root, was.parts);
      steps = [...steps.slice(0, at), { was, now }];
      note(now);
      at = count();
      return true;
    },
    forget() {
      box?.remove();
      box = null;
      steps = [];
      at = 0;
    }
  };
}
