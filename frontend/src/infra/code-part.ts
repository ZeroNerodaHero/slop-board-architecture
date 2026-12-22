import { type ComponentType, createElement, type ReactNode, Suspense, use, useSyncExternalStore } from 'react';

let arrivals = 0;
const gates = new Set<() => void>();

function watch(redraw: () => void): () => void {
  gates.add(redraw);
  return () => void gates.delete(redraw);
}

const count = () => arrivals;

function arrived(): void {
  arrivals += 1;
  for (const redraw of gates) redraw();
}

export type CodePart<P extends object> = ComponentType<P> & { load: () => Promise<unknown> };

export function codePart<P extends object>(ask: () => Promise<ComponentType<P>>): CodePart<P> {
  let ready: ComponentType<P> | null = null;
  let asking: Promise<ComponentType<P>> | null = null;
  let drawn: Promise<ComponentType<P>> | null = null;
  const load = () => {
    if (asking) return asking;
    asking = ask().then(
      (part) => (ready = part),
      (err: unknown) => {
        asking = null;
        gates.clear();
        throw err;
      }
    );
    asking.then(arrived, () => undefined);
    return asking;
  };
  const Part = (props: P) => createElement(ready && !drawn ? ready : use((drawn ??= load())), props);
  return Object.assign(Part, { load });
}

export function CodePartGate({ fallback = null, children }: { fallback?: ReactNode; children: ReactNode }) {
  useSyncExternalStore(watch, count, count);
  return createElement(Suspense, { fallback }, children);
}
