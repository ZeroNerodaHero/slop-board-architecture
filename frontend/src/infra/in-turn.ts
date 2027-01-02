import { earlierPages, pressedIn } from './save-page.ts';

export type Seen = number | undefined;

export interface Pressed {
  n: number;
  seen?: Seen;
  sights?: Record<string, Seen>;
  after?: [page: string, n: number][];
}

interface Broke {
  err: unknown;
  field?: string;
}

export interface Turn<P> {
  cut: AbortSignal;
  broke?: (err: unknown, field?: string) => void;
  unheard?: () => boolean;
  pressed: Pressed;
  late: boolean;
  leaving?: { before: P[]; pressed: Pressed[]; cut: () => void; broke?: Broke };
}

type Go<P> = (waited: boolean, turn: Turn<P>) => Promise<void>;

interface How<P> {
  by?: unknown;
  pressed?: Pressed;
  holds?: () => P;
  seen?: () => Seen | Record<string, Seen>;
}

interface Press extends How<unknown> {
  go: Go<unknown>;
  cut: AbortController;
  pressed: Pressed;
  sent?: boolean;
  before?: Press[];
}

interface Line {
  out: Press | null;
  waiting: Press[];
  untold: Press[];
  each: boolean;
  left: boolean;
  done: Promise<void>;
}

const lines = new Map<string, Line>();
let counted = 0;

export function pressedNow(seen?: Seen | Record<string, Seen>): Pressed {
  counted += 1;
  pressedIn(counted);
  return { n: counted, ...(typeof seen === 'object' ? { sights: seen } : { seen }), after: earlierPages() };
}

export const pressedOn = ({ sights, ...pressed }: Pressed, field: string): Pressed => (sights ? { ...pressed, seen: sights[field] } : pressed);

export function lastHeld<P>(key: string): P | undefined {
  const line = lines.get(key);
  const last = line?.waiting.at(-1) ?? line?.out;
  return last?.holds?.() as P | undefined;
}

export function allHeld<P>(key: string, untold = false): { held: P; n: number }[] {
  const line = lines.get(key);
  const all = [...(untold ? (line?.untold ?? []) : []), line?.out, ...(line?.waiting ?? [])].flatMap((press) => (press ? [...(press.before ?? []), press] : []));
  return all.flatMap(({ holds, pressed }, i) => (holds && all.findIndex((one) => one.pressed === pressed) === i ? [{ held: holds() as P, n: pressed.n }] : []));
}

const goes = (line: Line, press: Press, waited: boolean): Promise<void> => press.go(waited, { cut: press.cut.signal, broke: (err, field) => sentOnceMore(line, press, { err, field }), unheard: () => keptBeside(line, press), pressed: press.pressed, late: waited });

function keptBeside(line: Line, press: Press): boolean {
  if (line.untold.length === 0 || line.waiting.length === 0) return false;
  line.untold = [...line.untold.filter((one) => one !== press), press];
  return true;
}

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
  const press: Press = { ...how, go: go as Go<unknown>, cut: new AbortController(), pressed: how.pressed ?? pressedNow(how.seen?.()) };
  const running = lines.get(key);
  if (running) {
    running.left = false;
    running.waiting = [...(each ? running.waiting : running.waiting.filter(({ by }) => by !== how.by)), press];
    return;
  }
  const line: Line = { out: null, waiting: [], untold: [], each, left: false, done: Promise.resolve() };
  lines.set(key, line);
  line.done = runLine(key, line, press);
  await line.done;
}

function sendNow(line: Line, press: Press, before: Press[], broken?: Broke): Press {
  if (press.sent) return press;
  const { out } = line;
  const cut = new AbortController();
  const leaving = { before: before.map(({ holds }) => holds?.()), pressed: before.map(({ pressed }) => pressed), cut: () => (line.each && out?.sent ? undefined : out?.cut.abort()), broke: broken };
  const broke = () => {
    if (!line.each && !cut.signal.aborted) line.untold = [...before, press];
  };
  const sent = press.go(true, { cut: cut.signal, broke, pressed: press.pressed, late: true, leaving });
  sent.catch(() => undefined);
  return { ...press, cut, go: () => sent, sent: true, before };
}

const allNow = (line: Line, all: Press[], broken?: Broke): Press[] => (line.each ? all.map((press) => sendNow(line, press, [], broken)) : all.slice(-1).map((press) => sendNow(line, press, [...line.untold, ...all.slice(0, -1)], broken)));

function sentOnceMore(line: Line, press: Press, broken: Broke): void {
  if (press.cut.signal.aborted) return;
  line.waiting = line.each ? [...allNow(line, [press], broken), ...line.waiting] : allNow(line, [press, ...line.waiting], broken);
}

function lastNow(line: Line): void {
  const out = line.out && !line.out.cut.signal.aborted ? [line.out] : [];
  line.waiting = allNow(line, [...out, ...line.waiting]);
}

const pageLeaves = (): void => lines.forEach(lastNow);

export function leaveLines(): void {
  for (const line of lines.values()) line.left = true;
}

const linesHere = (): Line[] => [...lines.values()].filter(({ left }) => !left);

async function untilEnded(): Promise<void> {
  const hidden = () => {
    if (document.visibilityState === 'hidden') linesHere().forEach(lastNow);
  };
  document.addEventListener('visibilitychange', hidden, true);
  for (let here = linesHere(); here.length > 0; here = linesHere()) await Promise.allSettled(here.map(({ done }) => done));
  document.removeEventListener('visibilitychange', hidden, true);
}

export const linesEnded = (): Promise<void> | undefined => (linesHere().length > 0 ? untilEnded() : undefined);

function staysUntilHandedOver(): string {
  const onTheWay = [...lines.values()].some(({ out, waiting }) => out?.sent || waiting.some(({ sent }) => sent));
  return onTheWay ? (globalThis.document?.cookie ?? '') : '';
}

globalThis.addEventListener?.('pagehide', pageLeaves, true);
globalThis.addEventListener?.('pagehide', staysUntilHandedOver, true);
