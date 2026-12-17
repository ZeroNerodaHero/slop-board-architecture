import { type ComponentProps, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, boardImageUrl, type Page } from './api';
import { ago, exact } from './audit-words';
import { cn } from './cn';
import { Button, ConfirmDialog, Notice, Segmented, Tooltip } from './ui';

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : 'something went wrong';
}

function refusedBy(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403;
}

export function usePaged<T>(id: string, fetchPage: (page: number) => Promise<Page<T>>, onRefused: () => void) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [pages, setPages] = useState(0);
  const [more, setMore] = useState(false);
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
          setRows([...keep, ...list.flatMap((p) => p.rows)]);
          setPages(to);
          setMore(list[list.length - 1]?.more ?? false);
          setError(null);
        })
        .catch((err: unknown) => {
          if (n !== seq.current) return;
          if (refusedBy(err)) return onRefused();
          setError(errorText(err));
        })
        .finally(() => {
          if (n === seq.current) setBusy(false);
        });
    },
    [fetchPage, onRefused]
  );

  useEffect(() => load(0, 1, []), [load]);

  return {
    rows,
    setRows,
    more,
    busy,
    error,
    next: () => load(pages, pages + 1, rows ?? []),
    refresh: () => load(0, Math.max(1, pages), []),
    notice: <Notice id={id} open={error !== null && rows !== null} text={error ?? ''} onClose={() => setError(null)} />
  };
}

export function useFail(onRefused: () => void, id: string) {
  const [text, setText] = useState<string | null>(null);
  const fail = (err: unknown) => {
    if (refusedBy(err)) onRefused();
    else setText(errorText(err));
  };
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
      .catch((err: unknown) => {
        if (refusedBy(err)) return onRefused();
        setError(errorText(err));
      })
      .finally(() => setBusy(false));
  };
  return { busy, error, run, clear: () => setError(null) };
}

export function changed<T extends object>(base: T, next: T): Partial<T> {
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => base[k as keyof T] !== v)) as Partial<T>;
}

interface Ask {
  heading: string;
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
    <p aria-live="polite" className="min-h-5 text-sm text-decrease">
      {error}
    </p>
  );
}

export function When({ at }: { at: number | null }) {
  return (
    <Tooltip content={exact(at)}>
      <span tabIndex={0} className="whitespace-nowrap tabular-nums text-textSecondary">
        {ago(at)}
      </span>
    </Tooltip>
  );
}

export function Thumb({ id, size = 'sm' }: { id: string; size?: 'sm' | 'md' }) {
  return (
    <a
      href={boardImageUrl(id)}
      target="_blank"
      rel="noreferrer"
      aria-label="open image"
      className={cn(
        'inline-flex shrink-0 overflow-hidden rounded-control border border-primaryStroke bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue',
        size === 'sm' ? 'h-12 w-12' : 'h-24 w-24'
      )}
    >
      <img src={boardImageUrl(id)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
    </a>
  );
}

export function List({
  id,
  rows,
  error,
  empty,
  list,
  children
}: {
  id: string;
  rows: unknown[] | null;
  error: string | null;
  empty: string;
  list?: ComponentProps<'ul'>;
  children: ReactNode;
}) {
  if (error && !rows) return <p className="py-10 text-center text-sm text-decrease">{error}</p>;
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

export function Bar({ tabs, children }: { tabs: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {tabs}
      {children}
    </div>
  );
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
