export interface Sent<T> {
  landed: (saved: T) => boolean;
  lost: () => void;
}

export interface Newest<T> {
  now: () => T | undefined;
  ask: () => (value: T) => boolean;
  send: () => Sent<T>;
}

export function newestOf<T>(keyOf: (value: T) => string, askAgain: () => void): Newest<T> {
  let clock = 0;
  let at = 0;
  let news = 0;
  let known: { value: T; key: string } | null = null;
  let last = { sent: 0, ended: 0, former: undefined as string | undefined, sure: [] as string[] };
  const settles = (asked: number, key: string) => last.sure.includes(key) || (asked < last.sent && key === last.former);
  const saveEnds = (sent: number, former: string | undefined, ...sure: string[]) => {
    at = ++clock;
    last = { sent, ended: at, former, sure };
  };
  return {
    now: () => known?.value,
    ask() {
      const asked = ++clock;
      return (value) => {
        const key = keyOf(value);
        if (asked < at) {
          if (at === last.ended && !settles(asked, key)) askAgain();
          return false;
        }
        at = asked;
        if (known?.key === key) return true;
        known = { value, key };
        news += 1;
        return true;
      };
    },
    send() {
      const sent = ++clock;
      const former = known?.key;
      const before = news;
      return {
        landed(saved) {
          const key = keyOf(saved);
          const heard = news !== before && known !== null && known.key !== former && known.key !== key;
          const stands = heard && former !== undefined;
          const unsure = heard || (at > sent && at !== last.ended && known?.key !== key);
          saveEnds(sent, former, key, ...(stands && known ? [known.key] : []));
          if (!stands) known = { value: saved, key };
          if (unsure) askAgain();
          return !stands;
        },
        lost: () => saveEnds(0, undefined)
      };
    }
  };
}
