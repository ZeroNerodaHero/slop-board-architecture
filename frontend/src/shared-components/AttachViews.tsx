import {
  RiAddLine,
  RiArrowLeftLine,
  RiArrowUpLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiEmotionUnhappyLine,
  RiImageAddLine,
  RiLoader4Line,
  RiMicFill,
  RiPlayFill,
  RiRefreshLine,
  RiStarFill,
  RiStopFill
} from '@remixicon/react';
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { emoteColumns, filterSections, imageState, uploadPercent, voiceClock, voiceState } from '@/infra/attach-menu';
import type { PendingClip, PendingPicture, PendingVoice } from '@/infra/chat-attach';
import { type Emote, emotePickerEmpty, gridMove, type MineSection, notePicked, useEmoteSections, useMyEmoteGroup } from '@/infra/emotes';
import { useIsMobile } from '@/infra/mobile';
import { Button } from '@/shared-components/Button';
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer';
import type { ComposerElement } from '@/shared-components/ChatTextBox';
import { LiveBars } from '@/shared-components/ChatVoice';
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
const CELL = cn(
  'flex aspect-square items-center justify-center rounded-emote transition-colors duration-100 hover:bg-backgroundTertiary focus-visible:bg-backgroundTertiary focus-visible:outline-none'
);
const CENTER = 'flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-3.5 text-sm text-textSecondary';
const ICON_SEND = 'h-9 w-9 px-0 py-0 max-md:h-11 max-md:w-11';
const GROUP_COLOR = '#5865f2';
const SKELETON_ROWS = 4;
const EMOTE_GRID = 'grid grid-cols-7 gap-0.5 max-md:grid-cols-8';
const NO_SECTIONS: readonly MineSection[] = [];

export function AttachHeader({ id, view, label, onBack }: { id: string; view: string; label: string; onBack: () => void }) {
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
      <span className="truncate">{label}</span>
    </div>
  );
}

function Uploading({ percent, label }: { percent: number; label: string }) {
  return (
    <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/45 text-xs font-semibold tabular-nums text-white">
      {percent}%
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="absolute inset-x-0 bottom-0 h-[3px] bg-background/60"
      >
        <span className="absolute inset-y-0 left-0 bg-primaryBlue transition-[width] duration-150" style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] border border-decrease" />
      <span className="absolute inset-0 flex items-center justify-center">
        <Tooltip content="retry">
          <button type="button" aria-label="retry" data-icon14="" onClick={onRetry} className={cn(TILE_ICON, 'relative h-8 w-8 text-decrease')}>
            <RiRefreshLine aria-hidden size={16} />
          </button>
        </Tooltip>
      </span>
    </>
  );
}

function Remove({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Tooltip content="remove">
      <button type="button" aria-label={label} data-icon14="" onClick={onRemove} className={cn(TILE_ICON, 'absolute right-1 top-1 h-6 w-6')}>
        <RiCloseLine aria-hidden size={14} />
      </button>
    </Tooltip>
  );
}

function Tile({ status, attrs, children }: { status: string; attrs: Record<string, string | undefined>; children: ReactNode }) {
  return (
    <div {...attrs} data-status={status} className="relative min-h-0 overflow-hidden rounded-card bg-backgroundTertiary">
      {children}
    </div>
  );
}

export function ImageView({ id, images, over }: { id: string; images: AttachImages; over: boolean }) {
  const { pictures, video, max } = images;
  const state = imageState([...(video ? [video.status] : []), ...pictures.map((p) => p.status)]);
  const browse = () => images.input.current?.click();
  return (
    <div id={`${id}-image-view`} role="group" aria-label="image" data-attach-state={state} data-over={over || undefined} className="flex min-h-0 flex-1 flex-col">
      {state === 'empty' ? (
        <div className={CENTER}>
          <RiImageAddLine aria-hidden size={32} />
          <p>drop images here</p>
          <Button id={`${id}-image-browse`} size="sm" data-attach-autofocus="" onClick={browse}>
            browse
          </Button>
        </div>
      ) : (
        <div id={`${id}-image-grid`} className="grid min-h-0 flex-1 auto-rows-[calc((100%-0.375rem)/2)] grid-cols-2 gap-1.5 overflow-y-auto px-2 pb-2 pt-1.5">
          {video && (
            <Tile status={video.status} attrs={{ id: `${id}-video-preview`, 'data-video': video.video?.id }}>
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
            </Tile>
          )}
          {pictures.map((picture) => (
            <Tile key={picture.key} status={picture.status} attrs={{ 'data-picture': picture.key }}>
              <img src={picture.previewUrl} alt="" className="h-full w-full object-cover" />
              {picture.status === 'uploading' && <Uploading percent={uploadPercent(picture.sent)} label="image sent" />}
              {picture.status === 'error' && <Failed onRetry={() => images.onRetryPicture(picture.key)} />}
              <Remove label="remove image" onRemove={() => images.onRemovePicture(picture.key)} />
            </Tile>
          ))}
          {pictures.length < max && (
            <Tooltip content="add image">
              <button
                type="button"
                id={`${id}-image-add`}
                aria-label="add image"
                data-attach-autofocus=""
                onClick={browse}
                className="flex min-h-0 items-center justify-center rounded-card bg-backgroundTertiary text-textSecondary transition-colors duration-100 hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
              >
                <RiAddLine aria-hidden size={22} />
              </button>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}

function SendIcon({ id, disabled, onClick }: { id: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip content="send" hideOnPress>
      <Button id={id} size="sm" variant="primary" aria-label="send voice message" data-icon14="" disabled={disabled} onClick={onClick} className={ICON_SEND}>
        <RiArrowUpLine aria-hidden size={18} />
      </Button>
    </Tooltip>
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
  return (
    <div ref={root} id={`${id}-voice-view`} role="group" aria-label="voice message" data-attach-state={state} className="flex min-h-0 flex-1 flex-col">
      {(state === 'idle' || state === 'asking') && (
        <div className={CENTER}>
          <Tooltip content="record" hideOnPress>
            <button
              type="button"
              id={`${id}-voice-record`}
              aria-label="record"
              data-icon14=""
              data-attach-autofocus=""
              disabled={state === 'asking'}
              onClick={voice.onStart}
              className="flex h-16 w-16 items-center justify-center rounded-control bg-primaryBlue text-white transition-[background-color,transform] duration-100 hover:bg-primaryBlueHover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue active:scale-[0.97] disabled:opacity-60 motion-reduce:active:scale-100"
            >
              {state === 'asking' ? <RiLoader4Line aria-hidden size={28} className="motion-safe:animate-spin" /> : <RiMicFill aria-hidden size={28} />}
            </button>
          </Tooltip>
          <p>{state === 'asking' ? 'allow the microphone' : 'tap to record'}</p>
        </div>
      )}
      {state === 'recording' && (
        <div className={cn(CENTER, 'gap-3.5')}>
          <div role="timer" aria-live="off" className="relative flex items-center gap-2">
            <span aria-hidden className="h-2 w-2 rounded-avatar bg-decrease motion-safe:animate-pulse" />
            <span className="sr-only">recording </span>
            <span id={`${id}-voice-clock`} className="inline-block min-w-[3.25rem] text-right text-[22px] font-semibold tabular-nums text-textPrimary">
              {clock.now}
            </span>
            <span className="text-[13px] tabular-nums text-textTertiary">{clock.max}</span>
          </div>
          <LiveBars levels={recorder.levels} tall={40} className="w-full flex-none" />
          <div className="flex items-center gap-2">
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
        </div>
      )}
      {state === 'recorded' && recorder.clip && (
        <div className={cn(CENTER, 'gap-3.5')}>
          <AudioPlayer
            src={recorder.clip.url}
            durationMs={recorder.clip.durationMs}
            peaks={recorder.clip.peaks}
            label="recording"
            size="bar"
            className="mt-0 h-10 w-full border-0 bg-transparent max-md:h-11"
          />
          <div className="flex items-center gap-2">
            <Button id={`${id}-voice-discard`} size="sm" variant="outline-danger" onClick={recorder.discard} className="h-9 gap-2 py-0">
              <RiDeleteBinLine aria-hidden size={16} />
              discard
            </Button>
            <Button id={`${id}-voice-send`} size="sm" variant="primary" data-attach-autofocus="" onClick={sendClip} className="h-9 gap-2 py-0">
              <RiArrowUpLine aria-hidden size={16} />
              send
            </Button>
          </div>
        </div>
      )}
      {(state === 'uploading' || state === 'failed') && pending && (
        <div className={cn(CENTER, 'gap-3.5')}>
          <span
            id={`${id}-voice-preview`}
            data-status={pending.status}
            data-audio={pending.audio?.id}
            className={cn('relative flex w-full overflow-hidden rounded-card', state === 'failed' && 'border border-decrease')}
          >
            <AudioPlayer
              src={pending.previewUrl}
              durationMs={pending.durationMs}
              peaks={pending.peaks}
              size="bar"
              className="mt-0 h-10 w-full border-0 bg-transparent max-md:h-11"
            />
            {state === 'uploading' && (
              <span
                id={`${id}-voice-progress`}
                role="progressbar"
                aria-label="voice message sent"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={uploadPercent(pending.progress)}
                className="absolute inset-x-0 bottom-0 h-[3px] bg-background/60"
              >
                <span className="absolute inset-y-0 left-0 bg-primaryBlue transition-[width] duration-150" style={{ width: `${uploadPercent(pending.progress)}%` }} />
              </span>
            )}
          </span>
          <div className="flex items-center gap-2">
            <Button id={`${id}-voice-remove`} size="sm" variant="outline-danger" onClick={voice.onRemove} className="h-9 gap-2 py-0">
              <RiDeleteBinLine aria-hidden size={16} />
              discard
            </Button>
            <Button
              id={`${id}-voice-retry`}
              size="sm"
              variant="outline"
              data-attach-autofocus=""
              disabled={state !== 'failed'}
              onClick={voice.onRetry}
              className="h-9 gap-2 py-0"
            >
              <RiRefreshLine aria-hidden size={16} />
              retry
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function EmotesView({ id, composer, group, onDone }: { id: string; composer: RefObject<ComposerElement | null>; group?: string | null; onDone: () => void }) {
  const loaded = useEmoteSections(group);
  const primary = useMyEmoteGroup();
  const loading = loaded === null;
  const cols = emoteColumns(useIsMobile());
  const [query, setQuery] = useState('');
  const [lit, setLit] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const search = useRef<HTMLInputElement | null>(null);
  const all = useMemo(() => filterSections(loaded ?? NO_SECTIONS, ''), [loaded]);
  const sections = useMemo(() => filterSections(all, query), [all, query]);
  const flat = sections.flatMap((s) => s.emotes);
  const starts = sections.map((_, i) => sections.slice(0, i).reduce((n, s) => n + s.emotes.length, 0));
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

  function gridKeys(e: KeyboardEvent<HTMLDivElement>) {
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
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const next = gridMove(
      sections.map((s) => s.emotes.length),
      lit,
      e.key,
      cols
    );
    if (e.key === 'ArrowUp' && next === lit) {
      search.current?.focus();
      return;
    }
    setLit(next);
    cellAt(next)?.focus();
  }

  return (
    <div
      id={`${id}-emotes-view`}
      role="group"
      aria-label="emotes"
      aria-busy={loading || undefined}
      data-attach-state={loading ? 'loading' : flat.length > 0 ? 'picked' : 'empty'}
      className="flex min-h-0 flex-1 flex-col"
    >
      <SearchInput
        ref={search}
        id={`${id}-emotes-search`}
        label="search emotes"
        value={query}
        autoComplete="off"
        data-attach-autofocus=""
        onChange={(e) => {
          setQuery(e.target.value);
          setLit(0);
        }}
        onClear={() => {
          setQuery('');
          setLit(0);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' || flat.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          setLit(0);
          cellAt(0)?.focus();
        }}
        className="mx-2 mb-1 mt-0.5 shrink-0"
      />
      <div id={`${id}-emotes`} ref={box} onKeyDown={gridKeys} className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {loading && (
          <div id={`${id}-emotes-loading`} className={cn(EMOTE_GRID, 'pt-7')}>
            {Array.from({ length: cols * SKELETON_ROWS }, (_, i) => (
              <Bone key={i} className="aspect-square rounded-emote" />
            ))}
          </div>
        )}
        {sections.map((section, si) => {
          const badge = section.badge;
          return (
            <div key={section.group} data-emote-group={section.group}>
              <p data-emote-group-head="" className="sticky top-0 flex h-7 items-center gap-1.5 bg-backgroundSecondary text-xs font-semibold text-textTertiary">
                <GroupMark name={section.group} color={badge?.color ?? GROUP_COLOR} icon={badge?.icon} className="h-4 w-4 rounded-avatar" />
                <span className="truncate">{badge?.title || section.group}</span>
                {section.group === primary && (
                  <span data-emote-primary="" className="ml-auto flex shrink-0 items-center gap-[3px] text-[10px]">
                    <RiStarFill aria-hidden size={11} />
                    primary
                  </span>
                )}
              </p>
              <div className={EMOTE_GRID}>
                {section.emotes.map((emote, ei) => {
                  const i = (starts[si] ?? 0) + ei;
                  return (
                    <Tooltip key={emote.id} content={<EmoteCard id={emote.id} name={emote.name} info={emote} />} className={EMOTE_TIP}>
                      <button
                        type="button"
                        data-emote-cell={i}
                        data-emote={emote.name}
                        aria-label={`:${emote.name}:`}
                        tabIndex={i === lit ? 0 : -1}
                        onFocus={() => setLit(i)}
                        onClick={(e) => pick(emote, e.shiftKey, e.detail === 0)}
                        className={CELL}
                      >
                        <span className="flex h-7 w-7 items-center justify-center">
                          <EmotePicture id={emote.id} lazy />
                        </span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          );
        })}
        {flat.length === 0 && all.length > 0 && (
          <div id={`${id}-emotes-none`} className="flex h-full flex-col items-center justify-center gap-2 text-sm text-textSecondary">
            <RiEmotionUnhappyLine aria-hidden size={24} />
            <p>no emotes found</p>
          </div>
        )}
        {!loading && all.length === 0 && (
          <p id={`${id}-emotes-empty`} className="flex h-full items-center justify-center px-1 text-center text-sm text-textTertiary">
            {emotePickerEmpty(primary)}
          </p>
        )}
      </div>
    </div>
  );
}
