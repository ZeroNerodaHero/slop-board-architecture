import { type AboutBlock, type AboutPage, colsOf, gridded, wireBlock } from '@/infra/about-blocks';
import { pushed, stepped } from '@/infra/about-presets';
import { anyKept, dropKept, type KeptEdit, readKept, writeKept } from '@/infra/about-kept';
import { api } from '@/infra/api';
import { meAtom, myIdAtom, refreshMeInfo } from '@/infra/atoms/auth-atoms';
import { lastLogin } from '@/infra/login-mark';
import { store } from '@/infra/store';

export type Snap = { blocks: AboutBlock[]; cols: number };
export type DeskWatch = { changed: () => void; saved: () => void };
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

let keptAlive = 0;
const lines = new Map<string, Promise<boolean>>();
const newest = new Map<string, AboutDesk>();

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

const loggedOut = () => lastLogin().split(' ')[1];

export class AboutDesk {
  readonly name: string;
  readonly pcols: number | undefined;
  readonly latest: { current: AboutBlock[] };
  readonly latestCols: { current: number };
  past: Snap[] = [];
  future: Snap[] = [];
  changed: boolean;
  unsaved = false;
  sending = false;
  private readonly by = Math.random().toString(36).slice(2);
  private readonly from: string | undefined;
  private id = store.get(myIdAtom);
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

  constructor(name: string, draft: AboutPage, kept: KeptEdit | null = null) {
    this.name = name;
    this.pcols = draft.pcols;
    this.changed = Boolean(draft.changed);
    this.base = printOf(draft);
    this.pubs = draft.changed ? [] : [this.base];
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
    this.id ??= id;
    return store.get(meAtom) === this.name && (id === null || id === this.id);
  }

  private keeper(): string | null {
    return this.mine() && this.out === loggedOut() ? store.get(myIdAtom) : null;
  }

  private keep(edited: boolean): void {
    const id = this.keeper();
    if (id === null || newest.get(this.name) !== this) return;
    const by = edited ? undefined : readKept(id)?.by;
    if (by !== undefined && by !== this.by && by !== this.from) return;
    writeKept(id, { by: this.by, at: this.editedAt, blocks: this.latest.current.map(wireBlock), cols: this.latestCols.current, base: this.base, sent: this.sent, pubs: this.pubs });
  }

  private unkeep(): void {
    const id = this.keeper();
    if (id !== null) dropKept(id, this.by);
  }

  private tell(): void {
    this.watch?.changed();
    this.listen();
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
    const size = new Blob([JSON.stringify(list)]).size + 100;
    const alive = keptAlive + size <= KEEPALIVE_MAX;
    if (alive) keptAlive += size;
    try {
      return await api.saveAboutDraft(this.name, list, cols, this.pcols, { keepalive: alive, cache: 'no-store', timeoutMs: SAVE_GIVE_UP_MS + Math.ceil(size / SLOWEST_BYTES_PER_MS) });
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
    if (found === 'newer' && !this.watch) this.unkeep();
    return found !== 'newer';
  }

  private put(check: boolean): Promise<boolean> {
    this.stopTimer();
    this.dirty = false;
    this.sending = true;
    const { blocks, cols } = this.now();
    const go = async (): Promise<boolean> => {
      if (before && this.last !== run) return false;
      try {
        if ((check || (before && this.unsaved)) && !(await this.clear())) throw new Error('newer');
        const page = await this.wire(blocks, cols);
        this.took(page, printOf({ blocks, cols }), this.latest.current === blocks && this.latestCols.current === cols);
        this.watch?.saved();
        return true;
      } catch {
        this.unsaved = true;
        return false;
      } finally {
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

  async flush(): Promise<boolean> {
    if (this.unsaved) this.dirty = true;
    let run: Promise<boolean>;
    let saved: boolean;
    do {
      if (this.dirty) void this.put(false);
      run = this.last;
      saved = await run;
    } while (run !== this.last || this.dirty);
    return saved;
  }

  async goLive(send: () => Promise<AboutPage>): Promise<AboutPage> {
    const { base } = this;
    this.pubs = [...this.pubs, base];
    try {
      const page = await send();
      this.pubs = [base, printOf(page)];
      return page;
    } catch (err) {
      api.aboutBlocks(this.name).then(
        (live) => (this.pubs = [printOf(live)]),
        () => undefined
      );
      throw err;
    }
  }

  knowLive(live: AboutPage): void {
    this.pubs = [...this.pubs, printOf(live)];
    if (this.dirty || this.unsaved) this.keep(false);
  }

  private leave(): void {
    if (!this.mine()) return this.stopTimer();
    if (this.dirty || (this.unsaved && !this.sending)) void this.put(this.unsaved);
  }

  private ahead(): void {
    const sent = this.wire(this.latest.current, this.latestCols.current).then(
      () => true,
      () => false
    );
    const line = Promise.all([lines.get(this.name), sent]).then(() => {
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
    if (busy && this.sending && !this.unsaved && this.wired !== this.latest.current) this.ahead();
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

export async function openDesk(name: string, wanted: () => boolean = () => true): Promise<AboutDesk> {
  const check = () => {
    if (!wanted()) throw new Error('left');
  };
  if (lines.has(name)) await lineDone(name);
  check();
  if (store.get(myIdAtom) === null) await Promise.race([refreshMeInfo(), new Promise((done) => setTimeout(done, anyKept() ? KEPT_ID_WAIT_MS : ID_WAIT_MS))]);
  const id = store.get(meAtom) === name ? store.get(myIdAtom) : null;
  if (id === null && store.get(meAtom) === name && anyKept()) throw new Error('could not open the editor');
  const kept = id === null ? null : readKept(id);
  if (id === null || !kept) {
    const draft = await api.aboutDraft(name);
    check();
    const desk = new AboutDesk(name, draft);
    if (desk.changed) api.aboutBlocks(name).then((live) => desk.knowLive(live), () => undefined);
    return desk;
  }
  const [draft, live] = await Promise.all([api.aboutDraft(name), api.aboutBlocks(name)]);
  check();
  const still = store.get(meAtom) === name && store.get(myIdAtom) === id ? readKept(id) : null;
  if (still && foundIn(still, draft, live) === 'ours') return new AboutDesk(name, draft, still);
  if (!still && store.get(meAtom) === name) return openDesk(name, wanted);
  if (still) dropKept(id);
  const desk = new AboutDesk(name, draft);
  desk.knowLive(live);
  return desk;
}
