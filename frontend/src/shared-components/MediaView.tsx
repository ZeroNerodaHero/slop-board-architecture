import { RiCloseLine, RiDownloadLine, RiPauseFill, RiPlayFill, RiVolumeMuteFill, RiVolumeUpFill } from '@remixicon/react';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { clockOf } from '@/infra/chat-audio';
import { type MediaGone, pictureSrc, posterSrc, shownSrc, videoSrc, whyGone } from '@/infra/chat-video';
import { isBlobUrl, sealedSensitive } from '@/infra/sealed-urls';
import { DOWNLOAD_FORMATS, type DownloadFormat } from '@/infra/media-download';
import { type MediaItem, mediaKey } from '@/infra/media-gallery';
import { listenSteps } from '@/infra/media-steps';
import { downloadMedia } from '@/infra/media-save';
import { thumbSrc } from '@/infra/thumb';
import { wasLoaded } from '@/infra/media-cache';
import { Button } from '@/shared-components/Button';
import { clock } from '@/shared-components/ChatLine';
import { MediaGoneNote } from '@/shared-components/MediaGoneNote';
import { MediaStrip, STRIP_ROOM, type TileSrc } from '@/shared-components/MediaStrip';
import { Face } from '@/shared-components/Face';
import { useLineInUse } from '@/shared-components/line-in-use';
import { MenuButton } from '@/shared-components/MenuButton';
import { SHEET_CLOSE, useSheetBack } from '@/shared-components/MobileSheet';
import { Slider } from '@/shared-components/Slider';
import { Tooltip } from '@/shared-components/Tooltip';
import { CHIP, CHIP_BUTTON, ControlTip, IconButton } from '@/shared-components/VideoControls';
import { useLeftVideo } from '@/shared-components/useLeftVideo';
import { cn } from '@/utils/cn';

interface MediaViewProps {
  items: MediaItem[];
  at: number;
  shown?: readonly string[];
  loop?: boolean;
  more?: boolean;
  thumbs?: boolean;
  onStep?: (by: number) => void;
  onClose: () => void;
}

type Status = 'ok' | 'sensitive' | MediaGone;

const EDGE = 3;
const SPAN = 100 - 2 * EDGE;
const HIGH = `${SPAN}cqh`;
const HIGH_OVER_STRIP = `(${100 - EDGE}cqh - var(--strip))`;
const PRESS = 'active:scale-[0.97] motion-reduce:active:scale-100';
const TOP_BUTTON = cn(CHIP_BUTTON, 'h-10 w-10 justify-center', PRESS);
const OPEN_FIRST_MS = 1000;

const shownKey = (item: MediaItem) => (item.kind === 'picture' ? item.id : item.video.poster);
const isSealedSensitive = (item: MediaItem) => sealedSensitive(shownKey(item)) || (item.kind === 'video' && sealedSensitive(item.video.id));

export function MediaView({ items, at, shown: shownAtFirst = [], loop = true, more = false, thumbs = false, onStep, onClose }: MediaViewProps) {
  useLineInUse(true);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBeside = useRef(false);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const [status, setStatus] = useState<Record<string, Status>>(() =>
    Object.fromEntries(
      items.flatMap((i): [string, Status][] => {
        if (i.kind === 'video' && isBlobUrl(i.video.id)) return [[mediaKey(i), 'ok']];
        return isSealedSensitive(i) && !shownAtFirst.includes(shownKey(i)) ? [[mediaKey(i), 'sensitive']] : [];
      })
    )
  );
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set(shownAtFirst));
  const [note, setNote] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(() => new Set());
  const [noThumb, setNoThumb] = useState<ReadonlySet<string>>(() => new Set());
  const [late, setLate] = useState(false);
  const [turn, setTurn] = useState(0);
  const many = (items.length > 1 || more) && !!onStep;
  const [roomy, setRoomy] = useState(many);
  if (many && !roomy) setRoomy(true);
  const high = roomy ? HIGH_OVER_STRIP : HIGH;
  const count = `${at + 1} / ${items.length}${more ? '+' : ''}`;
  const item = items[at];
  const key = item === undefined ? undefined : mediaKey(item);
  const ratio = key === undefined ? undefined : ratios[key];
  const state = key === undefined ? undefined : status[key];
  const word = item?.kind === 'video' ? 'video' : 'picture';
  const isShown = item !== undefined && shown.has(shownKey(item));

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

  const close = () => dialogRef.current?.close();
  useSheetBack(close, true, false, undefined, true);
  const beside = (target: EventTarget) =>
    target instanceof Element && !target.closest('button, a, img, video, [role="menu"], [role="slider"], [data-sensitive], [data-media-controls], [data-media-strip]');
  const measured = (k: string, w: number, h: number) => {
    if (w && h) setRatios((all) => (all[k] === w / h ? all : { ...all, [k]: w / h }));
  };
  const load = (src: string) => setLoaded((all) => (all.has(src) ? all : new Set(all).add(src)));
  const mark = (k: string, s: Status) => setStatus((all) => (all[k] === s ? all : { ...all, [k]: s }));
  const failed = (k: string, src: string) =>
    void whyGone(src).then((why) => {
      if (why) mark(k, why);
    });
  const show = () => {
    if (!item || key === undefined) return;
    dialogRef.current?.focus();
    setShown((all) => new Set(all).add(shownKey(item)));
    setStatus((all) => {
      const next = { ...all };
      delete next[key];
      return next;
    });
  };
  const pictureUrl = (id: string) => (shown.has(id) ? shownSrc(pictureSrc(id)) : pictureSrc(id));
  const posterUrl = (poster: string) => (shown.has(poster) ? shownSrc(posterSrc(poster)) : posterSrc(poster));

  const stillUrl = (i: MediaItem) => (i.kind === 'picture' ? pictureUrl(i.id) : i.video.poster ? posterUrl(i.video.poster) : null);

  const settled = late || state !== undefined || loaded.size > 0;
  if (settled && !late) setLate(true);
  useEffect(() => {
    if (late) return;
    const t = setTimeout(() => setLate(true), OPEN_FIRST_MS);
    return () => clearTimeout(t);
  }, [late]);

  const tileUrl = (i: MediaItem): TileSrc => {
    const src = stillUrl(i);
    if (!src || isBlobUrl(src)) return src;
    if (thumbs && !noThumb.has(shownKey(i))) return settled ? thumbSrc(i.kind === 'picture' ? pictureSrc(i.id) : posterSrc(i.video.poster), 160) : 'soon';
    return loaded.has(src) || wasLoaded(src) ? src : null;
  };

  const step = (by: number) => {
    setTurn(by);
    onStep?.(by);
  };
  const latestStep = useRef(step);
  useLayoutEffect(() => {
    latestStep.current = step;
  });
  useEffect(() => {
    if (many && dialogRef.current) return listenSteps(dialogRef.current, (by) => latestStep.current(by));
  }, [many]);

  const beyond = many && settled ? [-1, 1].flatMap((by) => items[loop ? (at + by + items.length) % items.length : at + by] ?? []) : [];
  useEffect(() => {
    for (const near of beyond) {
      const k = mediaKey(near);
      const src = stillUrl(near);
      if (k === key || !src || (status[k] !== undefined && status[k] !== 'ok')) continue;
      const img = new Image();
      img.onload = () => {
        load(src);
        if (near.kind === 'picture') measured(k, img.naturalWidth, img.naturalHeight);
        else mark(k, 'ok');
      };
      img.onerror = () => failed(k, src);
      img.src = src;
    }
  }, [beyond.map(mediaKey).join()]);

  const download = async (format: DownloadFormat) => {
    if (!item) return;
    const src = item.kind === 'picture' ? pictureUrl(item.id) : videoSrc(item.video.id);
    const id = item.kind === 'picture' ? item.id : item.video.id;
    try {
      const done = await downloadMedia(src, id, item.kind === 'picture' ? format : 'original');
      if (done === 'original') setNote(`could not make a ${format}. saved the original`);
    } catch {
      setNote('could not download that');
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id="chat-picture-view"
      tabIndex={-1}
      aria-label={many ? `${word} ${at + 1} of ${items.length}${more ? '+' : ''}` : word}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onPointerDown={(e) => {
        pressedBeside.current = beside(e.target);
      }}
      onClick={(e) => {
        if (pressedBeside.current && beside(e.target)) close();
      }}
      onKeyDown={(e) => {
        if (!many || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        if (e.target instanceof Element && e.target.closest('[role="slider"], [role="menu"]')) return;
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      }}
      className={cn(
        'fixed inset-0 m-0 hidden outline-none h-auto w-auto max-h-none max-w-none flex-col overflow-hidden border-0 bg-neutral-700/85 p-0 backdrop:bg-transparent open:flex [container-type:size]',
        roomy && STRIP_ROOM
      )}
    >
      <div data-window-shade="" className="flex-1" />
      {item &&
        key !== undefined &&
        (state === 'sensitive' ? (
          <span
            data-sensitive={key}
            className="flex shrink-0 flex-col items-center gap-2 self-center rounded-card bg-backgroundTertiary px-8 py-10 text-sm text-textPrimary"
          >
            sensitive
            <Button size="sm" aria-label={`show sensitive ${word}`} onClick={show}>
              show
            </Button>
          </span>
        ) : state !== undefined && state !== 'ok' ? (
          <MediaGoneNote why={state} className="mt-0 self-center px-4 py-3 text-sm" />
        ) : item.kind === 'picture' ? (
          <img
            key={key + (isShown ? ':shown' : '')}
            src={pictureUrl(item.id)}
            alt=""
            data-media-picture=""
            draggable={false}
            onLoad={(e) => {
              load(pictureUrl(item.id));
              measured(key, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
            }}
            onError={() => failed(key, pictureUrl(item.id))}
            style={ratio === undefined ? undefined : { width: `min(${SPAN}cqw, calc(${high} * ${ratio}))` }}
            className={cn('shrink-0 self-center', ratio === undefined && 'invisible')}
          />
        ) : (
          <>
            {state !== 'ok' && (
              <img
                key={`probe:${key}:${isShown}`}
                src={posterUrl(item.video.poster)}
                alt=""
                aria-hidden
                className="hidden"
                onLoad={() => {
                  load(posterUrl(item.video.poster));
                  mark(key, 'ok');
                }}
                onError={() => failed(key, posterUrl(item.video.poster))}
              />
            )}
            {state === 'ok' && (
              <VideoStage
                key={key}
                src={videoSrc(item.video.id)}
                poster={item.video.poster ? posterUrl(item.video.poster) : undefined}
                ratio={ratio ?? (item.video.width && item.video.height ? item.video.width / item.video.height : undefined)}
                high={high}
                seconds={item.video.duration_ms ? item.video.duration_ms / 1000 : 0}
                onSize={(w, h) => measured(key, w, h)}
              />
            )}
          </>
        ))}
      <div data-window-shade="" className="flex-1" />
      {roomy && <div className="h-[var(--strip)] shrink-0" />}
      {item?.sender && (
        <span id="chat-media-sender" className={cn(CHIP, 'pointer-events-none absolute left-3 top-3 inline-flex h-10 max-w-[calc(100%-9rem)] items-center gap-2 pl-1.5 pr-3')}>
          <Face name={item.sender.from} version={item.sender.avatar} className="h-7 w-7 shrink-0 text-xs" />
          <span className="min-w-0 truncate py-1 leading-none [text-box:trim-both_cap_alphabetic]">{item.sender.from}</span>
          {item.sender.at > 0 && <span className="shrink-0 text-xs font-normal leading-none tabular-nums text-white/70 [text-box:trim-both_cap_alphabetic]">{clock(item.sender.at)}</span>}
        </span>
      )}
      {item?.kind === 'picture' ? (
        <MenuButton
          id="chat-media-download"
          menuId="chat-media-download-menu"
          label="download"
          boxed
          className={cn(TOP_BUTTON, 'absolute right-14 top-3')}
          items={DOWNLOAD_FORMATS.map((format) => ({ key: format, id: `chat-media-download-${format}`, label: format, onPick: () => void download(format) }))}
        >
          <RiDownloadLine aria-hidden size={22} />
        </MenuButton>
      ) : item?.kind === 'video' ? (
        <Tooltip content="download">
          <button
            type="button"
            id="chat-media-download"
            aria-label="download"
            className={cn(TOP_BUTTON, 'absolute right-14 top-3')}
            onClick={() => void download('original')}
          >
            <RiDownloadLine aria-hidden size={22} />
          </button>
        </Tooltip>
      ) : null}
      <button type="button" id="chat-picture-close" aria-label="close" className={cn(TOP_BUTTON, 'group/control absolute right-3 top-3', SHEET_CLOSE)} onClick={close}>
        <RiCloseLine aria-hidden size={24} />
        <ControlTip at="below-right">close</ControlTip>
      </button>
      {note && (
        <span id="chat-media-note" role="status" className={cn(CHIP, 'pointer-events-none absolute left-1/2 top-16 -translate-x-1/2 px-3 text-xs')}>
          {note}
        </span>
      )}
      {many && (
        <MediaStrip
          items={items}
          at={at}
          loop={loop}
          more={more}
          turn={turn}
          count={count}
          lookOf={(i) => {
            const s = status[mediaKey(i)];
            return s === undefined || s === 'ok' ? 'picture' : s === 'sensitive' ? s : 'gone';
          }}
          srcOf={tileUrl}
          onError={(i) => {
            const src = stillUrl(i);
            setNoThumb((all) => new Set(all).add(shownKey(i)));
            if (src && mediaKey(i) !== key) failed(mediaKey(i), src);
          }}
          onStep={step}
        />
      )}
    </dialog>
  );
}

interface VideoStageProps {
  src: string;
  poster: string | undefined;
  ratio: number | undefined;
  high: string;
  seconds: number;
  onSize: (w: number, h: number) => void;
}

function VideoStage({ src, poster, ratio, high, seconds, onSize }: VideoStageProps) {
  const video = useRef<HTMLVideoElement | null>(null);
  useLeftVideo(video);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(seconds);
  const fit = ratio === undefined ? undefined : { width: `min(${SPAN}cqw, calc((${high} - 4.5rem) * ${ratio}))` };

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    void el.play().catch(() => {
      if (!el.isConnected) return;
      el.muted = true;
      setMuted(true);
      void el.play().catch(() => setPlaying(false));
    });
  }, []);

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setPlaying(false));
    else el.pause();
  };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== ' ' && e.key !== 'k') return;
    if (e.target instanceof Element && e.target.closest('button, [role="slider"]')) return;
    e.preventDefault();
    toggle();
  };

  return (
    <div className="flex shrink-0 flex-col items-center gap-3 self-center" style={fit} onKeyDown={keys}>
      <video
        ref={video}
        id="chat-video-view"
        src={src}
        poster={poster}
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
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        className={cn('block w-full rounded-card bg-black', ratio === undefined && 'invisible')}
      />
      <div data-media-controls="" className={cn(CHIP, 'h-12 w-full min-w-[17rem] max-w-[28rem] gap-2 px-1.5')}>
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
    </div>
  );
}
