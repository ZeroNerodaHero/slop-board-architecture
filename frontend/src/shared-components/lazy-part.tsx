import { RiWifiOffLine } from '@remixicon/react';
import { type ComponentProps, createContext, createElement, type ReactNode, Suspense, useContext, useEffect, useLayoutEffect, useReducer, useState, useSyncExternalStore } from 'react';

import { type AnyComponent, arrivalCount, type Load, makePage, makePart, notePageShown, onBackOnline, subscribeArrivals } from '@/infra/lazy-load';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

const TITLE = "you're offline";
const RETRY = 'try again';

export const InUse = createContext(true);

export function OfflineDialog({ busy, onRetry, onClose }: { busy: boolean; onRetry: () => void; onClose: () => void }) {
  return (
    <ConfirmDialog
      id="offline"
      title={TITLE}
      heroIcon={RiWifiOffLine}
      closable
      stayOpen
      late="typing"
      busy={busy}
      yes={RETRY}
      yesVariant="primary"
      no={null}
      onYes={onRetry}
      onNo={onClose}
    />
  );
}

function OfflineHere({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
  return (
    <div role="status" data-offline="" className="flex min-h-40 w-full flex-col items-center justify-center gap-3 p-5 text-center text-sm text-textSecondary">
      <RiWifiOffLine aria-hidden size={28} className="text-textTertiary" />
      {TITLE}
      <Button size="sm" disabled={busy} aria-busy={busy} onClick={onRetry}>
        {RETRY}
      </Button>
    </div>
  );
}

function OnArrival({ redraw }: { redraw: () => void }) {
  const [seen] = useState(arrivalCount);
  useLayoutEffect(() => {
    if (arrivalCount() !== seen) redraw();
    return subscribeArrivals(redraw);
  }, [seen, redraw]);
  return null;
}

export function PartGate({ fallback = null, children }: { fallback?: ReactNode; children: ReactNode }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  return (
    <Suspense
      fallback={
        <>
          <OnArrival redraw={redraw} />
          {fallback}
        </>
      }
    >
      {children}
    </Suspense>
  );
}

type Loaded<T> = T & { load: () => Promise<unknown> };

export function lazyPart<T extends AnyComponent>(load: Load<T>, close?: 'quiet' | ((props: ComponentProps<T>) => void)): Loaded<T> & { here: () => boolean } {
  const waitingOf = (mine: number) =>
    function Waiting(props: ComponentProps<T>) {
      const on = useContext(InUse);
      const busy = useSyncExternalStore(part.subscribe, part.busy);
      const [left, setLeft] = useState(() => !on || part.stale());
      if (!on && !left) setLeft(true);
      useEffect(() => {
        if (!on) return;
        if (left) return part.fresh(mine);
        return onBackOnline(part.again);
      }, [on, left]);
      useEffect(() => () => part.fresh(mine), []);
      if (!on || left || close === 'quiet') return null;
      if (!close) return <OfflineHere busy={busy} onRetry={part.again} />;
      return (
        <OfflineDialog
          busy={busy}
          onRetry={part.again}
          onClose={() => {
            if (part.waiting(mine)) close(props);
          }}
        />
      );
    };
  const part = makePart(load, (mine) => waitingOf(mine) as unknown as T);
  function LazyPart(props: ComponentProps<T>) {
    return createElement(useSyncExternalStore(part.subscribe, part.body), props);
  }
  return Object.assign(LazyPart as unknown as T, { load: part.load, here: part.here });
}

export function lazyPage<T extends AnyComponent>(load: Load<T>): Loaded<T> {
  const body = makePage(load);
  function LazyPage(props: ComponentProps<T>) {
    useLayoutEffect(notePageShown, []);
    return createElement(body(), props);
  }
  return Object.assign(LazyPage as unknown as T, { load: body.load });
}
