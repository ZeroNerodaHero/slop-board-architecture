export interface Sent<T> {
  landed: (saved: T) => boolean;
  lost: () => void;
}

export interface Newest<T> {
  now: () => T | undefined;
  ask: () => (value: T) => boolean;
  send: () => Sent<T>;
}

export function newestOf<T>(keyOf: (value: T) => string, askAgain: () => unknown): Newest<T> {
  let clock = 0;
  let at = 0;
  let news = 0;
  let known: { value: T; key: string } | null = null;
  let last = { sent: 0, ended: 0, former: undefined as string | undefined, sure: [] as string[] };
  let heard = { key: undefined as string | undefined, at: 0, others: 0 };
  let doubted = 0;
  const hears = (key?: string) => {
    heard = { key, at: ++clock, others: heard.key === key ? heard.others : heard.at };
  };
  const crosses = (asked: number, key: string) => asked < (heard.key === key ? heard.others : heard.at);
  const doubts = () => {
    doubted = clock;
    if (askAgain() !== false) return true;
    doubted = 0;
    return false;
  };
  const settles = (asked: number, key: string) => last.sure.includes(key) || (asked < last.sent && key === last.former);
  const saveEnds = (sent: number, former: string | undefined, ...sure: string[]) => {
    hears(sure[0]);
    at = clock;
    last = { sent, ended: at, former, sure };
  };
  return {
    now: () => known?.value,
    ask() {
      const asked = ++clock;
      return (value) => {
        const key = keyOf(value);
        if (asked > doubted) doubted = 0;
        if (asked < last.ended && settles(asked, key)) return false;
        const unsure = crosses(asked, key);
        hears(key);
        if (unsure && (doubted > 0 || doubts())) return false;
        if (asked < at) return false;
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
          const read = news !== before && known !== null && known.key !== former && known.key !== key;
          const stands = read && former !== undefined;
          const unsure = read || (at > sent && at !== last.ended && known?.key !== key);
          saveEnds(sent, former, key, ...(stands && known ? [known.key] : []));
          if (!stands) known = { value: saved, key };
          if (unsure) doubts();
          return !stands;
        },
        lost: () => saveEnds(0, undefined)
      };
    }
  };
}
