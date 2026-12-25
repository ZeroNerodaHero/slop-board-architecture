import {
  RiAddLine,
  RiArrowLeftLine,
  RiArrowUpLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiEmotionHappyLine,
  RiEmotionUnhappyLine,
  RiLoader4Line,
  RiMicLine,
  RiPlayFill,
  RiRefreshLine,
  RiStarFill,
  RiStopFill
} from '@remixicon/react';
import { type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { emoteRow, filterSections, ROW_KEYS, rowMove, uploadPercent, voiceClock, voiceState } from '@/infra/attach-menu';
import type { AttachStatus, PendingClip, PendingPicture, PendingVoice } from '@/infra/chat-attach';
import { type Emote, emotePickerEmpty, type MineSection, notePicked, useEmoteSections, useMyEmoteGroup } from '@/infra/emotes';
import { MOBILE_QUERY } from '@/infra/mobile';
import { shouldIgnore } from '@/infra/save-shortcut';
import { Button } from '@/shared-components/Button';
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer';
import type { ComposerElement } from '@/shared-components/ChatTextBox';
import { LiveBars } from '@/shared-components/ChatVoice';
import { DragHandle, TILE_HELD, useReorder } from '@/shared-components/Reorderable';
import { EMOTE_TIP, EmoteCard, EmotePicture } from '@/shared-components/EmoteCard';
import { GroupMark } from '@/shared-components/GroupMark';
import { SearchInput } from '@/shared-components/SearchInput';
import { Bone } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import type { RecordedClip, VoiceRecorder } from '@/shared-components/useVoiceRecorder';
import { cn } from '@/utils/cn';

export interface AttachImages {
  pictures: PendingPicture[];
  video: PendingClip | null;
  max: number;
  input: RefObject<HTMLInputElement | null>;
  onRemovePicture: (key: string) => void;
  onRetryPicture: (key: string) => void;
  onMovePicture?: (key: string, to: number) => void;
  onRemoveVideo: () => void;
  onRetryVideo: () => void;
}

export interface AttachVoice {
  recorder: VoiceRecorder;
  pending: PendingVoice | null;
  onStart: () => void;
  onSend: (clip: RecordedClip) => void;
  onRemove: () => void;
  onRetry: () => void;
}

export interface AttachAction {
  key: string;
  label: string;
  icon: ReactNode;
  onPick: () => void;
}

export function attachPicked(images?: AttachImages, voice?: AttachVoice): boolean {
  return (!!images && (images.pictures.length > 0 || !!images.video)) || (!!voice && (!!voice.pending || voice.recorder.phase !== 'idle'));
}

const PRESS = 'transition-[background-color,color,transform] duration-100 active:scale-[0.97] motion-reduce:active:scale-100';
export const ATTACH_HOVER =
  'text-textSecondary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:bg-backgroundTertiary focus-visible:text-textPrimary focus-visible:outline-none';
export const ATTACH_ICON = cn('flex shrink-0 items-center justify-center rounded-control', ATTACH_HOVER, PRESS);
const TILE_ICON =
  'flex items-center justify-center rounded-control bg-background/85 text-textPrimary transition-colors duration-100 hover:bg-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue max-md:after:absolute max-md:after:-inset-2.5';
const ICON_SEND = 'h-9 w-9 px-0 py-0 max-md:h-11 max-md:w-11';
const GROUP_COLOR = '#5865f2';
const SKELETON_TILES = 6;
const MEMO_BARS = 16;
const NO_SECTIONS: readonly MineSection[] = [];

const ROW = 'flex h-[112px] shrink-0 snap-x scroll-px-3 items-start gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain p-3 max-md:h-[104px]';
const TILE_SIZE = {
  square: 'w-[var(--tile,88px)] max-md:w-[var(--tile,80px)]',
  wide: 'w-[220px] max-w-full max-md:w-[200px]',
  live: 'w-full max-w-[294px] max-md:max-w-none',
  mark: 'w-9'
} as const;
const TILE_ROUND = { card: 'rounded-card', emote: 'rounded-emote' } as const;
export type TileShape = keyof typeof TILE_SIZE;
export const tileClass = (shape: TileShape = 'square', round: keyof typeof TILE_ROUND = 'card') =>
  cn('relative flex h-[var(--tile,88px)] shrink-0 snap-start overflow-hidden max-md:h-[var(--tile,80px)]', TILE_SIZE[shape], TILE_ROUND[round]);
const ADD_TILE =
  'items-center justify-center bg-backgroundTertiary text-textSecondary transition-colors duration-100 hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue';
const PANEL_SHARE = 0.4;
const PANEL_LOW = 84;
const SIDES = [88, 72, 56];
const PHONE_SIDES = [80, 68, 56];
const ROW_NOTE = 'flex h-full w-full shrink-0 items-center justify-center gap-2 px-1 text-center text-sm text-textSecondary';

export function AttachHeader({ id, view, label, onBack, children }: { id: string; view: string; label: string; onBack: () => void; children?: ReactNode }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 px-1.5 text-sm font-semibold text-textPrimary max-md:h-12">
      <Tooltip content="back">
        <button
          type="button"
          id={`${id}-${view}-back`}
          data-attach-back=""
          aria-label="back"
          onClick={onBack}
          className={cn(ATTACH_ICON, 'h-8 w-8 max-md:h-11 max-md:w-11')}
        >
          <RiArrowLeftLine aria-hidden size={18} />
        </button>
      </Tooltip>
      {children ?? <span className="truncate">{label}</span>}
    </div>
  );
}

type RowPointer = Pick<HTMLAttributes<HTMLDivElement>, 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'>;

export function AttachRow({
  id,
  rowRef,
  onKeyDown,
  pointer,
  children
}: {
  id: string;
  rowRef?: Ref<HTMLDivElement>;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  pointer?: RowPointer;
  children: ReactNode;
}) {
  return (
    <div {...pointer} ref={rowRef} id={`${id}-attach-row`} data-attach-row="" onKeyDown={onKeyDown} className={ROW}>
      {children}
    </div>
  );
}

export function AttachTile({
  shape = 'square',
  className,
  children,
  ...rest
}: { shape?: TileShape; className?: string; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} data-attach-tile="" className={cn(tileClass(shape), 'bg-backgroundTertiary', className)}>
      {children}
    </div>
  );
}

function Uploading({ percent, label }: { percent: number; label: string }) {
  return (
    <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/45 text-xs font-semibold tabular-nums text-white">
      {percent}%
      <Progress percent={percent} label={label} />
    </span>
  );
}

function Progress({ id, percent, label }: { id?: string; percent: number; label: string }) {
  return (
    <span
      id={id}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-background/60"
    >
      <span className="absolute inset-y-0 left-0 bg-primaryBlue transition-[width] duration-150" style={{ width: `${percent}%` }} />
    </span>
  );
}

function FailedEdge() {
  return <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] border border-decrease" />;
}

function Retry({ id, className, onRetry }: { id?: string; className: string; onRetry: () => void }) {
  return (
    <Tooltip content="retry">
      <button type="button" id={id} aria-label="retry" data-icon14="" onClick={onRetry} className={cn(TILE_ICON, 'relative text-decrease', className)}>
        <RiRefreshLine aria-hidden size={16} />
      </button>
    </Tooltip>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      <FailedEdge />
      <span className="absolute inset-0 flex items-center justify-center">
        <Retry className="h-8 w-8" onRetry={onRetry} />
      </span>
    </>
  );
}

function Remove({ id, label, onRemove }: { id?: string; label: string; onRemove: () => void }) {
  return (
    <Tooltip content="remove">
      <button
        type="button"
        id={id}
        aria-label={label}
        data-attach-remove=""
        data-icon14=""
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        className={cn(TILE_ICON, 'absolute right-1 top-1 h-6 w-6')}
      >
        <RiCloseLine aria-hidden size={14} />
      </button>
    </Tooltip>
  );
}

function VideoTile({ id, images }: { id: string; images: AttachImages }) {
  const { video } = images;
  if (!video) return null;
  return (
    <AttachTile id={`${id}-video-preview`} data-video={video.video?.id} data-status={video.status}>
      <video src={video.previewUrl} muted playsInline preload="metadata" className="h-full w-full object-cover" />
      {video.status !== 'uploading' && (
        <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex h-7 w-7 items-center justify-center rounded-control bg-background/85 text-textPrimary">
            <RiPlayFill size={16} />
          </span>
        </span>
      )}
      {video.status === 'uploading' && <Uploading percent={uploadPercent(video.progress)} label="video sent" />}
      {video.status === 'error' && <Failed onRetry={images.onRetryVideo} />}
      <Remove label="remove video" onRemove={images.onRemoveVideo} />
    </AttachTile>
  );
}

export function AttachAdd({
  id,
  images,
  voice,
  extras = [],
  over = false,
  className
}: {
  id: string;
  images?: AttachImages;
  voice?: AttachVoice;
  extras?: AttachAction[];
  over?: boolean;
  className?: string;
}) {
  const slim: AttachAction[] = [
    ...(voice && !voice.pending && voice.recorder.phase === 'idle'
      ? [{ key: 'voice', label: 'record voice message', icon: <RiMicLine aria-hidden size={20} />, onPick: voice.onStart }]
      : []),
    ...extras
  ];
  return (
    <>
      {images && (
        <Tooltip content="add more">
          <button
            type="button"
            id={`${id}-add`}
            aria-label="add more"
            onClick={() => images.input.current?.click()}
            className={cn(tileClass(), ADD_TILE, over && 'text-primaryBlue', className)}
          >
            <RiAddLine aria-hidden size={22} />
          </button>
        </Tooltip>
      )}
      {slim.map(({ key, label, icon, onPick }) => (
        <Tooltip key={key} content={label}>
          <button
            type="button"
            id={`${id}-add-${key}`}
            aria-label={label}
            data-attach-opens={key}
            onClick={onPick}
            className={cn(tileClass(), ADD_TILE, 'w-10 max-md:w-11', className)}
          >
            {icon}
          </button>
        </Tooltip>
      ))}
    </>
  );
}

export function AttachPanel({
  id,
  images,
  voice,
  onEmotes,
  over = false,
  locked = false
}: {
  id: string;
  images?: AttachImages;
  voice?: AttachVoice;
  onEmotes?: () => void;
  over?: boolean;
  locked?: boolean;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const lost = useRef(false);
  const pictures = images?.pictures ?? [];
  const shown = attachPicked(images, voice);
  const live = voice?.recorder.phase === 'recording';
  const movable = !!images?.onMovePicture && pictures.length > 1;
  const byKey = new Map(pictures.map((p) => [p.key, p]));
  const reorder = useReorder({
    keys: pictures.map((p) => p.key),
    name: (key) => `image ${pictures.findIndex((p) => p.key === key) + 1}`,
    onMove: (key, to) => images?.onMovePicture?.(key, to),
    axis: 'wrap',
    glide: true
  });
  const { ref: listRef, ...listPointer } = reorder.list;
  const held = [...pictures.map((p) => p.key), images?.video?.key, voice?.pending?.key, voice?.recorder.phase].join(' ');

  useLayoutEffect(() => {
    const el = panel.current;
    const pane = el?.closest('[data-attach-dock]')?.parentElement;
    if (!shown || !el || !pane) return;
    const fit = () => {
      const room = Math.max(PANEL_LOW, Math.round(pane.clientHeight * PANEL_SHARE));
      el.style.maxHeight = `${Math.max(PANEL_LOW, Math.round(pane.clientHeight / 2))}px`;
      for (const side of window.matchMedia(MOBILE_QUERY).matches ? PHONE_SIDES : SIDES) {
        el.style.setProperty('--tile', `${side}px`);
        if (el.scrollHeight + 2 <= room) break;
      }
    };
    fit();
    const sized = new ResizeObserver(fit);
    sized.observe(pane);
    return () => sized.disconnect();
  }, [shown, held]);

  useLayoutEffect(() => {
    if (!lost.current) return;
    lost.current = false;
    (panel.current?.querySelector<HTMLElement>('[data-attach-remove]') ?? document.getElementById(id))?.focus({ preventScroll: true });
  }, [held, id]);

  if (!shown) return null;
  return (
    <div
      {...(movable ? listPointer : {})}
      ref={(el) => {
        panel.current = el;
        listRef(el);
      }}
      id={`${id}-panel`}
      role="group"
      aria-label="attached"
      data-attach-panel=""
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || shouldIgnore(e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
      onClickCapture={(e) => {
        const at = document.activeElement;
        lost.current = !!at?.closest('[data-attach-remove]') && at.contains(e.target as Node);
      }}
      className={cn(
        'relative mb-2 flex flex-wrap items-start gap-2 overflow-y-auto overflow-x-hidden overscroll-contain rounded-panel border border-primaryStroke bg-backgroundSecondary p-3 max-md:p-2',
        over && 'border-primaryBlue'
      )}
    >
      {images && !images.onMovePicture && <VideoTile id={id} images={images} />}
      {images &&
        reorder.order
          .flatMap((key) => byKey.get(key) ?? [])
          .map((picture, i) => (
            <AttachTile
              key={picture.key}
              {...(movable ? { ...reorder.item(picture.key), ...reorder.grip(picture.key) } : {})}
              data-picture={picture.key}
              data-status={picture.status}
              className={cn(movable && 'cursor-grab select-none [-webkit-touch-callout:none]', reorder.held === picture.key && TILE_HELD)}
            >
              <img src={picture.previewUrl} alt="" draggable={false} className="h-full w-full object-cover" />
              {picture.status === 'uploading' && <Uploading percent={uploadPercent(picture.sent)} label="image sent" />}
              {picture.status === 'error' && <Failed onRetry={() => images.onRetryPicture(picture.key)} />}
              {movable && (
                <DragHandle id={`${id}-image-drag-${i}`} {...reorder.handle(picture.key)} className="absolute left-1 top-1 bg-background/85 hover:bg-background" />
              )}
              <Remove label="remove image" onRemove={() => images.onRemovePicture(picture.key)} />
            </AttachTile>
          ))}
      {images?.onMovePicture && <VideoTile id={id} images={images} />}
      {voice && !live && <VoiceTiles id={id} voice={voice} />}
      {!locked && (
        <AttachAdd
          id={id}
          images={images}
          voice={voice}
          extras={onEmotes ? [{ key: 'emotes', label: 'emotes', icon: <RiEmotionHappyLine aria-hidden size={20} />, onPick: onEmotes }] : []}
          over={over}
        />
      )}
      {voice && live && <VoiceTiles id={id} voice={voice} />}
      {movable && reorder.status}
    </div>
  );
}

function SendIcon({ id, onClick }: { id: string; onClick: () => void }) {
  return (
    <Tooltip content="send" hideOnPress>
      <Button id={id} size="sm" variant="primary" aria-label="send voice message" data-icon14="" onClick={onClick} className={ICON_SEND}>
        <RiArrowUpLine aria-hidden size={18} />
      </Button>
    </Tooltip>
  );
}

interface Memo {
  key: string;
  tileId?: string;
  removeId: string;
  removeLabel: string;
  label?: string;
  src: string;
  durationMs: number;
  peaks?: readonly number[];
  status: 'recorded' | AttachStatus;
  progress: number;
  audio?: string;
  onRemove: () => void;
}

function MemoTile({ id, memo, onRetry, className }: { id: string; memo: Memo; onRetry: () => void; className?: string }) {
  return (
    <AttachTile id={memo.tileId} shape="wide" data-status={memo.status} data-audio={memo.audio} className={cn('items-center gap-1.5 py-1.5 pl-1.5 pr-7', className)}>
      {memo.status === 'error' && <Retry id={`${id}-voice-retry`} className="h-6 w-6 shrink-0 max-md:h-8 max-md:w-8" onRetry={onRetry} />}
      <AudioPlayer
        src={memo.src}
        durationMs={memo.durationMs}
        peaks={memo.peaks}
        label={memo.label}
        size="bar"
        bars={MEMO_BARS}
        className="mt-0 h-8 min-w-0 flex-1 gap-1.5 border-0 bg-transparent pl-0 pr-0 max-md:h-11"
      />
      {memo.status === 'uploading' && <Progress id={`${id}-voice-progress`} percent={uploadPercent(memo.progress)} label="voice message sent" />}
      {memo.status === 'error' && <FailedEdge />}
      <Remove id={memo.removeId} label={memo.removeLabel} onRemove={memo.onRemove} />
    </AttachTile>
  );
}

export function VoiceTiles({ id, voice, className }: { id: string; voice: AttachVoice; className?: string }) {
  const { recorder, pending } = voice;
  const state = voiceState(recorder.phase, pending?.status ?? null);
  const stop = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (state !== 'recording') return;
    const at = document.activeElement;
    if (!at || at === document.body || at.id === id) stop.current?.focus({ preventScroll: true });
  }, [state, id]);
  const clock = voiceClock(recorder.elapsedMs);
  const memos: Memo[] = [];
  if (pending)
    memos.push({
      key: pending.key,
      tileId: `${id}-voice-preview`,
      removeId: `${id}-voice-remove`,
      removeLabel: 'remove voice message',
      src: pending.previewUrl,
      durationMs: pending.durationMs,
      peaks: pending.peaks,
      status: pending.status,
      progress: pending.progress,
      audio: pending.audio?.id,
      onRemove: voice.onRemove
    });
  if (state === 'recorded' && recorder.clip)
    memos.push({
      key: recorder.clip.url,
      tileId: `${id}-voice-clip`,
      removeId: `${id}-voice-discard`,
      removeLabel: 'discard recording',
      label: 'recording',
      src: recorder.clip.url,
      durationMs: recorder.clip.durationMs,
      peaks: recorder.clip.peaks,
      status: 'recorded',
      progress: 0,
      onRemove: recorder.discard
    });
  return (
    <>
      {memos.map((memo) => (
        <MemoTile key={memo.key} id={id} memo={memo} onRetry={voice.onRetry} className={className} />
      ))}
      {state === 'asking' && (
        <Tooltip content="allow the microphone">
          <AttachTile id={`${id}-voice-asking`} role="img" aria-label="allow the microphone" className={cn('items-center justify-center text-textSecondary', className)}>
            <RiLoader4Line aria-hidden size={28} className="motion-safe:animate-spin" />
          </AttachTile>
        </Tooltip>
      )}
      {state === 'recording' && (
        <AttachTile id={`${id}-voice-live`} shape="live" className={cn('h-[88px] flex-col justify-between p-2 max-md:h-20 max-md:p-1.5', className)}>
          <div role="timer" aria-live="off" className="relative flex h-6 shrink-0 items-center gap-2 max-md:h-5">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-avatar bg-decrease motion-safe:animate-pulse" />
            <span className="sr-only">recording </span>
            <span id={`${id}-voice-clock`} className="inline-block min-w-[2.5rem] text-right text-base font-semibold leading-none tabular-nums text-textPrimary">
              {clock.now}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-textTertiary">{clock.max}</span>
            <LiveBars levels={recorder.levels} tall={20} className="ml-1" />
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2">
            <Tooltip content="cancel" hideOnPress>
              <Button
                id={`${id}-voice-cancel`}
                size="sm"
                variant="outline-danger"
                aria-label="cancel"
                data-attach-remove=""
                data-icon14=""
                onClick={recorder.cancel}
                className={ICON_SEND}
              >
                <RiDeleteBinLine aria-hidden size={16} />
              </Button>
            </Tooltip>
            <Button ref={stop} id={`${id}-voice-stop`} size="sm" variant="outline-danger" onClick={recorder.stop} className="h-9 gap-2 py-0">
              <RiStopFill aria-hidden size={14} />
              stop
            </Button>
            <SendIcon id={`${id}-voice-send`} onClick={() => recorder.stopThen(voice.onSend)} />
          </div>
        </AttachTile>
      )}
    </>
  );
}

export function EmotesView({
  id,
  composer,
  group,
  onBack,
  onDone
}: {
  id: string;
  composer: RefObject<ComposerElement | null>;
  group?: string | null;
  onBack: () => void;
  onDone: () => void;
}) {
  const loaded = useEmoteSections(group);
  const primary = useMyEmoteGroup();
  const loading = loaded === null;
  const [query, setQuery] = useState('');
  const [lit, setLit] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const search = useRef<HTMLInputElement | null>(null);
  const all = useMemo(() => filterSections(loaded ?? NO_SECTIONS, ''), [loaded]);
  const sections = useMemo(() => filterSections(all, query), [all, query]);
  const items = useMemo(() => emoteRow(sections), [sections]);
  const flat = sections.flatMap((s) => s.emotes);
  const cellAt = (i: number) => box.current?.querySelector<HTMLButtonElement>(`[data-emote-cell="${i}"]`) ?? null;

  function pick(emote: Emote, keep: boolean, keyboard: boolean) {
    notePicked(emote);
    composer.current?.insertText(`:${emote.name}:`);
    if (!keep) {
      onDone();
      return;
    }
    if (keyboard) cellAt(lit)?.focus({ preventScroll: true });
  }

  function rowKeys(e: KeyboardEvent<HTMLDivElement>) {
    const cell = (e.target as HTMLElement).getAttribute('data-emote-cell');
    if (cell === null) return;
    if (e.key === 'Enter') {
      const emote = flat[lit];
      if (!emote) return;
      e.preventDefault();
      e.stopPropagation();
      pick(emote, e.shiftKey, true);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      search.current?.focus();
      return;
    }
    if (!ROW_KEYS.includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const next = rowMove(flat.length, lit, e.key);
    setLit(next);
    cellAt(next)?.focus();
  }

  const reset = (to: string) => {
    setQuery(to);
    setLit(0);
    if (box.current) box.current.scrollLeft = 0;
  };

  return (
    <div
      id={`${id}-emotes-view`}
      role="group"
      aria-label="emotes"
      aria-busy={loading || undefined}
      data-attach-state={loading ? 'loading' : flat.length > 0 ? 'picked' : 'empty'}
      className="flex shrink-0 flex-col"
    >
      <AttachHeader id={id} view="emotes" label="emotes" onBack={onBack}>
        <SearchInput
          ref={search}
          id={`${id}-emotes-search`}
          label="search emotes"
          value={query}
          autoComplete="off"
          data-attach-autofocus=""
          onChange={(e) => reset(e.target.value)}
          onClear={() => reset('')}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' || flat.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            const at = Math.min(lit, flat.length - 1);
            setLit(at);
            cellAt(at)?.focus();
          }}
          className="mr-0.5 min-w-0 flex-1 font-normal"
        />
      </AttachHeader>
      <AttachRow id={id} rowRef={box} onKeyDown={rowKeys}>
        {loading && (
          <span id={`${id}-emotes-loading`} className="contents">
            {Array.from({ length: SKELETON_TILES }, (_, i) => (
              <Bone key={i} className={tileClass('square', 'emote')} />
            ))}
          </span>
        )}
        {items.map((item) => {
          if (item.kind === 'group') {
            const { section } = item;
            const title = section.badge?.title || section.group;
            const top = section.group === primary;
            return (
              <Tooltip key={`group-${section.group}`} content={top ? `${title} · primary` : title}>
                <span
                  role="img"
                  aria-label={top ? `${title}, primary` : title}
                  data-attach-tile=""
                  data-emote-group={section.group}
                  data-emote-group-head=""
                  className={cn(tileClass('mark'), 'flex-col items-center justify-center gap-1.5 border border-primaryStroke text-textTertiary')}
                >
                  <GroupMark name={section.group} color={section.badge?.color ?? GROUP_COLOR} icon={section.badge?.icon} className="h-5 w-5 rounded-avatar" />
                  {top && <RiStarFill data-emote-primary="" aria-hidden size={11} />}
                </span>
              </Tooltip>
            );
          }
          const { emote, index } = item;
          return (
            <Tooltip key={emote.id} content={<EmoteCard id={emote.id} name={emote.name} info={emote} />} className={EMOTE_TIP}>
              <button
                type="button"
                data-attach-tile=""
                data-emote-cell={index}
                data-emote={emote.name}
                aria-label={`:${emote.name}:`}
                tabIndex={index === lit ? 0 : -1}
                onFocus={() => setLit(index)}
                onClick={(e) => pick(emote, e.shiftKey, e.detail === 0)}
                className={cn(
                  tileClass('square', 'emote'),
                  'items-center justify-center transition-colors duration-100 hover:bg-backgroundTertiary focus-visible:bg-backgroundTertiary focus-visible:outline-none'
                )}
              >
                <span className="flex h-14 w-14 items-center justify-center max-md:h-12 max-md:w-12">
                  <EmotePicture id={emote.id} lazy />
                </span>
              </button>
            </Tooltip>
          );
        })}
        {flat.length === 0 && all.length > 0 && (
          <div id={`${id}-emotes-none`} className={ROW_NOTE}>
            <RiEmotionUnhappyLine aria-hidden size={20} />
            <p>no emotes found</p>
          </div>
        )}
        {!loading && all.length === 0 && (
          <p id={`${id}-emotes-empty`} className={cn(ROW_NOTE, 'text-textTertiary')}>
            {emotePickerEmpty(primary)}
          </p>
        )}
      </AttachRow>
    </div>
  );
}
