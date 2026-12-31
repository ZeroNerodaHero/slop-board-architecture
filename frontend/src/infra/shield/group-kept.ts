import { change, del, delToMark, delWithin, get, keysWithin, within } from './db.ts';

const END = '\uffff';
const OLDER_FORM = '0'.repeat(10);

type Named = { k: string; group: string; sid: string };

export const linesPlace = (sid: string, cid: string) => `group:${sid}:${cid}`;
export const lineKeyOf = (place: string, id: number) => `${place}:${String(id).padStart(20, '0')}`;
export const goneMark = (key: string) => `gone:${key}`;
const nameKey = (group: string) => `name:${group}`;

const leaves = new Map<string, number>();
const gone = new Set<string>();
const owed = new Set<string>();

export const noLeaveSince = (group: string): (() => boolean) => {
  const from = leaves.get(group);
  return () => leaves.get(group) === from;
};
export const noteLeave = (group: string) => void leaves.set(group, (leaves.get(group) ?? 0) + 1);

export const wentGone = (key: string) => gone.has(key);
export const isMarkedGone = (key: string): Promise<boolean> => get('cache', goneMark(key)).then((mark) => mark !== undefined);

async function dropLine(key: string): Promise<void> {
  try {
    await delToMark('cache', key, goneMark(key)).catch(() => del('cache', key));
    owed.delete(key);
  } catch {
    owed.add(key);
  }
}

export async function forgetLines(place: string, ids: number[]): Promise<void> {
  const keys = ids.map((id) => lineKeyOf(place, id));
  for (const key of keys) gone.add(key);
  for (const key of new Set([...owed, ...keys])) await dropLine(key);
}

export const keptLines = async (place: string, from: number, to: number): Promise<number[]> =>
  (await keysWithin('cache', lineKeyOf(place, from), lineKeyOf(place, to))).map((key) => Number(String(key).slice(place.length + 1)));

async function partsWithin(store: 'cache' | 'groupKeys', prefix: string): Promise<string[]> {
  const parts: string[] = [];
  for (let from = prefix; ; ) {
    const [key] = await keysWithin(store, from, prefix + END, 1);
    if (key === undefined) return parts;
    const part = String(key).slice(prefix.length).split(':')[0]!;
    parts.push(part);
    from = `${prefix}${part}:${END}`;
  }
}

const dropAll = async (store: 'cache' | 'groupKeys', prefix: string, still?: () => boolean) => void (await delWithin(store, prefix, prefix + END, still));

async function dropRows(sid: string, still?: () => boolean): Promise<void> {
  await dropAll('groupKeys', `${sid}:`, still);
  await dropAll('cache', `group:${sid}:`, still);
  await dropAll('cache', goneMark(`group:${sid}:`), still);
}

export async function nameGroup(group: string, sid: string, still: () => boolean): Promise<void> {
  const k = nameKey(group);
  const before = await change<Named>('cache', k, (there) => (there?.sid === sid ? undefined : { k, group, sid }), still);
  if (before && before.sid !== sid) await dropRows(before.sid, still);
  await dropAll('cache', `group:${sid}:${OLDER_FORM}`, still);
}

export async function forgetGroup(group: string): Promise<void> {
  const named = await get<Named>('cache', nameKey(group));
  if (!named) return;
  await dropRows(named.sid);
  await del('cache', named.k);
}

export async function keepOnlyGroups(mine: ReadonlySet<string>, still: () => boolean): Promise<void> {
  const kept = [...(await partsWithin('groupKeys', '')), ...(await partsWithin('cache', 'group:')), ...(await partsWithin('cache', goneMark('group:')))];
  const named = await within<Named>('cache', nameKey(''), nameKey(END));
  const stays = new Set(named.filter(({ group }) => mine.has(group)).map(({ sid }) => sid));
  for (const { group } of named) if (still() && !mine.has(group)) noteLeave(group);
  for (const sid of new Set(kept)) if (!stays.has(sid)) await dropRows(sid, still);
  for (const { k, group } of named) if (!mine.has(group)) await delWithin('cache', k, k, still);
}

export async function keepOnlyChannels(sid: string, cids: ReadonlySet<string>, still: () => boolean): Promise<void> {
  for (const place of [`group:${sid}:`, goneMark(`group:${sid}:`)])
    for (const cid of await partsWithin('cache', place)) if (!cids.has(cid)) await dropAll('cache', `${place}${cid}:`, still);
}
