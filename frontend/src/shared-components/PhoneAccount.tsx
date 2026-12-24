import { RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine, RiLogoutBoxRLine, RiNotification3Line, RiSettings3Line } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { lazy, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';

import { incomingAsks } from '@/contracts/ask';
import { asksChanged } from '@/infra/atoms/ask-atoms';
import { openAuthDialog } from '@/infra/atoms/auth-atoms';
import { dmOpenAtom, openChats, openDmList } from '@/infra/atoms/dm-atoms';
import { followingAtom, friendsOpenAtom, searchQueryAtom, setSearchQuery } from '@/infra/atoms/follow-atoms';
import { myServersAtom } from '@/infra/atoms/groups-atoms';
import { toggleNotifications, unreadNotificationsAtom } from '@/infra/atoms/notification-atoms';
import { sidebarFoldsAtom } from '@/infra/atoms/settings-atoms';
import { dmUnreadAtom } from '@/infra/atoms/unread-atoms';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { BLUR_GRACE_MS } from '@/infra/keyboard';
import { useAsks } from '@/infra/use-asks';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { FollowingSkeleton } from '@/shared-components/FriendsSkeleton';
import { SearchInput } from '@/shared-components/SearchInput';
import { useLogout } from '@/shared-components/useLogout';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';

const PhoneFriends = lazy(() => import('@/shared-components/PhoneFriends').then((m) => ({ default: m.PhoneFriends })));

const CELL =
  'rounded-card outline-none active:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue';
const YOU_ROW = cn(CELL, 'flex w-full items-center gap-3.5 px-3.5 py-4 text-left');
const FIND_HIDES = 'group-data-[finding]/account:hidden';
const DIVIDED = 'min-w-0 border-l border-primaryStroke first:border-l-0';

function Tally({ id, count, word, lit = false, onClick }: { id: string; count: number; word: string; lit?: boolean; onClick: () => void }) {
  return (
    <div className={DIVIDED}>
      <button id={id} type="button" aria-haspopup="dialog" onClick={onClick} className={cn(CELL, 'flex h-16 w-full flex-col justify-center gap-1 px-2 text-left min-[360px]:px-3.5')}>
        <span className={cn('font-code text-lg font-medium leading-none', lit && count > 0 && 'text-primaryBlue')}>{compactCount(count)}</span>
        <span className="whitespace-nowrap text-[length:min(0.75rem,3.9vw)] leading-4 text-textSecondary">{word}</span>
      </button>
    </div>
  );
}

function Tallies({ onClose }: { onClose: () => void }) {
  const waiting = incomingAsks(useAsks().data).length;
  const unread = [...useAtomValue(dmUnreadAtom).values()].reduce((sum, n) => sum + n, 0);
  const news = useAtomValue(unreadNotificationsAtom);
  const requests = () => {
    asksChanged();
    openChats();
  };
  const dms = () => {
    asksChanged();
    openDmList();
  };
  return (
    <div className={cn('grid grid-cols-3 border-b border-primaryStroke', FIND_HIDES)}>
      <Tally id="friends-manage" count={waiting} word={waiting === 1 ? 'friend request' : 'friend requests'} lit onClick={requests} />
      <Tally id="dms-open" count={unread} word={unread === 1 ? 'unread dm' : 'unread dms'} lit onClick={dms} />
      <Tally
        id="notifications-new"
        count={news}
        word={news === 1 ? 'notification' : 'notifications'}
        onClick={() => {
          onClose();
          toggleNotifications();
        }}
      />
    </div>
  );
}

function GuestRequests() {
  const waiting = incomingAsks(useAsks().data).length;
  const searching = useAtomValue(searchQueryAtom).trim() !== '';
  if (waiting === 0 || searching) return null;
  return (
    <div className={cn('shrink-0 border-t border-primaryStroke', FIND_HIDES)}>
      <button
        id="friends-manage"
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          asksChanged();
          openChats();
        }}
        className={cn(CELL, 'flex h-14 w-full items-center gap-2.5 px-3.5 text-left')}
      >
        <span className="font-code text-lg font-medium leading-none text-primaryBlue">{compactCount(waiting)}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-textSecondary">{waiting === 1 ? 'friend request' : 'friend requests'}</span>
        <RiArrowRightSLine aria-hidden size={20} className="shrink-0 text-textTertiary" />
      </button>
    </div>
  );
}

function Tool({ id, icon, word, busy, className, onClick }: { id: string; icon: ReactNode; word: string; busy?: boolean; className?: string; onClick: () => void }) {
  return (
    <div className={DIVIDED}>
      <button
        id={id}
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={onClick}
        className={cn(CELL, 'flex h-14 w-full items-center justify-center gap-2 text-[13px] font-medium text-textSecondary disabled:opacity-50 max-[359px]:gap-1.5 max-[359px]:text-[length:min(0.75rem,3.9vw)]', className)}
      >
        {icon}
        {word}
      </button>
    </div>
  );
}

function LogoutTool() {
  const { busy, leave } = useLogout();
  return <Tool id="logout" icon={<RiLogoutBoxRLine aria-hidden size={16} />} word="log out" busy={busy} className="active:text-decrease" onClick={leave} />;
}

function Who({ name, version, title, note }: { name: string; version: number | null; title: string; note: string }) {
  return (
    <>
      <Face name={name} version={version} className={cn('h-[72px] w-[72px] border-secondaryStroke bg-backgroundSecondary', !name && 'border-dashed bg-transparent font-code text-[28px] font-normal')} />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span id="me" className="truncate text-xl font-bold leading-tight tracking-[-0.015em]">
          {title}
        </span>
        <span className="truncate text-[13px] leading-tight text-textSecondary">{note}</span>
      </span>
    </>
  );
}

const TAP_LEAVES_SEARCH_MS = 700;

interface Shape {
  width: number;
  height: number;
  keyboard: number;
  squeezed: number;
  above: number;
  place: number;
  full: number;
  rows: number;
}

interface Pin {
  at: Element;
  y: number;
  shape: Shape;
  seen: boolean;
  watch: ResizeObserver;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const sameList = (a: Shape, b: Shape) => near(a.above, b.above) && near(a.place, b.place) && near(a.full, b.full) && a.rows === b.rows;

interface PhoneAccountProps {
  shown: boolean;
  me: string | null;
  page: string | null;
  avatar: number | null;
  onClose: () => void;
}

export function PhoneAccount({ shown, me, page, avatar, onClose }: PhoneAccountProps) {
  const query = useAtomValue(searchQueryAtom);
  const open = useAtomValue(friendsOpenAtom);
  const folds = useAtomValue(sidebarFoldsAtom);
  const chatting = useAtomValue(dmOpenAtom);
  const people = useAtomValue(followingAtom);
  const groups = useAtomValue(myServersAtom);
  const forward = <RiArrowRightSLine aria-hidden size={16} className="shrink-0 text-textTertiary" />;
  const [typing, setTyping] = useState(false);
  const searching = query.trim() !== '';
  const finding = typing || searching;
  const leaving = useRef(0);
  const body = useRef<HTMLDivElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const tapped = useRef<Element | null>(null);
  const folding = useRef<Element | null>(null);
  const held = useRef(false);
  const pin = useRef<Pin | null>(null);
  const tappedAt = useRef(0);
  const closing = useRef(false);
  if (!shown && typing) setTyping(false);
  const letGo = () => {
    pin.current?.watch.disconnect();
    pin.current = null;
    if (list.current) list.current.style.minHeight = '';
  };
  const toTop = () => {
    tapped.current = null;
    held.current = false;
    letGo();
    if (body.current) body.current.scrollTop = 0;
  };
  const inSearch = (page: Element) => page.closest('[data-finding]') !== null;
  const floor = (page: Element) => (inSearch(page) && !inBox() ? window.innerHeight : page.getBoundingClientRect().bottom);
  const inBox = () => document.activeElement?.id === 'friends-search';
  const written = () => parseFloat(document.documentElement.style.getPropertyValue('--vvh')) || window.innerHeight;
  const squeeze = () => window.innerHeight - written();
  const measured = () => near(written(), inBox() ? (window.visualViewport?.height ?? written()) : window.innerHeight);
  const fullOf = (rows: HTMLElement) => {
    const top = rows.getBoundingClientRect().top;
    return (rows.lastElementChild?.getBoundingClientRect().bottom ?? top) - top;
  };
  const shapeOf = (page: HTMLElement, rows: HTMLElement, at: Element): Shape => {
    const view = window.visualViewport;
    const area = page.getBoundingClientRect();
    const top = rows.getBoundingClientRect().top;
    return {
      width: page.clientWidth,
      height: area.bottom - area.top,
      keyboard: view ? window.innerHeight - view.height * view.scale : 0,
      squeezed: squeeze(),
      above: top - area.top + page.scrollTop,
      place: at.getBoundingClientRect().top - top,
      full: fullOf(rows),
      rows: rows.querySelectorAll('li').length
    };
  };
  const inView = (at: Element) => {
    const area = body.current?.getBoundingClientRect();
    const spot = at.getBoundingClientRect();
    return !!area && spot.bottom > spot.top && spot.top >= area.top - 1 && spot.bottom <= area.bottom + 1;
  };
  const wholeAt = (at: Element, y: number) => {
    const area = body.current?.getBoundingClientRect();
    const spot = at.getBoundingClientRect();
    const coming = inBox() ? 0 : squeeze();
    return area ? Math.max(area.top, Math.min(y, area.bottom + coming - (spot.bottom - spot.top))) : y;
  };
  const trim = () => {
    const page = body.current;
    const rows = list.current;
    if (!page || !rows?.style.minHeight) return;
    const need = Math.ceil(floor(page) - rows.getBoundingClientRect().top);
    if (page.scrollTop > 0 && fullOf(rows) < need) rows.style.minHeight = `${Math.min(parseFloat(rows.style.minHeight), need)}px`;
    else rows.style.minHeight = '';
  };
  const hold = (by: number) => {
    const page = body.current;
    const rows = list.current;
    if (page && rows) rows.style.minHeight = `${Math.max(0, Math.ceil(floor(page) - rows.getBoundingClientRect().top + by))}px`;
  };
  const settle = () => {
    const page = body.current;
    const kept = pin.current;
    if (!page || !kept) return;
    const by = kept.at.getBoundingClientRect().top - kept.y;
    hold(by);
    page.scrollTop += by;
    trim();
  };
  const follow = () => {
    const page = body.current;
    const rows = list.current;
    const kept = pin.current;
    if (!page || !rows || !kept || !measured()) return;
    const now = shapeOf(page, rows, kept.at);
    const turned = !near(now.width, kept.shape.width);
    const same = sameList(now, kept.shape);
    const grown = now.height - kept.shape.height;
    const freed = kept.shape.squeezed - now.squeezed;
    const risen = now.keyboard - kept.shape.keyboard;
    if (same && !turned && near(grown, 0) && near(risen, 0)) return;
    if (!same && !turned) return letGo();
    kept.shape = now;
    if (!turned && closing.current && risen <= 1 && near(grown, freed)) return settle();
    closing.current = false;
    rows.style.minHeight = '';
    if (!kept.seen || (!turned && page.scrollTop <= 0)) return;
    page.scrollTop += kept.at.getBoundingClientRect().top - wholeAt(kept.at, kept.y);
  };
  const scrolled = () => {
    follow();
    const kept = pin.current;
    const area = body.current?.getBoundingClientRect();
    if (kept && area) {
      kept.y = kept.at.getBoundingClientRect().top;
      kept.seen = kept.y >= area.top - 1 && kept.y < area.bottom;
    }
    trim();
  };
  const put = (at: Element, y: number, pinned: boolean) => {
    const page = body.current;
    const rows = list.current;
    if (!page || !rows) return;
    if (pinned) {
      pin.current?.watch.disconnect();
      const watch = new ResizeObserver(follow);
      pin.current = { at, y, shape: shapeOf(page, rows, at), seen: true, watch };
      for (const part of [page, ...page.children, rows.lastElementChild]) if (part && part !== rows) watch.observe(part);
      return settle();
    }
    letGo();
    page.scrollTop += at.getBoundingClientRect().top - y;
  };
  useLayoutEffect(toTop, [finding, searching]);
  useEffect(() => {
    const view = window.visualViewport;
    view?.addEventListener('resize', follow);
    return () => {
      view?.removeEventListener('resize', follow);
      pin.current?.watch.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    const at = folding.current;
    folding.current = null;
    if (at?.isConnected && at.hasAttribute('aria-expanded')) put(at, wholeAt(at, at.getBoundingClientRect().top), true);
  }, [folds]);
  useLayoutEffect(() => {
    follow();
    if (pin.current && !inView(pin.current.at)) letGo();
  }, [people, groups]);
  useLayoutEffect(() => {
    if (chatting && !finding) letGo();
  }, [chatting, finding]);
  useLayoutEffect(() => {
    if (open) return;
    const reset = () => (held.current ? toTop() : letGo());
    if (!shown) reset();
    return reset;
  }, [open, shown]);
  useEffect(() => {
    if (open) return;
    if (!shown) setSearchQuery('');
    return () => setSearchQuery('');
  }, [open, shown]);
  const back = () => {
    if (!finding) return onClose();
    document.getElementById('friends-search')?.blur();
    setSearchQuery('');
    setTyping(false);
  };
  const enter = () => {
    window.clearTimeout(leaving.current);
    setTyping(true);
    closing.current = false;
    trim();
  };
  const rest = () => {
    const page = body.current;
    const rows = list.current;
    if (!page || !rows) return;
    const at = tapped.current;
    const keep = at !== null || page.scrollTop > 0;
    const seen = at && inView(at) ? at : null;
    const y = (seen ?? rows).getBoundingClientRect().top;
    const pinned = seen !== null && pin.current?.at === seen && closing.current;
    flushSync(() => setTyping(false));
    if (!keep) return;
    held.current = true;
    if (seen) put(seen, wholeAt(seen, y), pinned);
    else put(rows, y, false);
  };
  const leave = () => {
    window.clearTimeout(leaving.current);
    closing.current = performance.now() - tappedAt.current < TAP_LEAVES_SEARCH_MS;
    if (closing.current) settle();
    leaving.current = window.setTimeout(() => {
      if (document.activeElement?.id !== 'friends-search') rest();
    }, BLUR_GRACE_MS);
  };
  return (
    <div data-finding={finding || undefined} className="group/account flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 border-b-2 border-primaryStroke">
        <button id="user-drawer-back" type="button" aria-label="back" onClick={back} className={cn(CELL, 'flex min-w-0 flex-1 items-center gap-2 pl-2.5 text-left text-lg font-bold tracking-[-0.015em]')}>
          <RiArrowLeftSLine aria-hidden size={20} className="shrink-0 text-textTertiary" />
          {me ? 'you' : 'account'}
        </button>
        <div className="w-14 shrink-0 border-l border-primaryStroke">
          <button id="user-drawer-close" type="button" aria-label="close" onClick={onClose} className="group/x flex h-full w-full items-center justify-center rounded-control outline-none">
            <span className="flex h-10 w-10 items-center justify-center rounded-control border border-secondaryStroke bg-backgroundSecondary text-textSecondary group-focus-visible/x:border-primaryBlue">
              <RiCloseLine aria-hidden size={20} />
            </span>
          </button>
        </div>
      </div>
      <div
        ref={body}
        id="account-page"
        onScroll={scrolled}
        onClickCapture={(e) => {
          const at = e.target instanceof Element ? e.target.closest('#friends button, #friends a') : null;
          if (!at) return;
          tapped.current = folding.current = at;
          tappedAt.current = performance.now();
          if (document.activeElement?.id !== 'friends-search') closing.current = true;
          if (!searching && (finding || at.hasAttribute('aria-expanded'))) hold(0);
        }}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className={cn('border-b border-primaryStroke', FIND_HIDES)}>
          {!me ? (
            <div className="flex items-center gap-3.5 px-3.5 py-4">
              <Who name="" version={null} title="not logged in" note="you are posting as anon" />
            </div>
          ) : page ? (
            <Link id="you" to={page} draggable={false} onClick={onClose} className={YOU_ROW}>
              <Who name={me} version={avatar} title={me} note="view your profile" />
              {forward}
            </Link>
          ) : (
            <button
              id="you"
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                onClose();
                openUserModal('profile');
              }}
              className={YOU_ROW}
            >
              <Who name={me} version={avatar} title={me} note="pick a name" />
              {forward}
            </button>
          )}
        </div>
        {me ? (
          <Tallies onClose={onClose} />
        ) : (
          <div id="you-auth" className={cn('flex flex-col gap-2.5 border-b border-primaryStroke px-3.5 py-5', FIND_HIDES)}>
            <Button id="signup-link" variant="primary" onClick={() => openAuthDialog('signup')} className="h-11 w-full py-0 text-sm">
              sign up
            </Button>
            <Button id="account-login" onClick={() => openAuthDialog('login')} className="h-11 w-full py-0 text-sm">
              log in
            </Button>
          </div>
        )}
        <div className="px-3.5 pb-3 pt-3 group-data-[finding]/account:pb-1">
          <SearchInput
            id="friends-search"
            label="find a friend or group"
            value={query}
            onFocus={enter}
            onBlur={leave}
            onChange={(e) => setSearchQuery(e.target.value)}
            onClear={() => setSearchQuery('')}
            maxLength={32}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className="bg-backgroundSecondary py-0 max-md:min-h-11 max-md:pl-0"
            inputClassName="h-[calc(2.75rem-2px)] pl-10"
          />
        </div>
        <div ref={list}>
          <Suspense fallback={<FollowingSkeleton side="left" open />}>
            <PhoneFriends open={shown} onPick={onClose} />
          </Suspense>
        </div>
      </div>
      {!me && <GuestRequests />}
      <div id="user-drawer-tools" className={cn('grid shrink-0 border-t border-primaryStroke', me ? 'grid-cols-3' : 'grid-cols-1', FIND_HIDES)}>
        {me && (
          <Tool
            id="drawer-notifications"
            icon={<RiNotification3Line aria-hidden size={16} />}
            word="notifications"
            onClick={() => {
              onClose();
              toggleNotifications();
            }}
          />
        )}
        <Tool
          id="settings"
          icon={<RiSettings3Line aria-hidden size={16} />}
          word="settings"
          onClick={() => {
            onClose();
            openUserModal();
          }}
        />
        {me && <LogoutTool />}
      </div>
    </div>
  );
}
