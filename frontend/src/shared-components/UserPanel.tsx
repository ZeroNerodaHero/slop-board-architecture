import { RiLoginBoxLine, RiLogoutBoxRLine, RiMenuLine, RiSettings3Line, RiUserAddLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { accountAtom, loadMe, loadOAuthProviders, meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { closeAllDms, dmOpenAtom, dmSheetAtom, loadDms } from '@/infra/atoms/dm-atoms';
import { forgetFollowing, friendsOpenAtom, loadFollowing } from '@/infra/atoms/follow-atoms';
import { forgetMyServers, loadGroups, loadMyServers, myGroupsAtom, SERVERS_FRESH_MS } from '@/infra/atoms/groups-atoms';
import { forgetNotifications, loadNotifications, notificationsOverAtom, notificationsSheetAtom } from '@/infra/atoms/notification-atoms';
import { myPresenceAtom, PRESENCE_WORD } from '@/infra/atoms/presence-atoms';
import { loadMyProfile, myAvatarVersionAtom, myNameAtom } from '@/infra/atoms/profile-atoms';
import { panelSideAtom } from '@/infra/atoms/settings-atoms';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { useLastWho } from '@/infra/last-who';
import { MOBILE_QUERY, useIsMobile } from '@/infra/mobile';
import { isValidName } from '@/infra/names';
import { shouldIgnore } from '@/infra/save-shortcut';
import { UNDER } from '@/infra/sheet-back';
import { store } from '@/infra/store';
import { Badge } from '@/shared-components/Badge';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { FriendsSkeleton, RAIL_FACE } from '@/shared-components/FriendsSkeleton';
import { lazyPart, PartGate } from '@/shared-components/lazy-part';
import { loadPhoneFriends, PhoneAccount } from '@/shared-components/PhoneAccount';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { SwipeDrawer } from '@/shared-components/SwipeDrawer';
import { Tooltip } from '@/shared-components/Tooltip';
import { useLogout } from '@/shared-components/useLogout';
import { cn } from '@/utils/cn';

const COLLAPSED = 'w-14';
const EXPANDED = 'w-[min(300px,calc(100vw-12rem))]';
const COLLAPSED_IN = 'w-[calc(3.5rem-1px)]';
const EXPANDED_IN = 'w-[calc(min(300px,100vw-12rem)-1px)]';
const COLUMN =
  'sticky top-[var(--banner-h,0px)] h-[calc(100vh-var(--banner-h,0px))] w-14 shrink-0 self-start bubble:top-[calc(var(--banner-h,0px)+0.5rem)] bubble:mt-2 bubble:h-[calc(100vh-var(--banner-h,0px)-1rem)] bubble:data-[side=left]:ml-2 bubble:data-[side=right]:mr-2';
const panelClass = (side: 'left' | 'right') =>
  cn(
    'absolute top-0 flex h-full flex-col overflow-hidden bg-background text-base bubble:rounded-panel bubble:border-transparent bubble:bg-backgroundSecondary',
    side === 'right' ? 'right-0 border-l border-primaryStroke' : 'left-0 border-r border-primaryStroke'
  );

const LEAVE_GRACE_MS = 100;
const WIDEN = 'transition-[width] duration-100 ease-out motion-reduce:transition-none';

const NAME_LINE = '-mx-1 block rounded-control border border-transparent px-1 py-0.5 leading-tight';
const ICON_TAP = 'max-md:h-11 max-md:w-11';
const CARD_ACTION = cn(
  'relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundTertiary transition-[color,background-color,border-color,transform] duration-100 active:scale-[0.97] motion-reduce:transition-colors motion-reduce:active:scale-100',
  'focus-visible:border-primaryBlue focus-visible:outline-none',
  ICON_TAP
);
const BOX = 'shrink-0 gap-1 px-2 py-0.5 font-normal';
const ICON = 14;
const YOU =
  "relative inline-flex shrink-0 rounded-avatar border border-transparent transition-colors duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none max-md:after:absolute max-md:after:-inset-[2px] max-md:after:content-['']";
const Friends = lazyPart(() => import('@/shared-components/Friends').then((m) => ({ default: m.Friends })));

export const loadFriends = () => (window.matchMedia(MOBILE_QUERY).matches ? loadPhoneFriends() : Friends.load());

const drawerPlace = (nth: number) => (store.get(dmOpenAtom) ? UNDER.account : nth);

function SettingsOpener() {
  return (
    <Tooltip content="settings">
      <button
        id="settings"
        type="button"
        aria-label="settings"
        aria-haspopup="dialog"
        onClick={(e) => {
          e.currentTarget.focus();
          store.set(friendsOpenAtom, false);
          openUserModal();
        }}
        data-icon14
        className={cn(CARD_ACTION, 'text-textSecondary hover:border-secondaryStroke hover:text-textPrimary')}
      >
        <RiSettings3Line aria-hidden size={ICON} />
      </button>
    </Tooltip>
  );
}

function LogoutButton() {
  const { busy, leave } = useLogout();
  return (
    <Tooltip content="log out">
      <button
        id="logout"
        type="button"
        aria-label="log out"
        disabled={busy}
        aria-busy={busy}
        onClick={leave}
        data-icon14
        className={cn(CARD_ACTION, 'text-decrease hover:border-decrease/40 hover:bg-decrease/15 disabled:cursor-wait disabled:opacity-50')}
      >
        <RiLogoutBoxRLine aria-hidden size={ICON} />
      </button>
    </Tooltip>
  );
}

export function DrawerOpener() {
  const open = useAtomValue(friendsOpenAtom);
  return (
    <Tooltip content={open ? null : 'menu'}>
      <button
        id="user-drawer-open"
        type="button"
        aria-label="menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="user-drawer"
        onClick={() => store.set(friendsOpenAtom, true)}
        className="-ml-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary focus-visible:border-primaryBlue focus-visible:outline-none"
      >
        <RiMenuLine aria-hidden size={22} />
      </button>
    </Tooltip>
  );
}

export function UserPanel() {
  const me = useAtomValue(meAtom);
  const who = useLastWho();
  const account = useAtomValue(accountAtom);
  const myName = useAtomValue(myNameAtom);
  const avatar = useAtomValue(myAvatarVersionAtom);
  const presence = useAtomValue(myPresenceAtom);
  const side = useAtomValue(panelSideAtom);
  const myBadge = useAtomValue(myGroupsAtom).find((g) => g.primary) ?? null;
  const mobile = useIsMobile();
  const { pathname } = useLocation();
  const panel = useRef<HTMLElement | null>(null);
  const friendsOpen = useAtomValue(friendsOpenAtom);
  const chatting = useAtomValue(dmOpenAtom);
  const sheetUp = useAtomValue(dmSheetAtom);
  const newsOver = useAtomValue(notificationsOverAtom) !== null;
  const newsUp = useAtomValue(notificationsSheetAtom);
  const leaving = useRef<number | null>(null);
  const hovered = useRef(false);
  const parked = useRef(false);
  const pointed = useRef(false);
  const givenBack = useRef(false);
  const inside = useRef(-1);

  useEffect(() => {
    const press = () => {
      pointed.current = true;
    };
    const key = () => {
      pointed.current = false;
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  useEffect(() => {
    void loadMe().then(loadMyProfile);
  }, []);

  useEffect(() => closeAllDms(), [account]);

  useEffect(() => {
    forgetFollowing();
    forgetMyServers();
    forgetNotifications();
    if (me !== undefined) {
      void loadOAuthProviders();
      void loadFollowing();
      void loadGroups();
    }
    if (me) {
      void loadMyServers(SERVERS_FRESH_MS);
      void loadDms();
      void loadNotifications();
    }
  }, [me, account]);

  useEffect(() => {
    store.set(friendsOpenAtom, false);
  }, [pathname]);

  useEffect(() => {
    if (friendsOpen) return;
    if (parked.current) {
      panel.current?.querySelector<HTMLElement>('#you')?.focus();
      return;
    }
    if (givenBack.current) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== panel.current && panel.current?.contains(active)) active.blur();
  }, [friendsOpen]);

  useEffect(() => {
    if (!friendsOpen || mobile) return;
    const missed = (e: PointerEvent) => {
      if (hovered.current && e.pointerType === 'mouse' && inside.current !== e.timeStamp) leave();
    };
    const gone = () => {
      if (hovered.current) leave();
    };
    const root = document.documentElement;
    window.addEventListener('pointermove', missed);
    root.addEventListener('mouseleave', gone);
    return () => {
      window.removeEventListener('pointermove', missed);
      root.removeEventListener('mouseleave', gone);
    };
  }, [friendsOpen, mobile]);

  function stayOpen() {
    if (parked.current) return;
    if (leaving.current !== null) {
      window.clearTimeout(leaving.current);
      leaving.current = null;
    }
    if (!friendsOpen) store.set(friendsOpenAtom, true);
  }
  function enter() {
    hovered.current = true;
    parked.current = false;
    stayOpen();
  }
  function leaveSoon() {
    const active = document.activeElement;
    if (!givenBack.current && active && active !== panel.current && panel.current?.contains(active) && active.matches(':focus-visible')) return;
    if (leaving.current !== null) window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => {
      leaving.current = null;
      if (!window.matchMedia(MOBILE_QUERY).matches) store.set(friendsOpenAtom, false);
    }, LEAVE_GRACE_MS);
  }
  function leave() {
    hovered.current = false;
    leaveSoon();
  }
  function closeFriends() {
    store.set(friendsOpenAtom, false);
  }

  if (me === undefined) {
    if (mobile) return null;
    return (
      <aside aria-label="you" data-side={side} className={COLUMN}>
        <Skeleton label="loading who you are" className={cn(panelClass(side), COLLAPSED, side === 'left' && 'sidebar-edge-shadow')}>
          <div className={cn('flex flex-1 pt-1', side === 'right' ? 'justify-end pr-[calc(0.75rem-1px)]' : 'pl-[calc(0.75rem-1px)]')}>
            <Bone className="h-8 w-[calc(2rem+2px)]" />
          </div>
          <div
            className={cn(
              'flex shrink-0 border-t border-primaryStroke py-1.5 bubble:border-transparent',
              side === 'right' ? 'justify-end pr-[calc(0.75rem-1px)]' : 'pl-[calc(0.75rem-1px)]'
            )}
          >
            {who ? (
              <span data-last-face="" className="inline-flex shrink-0 rounded-avatar border border-transparent">
                <Face name={who.name ?? ''} version={who.avatar} className={RAIL_FACE} />
              </span>
            ) : (
              <Bone className="h-[calc(2rem+2px)] w-[calc(2rem+2px)] rounded-avatar" />
            )}
          </div>
        </Skeleton>
      </aside>
    );
  }
  const mirrored = side === 'right';
  const wide = friendsOpen;
  const myPage = isValidName(myName) ? `/profile/${myName}` : null;
  const youLabel = !me ? 'you: anonymous' : `you: ${myPage ? 'your page' : 'pick a name'}. ${PRESENCE_WORD[presence]}`;
  const youTitle = !me ? 'anonymous' : `${myPage ? 'your page' : 'pick a name'} · ${PRESENCE_WORD[presence]}`;
  const face = (
    <>
      <Face name={myName} version={avatar} className={RAIL_FACE} />
      {me && <PresenceSquare id="my-presence" status={presence} className="border-background" />}
    </>
  );
  const actions = (
    <span className={cn('flex shrink-0 items-center gap-1', (!me || myBadge) && 'self-end', mirrored && 'flex-row-reverse', !wide && 'invisible')}>
      <SettingsOpener />
      {me && <LogoutButton />}
    </span>
  );

  const youRow = (
    <div
      className={cn(
        'flex shrink-0 items-center gap-2 border-t border-primaryStroke py-1.5 bubble:border-transparent',
        mirrored ? 'flex-row-reverse pl-3 pr-[calc(0.75rem-1px)]' : 'pl-[calc(0.75rem-1px)] pr-3'
      )}
    >
      {myPage ? (
        <Tooltip content={youTitle}>
          <Link id="you" to={myPage} aria-label={youLabel} draggable={false} onClick={closeFriends} className={YOU}>
            {face}
          </Link>
        </Tooltip>
      ) : (
        <Tooltip content={youTitle}>
          <button
            id="you"
            type="button"
            aria-label={youLabel}
            aria-haspopup="dialog"
            onClick={(e) => {
              e.currentTarget.focus();
              closeFriends();
              openUserModal('profile');
            }}
            className={YOU}
          >
            {face}
          </button>
        </Tooltip>
      )}

      {me ? (
        <>
          <span className={cn('min-w-0 flex-1 whitespace-nowrap', mirrored && 'text-right', !wide && 'invisible')}>
            <Link
              to={`/profile/${me}`}
              draggable={false}
              onClick={closeFriends}
              className={cn(
                NAME_LINE,
                'group/name flex w-full items-center gap-1.5 text-left focus-visible:border-primaryBlue focus-visible:outline-none',
                mirrored && 'flex-row-reverse text-right'
              )}
            >
              <Tooltip content="your page">
                <span id="me" className="truncate font-semibold group-hover/name:underline">
                  {me}
                </span>
              </Tooltip>
              <Tooltip content="logged in: this name is yours">
                <span role="img" aria-label="logged in" className="shrink-0 text-increase">
                  ✓
                </span>
              </Tooltip>
            </Link>
            {myBadge && (
              <span id="you-badge" className={cn('flex items-center text-xs leading-5', mirrored && 'flex-row-reverse')}>
                <Badge group={myBadge} card className="min-w-0" />
              </span>
            )}
          </span>
          {actions}
        </>
      ) : (
        <>
          <span className={cn('min-w-0 flex-1 whitespace-nowrap', mirrored && 'text-right', !wide && 'invisible')}>
            <span className={cn(NAME_LINE, 'truncate text-textTertiary')}>anonymous</span>
            <span className={cn('flex items-center text-sm leading-5 text-textSecondary', mirrored && 'flex-row-reverse')}>
              <Button id="signup-link" size="sm" variant="outline" onClick={() => openAuthDialog('signup')} className={BOX}>
                <RiUserAddLine aria-hidden size={ICON} />
                sign up
              </Button>
              <Button id="login-link" size="sm" onClick={() => openAuthDialog('login')} className={cn(BOX, mirrored ? 'mr-2' : 'ml-2')}>
                <RiLoginBoxLine aria-hidden size={ICON} />
                log in
              </Button>
            </span>
          </span>
          {actions}
        </>
      )}
    </div>
  );

  if (mobile) {
    return (
      <SwipeDrawer
        id="user-drawer"
        side="right"
        open={friendsOpen}
        covered={(chatting && sheetUp) || (newsOver && newsUp)}
        stacked={newsOver}
        backPlace={drawerPlace}
        onOpenChange={(to) => store.set(friendsOpenAtom, to)}
        label="your account"
        strip
      >
        {(shown) => <PhoneAccount shown={shown} me={me} page={myPage} avatar={avatar} onClose={closeFriends} />}
      </SwipeDrawer>
    );
  }

  return (
    <aside
      ref={panel}
      id="user-panel"
      aria-label="you"
      data-side={side}
      data-open={friendsOpen}
      onMouseEnter={enter}
      onPointerMove={(e) => {
        if (hovered.current || e.pointerType !== 'mouse' || (e.movementX === 0 && e.movementY === 0)) return;
        if (e.currentTarget.contains(e.target as Node)) enter();
      }}
      onPointerMoveCapture={(e) => {
        inside.current = e.nativeEvent.timeStamp;
      }}
      onMouseLeave={leave}
      onFocusCapture={(e) => {
        givenBack.current = !hovered.current && (pointed.current || !e.target.matches(':focus-visible'));
        if (!givenBack.current) stayOpen();
      }}
      onBlurCapture={(e) => {
        if (e.target instanceof HTMLElement && e.target.id === 'you' && e.relatedTarget) parked.current = false;
        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !hovered.current) leaveSoon();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && friendsOpen && !shouldIgnore(e.nativeEvent)) {
          e.stopPropagation();
          parked.current = true;
          closeFriends();
        }
      }}
      className={cn(COLUMN, friendsOpen && 'z-40')}
    >
      <div className={cn(panelClass(side), WIDEN, friendsOpen ? EXPANDED : COLLAPSED, side === 'left' && 'sidebar-edge-shadow')}>
        <div className={cn('flex min-h-0 flex-1 flex-col', mirrored && 'self-end', friendsOpen ? EXPANDED_IN : COLLAPSED_IN)}>
          <div className="flex min-h-0 flex-1 flex-col">
            <PartGate fallback={<FriendsSkeleton side={side} open={friendsOpen} />}>
              <Friends open={friendsOpen} side={side} onPick={closeFriends} />
            </PartGate>
          </div>
          {youRow}
        </div>
      </div>
    </aside>
  );
}
