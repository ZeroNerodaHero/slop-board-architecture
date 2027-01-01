const SECOND_ASK_MS = 20_000;
export const SILENCE_MS = 30_000;

export const NO_ANSWER = 'no answer';

export class NoAnswer extends Error {
  constructor() {
    super(NO_ANSWER);
  }
}

export interface AskWait {
  signal: AbortSignal;
  heard: () => void;
  cache?: RequestCache;
}

export class Stay {
  cut: (() => void) | null = null;
  ended = false;
  private left = false;
  private second = false;
  private shared: Stay | null = null;
  private readonly readers: Stay[] = [];
  private readonly read: () => boolean;

  constructor(read: () => boolean = () => true) {
    this.read = read;
  }

  get late(): boolean {
    return this.second || !!this.shared?.late;
  }

  set late(on: boolean) {
    this.second = on;
  }

  here(): boolean {
    if (this.left) return false;
    return this.readers.length > 0 ? this.readers.some((reader) => reader.here()) : this.read();
  }

  join(reader: Stay) {
    this.readers.push(reader);
    reader.shared = this;
  }

  leave() {
    if (this.late) this.end();
    else this.left = true;
  }

  end() {
    this.left = true;
    this.ended = true;
    this.cut?.();
    if (this.shared?.cut && !this.shared.here()) this.shared.end();
  }
}

const doubled = new Set<() => void>();

export function askAfresh() {
  for (const again of doubled) again();
}

export function askBeside<T>(ask: (wait: AskWait) => Promise<T>, stay: Stay): Promise<T> {
  if (stay.ended) return Promise.reject(new NoAnswer());
  return new Promise((done, failed) => {
    let asks: AbortController[] = [];
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    const wait = (ms: number, then: () => void) => {
      clearTimeout(timer);
      timer = setTimeout(then, ms);
    };
    const keepOnly = (kept: AbortController | null) => {
      const dropped = asks.filter((one) => one !== kept);
      asks = kept ? [kept] : [];
      doubled.delete(start);
      for (const one of dropped) one.abort();
    };
    const end = (tell: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (stay.cut === giveUp) stay.cut = null;
      stay.late = false;
      keepOnly(null);
      tell();
    };
    const giveUp = () => end(() => failed(new NoAnswer()));
    const send = (cache?: RequestCache) => {
      const mine = new AbortController();
      asks.push(mine);
      const heard = () => {
        if (!asks.includes(mine)) return;
        keepOnly(mine);
        wait(SILENCE_MS, giveUp);
      };
      const settled = () => {
        const wanted = asks.includes(mine);
        asks = asks.filter((one) => one !== mine);
        return wanted;
      };
      ask({ signal: mine.signal, heard, ...(cache ? { cache } : {}) }).then(
        (answer) => {
          if (settled()) end(() => done(answer));
        },
        (err: unknown) => {
          const newest = asks.at(-1) === mine;
          if (settled() && newest) end(() => failed(err));
        }
      );
    };
    const second = () => {
      if (!stay.here()) return giveUp();
      stay.late = true;
      doubled.add(start);
      wait(SILENCE_MS, giveUp);
      send('no-store');
    };
    const start = () => {
      keepOnly(null);
      stay.late = false;
      wait(SECOND_ASK_MS, second);
      send();
    };
    stay.cut = giveUp;
    start();
  });
}
