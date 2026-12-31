type Turn = 'read' | 'write';

export type Steps<T = void> = Generator<Turn, T, undefined>;

const watched = new Map<Element, () => void>();
let watcher: ResizeObserver | null = null;
let waiting: Steps[] = [];
let late = new Map<() => Steps, number>();
let frame = 0;
let soon = false;

const AT_ONCE = 12;
const FRAME_MS = 8;

export function atOnce<T>(steps: Steps<T>): T {
  let at = steps.next();
  while (!at.done) at = steps.next();
  return at.value;
}

function runTogether(jobs: Steps[]): void {
  let going = jobs.map((steps) => ({ steps, wants: 'read' as Turn }));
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

function settleFirst(): void {
  const jobs = waiting;
  waiting = [];
  runTogether(jobs);
}

export function settleWords(): void {
  for (const ask of watched.values()) ask();
  waiting.push(...[...late.keys()].map((job) => job()));
  late = new Map();
  settleFirst();
}

function nextTurn(): (() => Steps)[] {
  const jobs: (() => Steps)[] = [];
  let weight = 0;
  for (const [job, own] of late) {
    if (jobs.length > 0 && weight + own > AT_ONCE) break;
    jobs.push(job);
    weight += own;
  }
  for (const job of jobs) late.delete(job);
  return jobs;
}

export function settleSome(now = () => performance.now()): void {
  const from = now();
  let spent = 0;
  let last = 0;
  while (late.size > 0 && spent + last <= FRAME_MS) {
    runTogether(nextTurn().map((job) => job()));
    last = now() - from - spent;
    spent += last;
  }
  if (late.size === 0 || frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    settleSome();
  });
}

export function settleSoon(job: () => Steps, weight = 1): void {
  late.set(job, weight);
}

export function settleInTurns(job: () => Steps, weight = 1): void {
  settleSoon(job, weight);
  if (soon) return;
  soon = true;
  queueMicrotask(() => {
    soon = false;
    if (!frame) settleSome();
  });
}

export function forgetSoon(job: () => Steps): void {
  late.delete(job);
}

export function settleLater(steps: Steps): void {
  waiting.push(steps);
  if (waiting.length === 1) queueMicrotask(settleFirst);
}

export function onResize(el: Element, run: () => void): () => void {
  watcher ??= new ResizeObserver((entries) => {
    for (const { target } of entries) watched.get(target)?.();
    if (!frame) settleSome();
  });
  watched.set(el, run);
  watcher.observe(el);
  return () => {
    watched.delete(el);
    watcher?.unobserve(el);
  };
}
