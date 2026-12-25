import { accountAtom } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';

interface Marked {
  name: string;
  favorite?: boolean;
  muted?: string[];
  channels?: readonly { name: string }[];
}

interface Press {
  turn: number;
  on: boolean;
}

interface Mark {
  server: string;
  channel: string | null;
  truth: boolean;
  truthOf: number;
  sureAt: number;
  waiting: Press[];
}

let turn = 0;
const marks = new Set<Mark>();
store.sub(accountAtom, () => marks.clear());

const find = (server: string, channel: string | null): Mark | undefined => [...marks].find((mark) => mark.server === server && mark.channel === channel);

const shown = ({ waiting, truth, truthOf }: Mark): boolean => {
  const last = waiting.at(-1);
  return last && last.turn > truthOf ? last.on : truth;
};

export const marksNow = (): number => turn;

export function pressMark(server: string, channel: string | null, on: boolean, was: boolean): (kept: boolean) => { channel: string | null; on: boolean } | null {
  const mark: Mark = find(server, channel) ?? { server, channel, truth: was, truthOf: 0, sureAt: 0, waiting: [] };
  if (mark.waiting.length === 0) mark.truth = was;
  marks.add(mark);
  const press = { turn: ++turn, on };
  mark.waiting.push(press);
  return (kept) => {
    mark.waiting = mark.waiting.filter((one) => one !== press);
    if (kept) {
      mark.sureAt = ++turn;
      if (press.turn > mark.truthOf) Object.assign(mark, { truth: on, truthOf: press.turn });
    }
    return marks.has(mark) ? { channel: mark.channel, on: shown(mark) } : null;
  };
}

export function renameMark(server: string, from: string, to: string): void {
  const mark = find(server, from);
  if (!mark) return;
  dropMark(server, to);
  mark.channel = to;
}

export function dropMark(server: string, channel: string): void {
  const mark = find(server, channel);
  if (mark) marks.delete(mark);
}

export function withMute<T extends Marked>(room: T, channel: string, on: boolean): T {
  const was = room.muted ?? [];
  if (was.includes(channel) === on || !room.channels?.some((c) => c.name === channel)) return room;
  return { ...room, muted: on ? [...was, channel].sort() : was.filter((c) => c !== channel) };
}

export function withFavorite<T extends Marked>(room: T, on: boolean): T {
  return !!room.favorite === on ? room : { ...room, favorite: on };
}

export function withOwnMarks<T extends Marked>(answer: T, askedAt: number): T {
  let room = answer;
  for (const mark of marks) {
    if (mark.server !== answer.name) continue;
    const { channel } = mark;
    if (channel !== null && !answer.channels) continue;
    if (mark.sureAt <= askedAt) mark.truth = channel === null ? !!answer.favorite : !!answer.muted?.includes(channel);
    room = channel === null ? withFavorite(room, shown(mark)) : withMute(room, channel, shown(mark));
  }
  return room;
}
