import { above } from './lines-covered.ts';
import { STACK_BASE } from './window-stack.ts';

const UNDER = String(STACK_BASE - 1);

const drawn = new Set<Element>();
const labels = new Set<() => void>();

const changed = () => {
  for (const paint of labels) paint();
};

export function drawDrawer(drawer: Element): () => void {
  drawn.add(drawer);
  changed();
  return () => {
    drawn.delete(drawer);
    changed();
  };
}

export function keepUnderDrawers(label: HTMLElement, owner: Element): () => void {
  const paint = () => {
    label.style.zIndex = [...drawn].some((drawer) => above(drawer, owner)) ? UNDER : '';
  };
  labels.add(paint);
  paint();
  return () => {
    labels.delete(paint);
  };
}
