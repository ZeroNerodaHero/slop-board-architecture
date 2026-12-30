import { RiCheckLine, RiCloseLine, RiExternalLinkLine, RiFileCopyLine, RiGlobalLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type KeyboardEvent, type MouseEvent, type ReactNode, type SyntheticEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { ProfileEmpty } from '@/app/profile/PhoneProfile';
import { PhoneBarSample } from '@/app/profile/PhoneProfileSample';
import { type AboutBlock, shownBlocks, withoutSocials, withSentLink } from '@/infra/about-blocks';
import type { PresetSlots } from '@/infra/about-presets';
import { textSizeAtom } from '@/infra/atoms/settings-atoms';
import { copyText } from '@/infra/copy-text';
import { useIsMobile } from '@/infra/mobile';
import { About } from '@/shared-components/About';
import { Button, buttonClassName } from '@/shared-components/Button';
import { useSheetBack } from '@/shared-components/MobileSheet';
import { ProfileCard, type ProfilePeek, useProfileCard } from '@/shared-components/ProfilePopup';
import { Segmented } from '@/shared-components/Segmented';
import { TapReason } from '@/shared-components/TapReason';
import { Tooltip, type TooltipAt } from '@/shared-components/Tooltip';
import { closesFirst, useLooseEscape } from '@/shared-components/useLooseEscape';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';

import { AboutDoc, type AboutDocValue } from './AboutDoc';
import { TOOL } from './tool';
import type { PressHandlers } from './usePressGuard';
import type { PageMeta } from './BlockView';
import { SplitPublish, splitSide } from './PresetParts';
import { WholeLine } from './WholeLine';

export type PreviewView = 'profile' | 'phone';

const VIEWS: readonly { value: PreviewView; label: string }[] = [
  { value: 'profile', label: 'profile' },
  { value: 'phone', label: 'mobile' }
];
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

function PhoneView({ name, peek, doc }: { name: string; peek: ProfilePeek; doc: AboutDocValue }) {
  const visited = useMemo(() => ({ ...doc, meta: withoutSocials(doc.meta) }), [doc]);
  return (
    <div
      id="about-preview-phone"
      className="mx-auto flex h-full max-h-[780px] w-[390px] max-w-full flex-col overflow-hidden rounded-panel border border-primaryStroke bg-background max-md:max-h-none max-md:rounded-none max-md:border-0"
    >
      <PhoneBarSample name={name} avatar={doc.meta.avatar} peek={peek} />
      <div id="about-preview-phone-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ReadOnly>
          <div className="p-3">
            {shownBlocks(visited.blocks, 0).length === 0 ? (
              <ProfileEmpty />
            ) : (
              <AboutDoc.Provider value={visited}>
                <About name={name} id="about-preview-phone-about" />
              </AboutDoc.Provider>
            )}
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
      className="mx-auto flex h-[31.625rem] max-h-full w-full max-w-[720px] flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary text-base text-textPrimary max-md:h-full"
    >
      <ReadOnly className="flex min-h-0 flex-1 flex-col max-md:pt-6">
        <ProfileCard target={{ name, verified: false, avatar }} peek={peek} openedOn="" close={() => undefined} sample />
      </ReadOnly>
    </div>
  );
}

function FailNote({ text, sending, className }: { text: string; sending: boolean; className: string }) {
  return (
    <div className={cn('flex min-w-0 items-center', className)}>
      <WholeLine id="about-preview-note-whole" text={text} up className="flex min-w-0">
        <Tooltip content={text || null} className="max-w-xs whitespace-normal [overflow-wrap:anywhere]">
          <span id="about-preview-note" role="status" className="min-w-0 truncate font-code text-[11px] text-decrease">
            {text}
          </span>
        </Tooltip>
      </WholeLine>
      {sending && (
        <span aria-hidden className="shrink-0 font-code text-[11px] text-textTertiary">
          saving…
        </span>
      )}
    </div>
  );
}

function LinkPill({ name, className }: { name: string; className?: string }) {
  const url = aboutMeUrl(name);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <div id="about-preview-link" className={cn('flex min-w-[5.5rem] max-w-[380px] flex-1 bubble:min-w-[5.75rem] md:w-[380px] md:flex-initial', className)}>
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
  held,
  failed,
  note,
  sending,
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
  held: boolean;
  failed: boolean;
  note: string;
  sending: boolean;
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
  const [whyAt, setWhyAt] = useState<TooltipAt | undefined>(undefined);
  const small = useIsMobile();
  const tight = useAtomValue(textSizeAtom) > 100;
  const peek = useProfileCard(name);
  const doc = useMemo(() => ({ blocks: blocks.map(withSentLink), cols, meta }), [blocks, cols, meta]);
  useStackedWindow(root, 'about-preview');
  useLooseEscape(root, 'about-preview', onClose);
  useSheetBack(onClose, true, 'about-preview');

  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>('#about-preview-close')?.focus({ preventScroll: true });
    return () => back?.focus?.({ preventScroll: true });
  }, []);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (e.defaultPrevented || closesFirst('about-preview') || (e.target instanceof Node && !e.currentTarget.contains(e.target))) return;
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

  const nothing = !changed && !failed;
  const blocked = !failed && (nothing || busy || held);
  const publish = (
    <button
      id="about-preview-publish"
      type="button"
      aria-disabled={blocked}
      aria-describedby={nothing ? 'about-preview-why' : undefined}
      aria-busy={blocked && changed}
      {...press}
      onPointerDownCapture={(e) => {
        const link = root.current?.querySelector('#about-preview-link')?.getBoundingClientRect();
        setWhyAt(e.pointerType === 'touch' && link && e.currentTarget.getBoundingClientRect().top >= link.bottom ? 'left' : undefined);
      }}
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
      {failed ? 'retry' : nothing ? 'publish' : publishWord}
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
      <div id="about-preview-backdrop" data-window-shade="" aria-hidden onClick={onClose} className="absolute inset-0 select-none bg-black/60" />
      <div aria-hidden className="pointer-events-none absolute inset-0" />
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
              <PhoneView name={name} peek={peek} doc={doc} />
            ) : (
              <ProfileView name={name} peek={peek} avatar={meta.avatar} />
            )}
          </div>
        </AboutDoc.Provider>
        <footer
          id="about-preview-footer"
          className="relative flex shrink-0 flex-wrap items-center gap-2 border-t border-primaryStroke px-3 py-2 max-md:pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <LinkPill name={name} className={cn((note || sending) && (small ? 'invisible' : tight && 'max-[863px]:invisible'))} />
          <FailNote
            text={note}
            sending={sending}
            className={cn('h-8', small ? 'absolute left-3 top-2 w-[5.75rem]' : 'flex-1 justify-end', !small && tight && 'max-[863px]:absolute max-[863px]:left-3 max-[863px]:top-2 max-[863px]:w-[380px] max-[863px]:justify-start')}
          />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {discard}
            <SplitPublish id="about-preview-save-preset" slots={presets} onSave={onSavePreset} name={name} meta={meta}>
              <TapReason id="about-preview-why" why={nothing ? 'nothing to publish' : null} at={whyAt}>
                {publish}
              </TapReason>
            </SplitPublish>
          </div>
        </footer>
      </section>
    </div>,
    document.body
  );
}
