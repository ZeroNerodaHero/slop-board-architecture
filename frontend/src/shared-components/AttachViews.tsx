import {
  RiAddLine,
  RiArrowLeftLine,
  RiCameraLine,
  RiArrowUpLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiEmotionUnhappyLine,
  RiLoader4Line,
  RiMicFill,
  RiPlayFill,
  RiRefreshLine,
  RiStarFill,
  RiStopFill
} from '@remixicon/react';
import { type DragEvent, type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { emoteRow, filterSections, imageState, ROW_KEYS, rowMove, uploadPercent, voiceClock, voiceState } from '@/infra/attach-menu';
import type { AttachStatus, PendingClip, PendingPicture, PendingVoice } from '@/infra/chat-attach';
import { type Emote, emotePickerEmpty, type MineSection, notePicked, useEmoteSections, useMyEmoteGroup } from '@/infra/emotes';
import { Button } from '@/shared-components/Button';
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer';
import type { ComposerElement } from '@/shared-components/ChatTextBox';
import { LiveBars } from '@/shared-components/ChatVoice';
import { DragHandle, useReorder } from '@/shared-components/Reorderable';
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
  onReplacePicture?: (key: string, file: File) => void;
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
  square: 'w-[88px] max-md:w-20',
  wide: 'w-[220px] max-md:w-[200px]',
  live: 'w-full min-w-[220px] max-md:min-w-[200px]',
  mark: 'w-9'
} as const;
const TILE_ROUND = { card: 'rounded-card', emote: 'rounded-emote' } as const;
export type TileShape = keyof typeof TILE_SIZE;
export const tileClass = (shape: TileShape = 'square', round: keyof typeof TILE_ROUND = 'card') =>
  cn('relative flex h-[88px] shrink-0 snap-start overflow-hidden max-md:h-20', TILE_SIZE[shape], TILE_ROUND[round]);
const ADD_TILE =
  'items-center justify-center bg-backgroundTertiary text-textSecondary transition-colors duration-100 hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue';
const ACTION_TILE =
  'items-center justify-center bg-primaryBlue text-white transition-[background-color,transform] duration-100 hover:bg-primaryBlueHover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue active:scale-[0.97] disabled:opacity-60 motion-reduce:active:scale-100';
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

function Remove({ id, label, onRemove, className }: { id?: string; label: string; onRemove: () => void; className?: string }) {
  return (
    <Tooltip content="remove">
      <button
        type="button"
        id={id}
        aria-label={label}
        data-icon14=""
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        className={cn(TILE_ICON, 'absolute right-1 top-1 h-6 w-6', className)}
      >
        <RiCloseLine aria-hidden size={14} />
      </button>
    </Tooltip>
  );
}

function droppedImage(list: FileList | null): File | null {
  if (!list) return null;
  for (const file of list) if (file.type.startsWith('image/')) return file;
  return null;
}

export function ImageView({ id, images, over }: { id: string; images: AttachImages; over: boolean }) {
  const { pictures, video, max } = images;
  const state = imageState([...(video ? [video.status] : []), ...pictures.map((p) => p.status)]);
  const swap = useRef<string | null>(null);
  const swapInput = useRef<HTMLInputElement | null>(null);
  const browse = () => images.input.current?.click();
  const movable = !!images.onMovePicture && pictures.length > 1;
  const byKey = new Map(pictures.map((p) => [p.key, p]));
  const reorder = useReorder({
    keys: pictures.map((p) => p.key),
    name: (key) => `image ${pictures.findIndex((p) => p.key === key) + 1}`,
    onMove: (key, to) => images.onMovePicture?.(key, to),
    axis: 'x'
  });
  const { ref: listRef, ...listPointer } = reorder.list;
  const videoTile = video && (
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
  const takeDrop = (key: string, e: DragEvent<HTMLDivElement>) => {
    if (!images.onReplacePicture) return;
    e.preventDefault();
    e.stopPropagation();
    const file = droppedImage(e.dataTransfer.files);
    if (file) images.onReplacePicture(key, file);
  };
  return (
    <div id={`${id}-image-view`} role="group" aria-label="image" data-attach-state={state} data-over={over || undefined} className="relative flex shrink-0 flex-col">
      {images.onReplacePicture && (
        <input
          ref={swapInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            const key = swap.current;
            e.target.value = '';
            swap.current = null;
            if (file && key) images.onReplacePicture?.(key, file);
          }}
        />
      )}
      <AttachRow id={id} rowRef={movable ? listRef : undefined} pointer={movable ? listPointer : undefined}>
        {!images.onMovePicture && videoTile}
        {reorder.order
          .flatMap((key) => byKey.get(key) ?? [])
          .map((picture, i) => (
            <AttachTile
              key={picture.key}
              {...(movable ? reorder.item(picture.key) : {})}
              data-picture={picture.key}
              data-status={picture.status}
              className={images.onReplacePicture ? 'group/tile' : undefined}
              onDragOver={
                images.onReplacePicture
                  ? (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  : undefined
              }
              onDrop={images.onReplacePicture ? (e) => takeDrop(picture.key, e) : undefined}
            >
              {images.onReplacePicture ? (
                <button
                  type="button"
                  aria-label="change image"
                  onClick={() => {
                    swap.current = picture.key;
                    swapInput.current?.click();
                  }}
                  className="group/swap absolute inset-0 rounded-[inherit] border border-transparent focus-visible:border-primaryBlue focus-visible:outline-none"
                >
                  <img src={picture.previewUrl} alt="" className="pointer-events-none h-full w-full object-cover" />
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 hidden items-center justify-center rounded-[inherit] bg-black/50 text-white opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100 group-focus-visible/swap:opacity-100 [@media(hover:hover)]:flex"
                  >
                    <RiCameraLine size={16} />
                  </span>
                </button>
              ) : (
                <img src={picture.previewUrl} alt="" className="h-full w-full object-cover" />
              )}
              {picture.status === 'uploading' && <Uploading percent={uploadPercent(picture.sent)} label="image sent" />}
              {picture.status === 'error' && <Failed onRetry={() => images.onRetryPicture(picture.key)} />}
              {movable && (
                <DragHandle id={`${id}-image-drag-${i}`} {...reorder.handle(picture.key)} className="absolute left-1 top-1 bg-background/85 hover:bg-background" />
              )}
              <Remove
                label="remove image"
                onRemove={() => images.onRemovePicture(picture.key)}
                className={
                  images.onReplacePicture
                    ? 'pointer-events-none opacity-0 transition-opacity duration-100 focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover/tile:pointer-events-auto group-hover/tile:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100'
                    : undefined
                }
              />
            </AttachTile>
          ))}
        {!!images.onMovePicture && videoTile}
        {pictures.length < max && (
          <Tooltip content="add image">
            <button
              type="button"
              id={`${id}-image-add`}
              aria-label="add image"
              data-attach-tile=""
              data-attach-autofocus=""
              onClick={browse}
              className={cn(tileClass(), ADD_TILE, over && 'text-primaryBlue')}
            >
              <RiAddLine aria-hidden size={22} />
            </button>
          </Tooltip>
        )}
      </AttachRow>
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

function MemoTile({ id, memo, onRetry, onSend }: { id: string; memo: Memo; onRetry: () => void; onSend?: () => void }) {
  return (
    <AttachTile id={memo.tileId} shape="wide" data-status={memo.status} data-audio={memo.audio} className="items-center gap-1.5 py-1.5 pl-1.5 pr-7">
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
      {onSend && (
        <Tooltip content="send" hideOnPress>
          <Button
            id={`${id}-voice-send`}
            size="sm"
            variant="primary"
            aria-label="send voice message"
            data-icon14=""
            data-attach-autofocus=""
            onClick={onSend}
            className="h-6 w-6 shrink-0 px-0 py-0 max-md:h-8 max-md:w-8"
          >
            <RiArrowUpLine aria-hidden size={14} />
          </Button>
        </Tooltip>
      )}
      {memo.status === 'uploading' && <Progress id={`${id}-voice-progress`} percent={uploadPercent(memo.progress)} label="voice message sent" />}
      {memo.status === 'error' && <FailedEdge />}
      <Remove id={memo.removeId} label={memo.removeLabel} onRemove={memo.onRemove} />
    </AttachTile>
  );
}

export function VoiceView({ id, voice, onSent }: { id: string; voice: AttachVoice; onSent: () => void }) {
  const { recorder, pending } = voice;
  const state = voiceState(recorder.phase, pending?.status ?? null);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const at = document.activeElement;
    if (at && at !== document.body) return;
    root.current?.querySelector<HTMLElement>('[data-attach-autofocus]:not(:disabled)')?.focus({ preventScroll: true });
  }, [state]);
  const clock = voiceClock(recorder.elapsedMs);
  const sendLive = () => {
    recorder.stopThen(voice.onSend);
    onSent();
  };
  const sendClip = () => {
    if (!recorder.clip) return;
    voice.onSend(recorder.clip);
    recorder.discard();
    onSent();
  };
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
    <div ref={root} id={`${id}-voice-view`} role="group" aria-label="voice message" data-attach-state={state} className="flex shrink-0 flex-col">
      <AttachRow id={id}>
        {memos.map((memo) => (
          <MemoTile key={memo.key} id={id} memo={memo} onRetry={voice.onRetry} onSend={memo.status === 'recorded' ? sendClip : undefined} />
        ))}
        {(state === 'idle' || state === 'asking') && (
          <Tooltip content={state === 'asking' ? 'allow the microphone' : 'record'} hideOnPress>
            <button
              type="button"
              id={`${id}-voice-record`}
              aria-label="record"
              data-icon14=""
              data-attach-tile=""
              data-attach-autofocus=""
              disabled={state === 'asking'}
              onClick={voice.onStart}
              className={cn(tileClass(), ACTION_TILE)}
            >
              {state === 'asking' ? <RiLoader4Line aria-hidden size={28} className="motion-safe:animate-spin" /> : <RiMicFill aria-hidden size={28} />}
            </button>
          </Tooltip>
        )}
        {state === 'recording' && (
          <AttachTile id={`${id}-voice-live`} shape="live" className="flex-col justify-between p-2 max-md:p-1.5">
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
                <Button id={`${id}-voice-cancel`} size="sm" variant="outline-danger" aria-label="cancel" data-icon14="" onClick={recorder.cancel} className={ICON_SEND}>
                  <RiDeleteBinLine aria-hidden size={16} />
                </Button>
              </Tooltip>
              <Button id={`${id}-voice-stop`} size="sm" variant="outline-danger" data-attach-autofocus="" onClick={recorder.stop} className="h-9 gap-2 py-0">
                <RiStopFill aria-hidden size={14} />
                stop
              </Button>
              <SendIcon id={`${id}-voice-send`} onClick={sendLive} />
            </div>
          </AttachTile>
        )}
      </AttachRow>
    </div>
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
