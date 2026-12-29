export interface Sent<T> {
  landed: (saved: T, rev?: number) => boolean;
  lost: () => void;
}

export interface Newest<T> {
  now: () => T | undefined;
  ask: (early?: boolean) => (value: T, rev?: number) => boolean;
  orNewer: (value: T, rev?: number) => T;
  send: () => Sent<T>;
}

export function newestOf<T>(keyOf: (value: T) => string, askAgain: () => unknown): Newest<T> {
  let clock = 0;
  let at = 0;
  let news = 0;
  let known: { value: T; key: string; rev?: number } | null = null;
  let top = -1;
  let last = { sent: 0, ended: 0, formers: [] as (string | undefined)[], sure: [] as string[] };
  let heard = { key: undefined as string | undefined, at: 0, others: 0 };
  let doubted = 0;
  let withheld = 0;
  const hears = (key?: string) => {
    heard = { key, at: ++clock, others: heard.key === key ? heard.others : heard.at };
  };
  const crosses = (asked: number, key: string) => asked < (heard.key === key ? heard.others : heard.at);
  const doubts = () => {
    const mine = clock;
    doubted = mine;
    const asking = askAgain();
    if (asking instanceof Promise) {
      void asking.finally(() => {
        if (doubted === mine) doubted = 0;
      });
    }
    if (asking !== false) return true;
    doubted = 0;
    return false;
  };
  const isOlder = (rev?: number) => rev !== undefined && rev < top;
  const notes = (rev = -1) => {
    top = Math.max(top, rev);
  };
  const settles = (asked: number, key: string) => last.sure.includes(key) || (asked < last.sent && last.formers.includes(key));
  const saveEnds = (sent: number, formers: (string | undefined)[], ...sure: string[]) => {
    hears(sure[0]);
    at = clock;
    last = { sent, ended: at, formers, sure };
  };
  return {
    now: () => known?.value,
    orNewer: (value, rev) => (rev !== undefined && known?.rev !== undefined && rev < known.rev ? known.value : value),
    ask(early = false) {
      const asked = early ? 0 : ++clock;
      return (value, rev) => {
        const key = keyOf(value);
        const decides = doubted > 0 && asked > doubted;
        if (decides) doubted = 0;
        const misses = decides && asked < withheld;
        if (isOlder(rev)) {
          if (misses) doubts();
          return false;
        }
        notes(rev);
        if (rev !== undefined && known?.rev !== undefined && rev > known.rev) {
          const unheard = misses && heard.key !== key;
          hears(key);
          at = Math.max(at, asked);
          if (known.key !== key) news += 1;
          known = { value: known.key === key ? known.value : value, key, rev };
          if (unheard) doubts();
          return true;
        }
        if (asked < last.ended && settles(asked, key)) {
          if (misses) doubts();
          return false;
        }
        const agrees = !misses && rev !== undefined && known?.rev === rev && known.key === key;
        const unsure = !agrees && crosses(asked, key);
        hears(key);
        if (unsure && (doubted > 0 || doubts())) {
          withheld = heard.at;
          return false;
        }
        if (asked < at) return false;
        at = asked;
        if (known?.key === key) {
          known.rev = rev;
          return true;
        }
        known = { value, key, rev };
        news += 1;
        return true;
      };
    },
    send() {
      const sent = ++clock;
      const formers = [known?.key, heard.key];
      const before = news;
      return {
        landed(saved, rev) {
          const key = keyOf(saved);
          notes(rev);
          if (rev !== undefined && known?.rev !== undefined && rev !== known.rev) {
            const newer = rev > known.rev;
            saveEnds(sent, formers, key, ...(newer ? [] : [known.key]));
            if (newer) known = { value: saved, key, rev };
            return newer;
          }
          const read = news !== before && known !== null && !formers.includes(known.key) && known.key !== key;
          const stands = read && formers[0] !== undefined;
          const unsure = read || (at > sent && at !== last.ended && known?.key !== key);
          saveEnds(sent, formers, key, ...(stands && known ? [known.key] : []));
          if (!stands) known = { value: saved, key, rev };
          if (unsure) doubts();
          return !stands;
        },
        lost: () => saveEnds(0, [])
      };
    }
  };
}
