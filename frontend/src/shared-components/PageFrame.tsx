import { RiArrowLeftLine, RiArrowLeftSLine } from '@remixicon/react';
import { type MouseEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { callBarSlotAtom } from '@/infra/atoms/voice-pip-atoms';
import { backWords, useBackTarget, usePhoneBack } from '@/infra/back-trail';
import { useIsMobile } from '@/infra/mobile';
import { store } from '@/infra/store';
import { buttonClassName } from '@/shared-components/Button';
import { RAIL_BUTTON, RAIL_ICON } from '@/shared-components/FriendsSkeleton';
import { NotificationsBell } from '@/shared-components/NotificationsBell';
import { PhoneYou } from '@/shared-components/PhoneYou';
import { type Section } from '@/shared-components/section';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

interface PageFrameProps {
  title?: ReactNode;
  titleId?: string;
  aside?: ReactNode;
  wide?: boolean;
  shell?: boolean;
  fluid?: boolean;
  mobileTitle?: ReactNode;
  mobileSub?: ReactNode;
  mobileEnd?: ReactNode;
  mobileStart?: ReactNode;
  bleed?: boolean;
  fill?: boolean;
  person?: boolean;
  section?: Section;
  titleEnd?: ReactNode;
  fit?: boolean;
  fitMin?: string;
  boardHead?: boolean;
  backTo?: string;
  viewTransition?: boolean;
  phoneBar?: ReactNode;
  deskBar?: ReactNode;
  search?: ReactNode;
  searchMin?: string;
  children: ReactNode;
}

export function HomeLink({ reload = false, className, to, viewTransition, arrow }: { reload?: boolean; className?: string; to?: string; viewTransition?: boolean; arrow?: boolean }) {
  if (to) return <HomeAnchor to={to} label="back" className={className} viewTransition={viewTransition} />;
  return reload ? <HomeAnchor to="/" label="home" reload className={className} /> : <BackLink className={className} arrow={arrow} />;
}

function BackLink({ className, arrow }: { className?: string; arrow?: boolean }) {
  const back = useBackTarget();
  return <HomeAnchor to={back.to} label={back.label} onClick={back.onClick} className={className} arrow={arrow} />;
}

function HomeAnchor({
  to,
  label,
  reload = false,
  onClick,
  className,
  viewTransition,
  arrow = false
}: {
  to: string;
  label: string;
  reload?: boolean;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
  viewTransition?: boolean;
  arrow?: boolean;
}) {
  return (
    <Link
      id="home"
      to={to}
      aria-label={label}
      onClick={onClick}
      viewTransition={viewTransition || undefined}
      preventScrollReset={viewTransition || undefined}
      reloadDocument={reload || undefined}
      data-prefetch={reload ? 'off' : undefined}
      className={buttonClassName('secondary', cn('shrink-0', RAIL_BUTTON, className))}
    >
      {arrow ? <RiArrowLeftLine aria-hidden size={18} /> : <RiArrowLeftSLine aria-hidden size={RAIL_ICON} />}
    </Link>
  );
}

function MobileHomeLink({ to, viewTransition }: { to?: string; viewTransition?: boolean }) {
  const back = usePhoneBack();
  return (
    <Link
      id="home"
      to={to ?? back.to}
      replace={to ? undefined : back.replace}
      aria-label={to ? 'back' : backWords(back.label)}
      viewTransition={viewTransition || undefined}
      preventScrollReset={viewTransition || undefined}
      onClick={to ? undefined : back.onClick}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary focus-visible:border-primaryBlue focus-visible:outline-none"
    >
      <RiArrowLeftSLine aria-hidden size={24} />
    </Link>
  );
}

const CRUMB =
  'group/crumb flex h-8 w-fit shrink-0 items-stretch rounded-control border border-primaryStroke bg-backgroundSecondary bubble:border-transparent bubble:bg-backgroundTertiary';
const CRUMB_HOME =
  "relative flex shrink-0 items-center gap-1.5 rounded-l-control pl-2.5 pr-3 text-lg font-semibold leading-tight text-textSecondary transition-[background-color,color,transform] duration-100 hover:bg-backgroundTertiary hover:text-textPrimary active:scale-[0.97] focus-visible:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue motion-reduce:active:scale-100 bubble:hover:bg-secondaryStroke max-md:w-8 max-md:justify-center max-md:px-0 max-md:after:absolute max-md:after:-inset-x-1.5 max-md:after:-inset-y-[7px] max-md:after:content-['']";
const CRUMB_DIVIDER = 'my-1.5 w-px shrink-0 bg-primaryStroke transition-opacity duration-100 group-has-[#home:hover]/crumb:opacity-0 bubble:bg-secondaryStroke';

function PhoneCrumbBack() {
  const back = usePhoneBack();
  return (
    <Link id="home" to={back.to} replace={back.replace} onClick={back.onClick} aria-label={backWords(back.label)} className={CRUMB_HOME}>
      <RiArrowLeftLine aria-hidden size={RAIL_ICON} className="shrink-0" />
    </Link>
  );
}

function SectionCrumb({ titleId, title, className }: { titleId?: string; title: ReactNode; className?: string }) {
  const phone = useIsMobile();
  return (
    <nav aria-label="breadcrumb" className={cn(CRUMB, className)}>
      {phone ? (
        <PhoneCrumbBack />
      ) : (
        <Tooltip content="back to home">
          <Link id="home" to="/" aria-label="back to home" className={CRUMB_HOME}>
            <RiArrowLeftLine aria-hidden size={RAIL_ICON} className="shrink-0" />
            <span className="max-md:hidden">home</span>
          </Link>
        </Tooltip>
      )}
      <span aria-hidden className={CRUMB_DIVIDER} />
      <h1 id={titleId} aria-current="page" className="flex items-center whitespace-nowrap pl-3 pr-3.5 text-lg font-semibold leading-tight">
        {title}
      </h1>
    </nav>
  );
}

const BUBBLE_HEADER =
  'bubble:border-transparent bubble:px-3 bubble:pt-4 bubble:before:absolute bubble:before:inset-x-0 bubble:before:bottom-0 bubble:before:top-2 bubble:before:-z-10 bubble:before:rounded-panel bubble:before:bg-backgroundSecondary';

function TopActions({ bell = true, home = false, backTo, viewTransition }: { bell?: boolean; home?: boolean; backTo?: string; viewTransition?: boolean }) {
  return (
    <div className={cn('ml-auto flex shrink-0 items-center', home ? 'gap-1' : 'gap-2')}>
      {bell && <NotificationsBell />}
      {home && <MobileHomeLink to={backTo} viewTransition={viewTransition} />}
    </div>
  );
}

const SHELL = 'mx-auto w-full max-w-[1600px] px-6 pb-10 max-md:px-4';
const SHELL_ROW = 'sticky top-[var(--banner-h,0px)] z-30 flex h-12 items-center gap-4 bg-background bubble:h-14 bubble:pt-2';
const TITLE = 'min-w-0 truncate text-lg font-semibold leading-tight';
const BOARD_TITLE = 'flex h-8 min-w-0 items-center gap-2 text-lg font-semibold leading-[1]';
const SHELL_LINE =
  'after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-primaryStroke bubble:after:content-none bubble:before:absolute bubble:before:-inset-x-3 bubble:before:bottom-0 bubble:before:top-2 bubble:before:-z-10 bubble:before:rounded-panel bubble:before:bg-backgroundSecondary';

function ShellRow({
  headerRef,
  className,
  start,
  end,
  search,
  searchMin
}: {
  headerRef: RefObject<HTMLElement | null>;
  className?: string;
  start?: ReactNode;
  end?: ReactNode;
  search?: ReactNode;
  searchMin?: string;
}) {
  if (search) {
    return (
      <header ref={headerRef} className={cn(SHELL_ROW, '[container-type:inline-size]', className)}>
        {start}
        {end && <div className="-mr-2 ml-auto flex shrink-0">{end}</div>}
        <div className={cn('-mr-2 flex w-[300px] min-w-44 shrink-[999] min-[1200px]:min-w-[280px]', searchMin, !end && 'ml-auto')}>{search}</div>
        <div className="flex shrink-0">
          <TopActions />
        </div>
      </header>
    );
  }
  return (
    <header ref={headerRef} className={cn(SHELL_ROW, className)}>
      {start}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {end}
        <TopActions />
      </div>
    </header>
  );
}

function useCurrentPart(on: boolean, main: RefObject<HTMLElement | null>, row: RefObject<HTMLElement | null>): string | null {
  const [part, setPart] = useState<string | null>(null);
  useEffect(() => {
    const page = main.current;
    if (!on || !page) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const top = row.current?.getBoundingClientRect().bottom ?? 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const room = Math.min(window.innerHeight, max);
      const lift = room > 0 ? Math.min(1, Math.max(0, (window.scrollY - max + room) / room)) : 0;
      const foot = top + (window.innerHeight - top) * lift;
      let at: string | null = null;
      for (const section of page.querySelectorAll<HTMLElement>('section[data-title]')) {
        if (at !== null && section.getBoundingClientRect().top > foot + 1) break;
        at = section.dataset.title ?? null;
      }
      setPart(at);
    };
    const soon = () => {
      if (!frame) frame = window.requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', soon, { passive: true });
    window.addEventListener('resize', soon);
    const parts = new MutationObserver(soon);
    parts.observe(page, { childList: true, subtree: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', soon);
      window.removeEventListener('resize', soon);
      parts.disconnect();
    };
  }, [on, main, row]);
  return on ? part : null;
}

export function CallBarSlot({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    store.set(callBarSlotAtom, el);
    return () => {
      if (store.get(callBarSlotAtom) === el) store.set(callBarSlotAtom, null);
    };
  }, []);
  return <div ref={ref} id="call-bar-slot" className={className} />;
}

export function PageFrame({
  title,
  titleId,
  aside,
  wide = false,
  shell = false,
  fluid = false,
  mobileTitle,
  mobileSub,
  mobileEnd,
  mobileStart,
  bleed = false,
  fill = false,
  person = false,
  section,
  titleEnd,
  fit = false,
  fitMin,
  boardHead = false,
  backTo,
  viewTransition,
  phoneBar,
  deskBar,
  search,
  searchMin,
  children
}: PageFrameProps) {
  const titled = Boolean(title || aside);
  const mobile = useIsMobile();
  const mainRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const part = useCurrentPart(mobile && !titled, mainRef, headerRef);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!(titled || mobile) || !header) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--title-row', `${header.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--title-row');
    };
  }, [titled, mobile]);

  const width = fluid ? undefined : shell ? 'max-w-[1600px]' : wide ? 'max-w-[1360px]' : 'max-w-[960px]';

  if (mobile && phoneBar) {
    return (
      <main ref={mainRef} className="mx-auto w-full">
        <div
          ref={(el) => {
            headerRef.current = el;
          }}
          className="sticky top-[var(--sticky-top,var(--banner-h,0px))] z-30 shrink-0"
        >
          <header className="border-b border-primaryStroke bg-background pt-[var(--safe-top,0px)]">{phoneBar}</header>
          <CallBarSlot />
        </div>
        {fit ? <div>{children}</div> : children}
      </main>
    );
  }

  if (mobile) {
    const named = mobileTitle ?? title;
    const headed = mobileTitle !== undefined || title !== undefined;
    const homeInActions = Boolean(title) && mobileEnd === undefined;
    const homeByEnd = Boolean(title) && mobileEnd !== undefined;
    return (
      <main ref={mainRef} className={cn('mx-auto', bleed ? 'px-0' : fit && boardHead ? 'px-4' : 'px-4 pb-8', width, fill && 'flex h-full min-h-0 w-full flex-col')}>
        <div
          ref={(el) => {
            headerRef.current = el;
          }}
          className={cn('sticky top-[var(--sticky-top,var(--banner-h,0px))] z-30 shrink-0', !bleed && titled && 'mb-4')}
        >
          <header
            className={cn(
              'border-b border-primaryStroke bg-background pt-[var(--safe-top,0px)]',
              fill ? 'h-[calc(3.75rem+1px+var(--safe-top,0px))]' : 'h-[calc(3.5rem+1px+var(--safe-top,0px))]',
              bleed && 'px-4'
            )}
          >
            <div className="flex h-14 items-center gap-1 pb-[5px]">
              {mobileStart}
              {title && !section && !homeInActions && !homeByEnd && <MobileHomeLink />}
              {section && title ? (
                <SectionCrumb titleId={titleId} title={title} className="ml-1" />
              ) : mobileSub !== undefined ? (
                <div className="ml-1 min-w-0 flex-1">
                  <h1 id={titleId} className="truncate text-base font-medium leading-tight">
                    {named}
                  </h1>
                  <p className="truncate text-xs leading-4 text-textSecondary">{mobileSub}</p>
                </div>
              ) : headed && boardHead ? (
                <h1 id={titleId} className={cn(BOARD_TITLE, 'flex-1')}>
                  {named}
                </h1>
              ) : headed ? (
                <h1 id={titleId} className={cn(TITLE, 'flex-1')}>
                  {named}
                </h1>
              ) : (
                <p aria-hidden className={cn(TITLE, 'flex-1')}>
                  {part}
                </p>
              )}
              {aside && <div className="shrink-0">{aside}</div>}
              {mobileEnd !== undefined ? (
                <div className="ml-auto flex shrink-0 items-center gap-1 max-[359px]:gap-0">
                  {homeByEnd && <MobileHomeLink />}
                  {mobileEnd}
                </div>
              ) : (
                <TopActions bell={false} home={homeInActions && !section} backTo={backTo} viewTransition={viewTransition} />
              )}
              <PhoneYou className="-mr-4 self-start" />
            </div>
          </header>
          <CallBarSlot className={bleed ? undefined : '-mx-4'} />
        </div>
        {titleEnd && <div className="mb-3">{titleEnd}</div>}
        {children}
      </main>
    );
  }

  if (deskBar) {
    return (
      <main ref={mainRef} className={cn('mx-auto px-5 pb-10 bubble:px-2 [--page-top:calc(var(--title-row,4.5rem)+0.75rem)]', width)}>
        <header ref={headerRef} className="sticky top-[var(--banner-h,0px)] z-30 -mx-3 mb-3 bg-background pt-2 bubble:mx-0">
          {deskBar}
        </header>
        {children}
      </main>
    );
  }

  if (person) {
    return (
      <main ref={mainRef} className={cn('mx-auto px-5 pb-10 bubble:px-2 [--page-top:calc(var(--title-row,3.5rem)+0.5rem)]', width)}>
        <header
          ref={headerRef}
          className={cn('sticky top-[var(--banner-h,0px)] z-30 mb-2 flex min-h-14 items-center gap-3 border-b border-primaryStroke bg-background py-2', BUBBLE_HEADER)}
        >
          <HomeLink />
          {mobileStart}
          <div className="min-w-0 flex-1">
            <h1 id={titleId} className="truncate text-base font-medium leading-tight">
              {mobileTitle ?? title}
            </h1>
            {mobileSub && <p className="truncate text-xs leading-4 text-textSecondary">{mobileSub}</p>}
          </div>
          {aside && <div className="shrink-0">{aside}</div>}
          {mobileEnd !== undefined && <div className="flex shrink-0 items-center gap-2">{mobileEnd}</div>}
          <TopActions />
        </header>
        {children}
      </main>
    );
  }

  if (section) {
    return (
      <main ref={mainRef} className={cn(SHELL, '[--page-top:calc(var(--title-row,4rem)+0.5rem)]', fill && 'pb-3')}>
        <ShellRow
          headerRef={headerRef}
          className="mb-2"
          start={
            <>
              {title && <SectionCrumb titleId={titleId} title={title} />}
              {titleEnd}
            </>
          }
          end={aside}
        />
        {children}
      </main>
    );
  }

  if (shell) {
    return (
      <main
        ref={mainRef}
        className={cn(
          SHELL,
          titled && '[--page-top:calc(var(--title-row,4rem)+1.5rem)]',
          fill && 'pb-3',
          fit && 'md:flex md:h-[calc(100dvh-var(--banner-h,0px))] md:max-h-[calc(100dvh-var(--banner-h,0px))] md:flex-col md:overflow-hidden md:!pb-0',
          fit && fitMin
        )}
      >
        <ShellRow
          headerRef={headerRef}
          className={cn(titled ? cn('mb-6', SHELL_LINE) : '-mb-12 bubble:-mb-14', fit && 'md:top-0 md:shrink-0')}
          start={
            title && (
              <div className="flex min-w-0 items-center gap-3">
                <HomeLink to={backTo} viewTransition={viewTransition} />
                <h1 id={titleId} className={boardHead ? BOARD_TITLE : TITLE}>
                  {title}
                </h1>
              </div>
            )
          }
          end={aside && <div className="max-w-full shrink-0">{aside}</div>}
          search={search}
          searchMin={searchMin}
        />
        {fit ? <div className="md:min-h-0 md:flex-1">{children}</div> : children}
      </main>
    );
  }

  return (
    <main ref={mainRef} className={cn('mx-auto px-5 pb-10 bubble:px-2', titled && '[--page-top:calc(var(--title-row,4rem)+1.5rem)]', fill && 'pb-3 bubble:pb-2', width)}>
      <header
        ref={headerRef}
        className={cn(
          'sticky top-[var(--banner-h,0px)] z-30 flex items-center gap-4 bg-background py-2',
          titled ? cn('mb-6 min-h-12 border-b border-primaryStroke', BUBBLE_HEADER) : 'h-12 -mb-12'
        )}
      >
        {title && (
          <div className="flex min-w-0 items-center gap-3">
            <HomeLink />
            <h1 id={titleId} className={TITLE}>
              {title}
            </h1>
          </div>
        )}
        {aside && <div className="max-w-full shrink-0">{aside}</div>}
        <TopActions />
      </header>
      {children}
    </main>
  );
}
