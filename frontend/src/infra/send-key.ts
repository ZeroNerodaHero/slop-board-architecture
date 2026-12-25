export interface SendKey {
  key: string;
  sent: (inBox?: string) => void;
  lost: () => void;
  drop: () => void;
}

export const NO_DRAFT_KEPT_MS = 60_000;

const lostIn = new Map<string, { sign: string; key: string; until: number }[]>();

export function sendKey(place: string, what: unknown, keptMs = Infinity): SendKey {
  const sign = JSON.stringify(what);
  const lost = (lostIn.get(place) ?? []).filter((one) => one.until > Date.now());
  const at = lost.findIndex((one) => one.sign === sign);
  if (at < 0) return newKey(place, what, keptMs);
  const [again] = lost.splice(at, 1);
  lostIn.set(place, lost);
  return holdKey(place, sign, again!.key, [], keptMs);
}

export function newKey(place: string, what: unknown, keptMs = Infinity): SendKey {
  return holdKey(place, JSON.stringify(what), crypto.randomUUID(), [...(lostIn.get(place) ?? [])], keptMs);
}

function holdKey(place: string, sign: string, key: string, older: unknown[], keptMs: number): SendKey {
  let open = true;
  const close = () => {
    const was = open;
    open = false;
    return was;
  };
  return {
    key,
    sent: (inBox) => {
      if (!close()) return;
      const left = (lostIn.get(place) ?? []).filter((one) => one.key === inBox || !older.includes(one));
      if (left.length) lostIn.set(place, left);
      else lostIn.delete(place);
    },
    lost: () => {
      if (close()) lostIn.set(place, [...(lostIn.get(place) ?? []), { sign, key, until: Date.now() + keptMs }]);
    },
    drop: () => void close()
  };
}

export function ownKey(key: string): SendKey {
  const nothing = () => undefined;
  return { key, sent: nothing, lost: nothing, drop: nothing };
}

export function keepKey(place: string, what: unknown, key: string) {
  lostIn.set(place, [...(lostIn.get(place) ?? []), { sign: JSON.stringify(what), key, until: Infinity }]);
}

export function takeKey(place: string, what: unknown, key?: string): string | null {
  const sign = JSON.stringify(what);
  const lost = lostIn.get(place) ?? [];
  const at = lost.findIndex((one) => one.sign === sign && (key === undefined || one.key === key));
  if (at < 0) return null;
  lostIn.set(place, lost.toSpliced(at, 1));
  return lost[at]!.key;
}

export function holdsKey(place: string, what: unknown, key: string): boolean {
  const sign = JSON.stringify(what);
  return (lostIn.get(place) ?? []).some((one) => one.sign === sign && one.key === key);
}

export function letGo(place: string) {
  lostIn.delete(place);
}
