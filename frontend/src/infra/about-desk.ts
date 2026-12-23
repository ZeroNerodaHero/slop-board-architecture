import { type AboutBlock, type AboutPage, colsOf, gridded, wireBlock } from '@/infra/about-blocks';
import { pushed, stepped } from '@/infra/about-presets';
import { anyKept, dropKept, type KeptEdit, readKept, writeKept } from '@/infra/about-kept';
import { api } from '@/infra/api';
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
const HISTORY = 50;
const LINE_WAIT_MS = 4000;
const ID_WAIT_MS = 2000;
const KEPT_ID_WAIT_MS = 15_000;
export const QUIET_MS = 30_000;
const LOOK_MS = 1000;
const LAND_TRIES = 5;
const NO_ANSWER = 'TimeoutError';

let keptAlive = 0;
const lines = new Map<string, Promise<boolean>>();
const newest = new Map<string, AboutDesk>();
const opening = new Map<string, Promise<void>>();
const carried = new Map<string, Carried>();

function hashed(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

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

export function foundIn(edit: Pick<KeptEdit, 'blocks' | 'cols' | 'base' | 'sent' | 'pubs'>, draft: AboutPage, live: AboutPage): Found {
  const now = printOf(draft);
  if (now === printOf(edit)) return 'same';
  const pubKnown = edit.pubs.length > 0 ? edit.pubs.includes(printOf(live)) : draft.changed === true;
  return pubKnown && (now === edit.base || edit.sent.includes(now)) ? 'ours' : 'newer';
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
  private readonly by = Math.random().toString(36).slice(2);
  private readonly from: string | undefined;
  private id = idOfThisLogin();
  private out = loggedOut();
  private base: string;
  private sent: string[] = [];
  private pubs: string[];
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

  constructor(name: string, draft: AboutPage, live: AboutPage, kept: KeptEdit | null = null) {
    this.name = name;
    this.pcols = draft.pcols;
    this.changed = Boolean(draft.changed);
    this.live = live;
    this.base = printOf(draft);
    this.pubs = [printOf(live)];
    const cols = colsOf((kept ?? draft).cols);
    this.latestCols = { current: cols };
    this.latest = { current: gridded((kept ?? draft).blocks, cols) };
    if (!newest.get(name)?.watch) newest.set(name, this);
    this.from = kept?.by;
    if (!kept) return;
    this.editedAt = kept.at;
    this.base = kept.base;
    this.sent = kept.sent;
    this.pubs = kept.pubs;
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
    return by !== undefined && by !== this.by && by !== this.from;
  }

  private keep(edited: boolean): void {
    const id = this.keeper();
    if (id === null || newest.get(this.name) !== this) return;
    if (!edited && this.keptElsewhere()) return;
    this.stored = writeKept(id, { by: this.by, at: this.editedAt, blocks: this.latest.current.map(wireBlock), cols: this.latestCols.current, base: this.base, sent: this.sent, pubs: this.pubs });
  }

  private unkeep(): void {
    const id = this.keeper();
    if (id !== null) dropKept(id, this.by);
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
    this.timer = setTimeout(() => void this.put(this.unsaved), ms);
  }

  edit(blocks: AboutBlock[], cols: number, now: boolean): void {
    if (!this.watch) return;
    this.latest.current = blocks;
    this.latestCols.current = cols;
    this.editedAt = Date.now();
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

  private async write(blocks: AboutBlock[], cols: number): Promise<AboutPage> {
    const list = blocks.map(wireBlock);
    const size = sizeOf(list);
    const alive = keptAlive + size <= KEEPALIVE_MAX;
    if (alive) keptAlive += size;
    try {
      return await api.saveAboutDraft(this.name, list, cols, this.pcols, { keepalive: alive, cache: 'no-store', timeoutMs: timeFor(size) });
    } finally {
      if (alive) keptAlive -= size;
    }
  }

  private async wire(blocks: AboutBlock[], cols: number): Promise<AboutPage> {
    this.wired = blocks;
    const print = printOf({ blocks, cols });
    if (!this.sent.includes(print)) this.sent = [...this.sent, print].slice(-SENT_MAX);
    this.keep(false);
    return this.write(blocks, cols);
  }

  private async clear(): Promise<boolean> {
    const [draft, live] = await Promise.all([api.aboutDraft(this.name, SAVE_GIVE_UP_MS), api.aboutBlocks(this.name, SAVE_GIVE_UP_MS)]);
    if (!this.mine() || newest.get(this.name) !== this) return false;
    const found = foundIn({ ...this.now(), base: this.base, sent: this.sent, pubs: this.pubs }, draft, live);
    this.passed = found === 'newer';
    if (this.passed && !this.watch) this.unkeep();
    return found !== 'newer';
  }

  private put(check: boolean, again = false): Promise<boolean> {
    this.stopTimer();
    this.dirty = false;
    if (!again) this.sending = true;
    const { blocks, cols } = this.now();
    const go = async (): Promise<boolean> => {
      if (before && this.last !== run) return false;
      try {
        if (before && !(this.away ? this.own() : this.mine())) {
          this.dirty = true;
          this.setAside();
          return false;
        }
        if ((check || (before && (this.unsaved || this.away))) && !(await this.clear())) throw new Error('newer');
        const page = await this.wire(blocks, cols);
        this.took(page, printOf({ blocks, cols }), this.latest.current === blocks && this.latestCols.current === cols);
        if (!again) this.watch?.saved();
        return true;
      } catch {
        this.unsaved = true;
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

  private took(page: AboutPage, print: string, whole: boolean): void {
    this.base = printOf(page);
    this.sent = this.sent.slice(this.sent.indexOf(print) + 1);
    if (page.changed === false) this.pubs = [this.base];
    this.changed = page.changed ?? true;
    this.unsaved = false;
    if (whole) this.unkeep();
    else this.keep(false);
  }

  async flush(again = false): Promise<boolean> {
    if (again && !this.mine()) return false;
    if (this.unsaved) this.dirty = true;
    if (again && !this.dirty && !this.sending) void this.put(false, true);
    let run: Promise<boolean>;
    let saved: boolean;
    do {
      if (this.dirty) void this.put(false);
      run = this.last;
      saved = await run;
    } while (run !== this.last || this.dirty);
    return saved;
  }

  async goLive(send: (screen: Snap, timeoutMs: number) => Promise<AboutPage>): Promise<AboutPage> {
    const { base } = this;
    this.pubs = [...this.pubs, base];
    try {
      const screen = this.now();
      const answer = send(screen, timeFor(sizeOf(screen.blocks.map(wireBlock))));
      this.join(answer);
      const page = await answer;
      this.pubs = [base, printOf(page)];
      this.live = page;
      this.leave();
      return page;
    } catch (err) {
      api.aboutBlocks(this.name).then(
        (live) => {
          this.pubs = [printOf(live)];
          this.live = live;
        },
        () => undefined
      );
      throw err instanceof Error && err.name === NO_ANSWER ? new Error('no answer') : err;
    }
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
      if (newest.get(this.name) === at) await (opening.get(this.name) ?? openDesk(this.name).catch(() => undefined));
    }
  }

  private async slip(id: string, part: FilePart): Promise<boolean> {
    this.unsure = true;
    this.passed = false;
    this.remember(true);
    this.latest.current = this.latest.current.map((b) => (b.id === id ? { ...b, ...part, html: undefined } : b));
    this.editedAt = Date.now();
    this.changed = true;
    this.keep(false);
    let run = this.put(true);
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

  private leave(): void {
    if (!this.mine()) return this.setAside();
    if (this.dirty || (this.unsaved && !this.sending)) void this.put(this.unsaved || this.away);
  }

  private setAside(): void {
    this.stopTimer();
    this.away = true;
    if (!this.stored && this.out === loggedOut()) return;
    this.dirty = false;
    this.sending = false;
  }

  private ahead(): void {
    this.join(this.wire(this.latest.current, this.latestCols.current));
  }

  private join(sent: Promise<AboutPage>): void {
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

async function readDesk(name: string, wanted: () => boolean = () => true): Promise<AboutDesk> {
  const check = () => {
    if (!wanted()) throw new Error('left');
  };
  if (lines.has(name)) await lineDone(name);
  check();
  if (idOfThisLogin() === null) await Promise.race([refreshMeInfo(), new Promise((done) => setTimeout(done, anyKept() ? KEPT_ID_WAIT_MS : ID_WAIT_MS))]);
  const id = store.get(meAtom) === name ? idOfThisLogin() : null;
  if (id === null && store.get(meAtom) === name && anyKept()) throw new Error('could not open the editor');
  const kept = id === null ? null : readKept(id);
  const [draft, live] = await Promise.all([api.aboutDraft(name), api.aboutBlocks(name)]);
  check();
  if (id === null || !kept) return new AboutDesk(name, draft, live);
  const still = store.get(meAtom) === name && idOfThisLogin() === id ? readKept(id) : null;
  if (still && foundIn(still, draft, live) === 'ours') return new AboutDesk(name, draft, live, still);
  if (!still && store.get(meAtom) === name) return readDesk(name, wanted);
  if (still) dropKept(id);
  return new AboutDesk(name, draft, live);
}
