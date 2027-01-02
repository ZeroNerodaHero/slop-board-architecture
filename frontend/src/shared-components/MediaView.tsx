import { RiCloseLine, RiDownloadLine } from '@remixicon/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { pictureSrc, posterSrc, shownSrc, videoSrc, whyGone } from '@/infra/chat-video';
import { coverOf, isCovered, uncover, uncoveredSrc, useCoveredPictures } from '@/infra/covered-pictures';
import { isRemoved, useRemovedPictures } from '@/infra/removed-pictures';
import { isBlobUrl, sealedSensitive } from '@/infra/sealed-urls';
import { DOWNLOAD_FORMATS, type DownloadFormat } from '@/infra/media-download';
import { type MediaItem, mediaKey, type VideoLeft } from '@/infra/media-gallery';
import { type MediaGlide, mediaGlide, motionAt, placesOf, restAt } from '@/infra/media-glide';
import { listenSteps, type Step } from '@/infra/media-steps';
import { type StripSpot, stripSpot } from '@/infra/media-strip';
import { downloadMedia } from '@/infra/media-save';
import { thumbSrc } from '@/infra/thumb';
import { wasLoaded } from '@/infra/media-cache';
import { loadedCopy } from '@/infra/small-copy';
import { clock } from '@/shared-components/ChatLine';
import { MediaSlide, type Status } from '@/shared-components/MediaSlide';
import { MediaStrip, STRIP_ROOM, type TileSrc } from '@/shared-components/MediaStrip';
import { Face } from '@/shared-components/Face';
import { useLineInUse } from '@/shared-components/line-in-use';
import { MenuButton } from '@/shared-components/MenuButton';
import { SHEET_CLOSE, useSheetBack } from '@/shared-components/MobileSheet';
import { Tooltip } from '@/shared-components/Tooltip';
import { CHIP, CHIP_BUTTON, ControlTip } from '@/shared-components/VideoControls';
import { cn } from '@/utils/cn';

interface MediaViewProps {
  items: MediaItem[];
  at: number;
  shown?: readonly string[];
  loop?: boolean;
  more?: boolean;
  thumbs?: boolean;
  left?: VideoLeft;
  onStep?: (by: number) => void;
  onClose: (left?: VideoLeft) => void;
}

const PRESS = 'active:scale-[0.97] motion-reduce:active:scale-100';
const TOP_BUTTON = cn(CHIP_BUTTON, 'h-10 w-10 justify-center', PRESS);
const OPEN_FIRST_MS = 1000;
const PAUSED: VideoLeft = { second: 0, playing: false };

const canTouch = () => typeof window !== 'undefined' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
const stands = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const isTaken = (item: MediaItem) => (item.kind === 'picture' ? isRemoved(pictureSrc(item.id)) : isRemoved(videoSrc(item.video.id)) || isRemoved(posterSrc(item.video.poster)));
const faceOf = (item: MediaItem) => (item.kind === 'picture' ? pictureSrc(item.id) : videoSrc(item.video.id));
const shownKey = (item: MediaItem) => (item.kind === 'picture' ? item.id : item.video.poster);
const isSealedSensitive = (item: MediaItem) => sealedSensitive(shownKey(item)) || (item.kind === 'video' && sealedSensitive(item.video.id));

export function MediaView({ items, at, shown: shownAtFirst = [], loop = true, more = false, thumbs = false, left, onStep, onClose }: MediaViewProps) {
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
  const count = `${at + 1} / ${items.length}${more ? '+' : ''}`;
  const item = items[at];
  const key = item === undefined ? undefined : mediaKey(item);
  useRemovedPictures();
  useCoveredPictures();
  const hidden = item !== undefined && isCovered(faceOf(item));
  const [uncovered, setUncovered] = useState<string | null>(null);
  const taken = item !== undefined && isTaken(item);
  const stateOf = (i: MediaItem) => isTaken(i) ? 'removed' : isCovered(faceOf(i)) ? 'covered' : status[mediaKey(i)] ?? (isSealedSensitive(i) && !shown.has(shownKey(i)) ? 'sensitive' : undefined);
  const state = item && stateOf(item);
  const word = item?.kind === 'video' ? 'video' : 'picture';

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
    target instanceof Element && !target.closest('button, a, img, video, [role="menu"], [role="slider"], [data-sensitive], [data-media-controls], [data-media-strip], [data-removed-tile]');
  const showCovered = () => {
    if (!item) return;
    dialogRef.current?.focus();
    setUncovered(key ?? null);
    uncover(faceOf(item));
  };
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
  const pictureUrl = (id: string) => (shown.has(id) ? shownSrc(pictureSrc(id)) : uncoveredSrc(pictureSrc(id)));
  const posterUrl = (poster: string) => (shown.has(poster) ? shownSrc(posterSrc(poster)) : uncoveredSrc(posterSrc(poster)));

  const stillUrl = (i: MediaItem) => (i.kind === 'picture' ? pictureUrl(i.id) : i.video.poster ? posterUrl(i.video.poster) : null);

  const settled = late || state !== undefined || loaded.size > 0;
  if (settled && !late) setLate(true);
  useEffect(() => {
    if (late) return;
    const t = setTimeout(() => setLate(true), OPEN_FIRST_MS);
    return () => clearTimeout(t);
  }, [late]);

  const tileUrl = (i: MediaItem): TileSrc => {
    if (isCovered(faceOf(i))) return coverOf(faceOf(i));
    const src = stillUrl(i);
    if (!src || isBlobUrl(src)) return src;
    if (thumbs && !noThumb.has(shownKey(i))) return settled ? thumbSrc(uncoveredSrc(i.kind === 'picture' ? pictureSrc(i.id) : posterSrc(i.video.poster)), 160) : 'soon';
    return loaded.has(src) ? src : loadedCopy(src);
  };

  const step = (by: number) => {
    setTurn(by);
    onStep?.(by);
  };

  const [touch, setTouch] = useState(canTouch);
  const [spotWas, setSpotWas] = useState<StripSpot>(() => ({ at, key, place: 0, by: 0 }));
  const spot = stripSpot(spotWas, at, key, items.length, loop, turn);
  if (spot !== spotWas) setSpotWas(spot);
  const [motionWas, setMotion] = useState(() => restAt(0));
  const motion = motionAt(motionWas, spot.place);
  if (motion !== motionWas) setMotion(motion);

  const besideOf = (by: number) => {
    const to = at + by;
    return at < 0 ? undefined : items[loop && many ? ((to % items.length) + items.length) % items.length : to];
  };
  const trackRef = useRef<HTMLDivElement | null>(null);
  const glide = useRef<MediaGlide | null>(null);
  const paused = useRef<HTMLVideoElement | null>(null);
  const goOn = () => {
    const video = paused.current;
    if (!video?.isConnected || !video.closest('[data-media-slide="open"]')) return;
    paused.current = null;
    void video.play().catch(() => undefined);
  };
  const latest = useRef({ step, besideOf, place: spot.place });
  useLayoutEffect(() => {
    latest.current = { step, besideOf, place: spot.place };
  });
  useEffect(() => {
    const track = trackRef.current;
    if (!many || !dialogRef.current || !track) return;
    const stepOn = (by: number) => latest.current.step(by);
    const hand = mediaGlide(track, {
      has: (by) => latest.current.besideOf(by) !== undefined,
      still: stands,
      touched: () => flushSync(() => setTouch(true)),
      away: () => {
        const video = track.querySelector('video');
        if (!video || video.paused) return;
        paused.current = video;
        video.pause();
      },
      ask: stepOn,
      go: (by: Step, lean, glides) => {
        flushSync(() => {
          if (glides) setMotion((was) => ({ ...was, goal: was.place + by, moving: true, lean }));
          stepOn(by);
        });
        goOn();
      },
      back: goOn,
      lean: (lean) => setMotion((was) => ({ ...was, lean })),
      land: () => {
        flushSync(() => setMotion((was) => (was.moving || was.origin !== was.place ? restAt(was.place) : was)));
        goOn();
        paused.current = null;
      }
    });
    hand.placed(latest.current.place);
    glide.current = hand;
    const unlisten = listenSteps(dialogRef.current, stepOn, hand);
    return () => {
      unlisten();
      hand.end();
      glide.current = null;
    };
  }, [many]);
  useLayoutEffect(() => glide.current?.placed(spot.place), [spot.place]);

  const slides = (touch && many ? placesOf(motion) : [spot.place]).flatMap((place) => {
    const slide = besideOf(place - spot.place);
    return slide ? [{ place, slide }] : [];
  });

  const beyond = many && settled && !touch ? [-1, 1].flatMap((by) => besideOf(by) ?? []) : [];
  useEffect(() => {
    for (const near of beyond) {
      const k = mediaKey(near);
      const src = stillUrl(near);
      if (k === key || !src || isTaken(near) || isCovered(faceOf(near)) || (status[k] !== undefined && status[k] !== 'ok')) continue;
      const img = new Image();
      img.onload = () => {
        load(src);
        if (near.kind === 'picture') measured(k, img.naturalWidth, img.naturalHeight);
        else mark(k, 'ok');
      };
      img.onerror = () => failed(k, src);
      img.src = src;
    }
  }, [beyond.map((near) => `${mediaKey(near)}${isCovered(faceOf(near))}`).join()]);

  const download = async (format: DownloadFormat) => {
    if (!item) return;
    const src = item.kind === 'picture' ? pictureUrl(item.id) : uncoveredSrc(videoSrc(item.video.id));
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
        const video = trackRef.current?.querySelector<HTMLVideoElement>('[data-media-slide="open"] video');
        onClose(video ? { second: video.currentTime, playing: !video.paused || paused.current === video } : left);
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
      <div ref={trackRef} data-media-track="" className={touch && many ? 'absolute inset-0' : 'contents'}>
        {slides.map(({ place, slide }) => {
          const k = mediaKey(slide);
          const cover = isCovered(faceOf(slide)) ? coverOf(faceOf(slide)) : null;
          const src = cover === null ? stillUrl(slide) : null;
          const held = slide.kind === 'picture' && src && !wasLoaded(src) ? loadedCopy(src) : null;
          const small = thumbs && settled && slide.kind === 'picture' && !isBlobUrl(pictureSrc(slide.id)) && coverOf(pictureSrc(slide.id)) === null && !noThumb.has(slide.id);
          return (
            <MediaSlide
              key={place}
              item={slide}
              open={place === spot.place}
              by={place - motion.origin}
              moving={motion.moving}
              state={stateOf(slide)}
              taken={isTaken(slide)}
              ratio={ratios[k]}
              shown={shown.has(shownKey(slide))}
              roomy={roomy}
              touch={touch && many}
              src={place === spot.place || settled ? src : null}
              cover={cover}
              onUncover={showCovered}
              left={place !== spot.place ? undefined : uncovered === k ? PAUSED : left}
              thumb={held ?? (small ? thumbSrc(pictureSrc(slide.id), 160) : null)}
              onLoad={(from) => {
                load(from);
                if (slide.kind === 'video') mark(k, 'ok');
              }}
              onSize={(w, h) => measured(k, w, h)}
              onError={(from) => failed(k, from)}
              onShow={show}
            />
          );
        })}
      </div>
      {item?.sender && (
        <span
          id="chat-media-sender"
          className={cn(CHIP, 'pointer-events-none absolute left-3 top-3 inline-flex h-10 max-w-[calc(100%-9rem)] items-center gap-2 pl-1.5 pr-3')}
        >
          <Face name={item.sender.from} version={item.sender.avatar} className="h-7 w-7 shrink-0 text-xs" />
          <span className="min-w-0 truncate py-1 leading-none [text-box:trim-both_cap_alphabetic]">{item.sender.from}</span>
          {item.sender.at > 0 && (
            <span className="shrink-0 text-xs font-normal leading-none tabular-nums text-white/70 [text-box:trim-both_cap_alphabetic]">{clock(item.sender.at)}</span>
          )}
        </span>
      )}
      {taken || hidden ? null : item?.kind === 'picture' ? (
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
            const s = stateOf(i);
            return isTaken(i) ? 'removed' : s === undefined || s === 'ok' ? 'picture' : s === 'covered' ? 'covered' : s === 'sensitive' ? s : 'gone';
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
