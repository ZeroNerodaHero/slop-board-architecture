import { RiArrowLeftSLine, RiArrowRightSLine, RiEyeOffLine, RiPlayFill } from '@remixicon/react';
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { type MediaItem, mediaKey } from '@/infra/media-gallery';
import { GAP, placesIn, stripLeft, type StripRow, stripRow, stripSpot, type StripSpot, stripTiles, stripWindow, turnShown } from '@/infra/media-strip';
import { NsfwCover } from '@/shared-components/NsfwCover';
import { RemovedTile } from '@/shared-components/RemovedTile';
import { CHIP_BUTTON, ControlTip } from '@/shared-components/VideoControls';
import { cn } from '@/utils/cn';

export type TileLook = 'picture' | 'covered' | 'sensitive' | 'gone' | 'removed';
export type TileSrc = string | null | 'soon';

export const STRIP_ROOM =
  '[--tile:56px] [--strip:calc(var(--tile)+26px+max(10px,env(safe-area-inset-bottom)))] [@media(max-height:500px)]:[--tile:36px] [@media(max-height:500px)]:[--strip:calc(var(--tile)+20px+max(4px,env(safe-area-inset-bottom)))]';

const ARROW = 44;
const BESIDE = 8;
const WORD = 40;
const SLIDE = 'duration-200 ease-out motion-reduce:transition-none';
const AT_END = 'opacity-40 hover:border-white/10 hover:bg-black/70 hover:text-white active:scale-100';

function Picture({ src, onError }: { src: string | null; onError: () => void }) {
  const [phase, setPhase] = useState<'loading' | 'ok' | 'bad'>('loading');
  return (
    <>
      {phase !== 'ok' && <span className={cn('absolute inset-0 bg-white/10', phase === 'loading' && 'animate-strip-wait')} />}
      {src && phase !== 'bad' && (
        <img
          src={src}
          alt=""
          draggable={false}
          decoding="async"
          fetchPriority="low"
          onLoad={() => setPhase('ok')}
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

interface TileProps {
  offset: number;
  left: number;
  from: number | null;
  seen: boolean;
  row: StripRow;
  item: MediaItem;
  look: TileLook;
  src: TileSrc;
  onError: () => void;
  onPick: () => void;
}

function Tile({ offset, left, from, seen, row, item, look, src, onError, onPick }: TileProps) {
  const [enter] = useState(from);
  const open = offset === 0;
  const width = open ? row.big : row.wide;
  const small = row.wide < 32;
  const style = { '--from': `${enter ?? 0}px`, width: width + GAP, transform: `translateX(${left}px)` } as CSSProperties;
  return (
    <button
      type="button"
      tabIndex={-1}
      data-strip-tile={offset}
      data-strip-look={look}
      data-strip-seen={seen || undefined}
      disabled={!seen}
      style={style}
      onMouseDown={(e) => e.preventDefault()}
      onClick={open ? undefined : onPick}
      className={cn(
        'group/tile absolute left-0 top-0 h-full cursor-default outline-none transition-[transform,width,opacity]',
        SLIDE,
        enter !== null && 'motion-safe:animate-strip-in',
        !open && 'cursor-pointer',
        !seen ? 'opacity-0' : open ? 'opacity-100' : 'opacity-60 [@media(hover:hover)]:hover:opacity-100'
      )}
    >
      <span style={{ width, height: open ? row.big : row.tall }} className={cn('absolute left-0 top-1/2 block -translate-y-1/2 overflow-hidden rounded-card transition-[width,height]', SLIDE)}>
        {look === 'sensitive' ? (
          <span className="absolute inset-0 flex items-center justify-center bg-neutral-900 text-white">
            {width < WORD ? <RiEyeOffLine size={12} /> : <span className="text-[length:calc(var(--tile)*0.1875)] leading-none">sensitive</span>}
          </span>
        ) : look === 'removed' ? (
          <RemovedTile edge />
        ) : look === 'covered' && typeof src === 'string' ? (
          <NsfwCover cover={src} />
        ) : look === 'gone' ? (
          <span className="absolute inset-0 bg-white/10" />
        ) : (
          <>
            {item.kind === 'video' && <span className="absolute inset-0 bg-black" />}
            {src === null ? <span data-strip-plain="" className="absolute inset-0 bg-white/10" /> : <Picture key={src} src={src === 'soon' ? null : src} onError={onError} />}
            {item.kind === 'video' && (
              <span
                data-strip-play=""
                className={cn(
                  'absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-control bg-black/70 text-white',
                  small && !open ? 'h-4 w-4' : 'h-5 w-5'
                )}
              >
                <RiPlayFill size={small && !open ? 10 : 12} />
              </span>
            )}
          </>
        )}
        {!open && <span className="absolute inset-0 rounded-[inherit] border border-transparent transition-colors duration-150 [@media(hover:hover)]:group-hover/tile:border-primaryBlue" />}
      </span>
    </button>
  );
}

function Arrow({ id, label, off, tip, onPress, children }: { id: string; label: string; off: boolean; tip: 'above-left' | 'above-right'; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      id={id}
      aria-label={label}
      aria-disabled={off || undefined}
      className={cn(
        CHIP_BUTTON,
        'group/control relative mt-[calc((var(--tile)-44px)/2)] h-11 w-11 shrink-0 justify-center active:scale-[0.97] motion-reduce:active:scale-100',
        off && AT_END
      )}
      onClick={off ? undefined : onPress}
    >
      {children}
      <ControlTip at={tip}>{label}</ControlTip>
    </button>
  );
}

interface MediaStripProps {
  items: MediaItem[];
  at: number;
  loop: boolean;
  more: boolean;
  turn: number;
  count: string;
  lookOf: (item: MediaItem) => TileLook;
  srcOf: (item: MediaItem) => TileSrc;
  onError: (item: MediaItem) => void;
  onStep: (by: number) => void;
}

export function MediaStrip({ items, at, loop, more, turn, count, lookOf, srcOf, onError, onStep }: MediaStripProps) {
  const many = items.length;
  const current = items[at];
  const key = current && mediaKey(current);
  const [was, setWas] = useState<StripSpot>(() => ({ at, key, place: 0, by: 0 }));
  const spot = stripSpot(was, at, key, many, loop, turn);
  if (spot !== was) setWas(spot);

  const whole = useRef<HTMLDivElement | null>(null);
  const tiles = useRef<HTMLDivElement | null>(null);
  const [room, setRoom] = useState<{ width: number; big: number } | null>(null);
  useLayoutEffect(() => {
    const el = whole.current;
    if (!el) return;
    const watch = new ResizeObserver(([seen]) => {
      const width = Math.floor(seen?.contentRect.width ?? 0) - 2 * (ARROW + BESIDE);
      const big = tiles.current?.clientHeight ?? 0;
      if (big > 0) flushSync(() => setRoom((old) => (old?.width === width && old.big === big ? old : { width, big })));
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const [crowded, setCrowded] = useState(more);
  if (more && !crowded) setCrowded(true);
  const [held, setHeld] = useState<number | null>(null);
  const slots = held ?? many;
  const row = room && stripRow(room.width, room.big, slots, crowded);
  const seen = row && stripWindow(at, many, loop, row);
  const before = row && spot.by !== 0 ? stripWindow(loop ? at : at - spot.by, many, loop, row) : null;

  const [rested, setRested] = useState<StripSpot | null>(null);
  useLayoutEffect(() => {
    if (spot.by === 0) return;
    const slides = [...(tiles.current?.children ?? [])].flatMap((tile) => tile.getAnimations());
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

  return (
    <div
      ref={whole}
      className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[var(--strip)] select-none justify-center pl-[max(6px,env(safe-area-inset-left))] pr-[max(6px,env(safe-area-inset-right))] pt-1.5 [@media(max-height:500px)]:pt-1"
    >
      <div
        data-media-strip=""
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse' && room) setHeld(Math.min(slots, placesIn(room.width, room.big)));
        }}
        onPointerLeave={() => setHeld(null)}
        className="pointer-events-auto flex h-full items-start justify-between gap-2 max-md:w-full"
      >
        <Arrow id="chat-picture-prev" label="previous" off={!loop && at === 0} tip="above-left" onPress={() => onStep(-1)}>
          <RiArrowLeftSLine aria-hidden size={28} />
        </Arrow>
        <div aria-hidden className="h-full" style={{ width: row?.frame }}>
          <div ref={tiles} className="relative h-[var(--tile)] [clip-path:inset(-8px_0)]">
            {row &&
              seen &&
              stripTiles(at, many, loop, seen, turnShown(spot, rested)).map((tile) => {
                const item = items[tile.index]!;
                return (
                  <Tile
                    key={spot.place + tile.offset}
                    offset={tile.offset}
                    left={stripLeft(tile.offset, seen, row)}
                    from={before && tile.seen ? stripLeft(tile.offset + spot.by, before, row) : null}
                    seen={tile.seen}
                    row={row}
                    item={item}
                    look={lookOf(item)}
                    src={srcOf(item)}
                    onError={() => onError(item)}
                    onPick={() => onStep(tile.offset)}
                  />
                );
              })}
            {row && seen && (
              <span
                data-strip-ring=""
                style={{ width: row.big, transform: `translateX(${stripLeft(0, seen, row)}px)` }}
                className={cn('pointer-events-none absolute left-0 top-0 h-full rounded-card outline outline-2 outline-offset-2 outline-white transition-transform', SLIDE)}
              />
            )}
          </div>
          <span
            id="chat-picture-count"
            className="mt-2 block text-center text-[11px] font-semibold leading-3 tabular-nums text-white [@media(max-height:500px)]:mt-1.5 [@media(max-height:500px)]:text-[10px] [@media(max-height:500px)]:leading-[10px]"
          >
            {count}
          </span>
        </div>
        <Arrow id="chat-picture-next" label="next" off={!loop && !more && at === many - 1} tip="above-right" onPress={() => onStep(1)}>
          <RiArrowRightSLine aria-hidden size={28} />
        </Arrow>
      </div>
    </div>
  );
}
