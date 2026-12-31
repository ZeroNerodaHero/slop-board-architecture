import { earlierPages, pressedIn } from './save-page.ts';

export interface Pressed {
  n: number;
  seen?: number;
  after?: [page: string, n: number][];
}

export interface Turn<P> {
  cut: AbortSignal;
  broke?: () => void;
  pressed: Pressed;
  late: boolean;
  leaving?: { before: P[]; pressed: Pressed[]; cut: () => void };
}

type Go<P> = (waited: boolean, turn: Turn<P>) => Promise<void>;

interface How<P> {
  by?: unknown;
  holds?: () => P;
  seen?: () => number | undefined;
}

interface Press extends How<unknown> {
  go: Go<unknown>;
  cut: AbortController;
  pressed: Pressed;
  sent?: boolean;
}

interface Line {
  out: Press | null;
  waiting: Press[];
  untold: Press[];
  each: boolean;
}

const lines = new Map<string, Line>();
let counted = 0;

export function pressedNow(seen?: number): Pressed {
  counted += 1;
  pressedIn(counted);
  return { n: counted, seen, after: earlierPages() };
}

const goes = (line: Line, press: Press, waited: boolean): Promise<void> => press.go(waited, { cut: press.cut.signal, broke: () => sentOnceMore(line, press), pressed: press.pressed, late: waited });

async function runLine(key: string, line: Line, first: Press): Promise<void> {
  try {
    line.out = first;
    await goes(line, first, false);
    for (let next = line.waiting.shift(); next; next = line.waiting.shift()) {
      line.out = next;
      await goes(line, next, true);
    }
  } finally {
    lines.delete(key);
  }
}

export async function inTurn<P>(key: string, go: Go<P>, each = false, how: How<P> = {}): Promise<void> {
  const press: Press = { ...how, go: go as Go<unknown>, cut: new AbortController(), pressed: pressedNow(how.seen?.()) };
  const running = lines.get(key);
  if (running) {
    running.waiting = [...(each ? running.waiting : running.waiting.filter(({ by }) => by !== how.by)), press];
    return;
  }
  const line: Line = { out: null, waiting: [], untold: [], each };
  lines.set(key, line);
  await runLine(key, line, press);
}

function sendNow(line: Line, press: Press, before: Press[]): Press {
  if (press.sent) return press;
  const { out } = line;
  const cut = new AbortController();
  const leaving = { before: before.map(({ holds }) => holds?.()), pressed: before.map(({ pressed }) => pressed), cut: () => (line.each && out?.sent ? undefined : out?.cut.abort()) };
  const broke = () => {
    if (!line.each && !cut.signal.aborted) line.untold = [...before, press];
  };
  const sent = press.go(true, { cut: cut.signal, broke, pressed: press.pressed, late: true, leaving });
  sent.catch(() => undefined);
  return { ...press, cut, go: () => sent, sent: true };
}

const allNow = (line: Line, all: Press[]): Press[] => (line.each ? all.map((press) => sendNow(line, press, [])) : all.slice(-1).map((press) => sendNow(line, press, [...line.untold, ...all.slice(0, -1)])));

function sentOnceMore(line: Line, press: Press): void {
  if (press.cut.signal.aborted) return;
  line.waiting = line.each ? [...allNow(line, [press]), ...line.waiting] : allNow(line, [press, ...line.waiting]);
}

function pageLeaves(): void {
  for (const line of lines.values()) {
    const out = line.out && !line.out.cut.signal.aborted ? [line.out] : [];
    line.waiting = allNow(line, [...out, ...line.waiting]);
  }
}

function staysUntilHandedOver(): string {
  const onTheWay = [...lines.values()].some(({ out, waiting }) => out?.sent || waiting.some(({ sent }) => sent));
  return onTheWay ? (globalThis.document?.cookie ?? '') : '';
}

globalThis.addEventListener?.('pagehide', pageLeaves, true);
globalThis.addEventListener?.('pagehide', staysUntilHandedOver, true);
