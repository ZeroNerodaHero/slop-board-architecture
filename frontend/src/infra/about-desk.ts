import { type AboutBlock, type AboutPage, colsOf, gridded, wireBlock } from '@/infra/about-blocks';
import { pushed, stepped } from '@/infra/about-presets';
import { anyKept, dropCopies, dropKept, hashed, type KeptEdit, keptOf, readKept, writeKept } from '@/infra/about-kept';
import { api, ApiError, type DraftTurn } from '@/infra/api';
import { idOfThisLogin, meAtom, myIdAtom, refreshMeInfo } from '@/infra/atoms/auth-atoms';
import { lastLogin } from '@/infra/login-mark';
import { store } from '@/infra/store';

export type Snap = { blocks: AboutBlock[]; cols: number };
export type FilePart = Pick<AboutBlock, 'file' | 'video'>;
export type DeskWatch = { changed: () => void; saved: () => void; place: (id: string, part: FilePart) => void; stopped: (why: string) => void };
export type Carry = <T>(send: (seen: () => void) => Promise<T>) => Promise<T>;
type Carried = { desk: AboutDesk; id: string; was: number | undefined; seen: number; failed: boolean; dropped: boolean; quit: () => void; done: Promise<void> };
type Found = 'same' | 'ours' | 'newer';

export const SAVE_WAIT_MS = 700;
const KEEPALIVE_MAX = 60_000;
const SAVE_GIVE_UP_MS = 15_000;
const SLOWEST_BYTES_PER_MS = 25;
const SENT_MAX = 50;
const TRIED_MAX = 20;
const HISTORY = 50;
const LINE_WAIT_MS = 4000;
const ID_WAIT_MS = 2000;
const KEPT_ID_WAIT_MS = 15_000;
export const QUIET_MS = 30_000;
const LOOK_MS = 1000;
const LAND_TRIES = 5;
const NO_ANSWER = 'TimeoutError';
const OVER_TRIES = 3;
const PRINT = 'p:';

let keptAlive = 0;
const lines = new Map<string, Promise<boolean>>();
const newest = new Map<string, AboutDesk>();
const opening = new Map<string, Promise<void>>();
const carried = new Map<string, Carried>();
const tried: { name: string; id: string; desk: number; stamp: string; print: string }[] = [];
let desks = 0;

const blank = (v: unknown) => v === undefined || v === null || v === '' || v === 0 || v === false || (Array.isArray(v) && v.length === 0);

const seen = (v: unknown): unknown => {
  if (typeof v === 'string')
    return v
      .replace(/\r\n?/g, '\n')
      .replace(/(?!\n)[\p{Cc}\p{Cf}]/gu, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  if (Array.isArray(v)) return v.map(seen);
  if (v && typeof v === 'object')
    return Object.entries(v)
      .map(([k, x]) => [k, seen(x)] as const)
      .filter(([, x]) => !blank(x))
      .sort(([x], [y]) => (x < y ? -1 : 1));
  return v;
};

export function printOf(page: { blocks: readonly AboutBlock[]; cols: number }): string {
  const rows = page.blocks.map((b) =>
    Object.entries(wireBlock(b))
      .map(([k, v]) => [k, seen(v)] as const)
      .filter(([k, v]) => !blank(v) && (k !== 'bg' || b.fill === 'image'))
      .sort(([x], [y]) => (x < y ? -1 : 1))
  );
  return hashed(JSON.stringify([page.cols, rows]));
}

const versionOf = (page: AboutPage) => page.version || PRINT + printOf(page);

const stamped = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export function foundIn(edit: Pick<KeptEdit, 'base' | 'sent' | 'whole' | 'prints'>, draft: AboutPage): Found {
  if (!draft.version || edit.base.startsWith(PRINT)) return edit.prints.includes(PRINT + printOf(draft)) ? 'ours' : 'newer';
  if (edit.whole.includes(draft.version)) return 'same';
  return edit.base === draft.version || edit.sent.includes(draft.version) ? 'ours' : 'newer';
}

function movedTo(err: unknown): { version: string; age: number } | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const { code, version, age } = (err.data ?? {}) as { code?: unknown; version?: unknown; age?: unknown };
  return code === 'draft_moved' && typeof version === 'string' ? { version, age: typeof age === 'number' ? age : 0 } : null;
}

const sizeOf = (list: AboutBlock[]) => new Blob([JSON.stringify(list)]).size + 100;

const timeFor = (size: number) => SAVE_GIVE_UP_MS + Math.ceil(size / SLOWEST_BYTES_PER_MS);

const loggedOut = () => lastLogin().split(' ')[1];

export class AboutDesk {
  readonly name: string;
  readonly pcols: number | undefined;
  readonly latest: { current: AboutBlock[] };
  readonly latestCols: { current: number };
  past: Snap[] = [];
  future: Snap[] = [];
  changed: boolean;
  live: Snap;
  unsaved = false;
  sending = false;
  finishing = false;
  private readonly nth = ++desks;
  private readonly by = Math.random().toString(36).slice(2);
  private readonly from: Pick<KeptEdit, 'by' | 'at'> | undefined;
  private id = idOfThisLogin();
  private out = loggedOut();
  private base: string;
  private sent: string[] = [];
  private whole: string[] = [];
  private prints: string[];
  private careful: boolean;
  private dirty = false;
  private editedAt = Date.now();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last: Promise<boolean> = Promise.resolve(true);
  private wired: AboutBlock[] | null = null;
  private watch: DeskWatch | null = null;
  private listening = false;
  private passed = false;
  private unsure = false;
  private stored = false;
  private away = false;
  private pressing = false;
  private unanswered = false;
  private liveReads = 0;

  constructor(name: string, draft: AboutPage, live: AboutPage, kept?: KeptEdit, sent: string[] = kept?.sent ?? []) {
    this.name = name;
    this.pcols = draft.pcols;
    this.changed = Boolean(draft.changed);
    this.live = live;
    this.base = versionOf(draft);
    this.prints = [PRINT + printOf(draft)];
    this.careful = kept !== undefined;
    const cols = colsOf((kept ?? draft).cols);
    this.latestCols = { current: cols };
    this.latest = { current: gridded((kept ?? draft).blocks, cols) };
    this.sent = sent.slice(sent.indexOf(this.base) + 1);
    if (!newest.get(name)?.watch) newest.set(name, this);
    this.from = kept && { by: kept.by, at: kept.at };
    if (!kept) return;
    this.editedAt = kept.at;
    this.whole = kept.whole;
    this.prints = [...kept.prints, ...this.prints].slice(-SENT_MAX);
    this.changed = true;
    void this.put(false);
  }

  private now(): Snap {
    return { blocks: this.latest.current, cols: this.latestCols.current };
  }

  private mine(): boolean {
    const id = store.get(myIdAtom);
    this.id ??= idOfThisLogin();
    return store.get(meAtom) === this.name && (id === null || this.id === null || id === this.id);
  }

  private own(): boolean {
    return this.mine() && this.out === loggedOut();
  }

  private keeper(): string | null {
    return this.own() && this.id !== null ? store.get(myIdAtom) : null;
  }

  private keptElsewhere(): boolean {
    const id = this.keeper();
    const by = id === null ? undefined : readKept(id)?.by;
    return by !== undefined && by !== this.by && by !== this.from?.by;
  }

  private known(): Pick<KeptEdit, 'base' | 'sent' | 'whole' | 'prints'> {
    const early = tried.filter((one) => one.name === this.name && one.id === this.id && one.desk < this.nth);
    const sent = [...early.map((one) => one.stamp).filter((stamp) => stamp !== this.base && !this.sent.includes(stamp)), ...this.sent].slice(-SENT_MAX);
    return { base: this.base, sent, whole: this.whole, prints: [...early.map((one) => one.print), ...this.prints] };
  }

  private keep(edited: boolean): void {
    const id = this.keeper();
    if (id === null || newest.get(this.name) !== this) return;
    if (!edited && this.keptElsewhere()) return;
    this.stored = writeKept(id, { by: this.by, at: this.editedAt, blocks: this.latest.current.map(wireBlock), cols: this.latestCols.current, ...this.known() }, this.from);
  }

  private unkeep(): void {
    const id = this.keeper();
    if (id !== null) dropKept(id, this.by, this.from);
  }

  private tell(): void {
    this.watch?.changed();
    this.listen();
  }

  finish(): void {
    this.finishing = true;
    this.tell();
  }

  stop(why: string): void {
    this.finishing = false;
    this.tell();
    this.watch?.stopped(why);
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private wait(ms: number): void {
    this.stopTimer();
    this.timer = setTimeout(() => void this.put(false), ms);
  }

  edit(blocks: AboutBlock[], cols: number, now: boolean): void {
    if (!this.watch) return;
    this.latest.current = blocks;
    this.latestCols.current = cols;
    this.editedAt = Date.now();
    this.whole = [];
    this.dirty = true;
    this.sending = true;
    this.changed = true;
    this.stored = false;
    this.keep(true);
    this.wait(now ? 0 : SAVE_WAIT_MS);
    this.tell();
  }

  remember(fresh: boolean): void {
    if (fresh) this.past = pushed(this.past, this.now(), HISTORY);
    this.future = [];
    this.tell();
  }

  step(way: 'undo' | 'redo'): Snap | null {
    const back = way === 'undo';
    const moved = stepped(back ? this.past : this.future, back ? this.future : this.past, this.now(), HISTORY);
    if (!moved) return null;
    this.past = back ? moved.from : moved.to;
    this.future = back ? moved.to : moved.from;
    this.tell();
    return moved.next;
  }

  private async write(blocks: AboutBlock[], cols: number, turn: DraftTurn): Promise<AboutPage> {
    const list = blocks.map(wireBlock);
    const size = sizeOf(list) + JSON.stringify(turn).length;
    const alive = keptAlive + size <= KEEPALIVE_MAX;
    if (alive) keptAlive += size;
    try {
      return await api.saveAboutDraft(this.name, list, cols, this.pcols, turn, { keepalive: alive, cache: 'no-store', timeoutMs: timeFor(size) });
    } finally {
      if (alive) keptAlive -= size;
    }
  }

  private turn(screen: Snap): DraftTurn {
    const stamp = stamped();
    const print = PRINT + printOf(screen);
    const over = this.base.startsWith(PRINT) ? undefined : [this.base, ...this.known().sent];
    this.sent = [...this.sent, stamp].slice(-SENT_MAX);
    this.prints = [...this.prints, print].slice(-SENT_MAX);
    if (this.id !== null) tried.push({ name: this.name, id: this.id, desk: this.nth, stamp, print });
    if (tried.length > TRIED_MAX) tried.shift();
    const later = newest.get(this.name);
    if (later && later.nth > this.nth && later.stored) later.keep(false);
    return over ? { stamp, over } : { stamp };
  }

  private async wire(blocks: AboutBlock[], cols: number, ahead = false): Promise<void> {
    this.wired = blocks;
    const now = () => this.latest.current === blocks && this.latestCols.current === cols;
    const turn = this.turn({ blocks, cols });
    if (now()) this.whole = [...this.whole, turn.stamp].slice(-SENT_MAX);
    this.keep(false);
    const page = await this.write(blocks, cols, turn);
    if (this.sent.includes(turn.stamp) && (page.version || !ahead)) this.took(page, turn.stamp, now());
  }

  private async clear(): Promise<void> {
    if (!this.base.startsWith(PRINT) && !this.away) return;
    const draft = await api.aboutDraft(this.name, SAVE_GIVE_UP_MS);
    if (!this.mine() || newest.get(this.name) !== this) throw new Error('left');
    if (foundIn(this.known(), draft) !== 'newer') return;
    this.passed = true;
    if (!this.watch) this.unkeep();
    throw new Error('newer');
  }

  private async save(blocks: AboutBlock[], cols: number, pressed: boolean, from: number, day: number): Promise<void> {
    if (this.careful && !pressed) await this.clear();
    for (let left = OVER_TRIES; ; left--) {
      if (this.careful && !pressed && (!this.mine() || newest.get(this.name) !== this)) throw new Error('left');
      try {
        return await this.wire(blocks, cols);
      } catch (err) {
        const other = movedTo(err);
        if (!other || left <= 1) throw err;
        const here = other.version === this.base || this.sent.includes(other.version);
        if (here && this.wired !== blocks) return;
        const own = here || this.known().sent.includes(other.version);
        const before = (pressed || !this.careful) && other.age > Math.max(performance.now() - from, Date.now() - day);
        if (!own && !before) {
          this.passed = true;
          if (!this.watch && newest.get(this.name) === this) this.unkeep();
          throw err;
        }
        this.sent = this.sent.slice(this.sent.indexOf(other.version) + 1).filter(() => own);
        this.base = other.version;
        if (!own) this.prints = [];
      }
    }
  }

  private put(pressed: boolean, careful = false, again = false): Promise<boolean> {
    this.stopTimer();
    this.dirty = false;
    if (!again) this.sending = true;
    const { blocks, cols } = this.now();
    const from = performance.now();
    const day = Date.now();
    const go = async (): Promise<boolean> => {
      if (before && this.last !== run) return false;
      try {
        if (before && !(this.away ? this.own() : this.mine())) {
          this.dirty = true;
          this.setAside();
          return false;
        }
        if (careful || (before && this.away)) this.careful = true;
        await this.save(blocks, cols, pressed, from, day);
        if (!again) this.watch?.saved();
        return true;
      } catch {
        this.unsaved = true;
        this.careful = true;
        return false;
      } finally {
        this.unsure = false;
        this.sending = this.dirty || this.last !== run;
        if (lines.get(this.name) === run) lines.delete(this.name);
        this.tell();
      }
    };
    const before = lines.get(this.name);
    const run: Promise<boolean> = before ? before.then(go) : go();
    this.last = run;
    lines.set(this.name, run);
    this.tell();
    return run;
  }

  private heard(page: AboutPage, stamp: string): void {
    const later = this.sent.length - this.sent.indexOf(stamp) - 1;
    this.base = versionOf(page);
    this.sent = later > 0 ? this.sent.slice(-later) : [];
    this.prints = [PRINT + printOf(page), ...(later > 0 ? this.prints.slice(-later) : [])];
  }

  private took(page: AboutPage, stamp: string, whole: boolean): void {
    this.heard(page, stamp);
    this.changed = page.changed ?? true;
    this.unsaved = false;
    this.careful = false;
    if (whole && !this.pressing) this.unkeep();
    else this.keep(false);
  }

  async flush(again = false): Promise<boolean> {
    if (again && !this.mine()) return false;
    if (this.unsaved) this.dirty = true;
    if (again && !this.dirty && !this.sending) void this.put(true, false, true);
    let run: Promise<boolean>;
    let saved: boolean;
    do {
      if (this.dirty) void this.put(true);
      run = this.last;
      saved = await run;
    } while (run !== this.last || this.dirty);
    return saved;
  }

  async goLive(send: (screen: Snap, turn: DraftTurn, timeoutMs: number) => Promise<AboutPage>): Promise<AboutPage> {
    const screen = this.now();
    let turn: DraftTurn = {} as DraftTurn;
    const ask = async (left: number): Promise<AboutPage> => {
      turn = this.turn(screen);
      try {
        return await send(screen, turn, timeFor(sizeOf(screen.blocks.map(wireBlock))));
      } catch (err) {
        const other = movedTo(err);
        if (!other || left <= 1 || !this.own() || ![this.base, ...this.known().sent].includes(other.version)) throw err;
        if (this.latest.current !== screen.blocks || this.latestCols.current !== screen.cols) {
          this.whole = [];
          this.keep(false);
        }
        return ask(left - 1);
      }
    };
    this.pressing = true;
    try {
      const answer = ask(OVER_TRIES);
      this.join(answer);
      const page = await answer;
      this.pressing = false;
      const known = (turn.over && page.version) || this.prints.includes(PRINT + printOf(page));
      if (known && this.sent.includes(turn.stamp)) this.heard(page, turn.stamp);
      this.live = page;
      this.liveReads += 1;
      this.unanswered = false;
      this.leave();
      return page;
    } catch (err) {
      this.pressing = false;
      this.unanswered = !(err instanceof ApiError);
      if (movedTo(err)) {
        this.unsaved = true;
        this.careful = true;
        this.keep(false);
        this.tell();
      }
      this.readLive();
      throw err instanceof Error && err.name === NO_ANSWER ? new Error('no answer') : err;
    }
  }

  private readLive(): void {
    const read = ++this.liveReads;
    api.aboutBlocks(this.name).then(
      (live) => {
        if (read === this.liveReads) this.live = live;
      },
      () => undefined
    );
  }

  beforeDiscard(): void {
    if (this.unanswered && this.own()) this.readLive();
  }

  carry(id: string, send: (carry: Carry, dropped: () => boolean) => Promise<FilePart | null>): Promise<void> {
    let stop = (): void => undefined;
    const stopped = new Promise<never>((_, fail) => {
      stop = () => fail(new Error());
    });
    stopped.catch(() => undefined);
    const run: Carried = {
      desk: this,
      id,
      was: this.latest.current.find((b) => b.id === id)?.file,
      seen: Date.now(),
      failed: false,
      dropped: false,
      quit: () => {
        run.failed = true;
        if (carried.get(id) === run) carried.delete(id);
        stop();
      },
      done: Promise.resolve()
    };
    const seen = () => {
      run.seen = Date.now();
    };
    carried.set(id, run);
    run.done = send((ask) => Promise.race([ask(seen), stopped]), () => run.dropped)
      .catch(() => null)
      .then(async (part) => {
        if (part) await this.land(run, part);
        else run.failed = true;
        if (carried.get(id) === run) carried.delete(id);
      });
    return run.done;
  }

  private async land(run: Carried, part: FilePart): Promise<void> {
    for (let tries = 0; tries < LAND_TRIES && carried.get(run.id) === run && this.own(); tries++) {
      const at = newest.get(this.name) ?? this;
      const block = at.latest.current.find((b) => b.id === run.id);
      if (!at.watch && opening.has(this.name)) {
        await opening.get(this.name);
        continue;
      }
      if (!block || block.file === part.file || (at !== this && block.file !== run.was)) return;
      if (at.watch) return at.watch.place(run.id, part);
      const elsewhere = at.keptElsewhere();
      if (!elsewhere && (await at.slip(run.id, part))) continue;
      if (!elsewhere && !at.passed && newest.get(this.name) === at) return;
      if (this.own() && newest.get(this.name) === at) await (opening.get(this.name) ?? openDesk(this.name).catch(() => undefined));
    }
  }

  private async slip(id: string, part: FilePart): Promise<boolean> {
    this.unsure = true;
    this.passed = false;
    this.whole = [];
    this.remember(true);
    this.latest.current = this.latest.current.map((b) => (b.id === id ? { ...b, ...part, html: undefined } : b));
    this.editedAt = Date.now();
    this.changed = true;
    this.keep(false);
    let run = this.put(false, true);
    let saved = await run;
    while (run !== this.last) {
      run = this.last;
      saved = await run;
    }
    return saved;
  }

  dropUploads(): void {
    for (const run of carried.values()) {
      if (run.desk.name !== this.name) continue;
      run.dropped = true;
      run.quit();
    }
  }

  private carrying(): Carried[] {
    return [...carried.values()].filter((run) => run.desk.name === this.name && run.desk.own() && this.latest.current.some((b) => b.id === run.id));
  }

  async settled(): Promise<boolean> {
    const from = Date.now();
    const went = new Map<string, Carried>();
    for (let left = this.carrying(); left.length > 0; left = this.carrying()) {
      for (const run of left) went.set(run.id, run);
      await Promise.race([...left.map((run) => run.done), new Promise((done) => setTimeout(done, LOOK_MS))]);
      for (const run of this.carrying()) if (Date.now() - Math.max(from, run.seen) >= QUIET_MS) run.quit();
    }
    const kept = [...went.values()].filter((run) => !run.dropped);
    if (kept.length === 0) return false;
    const lost = kept.some((run) => run.failed && this.latest.current.some((b) => b.id === run.id));
    if (lost || !this.own() || newest.get(this.name) !== this) throw new Error('lost');
    return true;
  }

  waits(): boolean {
    return this.own() && !this.passed && (this.sending || this.unsaved);
  }

  loose(): boolean {
    return this.own() && this.sending && !this.stored;
  }

  private leave(): void {
    if (!this.mine()) return this.setAside();
    if (this.dirty || (this.unsaved && !this.sending)) void this.put(false, this.away);
  }

  private setAside(): void {
    this.stopTimer();
    this.away = true;
    if (!this.stored && this.out === loggedOut()) return;
    this.dirty = false;
    this.sending = false;
  }

  private ahead(): void {
    this.join(this.wire(this.latest.current, this.latestCols.current, true));
  }

  private join(sent: Promise<unknown>): void {
    const line = Promise.all([lines.get(this.name), sent.catch(() => null)]).then(() => {
      if (lines.get(this.name) === line) lines.delete(this.name);
      return true;
    });
    lines.set(this.name, line);
  }

  private readonly hidden = (): void => {
    if (document.visibilityState !== 'hidden') return;
    this.gone();
  };

  private readonly gone = (): void => {
    if (!this.mine()) return;
    const busy = lines.has(this.name);
    this.leave();
    if (busy && this.sending && !this.unsaved && !this.away && !this.unsure && this.wired !== this.latest.current) this.ahead();
  };

  private listen(): void {
    const on = this.watch !== null || this.dirty || this.sending;
    if (on === this.listening) return;
    this.listening = on;
    if (on) {
      document.addEventListener('visibilitychange', this.hidden);
      window.addEventListener('pagehide', this.gone);
    } else {
      document.removeEventListener('visibilitychange', this.hidden);
      window.removeEventListener('pagehide', this.gone);
    }
  }

  open(watch: DeskWatch): () => void {
    this.watch = watch;
    newest.set(this.name, this);
    this.out = loggedOut();
    if (this.dirty && this.timer === null) this.wait(SAVE_WAIT_MS);
    this.listen();
    watch.changed();
    return () => {
      if (this.watch !== watch) return;
      this.watch = null;
      queueMicrotask(() => {
        if (this.watch) return;
        this.leave();
        this.listen();
      });
    };
  }
}

export interface DeskHold {
  get: () => AboutDesk | null;
  set: (desk: AboutDesk | null) => void;
}

export function deskHold(): DeskHold {
  let held: AboutDesk | null = null;
  return {
    get: () => held,
    set: (desk) => {
      held = desk;
    }
  };
}

const lineDone = (name: string) => Promise.race([lines.get(name), new Promise((done) => setTimeout(done, LINE_WAIT_MS))]);

export async function draftWaits(name: string): Promise<boolean> {
  if (lines.has(name)) await lineDone(name);
  const { changed } = await api.aboutDraft(name);
  return Boolean(changed) || newest.get(name)?.waits() === true;
}

export function openDesk(name: string, wanted?: () => boolean): Promise<AboutDesk> {
  const read = readDesk(name, wanted);
  const over = () => {
    if (opening.get(name) === ended) opening.delete(name);
  };
  const ended: Promise<void> = read.then(over, over);
  opening.set(name, ended);
  return read;
}

const madeOf = (copies: KeptEdit[]) => JSON.stringify(copies, (key, value: unknown) => (key === 'at' ? undefined : value));

async function readDesk(name: string, wanted: () => boolean = () => true): Promise<AboutDesk> {
  const check = () => {
    if (!wanted()) throw new Error('left');
  };
  if (lines.has(name)) await lineDone(name);
  check();
  if (idOfThisLogin() === null) await Promise.race([refreshMeInfo(), new Promise((done) => setTimeout(done, anyKept() ? KEPT_ID_WAIT_MS : ID_WAIT_MS))]);
  const id = store.get(meAtom) === name ? idOfThisLogin() : null;
  if (id === null && store.get(meAtom) === name && anyKept()) throw new Error('could not open the editor');
  const before = id === null ? [] : keptOf(id, name);
  const running = lines.has(name);
  const loose = newest.get(name)?.loose() === true;
  const [draft, live] = await Promise.all([api.aboutDraft(name), api.aboutBlocks(name)]);
  check();
  if (id !== null && draft.owner && draft.owner !== id) {
    await Promise.race([refreshMeInfo(), new Promise((done) => setTimeout(done, ID_WAIT_MS))]);
    check();
    if (idOfThisLogin() !== id) return readDesk(name, wanted);
    return new AboutDesk(name, draft, live);
  }
  const mine = store.get(meAtom) === name;
  const kept = id !== null && mine && idOfThisLogin() === id ? keptOf(id, name) : [];
  const moved = madeOf(kept) !== madeOf(before);
  const late = running || lines.has(name);
  const fits = kept[0] ? foundIn(kept[0], draft) !== 'newer' : !moved && !loose;
  if (mine && !fits && (moved || late)) return readDesk(name, wanted);
  const ours = kept.find((edit) => foundIn(edit, draft) === 'ours');
  const same = kept.find((edit) => foundIn(edit, draft) === 'same');
  dropCopies(kept.filter((edit) => edit !== ours && (!ours || edit.base.startsWith(PRINT))));
  return new AboutDesk(name, draft, live, ours, (ours ?? same)?.sent);
}
