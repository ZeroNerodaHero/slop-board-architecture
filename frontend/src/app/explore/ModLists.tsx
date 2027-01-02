import { RiSearchLine } from '@remixicon/react';
import { type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref, useCallback, useEffect, useRef, useState } from 'react';

import { joined, markedParts, PAGE_SIZE, reshelved, SEARCH_DELAY_MS, type Shelf, tickets, typingTarget } from '@/app/explore/mod-lists';
import type { Page, PageAsk } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { mayRecover } from '@/infra/atoms/auth-atoms';
import { type ModListEvent, modListEventAtom } from '@/infra/atoms/room-atoms';
import { shouldIgnore } from '@/infra/save-shortcut';
import { store } from '@/infra/store';
import { Face } from '@/shared-components/Face';
import { useGroupDisabled } from '@/shared-components/group-disabled';
import { cn } from '@/utils/cn';
import { matchParts } from '@/utils/match';

export const MOD_FIELD =
  'flex h-7 min-w-0 items-center gap-1.5 rounded-control border border-primaryStroke bg-background px-2.5 focus-within:border-primaryBlue max-md:h-11 slim:h-10';

export const MOD_INPUT =
  'h-full slim:h-10 min-w-0 flex-1 bg-transparent text-sm text-textPrimary outline-none placeholder:text-textTertiary disabled:cursor-not-allowed max-md:text-[length:max(1rem,16px)]';

export const CARD_ACTION = '!h-6 !px-2 !py-0 text-xs max-md:!min-h-0 slim:!h-9 slim:!px-2.5 slim:text-sm';

const CHIP_CLOUD = 'flex flex-wrap content-start gap-1.5 p-2.5';
const CARD_GRID = 'grid grid-cols-2 content-start gap-2 p-2.5 max-sm:grid-cols-1';
const GHOST_CHIPS = [64, 92, 52, 110, 78, 58, 96, 70, 104, 60, 84, 72, 54, 100, 66, 88, 76, 58];
const GHOST_BARS = [
  [72, 96],
  [88, 72],
  [64, 104],
  [96, 80],
  [80, 64],
  [70, 92],
  [90, 70],
  [76, 100]
];

export type ListKind = 'chips' | 'cards';

export interface Paged<T, P extends Page<T>> {
  items: T[] | null;
  last: P | null;
  asked: string;
  total: number | null;
  count: number | null;
  more: boolean;
  failed: boolean;
  hasMore: boolean;
  loadMore: () => void;
  put: (fn: (list: T[]) => T[]) => void;
  putFull: (fn: (list: T[]) => T[]) => void;
  holds: (key: string) => boolean;
  loaded: () => number;
}

export function usePaged<T, P extends Page<T>>(load: (ask: PageAsk) => Promise<P>, raw: string, keyOf: (t: T) => string, refresh: unknown): Paged<T, P> {
  const q = raw.trim();
  const [items, setItems] = useState<T[] | null>(null);
  const [last, setLast] = useState<P | null>(null);
  const [asked, setAsked] = useState('');
  const [total, setTotal] = useState<number | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const loader = useRef(load);
  const keyer = useRef(keyOf);
  const was = useRef<string | null>(null);
  const extra = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const held = useRef<T[] | null>(null);
  const whole = useRef<Shelf<T, P> | null>(null);
  const [ticket] = useState(tickets);
  const [again] = useState(() =>
    askAgain(
      () => setMore(false),
      () => true
    )
  );

  useEffect(() => {
    loader.current = load;
    keyer.current = keyOf;
  });

  const keep = useCallback((list: T[]) => {
    held.current = list;
    setItems(list);
  }, []);

  const dropMore = useCallback(() => {
    extra.current?.abort();
    extra.current = null;
    busy.current = false;
    again.stop();
    setMore(false);
  }, [again]);

  useEffect(() => dropMore, [dropMore]);

  useEffect(() => {
    const ctl = new AbortController();
    const mine = ticket.take();
    extra.current?.abort();
    busy.current = false;
    const delay = was.current === null || was.current === q || q === '' ? 0 : SEARCH_DELAY_MS;
    const timer = setTimeout(() => {
      loader
        .current({ q, limit: PAGE_SIZE, signal: ctl.signal })
        .then((page) => {
          if (ctl.signal.aborted || !ticket.live(mine)) return;
          was.current = q;
          dropMore();
          if (!q) whole.current = { items: page.items, last: page, next: page.next_cursor, total: page.total };
          keep(page.items);
          setLast(page);
          setAsked(q);
          setTotal(page.total);
          if (!q) setCount(page.total);
          setNext(page.next_cursor);
          setFailed(false);
        })
        .catch(() => {
          if (!ctl.signal.aborted && ticket.live(mine)) setFailed(true);
        });
    }, delay);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [q, refresh, keep, ticket, dropMore]);

  const loadMore = useCallback(() => {
    if (!next || busy.current) return;
    busy.current = true;
    const ctl = new AbortController();
    extra.current = ctl;
    setMore(true);
    again.asking();
    loader
      .current({ q: asked, cursor: next, limit: PAGE_SIZE, signal: ctl.signal })
      .then((page) => {
        if (ctl.signal.aborted) return;
        const list = joined(held.current ?? [], page.items, keyer.current);
        busy.current = false;
        again.stop();
        if (!asked && whole.current) whole.current = { ...whole.current, items: list, next: page.next_cursor, total: page.total };
        keep(list);
        setTotal(page.total);
        if (!asked) setCount(page.total);
        setNext(page.next_cursor);
        setMore(false);
      })
      .catch((err: unknown) => {
        if (extra.current !== ctl) return;
        busy.current = false;
        again.missed(mayRecover(err) ? err : null);
      });
  }, [next, asked, keep, again]);

  const put = useCallback(
    (fn: (list: T[]) => T[]) => {
      const before = held.current;
      if (before === null) return;
      const after = fn(before);
      const delta = after.length - before.length;
      const base = whole.current;
      if (base) whole.current = reshelved(base, base.items === before ? () => after : fn, delta);
      keep(after);
      if (delta === 0) return;
      setTotal((n) => (n === null ? n : Math.max(0, n + delta)));
      setCount((n) => (n === null ? n : Math.max(0, n + delta)));
    },
    [keep]
  );

  const putFull = useCallback(
    (fn: (list: T[]) => T[]) => {
      const base = whole.current;
      if (base === null) return;
      ticket.drop();
      dropMore();
      const after = reshelved(base, fn);
      whole.current = after;
      was.current = '';
      keep(after.items);
      setLast(after.last);
      setAsked('');
      setTotal(after.total);
      setCount(after.total);
      setNext(after.next);
      setFailed(false);
    },
    [keep, ticket, dropMore]
  );

  const holds = useCallback((key: string) => (held.current ?? []).some((t) => keyer.current(t) === key), []);
  const loaded = useCallback(() => held.current?.length ?? 0, []);

  return { items, last, asked, total, count, more, failed, hasMore: next !== null, loadMore, put, putFull, holds, loaded };
}

export function useModEvents(on: (event: ModListEvent) => void): void {
  const handler = useRef(on);
  useEffect(() => {
    handler.current = on;
  });
  useEffect(() => {
    let seen = store.get(modListEventAtom)?.seq ?? 0;
    return store.sub(modListEventAtom, () => {
      const event = store.get(modListEventAtom);
      if (!event || event.seq <= seen) return;
      seen = event.seq;
      handler.current(event);
    });
  }, []);
}

export function useClock(every: number, ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const first = window.setTimeout(() => setNow(Date.now()), 0);
    const timer = window.setInterval(() => setNow(Date.now()), every);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [every, ticking]);
  return now;
}

export function useSlashFocus(target: () => HTMLElement | null): void {
  const pick = useRef(target);
  useEffect(() => {
    pick.current = target;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || typingTarget(e.target)) return;
      const el = pick.current();
      if (!el || (el instanceof HTMLInputElement && el.disabled)) return;
      e.preventDefault();
      el.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

export function clearOnEscape(value: string, clear: () => void) {
  return (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape' || !value || shouldIgnore(e.nativeEvent)) return;
    e.preventDefault();
    e.stopPropagation();
    clear();
  };
}

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  id: string;
  label: string;
  search?: boolean;
  ref?: Ref<HTMLInputElement>;
  className?: string;
}

export function ModField({ id, label, search = false, ref, className, ...input }: FieldProps) {
  const grouped = useGroupDisabled();
  return (
    <div className={cn(MOD_FIELD, className)}>
      {search && <RiSearchLine aria-hidden size={15} className="shrink-0 text-textTertiary" />}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input ref={ref} id={id} type="text" autoComplete="off" spellCheck={false} className={cn(MOD_INPUT, grouped && 'disabled:opacity-100')} {...input} />
    </div>
  );
}

export function Marked({ text, at, on }: { text: string; at: readonly [number, number] | undefined; on: boolean }) {
  if (!on) return <>{text}</>;
  const [before, hit, after] = markedParts(text, at);
  return (
    <span className="text-textSecondary">
      {before}
      {hit && <span className="font-bold text-textPrimary">{hit}</span>}
      {after}
    </span>
  );
}

export function nameMatch(name: string, q: string): [number, number] | undefined {
  if (!q) return undefined;
  const [before, hit] = matchParts(name, q);
  if (!hit) return undefined;
  const start = Array.from(before).length;
  return [start, start + Array.from(hit).length];
}

function GhostChips({ n }: { n: number }) {
  return (
    <>
      {GHOST_CHIPS.slice(0, n).map((w, i) => (
        <span key={i} aria-hidden className="h-7 shrink-0 rounded-control bg-backgroundTertiary" style={{ width: w }} />
      ))}
    </>
  );
}

function GhostCards({ n }: { n: number }) {
  return (
    <>
      {GHOST_BARS.slice(0, n).map(([a, b], i) => (
        <span key={i} aria-hidden className="flex h-14 items-center gap-2.5 rounded-card border border-primaryStroke px-2.5">
          <span className="h-8 w-8 shrink-0 rounded-control bg-backgroundTertiary" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="h-2.5 rounded-control bg-backgroundTertiary" style={{ width: a }} />
            <span className="h-2 rounded-control bg-backgroundTertiary" style={{ width: b }} />
          </span>
          <span className="h-6 w-10 shrink-0 rounded-control bg-backgroundTertiary" />
        </span>
      ))}
    </>
  );
}

function GhostLayer({ kind, faded }: { kind: ListKind; faded: boolean }) {
  return (
    <div aria-hidden className={cn('pointer-events-none absolute inset-0 overflow-hidden', faded && 'opacity-70')}>
      <div className={kind === 'chips' ? CHIP_CLOUD : CARD_GRID}>{kind === 'chips' ? <GhostChips n={18} /> : <GhostCards n={8} />}</div>
    </div>
  );
}

export interface EmptyWords {
  icon: ReactNode;
  text: string;
}

export function EmptyNote({ id, empty, query, className }: { id: string; empty: EmptyWords; query: string; className: string }) {
  return (
    <div id={id} className={className}>
      <span className="flex h-11 w-11 items-center justify-center rounded-card border border-primaryStroke bg-background text-textSecondary">{empty.icon}</span>
      <span className="text-sm font-semibold text-textSecondary">{empty.text}</span>
      {query && <span className="max-w-full truncate text-[13px] text-textTertiary">“{query}”</span>}
    </div>
  );
}

interface ListBoxProps {
  id: string;
  label: string;
  count: string;
  kind: ListKind;
  loading: boolean;
  empty: EmptyWords | null;
  plain?: boolean;
  query: string;
  more: boolean;
  hasMore: boolean;
  onMore: () => void;
  children: ReactNode;
}

export function ListBox({ id, label, count, kind, loading, empty, plain = false, query, more, hasMore, onMore, children }: ListBoxProps) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const asker = useRef(onMore);
  useEffect(() => {
    asker.current = onMore;
  });

  useEffect(() => {
    const root = scroller.current;
    const end = sentinel.current;
    if (!root || !end || !hasMore || more || loading) return;
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) asker.current();
      },
      { root, rootMargin: '200px' }
    );
    seen.observe(end);
    return () => seen.disconnect();
  }, [hasMore, more, loading]);

  return (
    <div id={id} className="flex h-[352px] flex-col overflow-hidden rounded-card border border-primaryStroke max-md:h-[60dvh]">
      <div className="flex items-center justify-between border-b border-primaryStroke px-2.5 py-2">
        <span className="text-[13px] font-semibold text-textSecondary">{label}</span>
        <span id={`${id}-count`} className="rounded-control bg-backgroundTertiary px-[7px] py-0.5 text-xs font-semibold tabular-nums text-textSecondary">
          {count}
        </span>
      </div>
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {loading ? (
          <GhostLayer kind={kind} faded={false} />
        ) : empty && plain ? (
          <EmptyNote id={`${id}-empty`} empty={empty} query={query} className="flex h-40 flex-col items-center justify-center gap-2 px-4 text-center" />
        ) : empty ? (
          <>
            <GhostLayer kind={kind} faded />
            <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgb(var(--background))_12%,rgb(var(--background)/0)_48%)]" />
            <EmptyNote id={`${id}-empty`} empty={empty} query={query} className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center" />
          </>
        ) : (
          <ul className={kind === 'chips' ? CHIP_CLOUD : CARD_GRID}>
            {children}
            {more && (kind === 'chips' ? <GhostChips n={6} /> : <GhostCards n={2} />)}
          </ul>
        )}
        <div ref={sentinel} aria-hidden className="h-px" />
      </div>
    </div>
  );
}

interface CardProps {
  id: string;
  name: string;
  avatar: number | null;
  q: string;
  line: ReactNode;
  head?: (marked: ReactNode) => ReactNode;
  children: ReactNode;
}

export function ModCard({ id, name, avatar, q, line, head, children }: CardProps) {
  const marked = <Marked text={name} at={nameMatch(name, q)} on={q !== ''} />;
  return (
    <li id={id} className="flex h-14 min-w-0 items-center gap-2.5 rounded-card border border-primaryStroke bg-background px-2.5">
      <Face name={name} version={avatar} className="h-8 w-8 shrink-0" />
      <div className={cn('min-w-0 flex-1', head && 'slim:relative')}>
        <div className={cn('truncate text-sm font-semibold', head && 'slim:overflow-visible')}>
          {head ? head(<span className="block truncate">{marked}</span>) : marked}
        </div>
        <div className="truncate text-xs text-textTertiary">{line}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </li>
  );
}
