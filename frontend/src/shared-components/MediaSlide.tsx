import { RiPauseFill, RiPlayFill, RiVolumeMuteFill, RiVolumeUpFill } from '@remixicon/react';
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';

import { clockOf } from '@/infra/chat-audio';
import { type MediaGone, posterSrc, videoSrc } from '@/infra/chat-video';
import { uncoveredSrc } from '@/infra/covered-pictures';
import { type MediaItem, mediaKey, type VideoLeft } from '@/infra/media-gallery';
import { PITCH } from '@/infra/media-glide';
import { Button } from '@/shared-components/Button';
import { MediaGoneNote } from '@/shared-components/MediaGoneNote';
import { NsfwCover } from '@/shared-components/NsfwCover';
import { RemovedTile } from '@/shared-components/RemovedTile';
import { Slider } from '@/shared-components/Slider';
import { CHIP, IconButton } from '@/shared-components/VideoControls';
import { useLeftVideo } from '@/shared-components/useLeftVideo';
import { cn } from '@/utils/cn';

export type Status = 'ok' | 'sensitive' | 'covered' | MediaGone;

const EDGE = 3;
const SPAN = 100 - 2 * EDGE;
const HIGH = `${SPAN}cqh`;
const HIGH_OVER_STRIP = `(${100 - EDGE}cqh - var(--strip))`;
const PRESS = 'active:scale-[0.97] motion-reduce:active:scale-100';
const WIDE = 16 / 9;
const TILE = 4 / 3;
const AT_END = 0.1;

function shapeOf(item: MediaItem): number | undefined {
  if (item.kind === 'picture') return item.ratio;
  return item.video.width && item.video.height ? item.video.width / item.video.height : undefined;
}

interface MediaSlideProps {
  item: MediaItem;
  open: boolean;
  by: number;
  moving: boolean;
  state: Status | undefined;
  taken: boolean;
  ratio: number | undefined;
  shown: boolean;
  roomy: boolean;
  touch: boolean;
  src: string | null;
  thumb: string | null;
  cover: string | null;
  onUncover: () => void;
  left: VideoLeft | undefined;
  onLoad: (src: string) => void;
  onSize: (w: number, h: number) => void;
  onError: (src: string) => void;
  onShow: () => void;
}

export function MediaSlide({ item, open, by, moving, state, taken, ratio, shown, roomy, touch, src, thumb, cover, onUncover, left, onLoad, onSize, onError, onShow }: MediaSlideProps) {
  const key = mediaKey(item) + (shown ? ':shown' : '');
  const high = roomy ? HIGH_OVER_STRIP : HIGH;
  const word = item.kind;
  const shape = ratio ?? shapeOf(item) ?? TILE;
  return (
    <div
      data-media-slide={open ? 'open' : 'near'}
      inert={!open}
      aria-hidden={!open || undefined}
      style={by === 0 ? undefined : { left: `calc(${by} * ${PITCH})` }}
      className={touch ? cn('absolute inset-y-0 left-0 flex w-full flex-col', !open && 'pointer-events-none') : 'contents'}
    >
      <div data-window-shade="" className="flex-1" />
      {taken ? (
        <div data-media-removed="" style={{ width: `min(${SPAN}cqw, calc(${high} * ${shape}))`, aspectRatio: shape }} className="shrink-0 self-center">
          <RemovedTile edge />
        </div>
      ) : cover !== null ? (
        <Covered cover={cover} word={word} shape={ratio ?? shapeOf(item)} high={high} video={item.kind === 'video'} onPress={onUncover} />
      ) : state === 'sensitive' ? (
        <span
          data-sensitive={mediaKey(item)}
          className="flex shrink-0 flex-col items-center gap-2 self-center rounded-card bg-backgroundTertiary px-8 py-10 text-sm text-textPrimary"
        >
          sensitive
          <Button size="sm" aria-label={`show sensitive ${word}`} onClick={onShow}>
            show
          </Button>
        </span>
      ) : state !== undefined && state !== 'ok' && state !== 'covered' ? (
        <MediaGoneNote why={state} className="mt-0 self-center px-4 py-3 text-sm" />
      ) : item.kind === 'picture' ? (
        <Picture key={key} open={open} src={src} thumb={thumb} ratio={ratio} guess={item.ratio} high={high} onLoad={onLoad} onSize={onSize} onError={onError} />
      ) : (
        <Video
          key={key}
          open={open}
          moving={moving}
          ok={state === 'ok'}
          touch={touch}
          src={uncoveredSrc(videoSrc(item.video.id))}
          poster={item.video.poster ? src : null}
          probe={src ?? posterSrc(item.video.poster)}
          ratio={ratio ?? shapeOf(item)}
          high={high}
          left={left}
          seconds={item.video.duration_ms ? item.video.duration_ms / 1000 : 0}
          onLoad={onLoad}
          onSize={onSize}
          onError={onError}
        />
      )}
      <div data-window-shade="" className="flex-1" />
      {roomy && <div className="h-[var(--strip)] shrink-0" />}
    </div>
  );
}

function Covered({ cover, word, shape: known, high, video, onPress }: { cover: string; word: string; shape: number | undefined; high: string; video: boolean; onPress: () => void }) {
  const [drawn, setDrawn] = useState<number>();
  const shape = known ?? drawn ?? TILE;
  return (
    <div style={{ width: `min(${SPAN}cqw, calc(${video ? `(${high} - 4.5rem)` : high} * ${shape}))` }} className="flex shrink-0 flex-col gap-3 self-center">
      <button
        type="button"
        data-media-covered=""
        aria-label={`show nsfw ${word}`}
        onClick={onPress}
        style={{ aspectRatio: shape }}
        className={cn('relative block w-full cursor-pointer outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white', video && 'rounded-card')}
      >
        <span className="absolute inset-0 rounded-[inherit]">
          <NsfwCover cover={cover} onLoad={(img) => setDrawn(img.naturalWidth / img.naturalHeight || undefined)} />
        </span>
      </button>
      {video && <div className="h-12" />}
    </div>
  );
}

interface PictureProps {
  open: boolean;
  src: string | null;
  thumb: string | null;
  ratio: number | undefined;
  guess: number | undefined;
  high: string;
  onLoad: (src: string) => void;
  onSize: (w: number, h: number) => void;
  onError: (src: string) => void;
}

function Picture({ open, src, thumb, ratio, guess, high, onLoad, onSize, onError }: PictureProps) {
  const [near] = useState(!open);
  const [early] = useState(near || thumb !== null);
  const [ready, setReady] = useState(false);
  const [small, setSmall] = useState<number>();
  const waits = early && !ready;
  const shape = ratio ?? (early ? (guess ?? small ?? (near ? 1 : undefined)) : undefined);
  return (
    <div
      style={shape === undefined ? undefined : { width: `min(${SPAN}cqw, calc(${high} * ${shape}))`, aspectRatio: waits ? shape : undefined }}
      className={cn('shrink-0 self-center', early && 'relative', shape === undefined && 'invisible')}
    >
      {waits && (
        <span data-media-waits="" className="absolute inset-0 block bg-white/10">
          {thumb && (
            <img
              src={thumb}
              alt=""
              draggable={false}
              onLoad={(e) => setSmall(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || undefined)}
              onError={(e) => (e.currentTarget.hidden = true)}
              className="block h-full w-full"
            />
          )}
        </span>
      )}
      <img
        src={src ?? undefined}
        alt=""
        data-media-picture={open ? '' : undefined}
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget;
          if (!src) return;
          onLoad(src);
          onSize(img.naturalWidth, img.naturalHeight);
          const done = () => setReady(true);
          if (early) void img.decode().then(done, done);
        }}
        onError={() => src && onError(src)}
        className={cn('block w-full', early && 'relative', waits && 'opacity-0')}
      />
    </div>
  );
}

interface VideoProps {
  open: boolean;
  moving: boolean;
  ok: boolean;
  touch: boolean;
  src: string;
  poster: string | null;
  probe: string;
  ratio: number | undefined;
  high: string;
  left: VideoLeft | undefined;
  seconds: number;
  onLoad: (src: string) => void;
  onSize: (w: number, h: number) => void;
  onError: (src: string) => void;
}

function Video({ open, moving, ok, touch, src, poster, probe, ratio: known, high, left, seconds, onLoad, onSize, onError }: VideoProps) {
  const video = useRef<HTMLVideoElement | null>(null);
  useLeftVideo(video);
  const [early] = useState(!open);
  const wanted = open && ok;
  const [live, setLive] = useState(wanted && !moving);
  const [seen, setSeen] = useState(false);
  const ratio = known ?? (early ? WIDE : undefined);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [now, setNow] = useState(left?.second ?? 0);
  const [length, setLength] = useState(seconds);
  if (!moving && live !== wanted) {
    setLive(wanted);
    setSeen(false);
    setPlaying(false);
    setMuted(false);
    setNow(left?.second ?? 0);
  }
  const fit = ratio === undefined ? undefined : { width: `min(${SPAN}cqw, calc((${high} - 4.5rem) * ${ratio}))` };

  useLayoutEffect(() => {
    const el = video.current;
    if (!el) return;
    if (left?.second) el.currentTime = left.second;
    if (left && !left.playing) return;
    void el.play().catch(() => {
      if (!el.isConnected) return;
      el.muted = true;
      setMuted(true);
      void el.play().catch(() => setPlaying(false));
    });
  }, [live]);

  const firstFrame = (el: HTMLVideoElement) => {
    if (seen || !touch) return;
    const show = () => setSeen(true);
    if (!el.paused && 'requestVideoFrameCallback' in el) el.requestVideoFrameCallback(show);
    else requestAnimationFrame(() => requestAnimationFrame(show));
  };

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (!el.paused) return el.pause();
    const end = el.duration || length;
    if (end > 0 && el.currentTime > end - AT_END) el.currentTime = 0;
    void el.play().catch(() => setPlaying(false));
  };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== ' ' && e.key !== 'k') return;
    if (e.target instanceof Element && e.target.closest('button, [role="slider"]')) return;
    e.preventDefault();
    toggle();
  };

  const ask = <img src={probe} alt="" aria-hidden className="hidden" onLoad={() => onLoad(probe)} onError={() => onError(probe)} />;
  if (!early && !ok) return ask;
  const cover = touch && poster !== null;
  return (
    <div className={cn('flex shrink-0 flex-col items-center gap-3 self-center', touch && 'relative')} style={fit} onKeyDown={live ? keys : undefined}>
      {live ? (
        <video
          ref={video}
          id="chat-video-view"
          src={src}
          poster={poster ?? undefined}
          playsInline
          preload="auto"
          aria-label="video"
          style={{ aspectRatio: ratio }}
          onClick={toggle}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            onSize(el.videoWidth, el.videoHeight);
            if (Number.isFinite(el.duration) && el.duration > 0) setLength(el.duration);
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setLength(d);
          }}
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPlaying={(e) => firstFrame(e.currentTarget)}
          onSeeked={(e) => firstFrame(e.currentTarget)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
          className={cn('block w-full rounded-card bg-black', ratio === undefined && 'invisible')}
        />
      ) : (
        <span className="block w-full rounded-card bg-black" style={{ aspectRatio: ratio }} />
      )}
      {live ? (
        <div data-media-controls="" className={cn(CHIP, 'h-12 w-full min-w-[min(17rem,94cqw)] max-w-[28rem] gap-2 px-1.5')}>
          <IconButton id="chat-video-play" label={playing ? 'pause' : 'play'} tipAt="above-left" className={cn('h-9 w-9', PRESS)} onClick={toggle}>
            {playing ? <RiPauseFill aria-hidden size={20} /> : <RiPlayFill aria-hidden size={20} />}
          </IconButton>
          <span id="chat-video-now" className="shrink-0 text-xs tabular-nums">
            {clockOf(now * 1000)}
          </span>
          <Slider
            id="chat-video-scrub"
            ariaLabel="seek"
            tone="player"
            value={length > 0 ? Math.min(now, length) : 0}
            max={length > 0 ? length : 1}
            step={0.1}
            format={(v) => clockOf(v * 1000)}
            className="min-w-0 flex-1"
            onChange={(v) => {
              const el = video.current;
              if (!el) return;
              el.currentTime = v;
              setNow(v);
            }}
          />
          <span id="chat-video-length" className="shrink-0 text-xs tabular-nums">
            {clockOf(length * 1000)}
          </span>
          <IconButton
            id="chat-video-mute"
            label={muted ? 'unmute' : 'mute'}
            tipAt="above-right"
            active={muted}
            className={cn('h-9 w-9', PRESS)}
            onClick={() => {
              const el = video.current;
              if (el) el.muted = !el.muted;
            }}
          >
            {muted ? <RiVolumeMuteFill aria-hidden size={20} /> : <RiVolumeUpFill aria-hidden size={20} />}
          </IconButton>
        </div>
      ) : (
        <div className="h-12" />
      )}
      {open && !ok && poster === null && ask}
      {(cover || !live) && (
        <div style={{ aspectRatio: ratio }} className="pointer-events-none absolute inset-x-0 top-0">
          {poster !== null && (
            <img
              src={poster}
              alt=""
              data-media-cover=""
              draggable={false}
              onLoad={(e) => {
                onLoad(poster);
                if (known === undefined) onSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
              }}
              onError={() => onError(poster)}
              className={cn('block h-full w-full rounded-card object-contain', live && seen && 'invisible')}
            />
          )}
          {!live && (
            <span
              data-media-play=""
              className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-control border border-white/30 bg-black/70 text-white"
            >
              <RiPlayFill aria-hidden size={26} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}
