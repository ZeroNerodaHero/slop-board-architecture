import { RiAddLine, RiAttachmentLine, RiEmotionHappyLine, RiImageLine, RiMicLine, RiUserSmileLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { ATTACH_CLOSED, ATTACH_TITLES, attachCount, attachEscape, type AttachNav, attachPick, attachToggle, type AttachView } from '@/infra/attach-menu';
import type { Mood } from '@/infra/mascot';
import { MOBILE_QUERY } from '@/infra/mobile';
import { shouldIgnore } from '@/infra/save-shortcut';
import { type AttachImages, AttachHeader, type AttachVoice, EmotesView, ImageView, VoiceView } from '@/shared-components/AttachViews';
import type { ComposerElement } from '@/shared-components/ChatTextBox';
import type { MoodGrid } from '@/shared-components/MoodGrid';
import { NoticeDialog } from '@/shared-components/NoticeDialog';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';

export type { AttachImages, AttachVoice } from '@/shared-components/AttachViews';

export const ATTACH_GAP = 6;
const EDGE = 4;
const PHONE_INSET = 10;
const ROW =
  'flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-sm text-textPrimary transition-[background-color,color,transform] duration-100 hover:bg-backgroundTertiary focus-visible:bg-backgroundTertiary focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100 max-md:h-11';

export interface AttachHandle {
  show: (view: AttachView) => void;
  close: () => void;
}

interface Row {
  key: Exclude<AttachView, 'menu'>;
  label: string;
  icon: ReactNode;
}

export interface AttachAction {
  key: string;
  label: string;
  icon: ReactNode;
  onPick: () => void;
}

type Focus = 'first' | 'view' | Exclude<AttachView, 'menu'> | null;

export function AttachMenu({
  id,
  className,
  iconSize = 20,
  images,
  voice,
  composer,
  group,
  mood,
  over = false,
  error,
  onError,
  handle,
  extra,
  boardFiles = false,
  actions = []
}: {
  id: string;
  className: string;
  iconSize?: number;
  images?: AttachImages;
  voice?: AttachVoice;
  composer?: RefObject<ComposerElement | null>;
  group?: string | null;
  mood?: { me: string; onPick: (mood: Mood) => void; Grid: typeof MoodGrid };
  over?: boolean;
  error: string | null;
  onError: (words: string | null) => void;
  handle?: RefObject<AttachHandle | null>;
  extra?: ReactNode;
  boardFiles?: boolean;
  actions?: AttachAction[];
}) {
  const signedIn = !!useAtomValue(meAtom);
  const [nav, setNav] = useState<AttachNav>(ATTACH_CLOSED);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const pop = useRef<HTMLDivElement | null>(null);
  const focusNext = useRef<Focus>(null);
  const failedSeen = useRef<Set<string>>(new Set());
  const shown = nav.open && host !== null;
  const view = nav.view;
  const phase = voice?.recorder.phase ?? 'idle';
  const busyVoice = phase !== 'idle';
  const count = attachCount({
    pictures: images?.pictures.length ?? 0,
    video: !!images?.video,
    voice: !!voice?.pending || phase === 'stopped'
  });
  useStackedWindow(pop, 'attach', shown);

  const hostNow = () => button.current?.closest<HTMLElement>('dialog:modal, [data-sheet-open]') ?? document.body;

  const close = (back = false) => {
    setNav(ATTACH_CLOSED);
    if (back) button.current?.focus({ preventScroll: true });
  };

  const goTo = (to: AttachView, focus: Focus) => {
    setHost(hostNow());
    focusNext.current = focus;
    setNav(attachPick(to));
  };

  useImperativeHandle(handle, () => ({
    show: (to: AttachView) => goTo(to, null),
    close: () => setNav(ATTACH_CLOSED)
  }));

  const pictures = images?.pictures;
  const clip = images?.video;
  const pending = voice?.pending;
  useEffect(() => {
    const failed: [string, string][] = [
      ...(pictures ?? []).filter((p) => p.status === 'error').map((p): [string, string] => [p.key, p.error ?? 'that picture did not go up']),
      ...(clip?.status === 'error' ? [[clip.key, clip.error ?? 'that video did not go up'] as [string, string]] : []),
      ...(pending?.status === 'error' ? [[pending.key, pending.error ?? 'that voice message did not go up'] as [string, string]] : [])
    ];
    const fresh = failed.find(([key]) => !failedSeen.current.has(key));
    failedSeen.current = new Set(failed.map(([key]) => key));
    if (fresh) onError(fresh[1]);
  }, [pictures, clip, pending, onError]);

  const rows: Row[] = [];
  if (images)
    rows.push({
      key: 'image',
      label: boardFiles ? 'file' : 'image',
      icon: boardFiles ? <RiAttachmentLine aria-hidden size={18} /> : <RiImageLine aria-hidden size={18} />
    });
  if (voice) rows.push({ key: 'voice', label: 'voice message', icon: <RiMicLine aria-hidden size={18} /> });
  if (mood) rows.push({ key: 'mood', label: 'mood', icon: <RiUserSmileLine aria-hidden size={18} /> });
  if (composer && signedIn) rows.push({ key: 'emotes', label: 'emotes', icon: <RiEmotionHappyLine aria-hidden size={18} /> });

  useLayoutEffect(() => {
    const el = pop.current;
    if (!shown || !el) return;
    const place = () => {
      const a = button.current?.getBoundingClientRect();
      if (!a) return;
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const phone = window.matchMedia(MOBILE_QUERY).matches;
      const left = phone ? PHONE_INSET : Math.max(EDGE, Math.min(a.left, vw - el.offsetWidth - EDGE));
      const bottom = a.top - ATTACH_GAP;
      el.style.maxHeight = `${Math.max(0, bottom - EDGE)}px`;
      el.style.left = `${left}px`;
      el.style.bottom = `${vh - bottom}px`;
      const got = el.getBoundingClientRect();
      if (Math.abs(got.left - left) > 0.5) el.style.left = `${left + left - got.left}px`;
      if (Math.abs(got.bottom - bottom) > 0.5) el.style.bottom = `${vh - bottom + got.bottom - bottom}px`;
    };
    place();
    const grew = new ResizeObserver(place);
    grew.observe(el);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    const kept = (target: EventTarget | null) =>
      target instanceof Node &&
      (!!pop.current?.contains(target) || !!button.current?.contains(target) || (target instanceof Element && !!target.closest(`[id="${id}-error"]`)));
    const outside = (e: PointerEvent) => {
      if (kept(e.target)) return;
      close();
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
      if (pop.current?.contains(document.activeElement) || kept(document.activeElement)) return;
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      grew.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [shown]);

  useLayoutEffect(() => {
    const el = pop.current;
    const want = focusNext.current;
    if (!shown || !el || !want) return;
    focusNext.current = null;
    const find = (selector: string) => el.querySelector<HTMLElement>(selector);
    if (want === 'first') find('[role="menuitem"]')?.focus({ preventScroll: true });
    else if (want === 'view')
      (find('[data-attach-autofocus]:not(:disabled)') ?? find('[data-mood-cell="0"]') ?? find('[data-attach-back]'))?.focus({ preventScroll: true });
    else find(`[data-pick="${want}"]`)?.focus({ preventScroll: true });
  }, [shown, view]);

  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) {
      e.preventDefault();
      e.stopPropagation();
      const next = attachEscape(nav);
      if (next.focus === 'trigger') close(true);
      else {
        focusNext.current = next.focus;
        setNav(next.nav);
      }
      return;
    }
    if (view !== 'menu' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const all = Array.from(pop.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  }

  const back = () => {
    focusNext.current = view === 'menu' ? null : view;
    setNav(attachPick('menu'));
  };

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        aria-label="attach"
        aria-haspopup="menu"
        aria-expanded={nav.open}
        aria-controls={nav.open ? `${id}-menu` : undefined}
        aria-describedby={count > 0 || busyVoice ? `${id}-count` : undefined}
        data-attached={count > 0 ? count : undefined}
        data-recording={phase === 'recording' || undefined}
        onClick={() => {
          const next = attachToggle(nav, busyVoice && !!voice);
          if (next.open) setHost(hostNow());
          focusNext.current = next.open ? (next.view === 'menu' ? 'first' : 'view') : null;
          setNav(next);
        }}
        className={cn(className, 'relative', (nav.open || count > 0 || busyVoice) && 'text-primaryBlue', nav.open && 'bg-backgroundTertiary')}
      >
        <RiAddLine size={iconSize} aria-hidden />
        {phase === 'recording' ? (
          <span aria-hidden className="pointer-events-none absolute right-0.5 top-0.5 h-2 w-2 rounded-avatar bg-decrease motion-safe:animate-pulse" />
        ) : (
          count > 0 && (
            <span
              aria-hidden
              className="pointer-events-none absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-avatar bg-primaryBlue px-1 text-[10px] font-semibold leading-none tabular-nums text-background"
            >
              {count}
            </span>
          )
        )}
      </button>
      {(count > 0 || busyVoice) && (
        <span id={`${id}-count`} className="sr-only">
          {phase === 'recording' ? 'recording' : `${count} attached`}
        </span>
      )}
      {shown &&
        createPortal(
          <div
            ref={pop}
            id={`${id}-menu`}
            data-attach-view={view}
            data-over={over || undefined}
            onKeyDown={keys}
            onMouseDown={(e) => {
              if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
            }}
            onBlur={(e) => {
              const to = e.relatedTarget;
              if (!(to instanceof Node) || pop.current?.contains(to) || button.current === to) return;
              if (to instanceof Element && (to.closest('[data-composer]') || to.closest(`[id="${id}-error"]`))) return;
              close();
            }}
            className={cn(
              'fixed left-0 flex flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary text-sm transition-colors duration-100 motion-safe:animate-attach-in max-md:w-[calc(100vw-20px)]',
              view === 'menu' ? 'w-[11.5rem] p-1' : view === 'mood' ? 'h-[272px] w-80 max-md:h-[300px]' : 'w-80',
              over && 'border-primaryBlue bg-primaryBlue/5'
            )}
          >
            {view === 'menu' ? (
              <ul role="menu" aria-label="attach" className="flex min-h-0 flex-col overflow-y-auto">
                {rows.map((row) => (
                  <li key={row.key} role="none">
                    <button
                      role="menuitem"
                      type="button"
                      id={`${id}-${row.key}`}
                      data-pick={row.key}
                      className={ROW}
                      onClick={() => {
                        if (boardFiles && row.key === 'image') {
                          images?.input.current?.click();
                          close();
                          return;
                        }
                        goTo(row.key, 'view');
                      }}
                    >
                      <span className="flex text-textSecondary">{row.icon}</span>
                      {row.label}
                    </button>
                  </li>
                ))}
                {actions.map((action) => (
                  <li key={action.key} role="none">
                    <button
                      role="menuitem"
                      type="button"
                      id={`${id}-${action.key}`}
                      data-pick={action.key}
                      className={ROW}
                      onClick={() => {
                        close(true);
                        action.onPick();
                      }}
                    >
                      <span className="flex text-textSecondary">{action.icon}</span>
                      {action.label}
                    </button>
                  </li>
                ))}
                {extra}
              </ul>
            ) : (
              <>
                {view !== 'emotes' && <AttachHeader id={id} view={view} label={ATTACH_TITLES[view]} onBack={back} />}
                {view === 'image' && images && <ImageView id={id} images={images} over={over} />}
                {view === 'voice' && voice && <VoiceView id={id} voice={voice} onSent={() => close()} />}
                {view === 'emotes' && composer && <EmotesView id={id} composer={composer} group={group} onBack={back} onDone={() => close()} />}
                {view === 'mood' && mood && (
                  <div id={`${id}-mood-view`} role="group" aria-label="mood" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                    <mood.Grid
                      id={`${id}-mood`}
                      me={mood.me}
                      onPick={(picked) => {
                        close(true);
                        mood.onPick(picked);
                      }}
                    />
                  </div>
                )}
              </>
            )}
          </div>,
          host
        )}
      {error && <NoticeDialog id={`${id}-error`} title={error} onClose={() => onError(null)} />}
    </>
  );
}
