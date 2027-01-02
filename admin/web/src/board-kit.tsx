import { type RemixiconComponentType, RiImageLine, RiPlayFill } from '@remixicon/react';
import { type ComponentProps, createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

import { NsfwCover } from '@/shared-components/NsfwCover';
import { RemovedTile } from '@/shared-components/RemovedTile';

import { ApiError, boardImageUrl, coveredLabel, type Page } from './api';
import { ago, exact } from './audit-words';
import { cn } from './cn';
import { linkClick, steppedHere } from './nav';
import { Button, buttonClass, ConfirmDialog, ExternalLink, LoadFailed, Notice, Segmented, Tooltip } from './ui';

function failWith(err: unknown, onRefused: () => void, show: (text: string) => void) {
  if (err instanceof ApiError && err.status === 403) onRefused();
  else show(err instanceof ApiError ? err.message : 'something went wrong');
}

export const FOCUS = 'rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const clip = (s: string) => `"${s.length > 24 ? `${s.slice(0, 23).trimEnd()}…` : s}"`;

export const hueColor = (h: number) => `hsl(${h} 70% 50%)`;

export const byId = (row: { id: string | number }) => row.id;

export const bySlug = (row: { slug: string }) => row.slug;

interface Kept {
  rows: unknown[];
  pages: number;
  more: boolean;
}

const Lists = createContext<Map<string, Kept> | null>(null);

export function KeptLists({ children }: { children: ReactNode }) {
  const [lists] = useState(() => new Map<string, Kept>());
  return <Lists.Provider value={lists}>{children}</Lists.Provider>;
}

export function usePaged<T>(id: string, fetchPage: (page: number) => Promise<Page<T>>, keyOf: (row: T) => string | number, onRefused: () => void, keep = false) {
  const lists = useContext(Lists);
  const [start] = useState(() => (keep && steppedHere() ? lists?.get(id) : undefined));
  const [rows, setRows] = useState<T[] | null>((start?.rows as T[] | undefined) ?? null);
  const [pages, setPages] = useState(start?.pages ?? 0);
  const [more, setMore] = useState(start?.more ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    (from: number, to: number, keep: T[]) => {
      const n = ++seq.current;
      setBusy(true);
      Promise.all(Array.from({ length: to - from }, (_, i) => fetchPage(from + i)))
        .then((list) => {
          if (n !== seq.current) return;
          const seen = new Set(keep.map(keyOf));
          const fresh = list
            .flatMap((p) => p.rows)
            .filter((row) => {
              const key = keyOf(row);
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            });
          setRows([...keep, ...fresh]);
          setPages(to);
          setMore(list[list.length - 1]?.more ?? false);
          setError(null);
        })
        .catch((err: unknown) => {
          if (n === seq.current) failWith(err, onRefused, setError);
        })
        .finally(() => {
          if (n === seq.current) setBusy(false);
        });
    },
    [fetchPage, keyOf, onRefused]
  );

  useEffect(() => load(0, Math.max(1, start?.pages ?? 0), []), [load, start]);

  useEffect(() => {
    if (keep && rows) lists?.set(id, { rows, pages, more });
  }, [keep, lists, id, rows, pages, more]);

  return {
    rows,
    setRows: (next: T[]) => {
      seq.current++;
      setBusy(false);
      setRows(next);
    },
    more,
    busy,
    error,
    next: () => load(pages, pages + 1, rows ?? []),
    refresh: () => load(0, Math.max(1, pages), []),
    notice: <Notice id={id} open={error !== null && rows !== null} text={error ?? ''} onClose={() => setError(null)} />
  };
}

export function IconAction({
  id,
  word,
  Icon,
  alone,
  danger = false,
  disabled,
  className,
  onClick,
  href
}: {
  id: string;
  word: string;
  Icon: RemixiconComponentType;
  alone: boolean;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
} & ({ onClick: () => void; href?: undefined } | { onClick?: undefined; href: string })) {
  const variant = danger ? 'outline-danger' : 'secondary';
  const look = cn(alone ? 'h-7 w-7 px-0' : 'h-11 gap-1 px-2 text-xs', className);
  const inside = (
    <>
      <Icon aria-hidden size={alone ? 15 : 13} className="shrink-0" />
      {!alone && word}
    </>
  );
  return (
    <Tooltip content={alone ? word : null}>
      {href === undefined ? (
        <Button id={id} variant={variant} aria-label={word} disabled={disabled} onClick={onClick} className={look}>
          {inside}
        </Button>
      ) : (
        <a id={id} href={href} aria-label={word} onClick={linkClick(href)} className={buttonClass(variant, 'sm', look)}>
          {inside}
        </a>
      )}
    </Tooltip>
  );
}

export function useFail(onRefused: () => void, id: string) {
  const [text, setText] = useState<string | null>(null);
  const fail = (err: unknown) => failWith(err, onRefused, setText);
  return { fail, notice: <Notice id={id} open={text !== null} text={text ?? ''} onClose={() => setText(null)} /> };
}

export function useSubmit(onRefused: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (act: () => Promise<unknown>, done: () => void) => {
    setBusy(true);
    setError(null);
    act()
      .then(done)
      .catch((err: unknown) => failWith(err, onRefused, setError))
      .finally(() => setBusy(false));
  };
  return { busy, error, run, clear: () => setError(null) };
}

export function changed<T extends object>(base: T, next: T): Partial<T> {
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => base[k as keyof T] !== v)) as Partial<T>;
}

interface Ask {
  heading: string;
  text?: string;
  yes: string;
  danger?: boolean;
  run: () => Promise<unknown>;
}

export function useAsk(onRefused: () => void, id: string, onDone: () => void) {
  const [asking, setAsking] = useState<Ask | null>(null);
  const { busy, error, run, clear } = useSubmit(onRefused);
  const ask = (a: Ask) => {
    clear();
    setAsking(a);
  };
  const yes = () => {
    if (!asking) return;
    run(asking.run, () => {
      setAsking(null);
      onDone();
    });
  };
  return {
    ask,
    dialog: (
      <ConfirmDialog
        id={id}
        open={asking !== null}
        heading={asking?.heading ?? ''}
        text={asking?.text}
        yes={asking?.yes ?? ''}
        danger={asking?.danger}
        busy={busy}
        onYes={yes}
        onNo={() => setAsking(null)}
      >
        <Slot error={error} />
      </ConfirmDialog>
    )
  };
}

export function Slot({ error }: { error: string | null }) {
  return (
    <p aria-live="polite" className="h-10 overflow-y-auto whitespace-normal break-words text-sm text-decrease">
      {error}
    </p>
  );
}

export function When({ at }: { at: number | null }) {
  return (
    <Tooltip content={exact(at)}>
      <span tabIndex={0} className={cn('whitespace-nowrap tabular-nums text-textSecondary', FOCUS)}>
        {ago(at)}
      </span>
    </Tooltip>
  );
}

export function Thumb({ id, size = 'sm', removed, cover, video = false }: { id: string; size?: 'sm' | 'md'; removed?: boolean; cover?: string; video?: boolean }) {
  const [broken, setBroken] = useState(false);
  const [covered, setCovered] = useState(true);
  const box = cn('relative inline-flex shrink-0 overflow-hidden border border-primaryStroke bg-backgroundTertiary', size === 'sm' ? 'h-12 w-12' : 'h-24 w-24');
  if (removed || (broken && removed === undefined))
    return (
      <span className={box}>
        <RemovedTile />
      </span>
    );
  if (broken)
    return (
      <span role="img" aria-label="not loaded" data-broken-tile="" className={cn(box, 'items-center justify-center text-textTertiary')}>
        <RiImageLine aria-hidden size={16} />
      </span>
    );
  if (cover && covered)
    return (
      <button type="button" aria-label={coveredLabel(video)} onClick={() => setCovered(false)} className={cn(box, 'cursor-pointer', FOCUS)}>
        <NsfwCover cover={cover} />
      </button>
    );
  return (
    <ExternalLink href={boardImageUrl(id)} aria-label={video ? 'open video poster' : 'open image'} className={cn(box, FOCUS)}>
      <img src={boardImageUrl(id)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className="h-full w-full object-cover" />
      {video && (
        <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-control border border-white/30 bg-black/70 text-white">
          <RiPlayFill size={14} />
        </span>
      )}
    </ExternalLink>
  );
}

export function List({
  id,
  rows,
  error,
  empty,
  list,
  busy,
  onRetry,
  children
}: {
  id: string;
  rows: unknown[] | null;
  error: string | null;
  empty: string;
  busy: boolean;
  onRetry: () => void;
  list?: ComponentProps<'ul'>;
  children: ReactNode;
}) {
  if (error && !rows) return <LoadFailed id={`${id}-error`} error={error} busy={busy} onRetry={onRetry} />;
  if (!rows) return <p className="py-10 text-center text-sm text-textSecondary">loading</p>;
  if (!rows.length) return <p className="py-10 text-center text-sm text-textTertiary">{empty}</p>;
  return (
    <ul {...list} id={id} className="flex flex-col overflow-hidden rounded-card border border-primaryStroke">
      {children}
    </ul>
  );
}

export const ROW = 'flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-primaryStroke bg-background px-3 py-2 text-sm last:border-b-0';

export function More({ id, more, busy, onMore }: { id: string; more: boolean; busy: boolean; onMore: () => void }) {
  return (
    <footer className="flex items-center justify-end gap-2 pb-2">
      <Button id={id} disabled={!more || busy} onClick={onMore}>
        load more
      </Button>
    </footer>
  );
}

export function Bar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-left">
      <span className="text-xs font-semibold text-textTertiary">{label}</span>
      {children}
    </label>
  );
}

const ONOFF = ['off', 'on'] as const;

export function Toggle({ id, label, on, onPick }: { id: string; label: string; on: boolean; onPick: (on: boolean) => void }) {
  return (
    <div className="flex w-full items-center justify-between gap-3">
      <span className="text-xs font-semibold text-textTertiary">{label}</span>
      <Segmented id={id} label={label} value={on ? 'on' : 'off'} options={ONOFF} onPick={(v) => onPick(v === 'on')} />
    </div>
  );
}
