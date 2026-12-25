import { accountAtom, onLeaving, viewerSure } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';

export const READ_GAP_MS = 1_700;
const SPREAD_MS = 300;
const LEAVE_WAIT_MS = 1_000;

interface Turn<T> {
  sent: number;
  next: number;
  first: T | null;
  left: T | null;
  timer?: ReturnType<typeof setTimeout>;
}

export interface ReadPace<T> {
  mark: (chat: string, mark: T) => void;
  markNow: (chat: string, mark: T) => void;
  heard: (chat: string, covers: (first: T) => boolean) => void;
  hold: (chat: string, ms: number) => void;
  left: (chat: string) => boolean;
  move: (from: string, to: string) => void;
  flush: (stays?: string | null) => Promise<unknown>[];
  forget: () => void;
}

export function readPace<T extends object>(send: (chat: string, mark: T) => Promise<unknown>, join: (older: T, newer: T) => T): ReadPace<T> {
  const turns = new Map<string, Turn<T>>();
  let listening = false;

  const waitOf = ({ sent, next }: Turn<T>) => (Date.now() < sent ? 0 : Math.max(0, next - Date.now()));
  const gapEnd = () => Date.now() + READ_GAP_MS + Math.random() * SPREAD_MS;
  const turnOf = (chat: string): Turn<T> => {
    const turn = turns.get(chat) ?? { sent: 0, next: 0, first: null, left: null };
    turns.set(chat, turn);
    return turn;
  };
  const sendNow = (chat: string, mark: T): Promise<unknown> => {
    const turn = turnOf(chat);
    clearTimeout(turn.timer);
    turns.set(chat, { sent: Date.now(), next: gapEnd(), first: null, left: null });
    listen();
    return send(chat, mark);
  };
  const wait = (chat: string, turn: Turn<T>) => {
    clearTimeout(turn.timer);
    const come = () => {
      if (!turn.left) return;
      if (viewerSure()) return void sendNow(chat, turn.left);
      turn.next = gapEnd();
      wait(chat, turn);
    };
    turn.timer = setTimeout(come, waitOf(turn));
  };
  const flush = (stays: string | null = null) => {
    const over = [...turns].filter(([chat]) => chat !== stays);
    for (const [chat, turn] of over) {
      clearTimeout(turn.timer);
      turns.delete(chat);
    }
    listen();
    return over.flatMap(([chat, { left }]) => (left ? [send(chat, left)] : []));
  };
  const gone = () => void flush();
  const hidden = () => {
    if (document.visibilityState === 'hidden') gone();
  };
  const listen = () => {
    const wanted = [...turns.values()].some((turn) => turn.left);
    if (wanted === listening) return;
    listening = wanted;
    const change = wanted ? 'addEventListener' : 'removeEventListener';
    window[change]('pagehide', gone);
    document[change]('visibilitychange', hidden);
  };

  const forget = () => {
    for (const turn of turns.values()) clearTimeout(turn.timer);
    turns.clear();
    listen();
  };

  store.sub(accountAtom, forget);
  onLeaving(() => {
    const last = flush();
    if (last.length === 0) return;
    return Promise.race([Promise.allSettled(last), new Promise((done) => setTimeout(done, LEAVE_WAIT_MS))]).then(() => undefined);
  });

  return {
    mark: (chat, mark) => {
      const turn = turnOf(chat);
      const all = turn.left ? join(turn.left, mark) : mark;
      if (waitOf(turn) === 0) return void sendNow(chat, all);
      turn.left = all;
      if (turn.first) return;
      turn.first = mark;
      wait(chat, turn);
      listen();
    },
    markNow: (chat, mark) => {
      const { left } = turnOf(chat);
      void sendNow(chat, left ? join(left, mark) : mark);
    },
    heard: (chat, covers) => {
      const turn = turns.get(chat);
      if (!turn?.first || !covers(turn.first)) return;
      turn.next = Math.max(turn.next, gapEnd());
      turn.first = turn.left;
      wait(chat, turn);
    },
    hold: (chat, ms) => {
      const turn = turnOf(chat);
      if (ms <= 0) return;
      turn.next = Math.max(turn.next, Date.now() + ms);
      if (turn.left) wait(chat, turn);
    },
    left: (chat) => !!turns.get(chat)?.left,
    move: (from, to) => {
      const left = turns.get(from)?.left;
      if (!left) return;
      const { sent, next, timer } = turnOf(from);
      clearTimeout(timer);
      clearTimeout(turns.get(to)?.timer);
      turns.delete(from);
      const turn = { sent, next, first: left, left };
      turns.set(to, turn);
      wait(to, turn);
    },
    flush,
    forget
  };
}
