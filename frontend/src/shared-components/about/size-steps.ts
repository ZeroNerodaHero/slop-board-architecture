type Spot = [Node, number] | null;
type Shot = { parts: [Node, ChildNode[] | string][]; from: Spot; to: Spot };

function shotOf(root: HTMLElement): Shot {
  const parts: Shot['parts'] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n: Node | null = root; n; n = walk.nextNode()) parts.push([n, n instanceof Text ? n.data : [...n.childNodes]]);
  const s = window.getSelection();
  const spot = (node: Node | null | undefined, offset = 0): Spot => (node && root.contains(node) ? [node, offset] : null);
  return { parts, from: spot(s?.anchorNode, s?.anchorOffset), to: spot(s?.focusNode, s?.focusOffset) };
}

const holds = (node: Node, kids: readonly ChildNode[]) => node.childNodes.length === kids.length && kids.every((kid, i) => node.childNodes[i] === kid);

function pick({ from, to }: Shot) {
  if (from && to) window.getSelection()?.setBaseAndExtent(...from, ...to);
}

function show(shot: Shot) {
  for (const [node, was] of shot.parts) {
    if (typeof was !== 'string') {
      if (!holds(node, was)) (node as HTMLElement).replaceChildren(...was);
    } else if ((node as Text).data !== was) (node as Text).data = was;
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

export function sizeSteps(root: HTMLElement, onStep: () => void) {
  let steps: { was: Shot; now: Shot }[] = [];
  let box: HTMLElement | null = null;
  let at = 0;

  const count = () => box?.textContent?.length ?? 0;
  const step = (e: Event) => {
    e.stopPropagation();
    const next = count();
    if (!(e instanceof InputEvent) || !e.inputType.startsWith('history') || next === at) return;
    const shot = next < at ? steps[next]?.was : steps[next - 1]?.now;
    at = next;
    if (!shot) return;
    root.focus({ preventScroll: true });
    show(shot);
    onStep();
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
      const was = shotOf(root);
      if (!change()) {
        show(was);
        return false;
      }
      const now = shotOf(root);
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
