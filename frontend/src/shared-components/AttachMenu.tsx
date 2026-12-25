import { RiAddLine, RiAttachmentLine, RiEmotionHappyLine, RiImageLine, RiMicLine, RiUserSmileLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { ATTACH_CLOSED, ATTACH_TITLES, attachBack, attachCount, type AttachNav, attachPick, attachToggle, type AttachView } from '@/infra/attach-menu';
import type { Mood } from '@/infra/mascot';
import { MOBILE_QUERY } from '@/infra/mobile';
import { shouldIgnore } from '@/infra/save-shortcut';
import { type AttachAction, AttachHeader, type AttachImages, attachPicked, type AttachVoice, EmotesView } from '@/shared-components/AttachViews';
import type { ComposerElement } from '@/shared-components/ChatTextBox';
import type { MoodGrid } from '@/shared-components/MoodGrid';
import { NoticeDialog } from '@/shared-components/NoticeDialog';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';

export type { AttachAction, AttachImages, AttachVoice } from '@/shared-components/AttachViews';

export const ATTACH_GAP = 6;
const EDGE = 4;
const PHONE_INSET = 10;
const ROW =
  'flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-sm text-textPrimary transition-[background-color,color,transform] duration-100 hover:bg-backgroundTertiary focus-visible:bg-backgroundTertiary focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100 max-md:h-11';

export interface AttachHandle {
  show: (view: AttachView) => void;
  close: () => void;
}

type Row = AttachAction;

type Focus = 'first' | 'view' | Exclude<AttachView, 'menu'> | null;

export function AttachMenu({
  id,
  className,
  iconSize = 20,
  images,
  voice,
  picked = attachPicked(images, voice),
  composer,
  group,
  mood,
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
  picked?: boolean;
  composer?: RefObject<ComposerElement | null>;
  group?: string | null;
  mood?: { me: string; onPick: (mood: Mood) => void; Grid: typeof MoodGrid };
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
  const count = attachCount({
    pictures: images?.pictures.length ?? 0,
    video: !!images?.video,
    voice: !!voice?.pending || phase !== 'idle'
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
    show: (to: AttachView) => (nav.open && nav.view === to ? close(true) : goTo(to, 'view')),
    close: () => setNav(ATTACH_CLOSED)
  }));

  const [wasPicked, setWasPicked] = useState(picked);
  if (wasPicked !== picked) {
    setWasPicked(picked);
    if (picked && view === 'menu') setNav(ATTACH_CLOSED);
  }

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
      icon: boardFiles ? <RiAttachmentLine aria-hidden size={18} /> : <RiImageLine aria-hidden size={18} />,
      onPick: () => {
        close(true);
        images.input.current?.click();
      }
    });
  if (voice)
    rows.push({
      key: 'voice',
      label: 'voice message',
      icon: <RiMicLine aria-hidden size={18} />,
      onPick: () => {
        close(true);
        voice.onStart();
      }
    });
  if (mood) rows.push({ key: 'mood', label: 'mood', icon: <RiUserSmileLine aria-hidden size={18} />, onPick: () => goTo('mood', 'view') });
  if (composer && signedIn) rows.push({ key: 'emotes', label: 'emotes', icon: <RiEmotionHappyLine aria-hidden size={18} />, onPick: () => goTo('emotes', 'view') });
  for (const action of actions)
    rows.push({
      ...action,
      onPick: () => {
        close(true);
        action.onPick();
      }
    });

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
      const bottom = (document.getElementById(`${id}-panel`)?.getBoundingClientRect().top ?? a.top) - ATTACH_GAP;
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
      (!!pop.current?.contains(target) ||
        !!button.current?.contains(target) ||
        (target instanceof Element && !!target.closest(`[id="${id}-error"], [data-attach-opens="${view}"]`)));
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
  }, [shown, view, id]);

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
      back();
      return;
    }
    if (view !== 'menu' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const all = Array.from(pop.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  }

  function back() {
    const next = attachBack(nav, picked);
    if (next.focus === 'trigger') {
      close(true);
      return;
    }
    focusNext.current = next.focus;
    setNav(next.nav);
  }

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        aria-label="attach"
        aria-haspopup={picked ? undefined : 'menu'}
        aria-expanded={picked ? undefined : nav.open}
        aria-controls={nav.open ? `${id}-menu` : undefined}
        aria-describedby={count > 0 ? `${id}-count` : undefined}
        data-attached={count > 0 ? count : undefined}
        data-recording={phase === 'recording' || undefined}
        onClick={() => {
          if (picked) {
            close();
            images?.input.current?.click();
            return;
          }
          const next = attachToggle(nav);
          if (next.open) setHost(hostNow());
          focusNext.current = next.open ? 'first' : null;
          setNav(next);
        }}
        className={cn(className, 'relative', (nav.open || count > 0) && 'text-primaryBlue', nav.open && 'bg-backgroundTertiary')}
      >
        <RiAddLine size={iconSize} aria-hidden />
      </button>
      {count > 0 && (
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
              view === 'menu' ? 'w-[11.5rem] p-1' : view === 'mood' ? 'h-[272px] w-80 max-md:h-[300px]' : 'w-80'
            )}
          >
            {view === 'menu' ? (
              <ul role="menu" aria-label="attach" className="flex min-h-0 flex-col overflow-y-auto">
                {rows.map((row) => (
                  <li key={row.key} role="none">
                    <button role="menuitem" type="button" id={`${id}-${row.key}`} data-pick={row.key} className={ROW} onClick={row.onPick}>
                      <span className="flex text-textSecondary">{row.icon}</span>
                      {row.label}
                    </button>
                  </li>
                ))}
                {extra}
              </ul>
            ) : (
              <>
                {view !== 'emotes' && <AttachHeader id={id} view={view} label={ATTACH_TITLES[view]} onBack={back} />}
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
