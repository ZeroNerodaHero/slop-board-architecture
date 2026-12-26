import { RiPlayFill } from '@remixicon/react';
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';

import { type MediaItem, mediaKey } from '@/infra/media-gallery';
import { isBeside, stripSpot, type StripSpot, stripTiles, type Turn, turnShown } from '@/infra/media-strip';
import { cn } from '@/utils/cn';

export type TileLook = 'picture' | 'sensitive' | 'gone';

export const STRIP_ROOM =
  '[--tile:56px] [--strip:calc(var(--tile)+26px+max(10px,env(safe-area-inset-bottom)))] [@media(max-height:500px)]:[--tile:36px] [@media(max-height:500px)]:[--strip:calc(var(--tile)+20px+max(4px,env(safe-area-inset-bottom)))]';

const SMALL = 0.786;
const HOVER =
  '[@media(hover:hover)]:[&:has([data-strip-go="-1"]:hover)_[data-strip-tile="-1"]]:opacity-100 [@media(hover:hover)]:[&:has([data-strip-go="1"]:hover)_[data-strip-tile="1"]]:opacity-100';

interface Loaded {
  onLoad: (img: HTMLImageElement) => void;
  onError: () => void;
}

function Picture({ src, onLoad, onError }: Loaded & { src: string }) {
  const [phase, setPhase] = useState<'loading' | 'ok' | 'bad'>('loading');
  return (
    <>
      {phase !== 'ok' && <span className={cn('absolute inset-0 bg-white/10', phase === 'loading' && 'animate-strip-wait')} />}
      {phase !== 'bad' && (
        <img
          src={src}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={(e) => {
            setPhase('ok');
            onLoad(e.currentTarget);
          }}
          onError={() => {
            setPhase('bad');
            onError();
          }}
          className={cn('absolute inset-0 h-full w-full object-cover transition-opacity duration-150 motion-reduce:transition-none', phase === 'loading' && 'opacity-0')}
        />
      )}
    </>
  );
}

function Tile({ offset, by, item, look, src, ...loaded }: Loaded & { offset: number; by: Turn; item: MediaItem; look: TileLook; src: string | null }) {
  const [from] = useState(by === 0 ? null : offset + by);
  const style = {
    '--from': from ?? 0,
    transform: `translateX(calc(${offset} * (var(--tile) + 4px))) scale(${offset === 0 ? 1 : SMALL})`
  } as CSSProperties;
  return (
    <span
      data-strip-tile={offset}
      data-strip-look={look}
      style={style}
      className={cn(
        'absolute left-[calc(50%-var(--tile)/2)] h-[var(--tile)] w-[var(--tile)] overflow-hidden rounded-card transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none',
        from !== null && 'motion-safe:animate-strip-in',
        offset === 0 ? 'opacity-100' : Math.abs(offset) === 1 ? 'opacity-60' : 'opacity-0'
      )}
    >
      {look === 'sensitive' ? (
        <span className="absolute inset-0 flex items-center justify-center bg-neutral-900 text-[length:calc(var(--tile)*0.1875)] leading-none text-white">sensitive</span>
      ) : look === 'gone' ? (
        <span className="absolute inset-0 bg-white/10" />
      ) : (
        <>
          {item.kind === 'video' && <span className="absolute inset-0 bg-black" />}
          {src && <Picture key={src} src={src} {...loaded} />}
          {item.kind === 'video' && (
            <span data-strip-play="" className="absolute left-1/2 top-1/2 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-control bg-black/70 text-white">
              <RiPlayFill size={12} />
            </span>
          )}
        </>
      )}
    </span>
  );
}

interface MediaStripProps {
  items: MediaItem[];
  at: number;
  loop: boolean;
  turn: Turn;
  count: string;
  lookOf: (item: MediaItem) => TileLook;
  srcOf: (item: MediaItem) => string | null;
  onLoad: (item: MediaItem, img: HTMLImageElement) => void;
  onError: (item: MediaItem, src: string) => void;
  onStep: (by: -1 | 1) => void;
}

export function MediaStrip({ items, at, loop, turn, count, lookOf, srcOf, onLoad, onError, onStep }: MediaStripProps) {
  const current = items[at];
  const key = current && mediaKey(current);
  const [was, setWas] = useState(() => ({ at, key, place: 0, by: 0 as Turn }));
  const spot = stripSpot(was, at, key, items.length, loop, turn);
  if (spot !== was) setWas(spot);
  const row = useRef<HTMLDivElement | null>(null);
  const [rested, setRested] = useState<StripSpot | null>(null);
  useLayoutEffect(() => {
    if (spot.by === 0) return;
    const slides = [...(row.current?.children ?? [])].flatMap((tile) => tile.getAnimations());
    if (slides.length === 0) {
      setRested(spot);
      return;
    }
    let left = false;
    void Promise.allSettled(slides.map((slide) => slide.finished)).then(() => {
      if (!left) setRested(spot);
    });
    return () => {
      left = true;
    };
  }, [spot]);
  const tiles = stripTiles(at, items.length, loop, turnShown(spot, rested));
  return (
    <div
      aria-hidden
      data-media-strip=""
      className={cn('absolute bottom-0 left-1/2 h-[var(--strip)] w-[calc(2*var(--tile)+52px)] -translate-x-1/2 select-none pt-1.5 [@media(max-height:500px)]:pt-1', HOVER)}
    >
      <div ref={row} className="relative h-[var(--tile)]">
        {tiles.map(({ offset, index }) => {
          const item = items[index]!;
          const src = srcOf(item);
          return (
            <Tile
              key={spot.place + offset}
              offset={offset}
              by={spot.by}
              item={item}
              look={lookOf(item)}
              src={src}
              onLoad={(img) => onLoad(item, img)}
              onError={() => src && onError(item, src)}
            />
          );
        })}
        <span className="pointer-events-none absolute left-[calc(50%-var(--tile)/2)] h-full w-[var(--tile)] rounded-card outline outline-2 outline-offset-2 outline-white" />
      </div>
      <span
        id="chat-picture-count"
        className="mt-2 block text-center text-[11px] font-semibold leading-3 tabular-nums text-white [@media(max-height:500px)]:mt-1.5 [@media(max-height:500px)]:text-[10px] [@media(max-height:500px)]:leading-[10px]"
      >
        {count}
      </span>
      {tiles
        .filter((tile) => isBeside(tile, items.length, loop))
        .map(({ offset }) => (
          <button
            key={offset}
            type="button"
            tabIndex={-1}
            data-strip-go={offset}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onStep(offset < 0 ? -1 : 1)}
            className={cn('absolute inset-y-0 w-11', offset < 0 ? 'left-0' : 'right-0')}
          />
        ))}
    </div>
  );
}
