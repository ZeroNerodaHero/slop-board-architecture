import { RiPlayFill } from '@remixicon/react';
import { type CSSProperties, useState } from 'react';
import { createPortal } from 'react-dom';

import { type ChatVideo, type MediaGone, pictureSrc, shownSrc, whyGone } from '@/infra/chat-video';
import { type GoneMark, goneNow, useMediaAccess } from '@/infra/media-access';
import { mediaKey, type MediaItem, pictureItem } from '@/infra/media-gallery';
import { rowTiles, thumbWidth } from '@/infra/media-row';
import type { PictureSizes } from '@/infra/picture-size';
import { sealedSensitive } from '@/infra/sealed-urls';
import { Button } from '@/shared-components/Button';
import { useVideoPoster } from '@/shared-components/ChatVideoPlayer';
import { useMediaFlush, useMediaPending, useOpenMedia } from '@/shared-components/media-context';
import { MediaBox, SKELETON } from '@/shared-components/MediaBox';
import { MediaGoneNote } from '@/shared-components/MediaGoneNote';
import { MediaView } from '@/shared-components/MediaView';
import { cn } from '@/utils/cn';

const HEIGHT = { flush: 128, small: 64, normal: 96 } as const;

const TILE = 'relative flex shrink-0 overflow-hidden rounded-card';
const THUMB = cn(
  TILE,
  "border border-transparent after:pointer-events-none after:absolute after:inset-0 after:bg-black/25 after:opacity-0 after:transition-opacity after:duration-150 after:content-[''] hover:after:opacity-100 focus-visible:border-primaryBlue focus-visible:outline-none focus-visible:after:opacity-100"
);

function SensitiveTile({ id, label, style, onShow }: { id: string; label: string; style: CSSProperties; onShow: () => void }) {
  return (
    <span data-sensitive={id} style={style} className={cn(TILE, 'flex-col items-center justify-center gap-1', SKELETON)}>
      <span className="relative rounded-control bg-background/70 px-1 text-xs text-textPrimary">sensitive</span>
      <Button size="sm" className="relative" aria-label={label} onClick={onShow}>
        show
      </Button>
    </span>
  );
}

function GoneTile({ why, style }: { why: MediaGone; style: CSSProperties }) {
  return (
    <span style={style} className={TILE}>
      <MediaGoneNote why={why} className="m-0 h-full w-full justify-center px-1 text-center" />
    </span>
  );
}

function VideoTile({
  video,
  label,
  style,
  pending,
  onShow,
  onOpen
}: {
  video: ChatVideo;
  label: string;
  style: CSSProperties;
  pending: boolean;
  onShow: () => void;
  onOpen: (el: HTMLElement) => void;
}) {
  const { gone, sensitive, setSensitive, poster } = useVideoPoster(video, pending);
  if (gone) return <GoneTile why={gone} style={style} />;
  if (sensitive === false)
    return (
      <SensitiveTile
        id={video.id}
        label="show sensitive video"
        style={style}
        onShow={() => {
          setSensitive(true);
          onShow();
        }}
      />
    );
  return (
    <button
      type="button"
      data-chat-video-play=""
      data-row-video={video.id}
      disabled={pending}
      aria-label={label}
      style={style}
      onClick={(e) => onOpen(e.currentTarget)}
      className={cn(THUMB, 'items-center justify-center bg-black')}
    >
      <MediaBox src={poster} draggable={false} className="absolute inset-0" />
      <span aria-hidden className="relative flex h-8 w-8 items-center justify-center rounded-control border border-white/30 bg-black/70 text-white">
        <RiPlayFill size={18} />
      </span>
    </button>
  );
}

export function ChatMediaRow({ ids, video, sizes, small = false }: { ids: string[]; video?: ChatVideo | null; sizes?: PictureSizes; small?: boolean }) {
  const flush = useMediaFlush();
  const pending = useMediaPending();
  const openMedia = useOpenMedia();
  const access = useMediaAccess();
  const [gone, setGone] = useState<Record<string, GoneMark>>({});
  const [sensitive, setSensitive] = useState<Record<string, boolean>>(() => Object.fromEntries(ids.filter(sealedSensitive).map((id) => [id, false])));
  const [videoShown, setVideoShown] = useState(false);
  const [view, setView] = useState<{ at: number; host: HTMLElement } | null>(null);
  const tiles = rowTiles(ids, video, sizes);
  const height = flush ? HEIGHT.flush : small ? HEIGHT.small : HEIGHT.normal;
  const srcOf = (id: string) => (id in sensitive ? shownSrc(pictureSrc(id)) : pictureSrc(id));
  const failed = (id: string) =>
    void whyGone(srcOf(id)).then((w) => {
      if (w === 'sensitive') setSensitive((all) => (id in all ? all : { ...all, [id]: false }));
      else if (w) setGone((all) => ({ ...all, [id]: { why: w, access } }));
    });
  const shown = () => [...Object.keys(sensitive).filter((k) => sensitive[k]), ...(video && videoShown ? [video.poster] : [])];
  const items: MediaItem[] = tiles.map((tile) => (tile.kind === 'picture' ? pictureItem(tile.id, sizes) : { kind: 'video', video: tile.video }));
  const open = (i: number, el: HTMLElement) => {
    const item = items[i];
    if (item && openMedia?.(mediaKey(item), shown())) return;
    setView({ at: i, host: el.ownerDocument.body });
  };
  const count = tiles.length;
  return (
    <span
      data-chat-media-row={count}
      data-flush={flush || undefined}
      className={cn('flex w-fit max-w-full gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain', !flush && 'mt-1')}
    >
      {tiles.map((tile, i) => {
        const width = thumbWidth(tile.size, height);
        const style: CSSProperties = { height, width };
        if (tile.kind === 'video')
          return (
            <VideoTile
              key={mediaKey(items[i]!)}
              video={tile.video}
              label={`play video ${i + 1} of ${count}`}
              style={style}
              pending={pending}
              onShow={() => setVideoShown(true)}
              onOpen={(el) => open(i, el)}
            />
          );
        const id = tile.id;
        const why = goneNow(gone[id], access);
        if (why) return <GoneTile key={id} why={why} style={style} />;
        if (sensitive[id] === false)
          return <SensitiveTile key={id} id={id} label="show sensitive picture" style={style} onShow={() => setSensitive((all) => ({ ...all, [id]: true }))} />;
        return (
          <button
            key={id}
            type="button"
            data-row-picture={id}
            disabled={pending}
            aria-label={`open image ${i + 1} of ${count}`}
            style={style}
            onClick={(e) => open(i, e.currentTarget)}
            className={THUMB}
          >
            <MediaBox src={srcOf(id)} box={[width, height]} shape={tile.size} className="h-full w-full" onError={() => failed(id)} />
          </button>
        );
      })}
      {view &&
        createPortal(
          <MediaView
            items={items}
            at={view.at}
            shown={shown()}
            onStep={(by) => setView((cur) => (cur ? { ...cur, at: (cur.at + by + count) % count } : cur))}
            onClose={() => setView(null)}
          />,
          view.host
        )}
    </span>
  );
}
