export interface Fault {
  about: string;
  line: string;
  notice: string;
  unseen: boolean;
}

export interface Told {
  plus: (Fault & { hushed?: boolean }) | null;
  notices: readonly (Fault & { id: number })[];
}

export const LIST = 'list';
export const UPLOAD = 'upload';
export const NOTHING_TOLD: Told = { plus: null, notices: [] };

let made = 0;

export const linesOf = ({ notices }: Told): readonly Fault[] => notices.filter((one) => one.about !== UPLOAD);

export function tell(now: Told, fault: Fault, placeless: boolean): Told {
  const [up] = now.notices;
  if (!up && !fault.unseen && !placeless) return { ...now, plus: fault };
  if (up?.about === fault.about && up.notice === fault.notice) return now;
  const next = { ...fault, id: ++made };
  const plus = fault.about === UPLOAD ? now.plus : null;
  if (now.notices.some((one) => one !== up && one.about === fault.about)) return { plus, notices: now.notices.map((one) => (one !== up && one.about === fault.about ? next : one)) };
  return { plus, notices: [...now.notices, next] };
}

export const plusGone = (now: Told): Told => (now.plus ? tell({ ...now, plus: null }, now.plus, true) : now);

export function closeFirst(now: Told, hidden: boolean): Told {
  const [next, ...more] = now.notices.slice(1);
  if (!next) return { ...now, notices: [] };
  const atPlus = more.length === 0 && !hidden && (next.about === LIST || !next.unseen);
  return atPlus ? { plus: { ...next, hushed: true }, notices: [] } : { ...now, notices: [next, ...more] };
}

export const spoken = (now: Told): Told => (now.plus?.hushed ? { ...now, plus: { ...now.plus, hushed: false } } : now);

const withoutWaiting = ({ notices }: Told, about: string): Told['notices'] => notices.filter((one, i) => i === 0 || one.about !== about);

export const listRead = (now: Told, quietly: boolean): Told => ({ plus: quietly && now.plus?.about === LIST ? null : now.plus, notices: withoutWaiting(now, LIST) });

export const uploadTurn = (now: Told): Told => ({ plus: null, notices: withoutWaiting(now, LIST) });

export const withoutAbout = (now: Told, isOver: (about: string) => boolean): Told => (now.notices.some(({ about }) => isOver(about)) ? { ...now, notices: now.notices.filter(({ about }) => !isOver(about)) } : now);

export const withoutNotice = (now: Told, id: number): Told => ({ ...now, notices: now.notices.filter((one) => one.id !== id) });

export const pressed = ({ notices }: Told, about: string): Told => ({ plus: null, notices: notices.filter((one) => one.about !== about) });
