const DEEP = ':scope [data-size] [data-size] [data-size] [data-size]';
const BOXES_MOST = 3;

export function deepSizes(html: string): boolean {
  const open: number[] = [];
  let deep = 0;
  for (const [tag] of html.matchAll(/<\/?span[^>]*>/g)) {
    if (tag[1] === '/') deep -= open.pop() ?? 0;
    else {
      const sized = tag.includes('data-size=') ? 1 : 0;
      open.push(sized);
      deep += sized;
      if (deep > BOXES_MOST) return true;
    }
  }
  return false;
}

const loose = (node: Node | null) => node && (node.nodeType === Node.TEXT_NODE || node.nodeName === 'WBR' || node.nodeName === 'BR');

export function boxWords(root: Element): void {
  for (const mark of root.querySelectorAll(DEEP))
    for (let node = mark.firstChild; node; node = node.nextSibling) {
      if (!loose(node)) continue;
      const box = root.ownerDocument.createElement('span');
      node.before(box);
      while (box.nextSibling && loose(box.nextSibling)) box.append(box.nextSibling);
      node = box;
    }
}
