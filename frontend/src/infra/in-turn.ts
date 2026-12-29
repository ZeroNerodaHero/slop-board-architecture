export interface Turn<P> {
  cut: AbortSignal;
  ended: (lost: boolean) => void;
  leaving?: { before: P[]; cut: () => void };
}

type Go<P> = (waited: boolean, turn: Turn<P>) => Promise<void>;

interface How<P> {
  by?: unknown;
  holds?: () => P;
}

interface Press extends How<unknown> {
  go: Go<unknown>;
  cut: AbortController;
  sent?: boolean;
}

interface Line {
  out: Press | null;
  waiting: Press[];
  lost: { press: Press; at: number }[];
  each: boolean;
}

const LEAVES_WITHIN_MS = 30_000;
const MAY_BE_LEAVING_MS = 500;

const lines = new Map<string, Line>();
let sentAtEnd = false;

async function goes(line: Line, press: Press, waited: boolean, leaving?: Turn<unknown>['leaving']): Promise<void> {
  let end: 'stored' | 'lost' | null = null;
  const ended = (lost: boolean) => {
    end = lost ? 'lost' : 'stored';
  };
  try {
    await press.go(waited, { cut: press.cut.signal, ended, leaving });
  } finally {
    noted(line, press, end);
  }
}

function noted(line: Line, press: Press, end: 'stored' | 'lost' | null): void {
  if (press.sent || press.cut.signal.aborted) return;
  if (end === 'stored' && !line.each) line.lost = [];
  if (end === 'lost' || (end === null && !line.each && line.lost.length > 0)) line.lost.push({ press, at: Date.now() });
}

async function mayBeLeaving({ lost, waiting }: Line): Promise<void> {
  if (lost.length > 0 && waiting[0] && !waiting[0].sent) await new Promise((go) => setTimeout(go, MAY_BE_LEAVING_MS));
}

async function runLine(key: string, line: Line, first: Press, waited: boolean): Promise<void> {
  try {
    line.out = first;
    await goes(line, first, waited);
    await mayBeLeaving(line);
    for (let next = line.waiting.shift(); next; next = line.waiting.shift()) {
      line.out = next;
      await goes(line, next, true);
      await mayBeLeaving(line);
    }
  } finally {
    line.out = null;
    line.waiting = [];
    if (line.lost.length === 0) lines.delete(key);
  }
}

export async function inTurn<P>(key: string, go: Go<P>, each = false, how: How<P> = {}): Promise<void> {
  const press: Press = { ...how, go: go as Go<unknown>, cut: new AbortController() };
  const line = lines.get(key) ?? { out: null, waiting: [], lost: [], each };
  if (line.out) {
    line.waiting = [...(each ? line.waiting : line.waiting.filter(({ by }) => by !== how.by)), press];
    return;
  }
  lines.set(key, line);
  if (!each) line.lost = [];
  await runLine(key, line, press, false);
}

function sendNow(line: Line, press: Press, before: Press[]): Press {
  const { out } = line;
  const now = { ...press, cut: new AbortController() };
  sentAtEnd = true;
  const sent = goes(line, now, true, { before: before.map(({ holds }) => holds?.()), cut: () => (line.each && out?.sent ? undefined : out?.cut.abort()) });
  sent.catch(() => undefined);
  return { ...now, go: () => sent, sent: true };
}

function pageLeaves(): void {
  for (const [key, line] of lines) {
    const lost = line.lost.filter(({ at }) => Date.now() - at < LEAVES_WITHIN_MS).map(({ press }) => press);
    const all = [...new Set([...lost, ...(line.out ? [line.out] : []), ...line.waiting])].filter(({ cut }) => !cut.signal.aborted);
    line.lost = [];
    const sent = line.each ? all.map((press) => (press.sent ? press : sendNow(line, press, []))) : all.slice(-1).map((press) => sendNow(line, press, all.slice(0, -1)));
    const [first, ...rest] = sent;
    if (line.out) line.waiting = sent;
    else if (first) {
      line.waiting = rest;
      runLine(key, line, first, true).catch(() => undefined);
    } else lines.delete(key);
  }
}

function staysUntilHandedOver(): string {
  if (!sentAtEnd) return '';
  sentAtEnd = false;
  return globalThis.document?.cookie ?? '';
}

function pageStays(): void {
  for (const [key, line] of lines) {
    line.lost = [];
    if (!line.out) lines.delete(key);
  }
}

globalThis.addEventListener?.('pagehide', pageLeaves, true);
globalThis.addEventListener?.('pagehide', staysUntilHandedOver, true);
globalThis.addEventListener?.('pointerdown', pageStays, true);
globalThis.addEventListener?.('keydown', pageStays, true);
