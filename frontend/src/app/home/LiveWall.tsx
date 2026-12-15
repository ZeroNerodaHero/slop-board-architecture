import { RiLiveLine, RiSearchLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useEffect, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { HOME_WALL, oddLast, type Tile, type TileSize, wall as wallTiles } from '@/app/home/arrange';
import { Face, HeroCaption, hoverOf, LiveBadge, PILL, StreamPicture, Uptime, useCardHover, useHovered, useRanked, ViewersPill, watchPath } from '@/app/home/live-cards';
import { type LiveStream } from '@/infra/api';
import { flagsAtom } from '@/infra/flags';
import { enterHome, homeErrorAtom, homeStreamsAtom, leaveHome } from '@/infra/atoms/home-atoms';
import { buttonClassName } from '@/shared-components/Button';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { cn } from '@/utils/cn';

const MOSAIC = 'grid grid-flow-row-dense auto-rows-[56px] grid-cols-12 gap-1.5 xl:auto-rows-[70px] max-md:auto-rows-[52px] max-md:grid-cols-6';
const WALL_GAP = 'gap-3';
const ODD_LAST = 'max-md:col-span-6 max-md:row-span-3';
const MOSAIC_GUESS = 6;
const WALL: Record<TileSize, string> = {
  solo: 'col-span-12 row-span-7 max-md:col-span-6 max-md:row-span-6',
  lead: 'col-span-7 row-span-6 max-md:col-span-6 max-md:row-span-6',
  tall: 'col-span-5 row-span-6 max-md:col-span-3 max-md:row-span-2',
  large: 'col-span-5 row-span-3 max-md:col-span-3 max-md:row-span-2',
  stack: 'col-span-5 row-span-2 max-md:col-span-3 max-md:row-span-2',
  wide: 'col-span-6 row-span-3 max-md:col-span-3 max-md:row-span-2',
  medium: 'col-span-4 row-span-3 max-md:col-span-3 max-md:row-span-2',
  small: 'col-span-3 row-span-2 max-md:col-span-3 max-md:row-span-2'
};

function MosaicSkeleton() {
  return (
    <Skeleton id="loading" className={cn(MOSAIC, WALL_GAP)}>
      {Array.from({ length: MOSAIC_GUESS }, (_, i) => (
        <Bone key={i} className={cn(WALL[i === 0 ? 'lead' : i < 3 ? 'large' : 'medium'], oddLast(i + 1, MOSAIC_GUESS) && ODD_LAST, 'rounded-card')} />
      ))}
    </Skeleton>
  );
}

export function useLiveStreams() {
  const streams = useAtomValue(homeStreamsAtom);
  const error = useAtomValue(homeErrorAtom);
  const list = error ? undefined : (streams ?? undefined);
  const ranked = useRanked(list);
  const namesKey = (list ?? []).map((stream) => stream.name).join(',');
  const lead = ranked?.[0]?.name ?? '';
  const cardHover = useCardHover();

  useEffect(() => {
    enterHome();
    return leaveHome;
  }, []);

  return { streams, error, list, ranked, namesKey, lead, cardHover };
}

export type Live = ReturnType<typeof useLiveStreams>;

function LiveState({ live, skeleton, empty, children }: { live: Live; skeleton: ReactNode; empty?: ReactNode; children: ReactNode }) {
  const { streams, error, list } = live;
  const livePublic = useAtomValue(flagsAtom).live_public;
  return (
    <>
      {error && (
        <p className="rounded-card border border-decrease/40 bg-decrease/10 px-5 py-4 text-textSecondary" aria-live="polite">
          api is down: {error}
        </p>
      )}
      {!error && !streams && skeleton}
      {list?.length === 0 && empty}
      {list?.length === 0 && !empty && (
        <div id="empty" className="rounded-card border border-dashed border-secondaryStroke px-6 py-16 text-center" aria-live="polite">
          <p className="text-textSecondary">nobody is live</p>
          {livePublic && (
            <Link to="/live" className={buttonClassName('primary', 'mt-5')}>
              go live
            </Link>
          )}
        </div>
      )}
      <div id="list" className={cn('md:h-full', !list?.length && 'hidden')}>
        {children}
      </div>
    </>
  );
}

function MosaicTile({
  tile,
  total,
  place,
  fold = false,
  onEnter,
  onLeave
}: {
  tile: Tile<LiveStream>;
  total: number;
  place?: string;
  fold?: boolean;
  onEnter: (pointer: string) => void;
  onLeave: () => void;
}) {
  const { stream, rank, size } = tile;
  const lead = size === 'lead' || size === 'solo';
  const hovered = useHovered(stream.name);
  return (
    <li className={cn(place ?? cn(WALL[size], oddLast(rank, total) && ODD_LAST), 'relative min-w-0')} data-size={size}>
      <article
        id={`tile-${stream.name}`}
        data-featured={lead ? stream.name : undefined}
        className="group relative h-full overflow-hidden rounded-card border border-primaryStroke bg-black transition-[border-color] duration-150 focus-within:border-primaryBlue hover:border-primaryBlue bubble:border-transparent bubble:focus-within:border-primaryBlue bubble:hover:border-primaryBlue"
        onPointerEnter={(event) => onEnter(event.pointerType)}
        onPointerLeave={onLeave}
      >
        <Link
          to={watchPath(stream.name)}
          state={{ live: true }}
          aria-label={`watch ${stream.name}`}
          className="absolute inset-0 block outline-none"
          onFocus={() => onEnter('keyboard')}
          onBlur={onLeave}
        >
          <span className="absolute inset-0 transition-transform duration-300 ease-out group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100">
            <StreamPicture stream={stream} eager={rank <= 3} playing={lead || hovered} />
          </span>
          {!lead && <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />}
          {lead && <span aria-hidden className="absolute inset-0 bg-gradient-to-r from-black/45 via-transparent to-transparent" />}
        </Link>
        <span className="pointer-events-none absolute left-2.5 top-2.5 z-10 flex items-center gap-1.5">
          {lead ? (
            <LiveBadge />
          ) : (
            stream.since && (
              <span id={`tile-uptime-${stream.name}`} className={cn(PILL, 'px-1.5 text-xs tabular-nums')}>
                <span aria-hidden className="h-1.5 w-1.5 shrink-0 bg-increase bubble:rounded-avatar" />
                <Uptime since={stream.since} />
              </span>
            )
          )}
        </span>
        <ViewersPill
          name={stream.name}
          id={lead ? `viewers-${stream.name}` : `tile-viewers-${stream.name}`}
          short={lead ? false : 'phone'}
          className={cn('pointer-events-none absolute right-2.5 top-2.5 z-10', !lead && 'px-1.5 text-xs')}
        />
        {lead ? (
          <HeroCaption stream={stream} idPrefix="hero-" follow fold={fold} />
        ) : (
          <span className="pointer-events-none absolute inset-x-2.5 bottom-2.5 z-10 flex items-center gap-2 text-white">
            <Face stream={stream} className="h-7 w-7 border-white/20 text-xs max-md:hidden" />
            <span className="min-w-0 flex-1">
              <span className="block line-clamp-2 font-semibold leading-tight [overflow-wrap:anywhere] max-md:text-sm">{stream.name}</span>
              {stream.bio && <span className="block truncate text-xs text-white/75 max-md:hidden">{stream.bio}</span>}
            </span>
          </span>
        )}
      </article>
    </li>
  );
}

function NoMatches() {
  return (
    <div id="active-none" aria-live="polite" className="flex min-h-[420px] flex-col items-center justify-center gap-3 text-textSecondary max-md:min-h-[320px]">
      <RiSearchLine aria-hidden size={32} className="text-textTertiary" />
      <p>no streams found</p>
    </div>
  );
}

export function LiveWall({ live, streams, cap = HOME_WALL }: { live: Live; streams?: LiveStream[]; cap?: number }) {
  const shown = streams ?? live.ranked;
  const { cardHover } = live;
  const tiles = useMemo(() => wallTiles(shown ?? [], () => null, cap), [shown, cap]);
  return (
    <LiveState live={live} skeleton={<MosaicSkeleton />}>
      {tiles.length > 0 ? (
        <ul id="wall" className={cn(MOSAIC, WALL_GAP)}>
          {tiles.map((tile) => (
            <MosaicTile key={tile.stream.name} tile={tile} total={tiles.length} {...hoverOf(cardHover, tile.stream.name)} />
          ))}
        </ul>
      ) : (
        <NoMatches />
      )}
    </LiveState>
  );
}

const COLUMN = 'grid grid-cols-2 gap-3 md:h-full md:grid-rows-[minmax(0,1fr)_auto]';
const COLUMN_LEAD = 'col-span-2 max-md:aspect-square';
const COLUMN_TILE = 'aspect-video';
const COLUMN_COUNT = 3;

function ColumnBoxes({ id, className, children }: { id?: string; className?: string; children: (place: string, at: number) => ReactNode }) {
  return (
    <div id={id} aria-hidden={className === 'invisible' || undefined} className={cn(COLUMN, className)}>
      {Array.from({ length: COLUMN_COUNT }, (_, at) => children(at === 0 ? COLUMN_LEAD : COLUMN_TILE, at))}
    </div>
  );
}

function ColumnEmpty() {
  const livePublic = useAtomValue(flagsAtom).live_public;
  return (
    <div className="relative md:h-full">
      <ColumnBoxes className="invisible">{(place, at) => <div key={at} className={place} />}</ColumnBoxes>
      <div
        id="empty"
        aria-live="polite"
        className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-card border border-dashed border-secondaryStroke px-6 text-center"
      >
        <RiLiveLine aria-hidden size={32} className="text-textTertiary" />
        <p className="text-textSecondary">nobody is live</p>
        {livePublic && (
          <Link id="empty-go-live" to="/live" className={buttonClassName('primary', 'mt-2')}>
            go live
          </Link>
        )}
      </div>
    </div>
  );
}

export function LiveColumn({ live }: { live: Live }) {
  const { ranked, cardHover } = live;
  const tiles = useMemo(() => wallTiles(ranked ?? [], () => null, COLUMN_COUNT), [ranked]);
  return (
    <LiveState
      live={live}
      skeleton={
        <Skeleton id="loading" className="md:h-full">
          <ColumnBoxes>{(place, at) => <Bone key={at} className={cn(place, 'rounded-card')} />}</ColumnBoxes>
        </Skeleton>
      }
      empty={<ColumnEmpty />}
    >
      <ul id="home-streams" className={COLUMN}>
        {tiles.map((tile, at) => (
          <MosaicTile
            key={tile.stream.name}
            tile={tile}
            total={tiles.length}
            place={at === 0 ? COLUMN_LEAD : tiles.length === 2 ? 'col-span-2 aspect-[3/1] max-md:aspect-video' : COLUMN_TILE}
            fold
            {...hoverOf(cardHover, tile.stream.name)}
          />
        ))}
      </ul>
    </LiveState>
  );
}
