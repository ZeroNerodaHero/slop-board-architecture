type Turn = 'read' | 'write';

export type Steps<T = void> = Generator<Turn, T, undefined>;

const watched = new Map<Element, () => void>();
let watcher: ResizeObserver | null = null;
let waiting: Steps[] = [];

export function atOnce<T>(steps: Steps<T>): T {
  let at = steps.next();
  while (!at.done) at = steps.next();
  return at.value;
}

export function settleWords(): void {
  let going = waiting.map((steps) => ({ steps, wants: 'read' as Turn }));
  waiting = [];
  try {
    for (let turn: Turn = 'read'; going.length > 0; turn = turn === 'read' ? 'write' : 'read') {
      going = going.filter((one) => {
        if (one.wants !== turn) return true;
        const at = one.steps.next();
        if (!at.done) one.wants = at.value;
        return !at.done;
      });
    }
  } finally {
    for (const { steps } of going) steps.return();
  }
}

export function settleLater(steps: Steps): void {
  waiting.push(steps);
  if (waiting.length === 1) queueMicrotask(settleWords);
}

export function onResize(el: Element, run: () => void): () => void {
  watcher ??= new ResizeObserver((entries) => {
    for (const { target } of entries) watched.get(target)?.();
    settleWords();
  });
  watched.set(el, run);
  watcher.observe(el);
  return () => {
    watched.delete(el);
    watcher?.unobserve(el);
  };
}
