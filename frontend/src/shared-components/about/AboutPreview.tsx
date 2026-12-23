import { RiCheckLine, RiCloseLine, RiExternalLinkLine, RiFileCopyLine, RiGlobalLine } from '@remixicon/react';
import { type KeyboardEvent, type MouseEvent, type ReactNode, type SyntheticEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { AboutBlock } from '@/infra/about-blocks';
import type { PresetSlots } from '@/infra/about-presets';
import { copyText } from '@/infra/copy-text';
import { useIsMobile } from '@/infra/mobile';
import { About } from '@/shared-components/About';
import { Button, buttonClassName } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { ProfileCard, type ProfilePeek, useProfileCard } from '@/shared-components/ProfilePopup';
import { Segmented } from '@/shared-components/Segmented';
import { Tooltip } from '@/shared-components/Tooltip';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';

import { AboutDoc } from './AboutDoc';
import { TOOL } from './tool';
import type { PressHandlers } from './usePressGuard';
import type { PageMeta } from './BlockView';
import { SplitPublish, splitSide } from './PresetParts';

export type PreviewView = 'profile' | 'phone';

const VIEWS: readonly { value: PreviewView; label: string }[] = [
  { value: 'profile', label: 'profile' },
  { value: 'phone', label: 'mobile' }
];
const PHONE_TABS = ['about', 'socials'] as const;
const PHONE_TAB =
  '-mb-px min-h-11 whitespace-nowrap border-b-2 px-3 text-sm font-semibold leading-tight bubble:mb-0 bubble:min-h-10 bubble:rounded-control bubble:border-b-0';
const FOCUSABLE = 'button:not(:disabled), a[href], [tabindex="0"]';
const DEAD = 'a, button, [role=button], [role=tab], [role=link], input, textarea, label, summary, [tabindex]';
const SITE = 'https://nodentity.xyz';

export function aboutMeUrl(name: string): string {
  return `${SITE}/about-me/${encodeURIComponent(name)}`;
}

function stopDead(e: SyntheticEvent) {
  const at = e.target;
  if (!(at instanceof Element)) return;
  if (!at.closest(DEAD)) return;
  e.preventDefault();
  e.stopPropagation();
}

function ReadOnly({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      data-read-only=""
      onClickCapture={stopDead}
      onAuxClickCapture={stopDead}
      onDragStartCapture={(e) => e.preventDefault()}
      className={cn('[&_audio]:pointer-events-none [&_iframe]:pointer-events-none [&_video]:pointer-events-none', className)}
    >
      {children}
    </div>
  );
}

function PhoneView({ name, peek }: { name: string; peek: ProfilePeek }) {
  return (
    <div
      id="about-preview-phone"
      className="mx-auto flex h-full max-h-[780px] w-[390px] max-w-full flex-col overflow-hidden rounded-panel border border-primaryStroke bg-background max-md:max-h-none max-md:rounded-none max-md:border-0"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-primaryStroke px-3 py-2">
        <Face name={name} version={peek.card?.avatar ?? null} className="h-8 w-8 text-sm" />
        <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
      </div>
      <div id="about-preview-phone-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ReadOnly>
          <div className="flex border-b border-primaryStroke px-1 bubble:border-transparent">
            {PHONE_TABS.map((t) => (
              <span
                key={t}
                className={cn(
                  PHONE_TAB,
                  'flex items-center',
                  t === 'about' ? 'border-primaryBlue text-textPrimary bubble:bg-backgroundTertiary' : 'border-transparent text-textSecondary'
                )}
              >
                {t}
              </span>
            ))}
          </div>
          <div className="px-4 pb-4 pt-4">
            <About name={name} id="about-preview-phone-about" />
          </div>
        </ReadOnly>
      </div>
    </div>
  );
}

function ProfileView({ name, peek, avatar }: { name: string; peek: ProfilePeek; avatar: number | null }) {
  return (
    <div
      id="about-preview-profile"
      className="mx-auto flex w-full max-w-[720px] flex-col overflow-hidden border border-primaryStroke bg-backgroundSecondary text-base text-textPrimary md:rounded-panel max-md:rounded-panel"
    >
      <ReadOnly className="flex flex-col pb-0 pt-0 max-md:pt-5">
        <ProfileCard target={{ name, verified: false, avatar }} peek={peek} openedOn="" close={() => undefined} />
      </ReadOnly>
    </div>
  );
}

function LinkPill({ name }: { name: string }) {
  const url = aboutMeUrl(name);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <div id="about-preview-link" className="flex min-w-0 max-w-[380px] flex-auto">
      <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-l-control border border-primaryStroke bg-backgroundSecondary pl-2.5 pr-3 bubble:pl-3">
        <RiGlobalLine size={14} aria-hidden className="shrink-0 text-textTertiary" />
        <span id="about-preview-link-text" className="min-w-0 truncate text-xs text-textSecondary">
          <span className="max-md:hidden">{url.replace(/^https:\/\/([^/]+).*$/, '$1')}</span>
          {url.replace(/^https:\/\/[^/]+/, '')}
        </span>
      </div>
      <Tooltip content={copied ? 'copied' : 'copy link'}>
        <button
          id="about-preview-copy"
          type="button"
          aria-label="copy link"
          data-icon14=""
          onClick={() => void copyText(url).then((ok) => setCopied(ok))}
          className="flex size-8 shrink-0 items-center justify-center border border-l-0 border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors duration-150 hover:bg-backgroundTertiary hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue bubble:w-9"
        >
          {copied ? <RiCheckLine size={14} aria-hidden /> : <RiFileCopyLine size={14} aria-hidden />}
        </button>
      </Tooltip>
      <Tooltip content="open">
        <a
          id="about-preview-open"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="open"
          data-icon14=""
          className="flex size-8 shrink-0 items-center justify-center border border-l-0 border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors duration-150 hover:bg-backgroundTertiary hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue bubble:w-9 rounded-r-control bubble:pr-0.5"
        >
          <RiExternalLinkLine size={14} aria-hidden />
        </a>
      </Tooltip>
    </div>
  );
}

export function AboutPreview({
  name,
  blocks,
  cols,
  meta,
  changed,
  busy,
  publishWord,
  presets,
  onSavePreset,
  onDiscard,
  press,
  onPublish,
  onClose
}: {
  name: string;
  blocks: readonly AboutBlock[];
  cols: number;
  meta: PageMeta;
  changed: boolean;
  busy: boolean;
  publishWord: string;
  presets: PresetSlots;
  onSavePreset: (i: number) => void;
  onDiscard: () => void;
  press: PressHandlers;
  onPublish: (e: MouseEvent) => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const [view, setView] = useState<PreviewView>('profile');
  const small = useIsMobile();
  const peek = useProfileCard(name);
  const doc = useMemo(() => ({ blocks, cols, meta }), [blocks, cols, meta]);
  useStackedWindow(root, 'about-preview');

  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>('#about-preview-close')?.focus({ preventScroll: true });
    return () => back?.focus?.({ preventScroll: true });
  }, []);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.getClientRects().length > 0);
    const first = all[0];
    const last = all[all.length - 1];
    if (!first || !last) return;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !box.current?.contains(at))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (at === last || !box.current?.contains(at))) {
      e.preventDefault();
      first.focus();
    }
  };

  const nothing = !changed;
  const blocked = nothing || busy;
  const publish = (
    <button
      id="about-preview-publish"
      type="button"
      aria-disabled={blocked}
      aria-busy={busy && changed}
      {...press}
      onClick={(e) => {
        if (!nothing) onPublish(e);
      }}
      className={splitSide(
        buttonClassName(
          'primary',
          cn('h-8 min-w-[5.5rem] shrink-0 px-3 py-0 text-xs max-md:min-h-0', blocked && 'cursor-not-allowed opacity-50 hover:border-primaryBlue hover:bg-primaryBlue'),
          'sm'
        ),
        'l'
      )}
    >
      {nothing ? 'publish' : publishWord}
    </button>
  );
  const discard = (
    <Button
      id="about-preview-discard"
      size="sm"
      variant="outline-danger"
      className={cn('h-8 shrink-0 px-3 py-0 text-xs max-md:min-h-0', !changed && 'invisible')}
      aria-hidden={!changed}
      disabled={busy || !changed}
      onClick={onDiscard}
    >
      discard
    </Button>
  );

  return createPortal(
    <div
      ref={root}
      id="about-preview-modal"
      data-modal-layer=""
      onKeyDown={onKey}
      className={cn('fixed inset-0 flex justify-center', small ? 'items-stretch' : 'items-center p-4')}
    >
      <div id="about-preview-backdrop" aria-hidden onClick={onClose} className="absolute inset-0 bg-black/60" />
      <section
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-preview-title"
        className={cn(
          'relative flex flex-col overflow-hidden border border-primaryStroke bg-background text-textPrimary',
          small ? 'h-dvh w-full border-0 pt-[env(safe-area-inset-top)]' : 'h-[min(900px,calc(100dvh-2rem))] w-[min(1180px,calc(100vw-2rem))] rounded-panel'
        )}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-primaryStroke px-3 py-2">
          <h2 id="about-preview-title" className="min-w-0 flex-1 truncate border-l-4 border-primaryBlue pl-3 text-sm font-semibold">
            preview
          </h2>
          <Segmented id="about-preview-view" label="preview as" options={VIEWS} value={view} onChange={setView} className={cn('shrink-0', small && 'h-9')} />
          <div className="flex min-w-0 flex-1 justify-end">
            <button id="about-preview-close" type="button" aria-label="close" aria-keyshortcuts="Escape" onClick={onClose} className={cn(TOOL, small && 'size-10')}>
              <RiCloseLine size={16} aria-hidden />
            </button>
          </div>
        </header>
        <AboutDoc.Provider value={doc}>
          <div
            id="about-preview-body"
            data-view={view}
            className={cn(
              'min-h-0 flex-1 bg-backgroundSecondary',
              view === 'phone' ? (small ? 'overflow-hidden' : 'overflow-hidden p-4') : 'overflow-y-auto overscroll-contain p-4 max-md:p-2'
            )}
          >
            {view === 'phone' ? (
              <PhoneView name={name} peek={peek} />
            ) : (
              <ProfileView name={name} peek={peek} avatar={meta.avatar} />
            )}
          </div>
        </AboutDoc.Provider>
        <footer
          id="about-preview-footer"
          className="flex shrink-0 items-center gap-2 border-t border-primaryStroke px-3 py-2 max-md:pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <LinkPill name={name} />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {discard}
            <SplitPublish id="about-preview-save-preset" slots={presets} onSave={onSavePreset} name={name} meta={meta}>
              {nothing ? <Tooltip content="nothing to publish">{publish}</Tooltip> : publish}
            </SplitPublish>
          </div>
        </footer>
      </section>
    </div>,
    document.body
  );
}
