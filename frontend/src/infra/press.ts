import { inTime, messageOf, refusedForSure, statusOf } from '@/infra/api';
import { NoAnswer } from '@/infra/ask-beside';
import { meAtom, sameAccount } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';

const LOOK_MS = 10_000;

export const DONE = {};
export const kept = (yes: boolean) => (yes ? DONE : null);

export interface Asked<T> {
  at: readonly unknown[];
  wants?: unknown;
  doing?: string;
  tries?: string;
  unheard?: string;
  send: () => Promise<T>;
  look: () => Promise<T | null>;
}

interface Out {
  wants: string;
  answer: Promise<unknown>;
  asked: number;
  over: boolean;
}

const presses = new Map<string, Out[]>();

export class Overtaken extends Error {}

export class Unknown extends Error {
  readonly tries: string;
  readonly why: string;

  constructor(tries: string, err: unknown) {
    const why = messageOf(err);
    super(`${tries}: ${why}`);
    this.tries = tries;
    this.why = why;
  }
}

const notDone = new WeakSet<Error>();
export const surelyNotDone = (err: unknown): boolean => refusedForSure(err) || (err instanceof Error && notDone.has(err));

export const looked = <T>(ask: () => Promise<T>): Promise<T> => inTime(ask, LOOK_MS);

async function ending<T>({ doing = 'saved', tries, unheard, send, look }: Asked<T>, isLast: () => boolean): Promise<T> {
  const same = sameAccount();
  try {
    return await inTime(send);
  } catch (err) {
    const slowed = statusOf(err) === 429;
    if ((refusedForSure(err) && !slowed) || !same()) throw err;
    if (!isLast()) throw slowed ? err : new Overtaken();
    const done = await look().catch(() => undefined);
    if (!same()) throw err;
    if (!isLast()) throw slowed ? err : new Overtaken();
    const unknowable = unheard !== undefined && err instanceof NoAnswer;
    const name = unknowable ? unheard : tries;
    if (done === undefined || (done === null && unknowable)) throw name && !slowed ? new Unknown(name.replaceAll(': ', ':\u00a0'), err) : err;
    if (done !== null) return done;
    const end = err instanceof NoAnswer ? new Error(`not ${doing}: ${err.message}`) : err;
    if (end instanceof Error) notDone.add(end);
    throw end;
  }
}

function joined<T>(out: Out): Promise<T> {
  const turn = (out.asked += 1);
  return (out.answer as Promise<T>).catch((err: unknown) => {
    throw turn === out.asked ? err : new Overtaken();
  });
}

export function press<T>(asked: Asked<T>): Promise<T> {
  const key = JSON.stringify([store.get(meAtom), ...asked.at]);
  const wants = JSON.stringify(asked.wants ?? null);
  const line = presses.get(key) ?? [];
  const now = line.at(-1);
  if (now && !now.over && now.wants === wants) return joined(now);
  const mine: Out = { wants, answer: Promise.resolve(), asked: 0, over: false };
  line.push(mine);
  presses.set(key, line);
  mine.answer = ending(asked, () => line.at(-1) === mine).finally(() => {
    mine.over = true;
    if (line.every((one) => one.over)) presses.delete(key);
  });
  return joined(mine);
}
