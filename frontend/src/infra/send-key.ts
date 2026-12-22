export interface SendKey {
  key: string;
  sent: () => void;
  lost: () => void;
}

const lostIn = new Map<string, { sign: string; key: string }[]>();

export function sendKey(place: string, what: unknown): SendKey {
  const sign = JSON.stringify(what);
  const lost = lostIn.get(place) ?? [];
  const at = lost.findIndex((one) => one.sign === sign);
  const again = at >= 0 ? lost.splice(at, 1)[0]! : null;
  const older = again ? [] : [...lost];
  const mine = again ?? { sign, key: crypto.randomUUID() };
  let open = true;
  const close = () => {
    const was = open;
    open = false;
    return was;
  };
  return {
    key: mine.key,
    sent: () => {
      if (!close()) return;
      const left = (lostIn.get(place) ?? []).filter((one) => !older.includes(one));
      if (left.length) lostIn.set(place, left);
      else lostIn.delete(place);
    },
    lost: () => {
      if (close()) lostIn.set(place, [...(lostIn.get(place) ?? []), { ...mine }]);
    }
  };
}
