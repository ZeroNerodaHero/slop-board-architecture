import { type AnchorHTMLAttributes, Fragment, type MouseEvent, type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { isSameOrigin } from '@/infra/about';
import { linkWarningAtom, setLinkWarning } from '@/infra/atoms/settings-atoms';
import { useIsMobile } from '@/infra/mobile';
import { store } from '@/infra/store';
import { buttonClassName } from '@/shared-components/Button';
import { SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { Tooltip } from '@/shared-components/Tooltip';
import { Checkbox } from '@/shared-components/user-modal/parts';
import { cn } from '@/utils/cn';
import { siteName } from '@/utils/site-name';

export const EXTERNAL_REL = 'noopener noreferrer nofollow';

export function siteOf(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return href;
  }
}

function asks(href: string): boolean {
  return !isSameOrigin(href) && store.get(linkWarningAtom);
}

export function useExternalLink(href: string, from?: string, ugc = false) {
  const [asking, setAsking] = useState(false);
  const ask = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || !asks(href)) return;
    e.preventDefault();
    setAsking(true);
  };
  return {
    onClick: ask,
    onAuxClick: (e: MouseEvent<HTMLAnchorElement>) => {
      if (e.button === 1) ask(e);
    },
    dialog: asking ? <LeaveDialog href={href} from={from} ugc={ugc} onClose={() => setAsking(false)} /> : null
  };
}

type ExternalLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'target' | 'rel'> & {
  href: string;
  from?: string;
  ugc?: boolean;
  children?: ReactNode;
};

export function ExternalLink({ href, from, ugc = false, onClick, onAuxClick, children, ...rest }: ExternalLinkProps) {
  const link = useExternalLink(href, from, ugc);
  return (
    <>
      <a
        {...rest}
        href={href}
        target="_blank"
        rel={ugc ? `${EXTERNAL_REL} ugc` : EXTERNAL_REL}
        onClick={(e) => {
          onClick?.(e);
          link.onClick(e);
        }}
        onAuxClick={(e) => {
          onAuxClick?.(e);
          link.onAuxClick(e);
        }}
      >
        {children}
      </a>
      {link.dialog}
    </>
  );
}

interface LeaveDialogProps {
  href: string;
  from?: string;
  ugc?: boolean;
  onClose: () => void;
}

export function LeaveDialog({ href, from, ugc, onClose }: LeaveDialogProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setHost(anchor.current?.ownerDocument.body ?? null);
  }, []);
  return (
    <>
      <span ref={anchor} hidden />
      {host && createPortal(<LeaveBox href={href} from={from} ugc={ugc} onClose={onClose} />, host)}
    </>
  );
}

function atDots(host: string): ReactNode {
  return host.split('.').map((part, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          .<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));
}

function ArrowIcon() {
  return (
    <svg aria-hidden width={20} height={20} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" />
    </svg>
  );
}

function PhoneAddress({ href }: { href: string }) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (open || !box.current || !text.current) return;
    const measure = () => setCut((text.current?.offsetHeight ?? 0) > (box.current?.clientHeight ?? 0) + 1);
    const sized = new ResizeObserver(measure);
    sized.observe(text.current);
    return () => sized.disconnect();
  }, [open]);
  return (
    <div className="relative mt-0.5 text-[13px] leading-[18px] text-textSecondary">
      <div ref={box} className={open ? 'max-h-[171px] overflow-y-auto overscroll-contain' : 'max-h-9 overflow-hidden'}>
        <p ref={text} id="leave-site-href" className="break-all">
          {href}
        </p>
      </div>
      {cut && !open && (
        <button
          id="leave-site-show-all"
          type="button"
          onClick={() => setOpen(true)}
          className="absolute bottom-0 right-0 rounded-control bg-backgroundSecondary pl-2 text-primaryBlue after:absolute after:-inset-x-2 after:-bottom-[7px] after:-top-[19px] focus-visible:underline focus-visible:outline-none"
        >
          <span aria-hidden className="mr-1.5 text-textSecondary">
            …
          </span>
          show all
        </button>
      )}
    </div>
  );
}

function LeaveBox({ href, from = 'this link goes to another site.', ugc = false, onClose }: LeaveDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);
  const [dontAsk, setDontAsk] = useState(false);
  const mobile = useIsMobile();
  const site = siteOf(href);
  const { sub, main } = siteName(href);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('#leave-site-stay')?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const close = () => dialogRef.current?.close();
  useSheetBack(close);
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget;
  };
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.detail > 1) return;
    if (pressedBackdrop.current && e.target === e.currentTarget) close();
  };
  const go = () => {
    if (dontAsk) setLinkWarning(false);
    close();
  };
  const way = {
    id: 'leave-site-go',
    href,
    target: '_blank',
    rel: ugc ? `${EXTERNAL_REL} ugc` : EXTERNAL_REL,
    onClick: go,
    onAuxClick: (e: MouseEvent<HTMLAnchorElement>) => {
      if (e.button === 1) go();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id="leave-site"
      data-sheet=""
      data-site={site}
      aria-label={mobile ? `leaving for ${sub}${main}` : undefined}
      aria-labelledby={mobile ? undefined : 'leave-site-title'}
      aria-describedby="leave-site-message"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        'm-auto w-[min(440px,calc(100vw-3rem))] md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-6 text-base text-textPrimary backdrop:bg-black/60',
        SHEET_DIALOG,
        'max-md:border-secondaryStroke max-md:px-5 max-md:pb-[max(16px,env(safe-area-inset-bottom))]'
      )}
    >
      <SheetGrab onDismiss={close} className="pb-2.5 [&>span]:bg-secondaryStroke" />
      {mobile ? (
        <>
          <p id="leave-site-message" className="mb-2 text-[13px] leading-[18px] text-textTertiary [overflow-wrap:anywhere]">
            {from}
          </p>
          <h2 id="leave-site-title" className="[overflow-wrap:anywhere]">
            {sub && <span className="block text-sm leading-[18px] text-textSecondary">{sub}</span>}
            <span className="block text-2xl font-semibold leading-[30px] tracking-[-0.01em]">{atDots(main)}</span>
          </h2>
          <PhoneAddress href={href} />
          <div className="relative mt-2 flex items-center justify-between">
            <label htmlFor="leave-site-dont-ask" className="flex h-11 cursor-pointer select-none items-center gap-2.5 pr-4 text-[15px] text-textSecondary">
              <Checkbox
                id="leave-site-dont-ask"
                checked={dontAsk}
                onChange={(e) => setDontAsk(e.target.checked)}
                className="h-5 w-5 [&>input:not(:focus,:checked)]:border-secondaryStroke [&>input]:h-5 [&>input]:w-5 [&>svg]:stroke-current [&>svg]:stroke-1"
              />
              <span>don&apos;t show again</span>
            </label>
            <button id="leave-site-stay" type="button" className="sr-only" onClick={close}>
              stay
            </button>
            <Tooltip content={`go to ${sub}${main}`} className="max-w-[calc(100vw-8px)] whitespace-normal [overflow-wrap:anywhere]">
              <a {...way} aria-label={`go to ${sub}${main}`} data-icon14="" className={buttonClassName('primary', 'h-11 w-[72px] shrink-0 p-0')}>
                <ArrowIcon />
              </a>
            </Tooltip>
          </div>
        </>
      ) : (
        <>
          <h2 id="leave-site-title" className="border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight [overflow-wrap:anywhere]">
            you are leaving this site for {site}
          </h2>
          <p id="leave-site-message" className="mt-5 text-center text-textSecondary">
            {from}
          </p>
          <p
            id="leave-site-href"
            className="mt-3 rounded-control border border-primaryStroke bg-background px-3 py-2 text-center text-sm text-textSecondary [overflow-wrap:anywhere]"
          >
            {href}
          </p>
          <label htmlFor="leave-site-dont-ask" className="mt-4 flex cursor-pointer items-start justify-center gap-2 text-sm text-textSecondary">
            <Checkbox id="leave-site-dont-ask" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} className="mt-0.5" />
            <span>don&rsquo;t ask again</span>
          </label>
          <div className="mt-5 flex items-center justify-end gap-3">
            <button id="leave-site-stay" type="button" className="text-base font-semibold text-textTertiary" onClick={close}>
              stay
            </button>
            <a {...way} className={buttonClassName('primary', 'px-4 py-2 [overflow-wrap:anywhere]')}>
              go to {site}
            </a>
          </div>
        </>
      )}
    </dialog>
  );
}
