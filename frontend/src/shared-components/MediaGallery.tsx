import { createContext, type Dispatch, type ReactNode, type SetStateAction, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { type MediaLine, mediaKey, mediaOf, stepIn } from '@/infra/media-gallery';
import type { SealedMedia as Sealed } from '@/infra/shield/inner';
import { type OpenMedia, OpenMediaContext } from '@/shared-components/media-context';
import { MediaView } from '@/shared-components/MediaView';
import { SealedMedia } from '@/shared-components/shield/SealedMedia';

export interface ShownLine extends MediaLine {
  id: string | number;
  sealed?: unknown;
  pending?: unknown;
  sealedMedia?: Sealed;
}

interface View {
  line: ShownLine;
  key: string;
  shown: readonly string[];
}

interface Keeper {
  held: (View & { place: string }) | null;
  hold: Dispatch<SetStateAction<(View & { place: string }) | null>>;
  enter: () => () => void;
}

const KeeperContext = createContext<Keeper | null>(null);
const ShowMedia = createContext<((view: View) => boolean) | null>(null);

const has = (line: ShownLine, key: string) => mediaOf(line).some((item) => mediaKey(item) === key);
const partsOf = ({ images, video }: ShownLine) => [...(images ?? []), ...(video ? [video.id, video.poster] : [])];

export function MediaKeeper({ children }: { children: ReactNode }) {
  const [held, hold] = useState<Keeper['held']>(null);
  const places = useRef(0);
  const enter = useCallback(() => {
    places.current += 1;
    return () => {
      places.current -= 1;
      queueMicrotask(() => {
        if (places.current === 0) hold(null);
      });
    };
  }, []);
  const keeper = useMemo<Keeper>(() => ({ held, hold, enter }), [held, enter]);
  return (
    <KeeperContext.Provider value={keeper}>
      {children}
      {held && <KeptView view={held} hold={hold} />}
    </KeeperContext.Provider>
  );
}

function KeptView({ view, hold }: { view: NonNullable<Keeper['held']>; hold: Keeper['hold'] }) {
  const { line, key, shown } = view;
  const items = useMemo(() => mediaOf(line), [line]);
  return createPortal(
    <SealedMedia media={line.sealedMedia} ids={partsOf(line)} fallback={null}>
      <MediaView
        items={items}
        at={items.findIndex((item) => mediaKey(item) === key)}
        shown={shown}
        onStep={items.length < 2 ? undefined : (by) => hold((cur) => (cur ? { ...cur, key: stepIn(items, cur.key, by) ?? cur.key } : cur))}
        onClose={() => hold(null)}
      />
    </SealedMedia>,
    document.body
  );
}

export function MediaPlace({ name, stays, children }: { name: string; stays: (line: ShownLine) => boolean; children: ReactNode }) {
  const keeper = useContext(KeeperContext);
  const enter = keeper?.enter;
  const hold = keeper?.hold;
  useLayoutEffect(() => enter?.(), [enter]);
  useLayoutEffect(() => {
    if (keeper?.held && (keeper.held.place !== name || !stays(keeper.held.line))) keeper.hold(null);
  });
  const show = useMemo(
    () =>
      hold &&
      ((view: View) => {
        const there = has(view.line, view.key);
        if (there) hold({ ...view, place: name });
        return there;
      }),
    [hold, name]
  );
  return <ShowMedia.Provider value={show ?? null}>{children}</ShowMedia.Provider>;
}

export function MediaGallery({ line, children }: { line: ShownLine; children: ReactNode }) {
  const show = useContext(ShowMedia);
  const latest = useRef(line);
  useLayoutEffect(() => {
    latest.current = line;
  }, [line]);
  const open = useCallback<OpenMedia>((key, shown = []) => show?.({ line: latest.current, key, shown }) ?? false, [show]);
  return <OpenMediaContext.Provider value={open}>{children}</OpenMediaContext.Provider>;
}
