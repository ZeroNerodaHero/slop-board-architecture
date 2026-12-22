import { RiArrowLeftSLine, RiCloseLine, RiLoginBoxLine, RiLogoutBoxRLine, RiMenuLine, RiNotification3Line, RiSearchLine, RiSettings3Line, RiUserAddLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { loadMe, loadOAuthProviders, logout, meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { closeAllDms, loadDms } from '@/infra/atoms/dm-atoms';
import { forgetFollowing, friendsOpenAtom, loadFollowing, searchQueryAtom, setSearchQuery } from '@/infra/atoms/follow-atoms';
import { forgetMyServers, loadGroups, loadMyServers, myGroupsAtom } from '@/infra/atoms/groups-atoms';
import { forgetNotifications, loadNotifications, toggleNotifications, unreadNotificationsAtom } from '@/infra/atoms/notification-atoms';
import { myPresenceAtom, PRESENCE_WORD } from '@/infra/atoms/presence-atoms';
import { identityChanged, loadMyProfile, myAvatarVersionAtom, myNameAtom } from '@/infra/atoms/profile-atoms';
import { panelSideAtom } from '@/infra/atoms/settings-atoms';
import { logoutCheck, logoutToastAtom, logoutWarnKindAtom, logoutWarningAtom, PASSKEY_TOAST } from '@/infra/atoms/shield-state';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { useIsMobile } from '@/infra/mobile';
import { isValidName } from '@/infra/names';
import { store } from '@/infra/store';
import { Badge } from '@/shared-components/Badge';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { FriendsSkeleton, RAIL_FACE } from '@/shared-components/FriendsSkeleton';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { SearchInput } from '@/shared-components/SearchInput';
import { SwipeDrawer } from '@/shared-components/SwipeDrawer';
import { FIELD_TAP } from '@/shared-components/input';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const COLLAPSED = 'w-14';
const EXPANDED = 'w-[min(300px,calc(100vw-12rem))]';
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
const ACTION = cn(
  'relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundTertiary text-textSecondary transition-colors duration-100',
  'hover:border-secondaryStroke hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none',
  ICON_TAP
);
const CARD_ACTION = cn(
  'relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundTertiary transition-[color,background-color,border-color,transform] duration-100 active:scale-[0.97] motion-reduce:transition-colors motion-reduce:active:scale-100',
  'focus-visible:border-primaryBlue focus-visible:outline-none',
  ICON_TAP
);
const BOX = 'shrink-0 gap-1 px-2 py-0.5 font-normal';
const AUTH_ROW_BUTTON =
  "h-9 min-w-0 flex-1 max-md:relative max-md:min-h-9 max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-[5px] max-md:after:content-['']";
const ICON = 14;
const YOU =
  "relative inline-flex shrink-0 rounded-avatar border border-transparent transition-colors duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none max-md:after:absolute max-md:after:-inset-[2px] max-md:after:content-['']";
const PhoneFriends = lazy(() => import('@/shared-components/PhoneFriends').then((m) => ({ default: m.PhoneFriends })));
const Friends = lazy(() => import('@/shared-components/Friends').then((m) => ({ default: m.Friends })));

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

function NotificationsOpener() {
  const unread = useAtomValue(unreadNotificationsAtom);
  return (
    <Tooltip content={unread > 0 ? `notifications: ${unread} new` : 'notifications'}>
      <button
        id="drawer-notifications"
        type="button"
        aria-label={unread > 0 ? `notifications, ${unread} new` : 'notifications'}
        aria-haspopup="dialog"
        data-unread={unread || undefined}
        onClick={() => {
          store.set(friendsOpenAtom, false);
          toggleNotifications();
        }}
        className={ACTION}
      >
        <RiNotification3Line aria-hidden size={ICON} />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute right-1 top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-control bg-primaryBlue px-0.5 text-[9px] font-semibold leading-none text-background"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
    </Tooltip>
  );
}

function LogoutButton() {
  const [busy, setBusy] = useState(false);
  const leave = () => {
    if (busy) return;
    setBusy(true);
    void logoutCheck()
      .then((w) => {
        if (w === 'none' || w === 'toast') {
          if (w === 'toast') store.set(logoutToastAtom, PASSKEY_TOAST);
          return logout().then((left) => left && identityChanged());
        }
        store.set(logoutWarnKindAtom, w);
        store.set(logoutWarningAtom, true);
        openUserModal('security');
      })
      .finally(() => setBusy(false));
  };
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

const HEAD_ICON =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary outline-none focus-visible:border-primaryBlue active:bg-backgroundTertiary';

interface PhoneSidebarProps {
  shown: boolean;
  me: string | null;
  page: string | null;
  avatar: number | null;
  auth: ReactNode;
  onClose: () => void;
}

function PhoneSidebar({ shown, me, page, avatar, auth, onClose }: PhoneSidebarProps) {
  const query = useAtomValue(searchQueryAtom);
  const [finding, setFinding] = useState(false);
  const field = useRef<HTMLInputElement | null>(null);
  if (!shown && finding) setFinding(false);
  useEffect(() => {
    if (finding) field.current?.focus();
  }, [finding]);
  const you = (
    <>
      <Face name={me ?? ''} version={avatar} className="h-[34px] w-[34px] text-sm" />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span id="me" className="truncate text-[15px] font-semibold">
          {me ?? 'anonymous'}
        </span>
        <span className="truncate font-code text-[10px] text-textTertiary">{!me ? 'not logged in' : page ? 'view your profile' : 'pick a name'}</span>
      </span>
    </>
  );
  const row = 'flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-card border border-transparent text-left outline-none focus-visible:border-primaryBlue';
  return (
    <>
      <div className="flex h-14 shrink-0 items-center border-b border-primaryStroke pl-3">
        {finding ? (
          <>
            <button
              id="friends-search-back"
              type="button"
              aria-label="back to friends"
              onClick={() => {
                setSearchQuery('');
                setFinding(false);
              }}
              className={cn(HEAD_ICON, '-ml-3')}
            >
              <RiArrowLeftSLine aria-hidden size={20} />
            </button>
            <div className={cn('relative min-w-0 flex-1 pr-3', FIELD_TAP)}>
              <SearchInput
                id="friends-search"
                ref={field}
                label="find someone or a group"
                value={query}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClear={() => setSearchQuery('')}
                maxLength={32}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
          </>
        ) : (
          <>
            {me && page ? (
              <Link id="you" to={page} draggable={false} onClick={onClose} className={row}>
                {you}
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
                className={row}
              >
                {you}
              </button>
            )}
            <button id="user-drawer-close" type="button" aria-label="close sidebar" onClick={onClose} className={HEAD_ICON}>
              <RiCloseLine aria-hidden size={20} />
            </button>
          </>
        )}
      </div>
      {!me && auth}
      <div className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<FriendsSkeleton side="left" open={shown} />}>
          <PhoneFriends open={shown} onPick={onClose} />
        </Suspense>
      </div>
      <div id="user-drawer-tools" className="flex h-14 shrink-0 items-center justify-between border-t border-primaryStroke px-3">
        <Tooltip content="search">
          <button id="friends-search-open" type="button" aria-label="find someone or a group" aria-pressed={finding} onClick={() => setFinding(true)} className={ACTION}>
            <RiSearchLine aria-hidden size={ICON} />
          </button>
        </Tooltip>
        <NotificationsOpener />
        <SettingsOpener />
        {me && <LogoutButton />}
      </div>
    </>
  );
}

export function UserPanel() {
  const me = useAtomValue(meAtom);
  const myName = useAtomValue(myNameAtom);
  const avatar = useAtomValue(myAvatarVersionAtom);
  const presence = useAtomValue(myPresenceAtom);
  const side = useAtomValue(panelSideAtom);
  const myBadge = useAtomValue(myGroupsAtom).find((g) => g.primary) ?? null;
  const mobile = useIsMobile();
  const { pathname } = useLocation();
  const panel = useRef<HTMLElement | null>(null);
  const friendsOpen = useAtomValue(friendsOpenAtom);
  const leaving = useRef<number | null>(null);
  const hovered = useRef(false);
  const parked = useRef(false);

  useEffect(() => {
    void loadMe().then(loadMyProfile);
  }, []);

  useEffect(() => {
    forgetFollowing();
    forgetMyServers();
    closeAllDms();
    forgetNotifications();
    if (me !== undefined) {
      void loadOAuthProviders();
      void loadFollowing();
      void loadGroups();
    }
    if (me) {
      void loadMyServers();
      void loadDms();
      void loadNotifications();
    }
  }, [me]);

  useEffect(() => {
    store.set(friendsOpenAtom, false);
  }, [pathname]);

  useEffect(() => {
    if (friendsOpen) return;
    if (parked.current) {
      panel.current?.querySelector<HTMLElement>('#you')?.focus();
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== panel.current && panel.current?.contains(active)) active.blur();
  }, [friendsOpen]);

  function stayOpen() {
    if (parked.current) return;
    if (leaving.current !== null) {
      window.clearTimeout(leaving.current);
      leaving.current = null;
    }
    if (!friendsOpen) store.set(friendsOpenAtom, true);
  }
  function leaveSoon() {
    const active = document.activeElement;
    if (active && active !== panel.current && panel.current?.contains(active) && active.matches(':focus-visible')) return;
    if (leaving.current !== null) window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => {
      leaving.current = null;
      store.set(friendsOpenAtom, false);
    }, LEAVE_GRACE_MS);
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
            <Bone className="h-[calc(2rem+2px)] w-[calc(2rem+2px)] rounded-avatar" />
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
  const authButtons = (
    <div id="you-auth" className={"flex shrink-0 gap-2 border-b border-primaryStroke px-3 py-2.5"}>
      <Button id="signup-link" size="sm" variant="outline" onClick={() => openAuthDialog('signup')} className={cn(BOX, AUTH_ROW_BUTTON)}>
        <RiUserAddLine aria-hidden size={ICON} />
        sign up
      </Button>
      <Button id="login-link" size="sm" onClick={() => openAuthDialog('login')} className={cn(BOX, AUTH_ROW_BUTTON)}>
        <RiLoginBoxLine aria-hidden size={ICON} />
        log in
      </Button>
    </div>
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
        onOpenChange={(to) => store.set(friendsOpenAtom, to)}
        label="sidebar"
        className="w-[min(318px,calc(100%-2rem))] border-secondaryStroke bg-backgroundSecondary"
      >
        {(shown) => <PhoneSidebar shown={shown} me={me} page={myPage} avatar={avatar} auth={authButtons} onClose={closeFriends} />}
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
      onMouseEnter={() => {
        hovered.current = true;
        parked.current = false;
        stayOpen();
      }}
      onMouseLeave={() => {
        hovered.current = false;
        leaveSoon();
      }}
      onFocusCapture={stayOpen}
      onBlurCapture={(e) => {
        if (e.target instanceof HTMLElement && e.target.id === 'you' && e.relatedTarget) parked.current = false;
        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !hovered.current) leaveSoon();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && friendsOpen) {
          e.stopPropagation();
          parked.current = true;
          closeFriends();
        }
      }}
      className={cn(COLUMN, friendsOpen && 'z-40')}
    >
      <div className={cn(panelClass(side), WIDEN, friendsOpen ? EXPANDED : COLLAPSED, side === 'left' && 'sidebar-edge-shadow')}>
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<FriendsSkeleton side={side} open={friendsOpen} />}>
            <Friends open={friendsOpen} side={side} onPick={closeFriends} />
          </Suspense>
        </div>
        {youRow}
      </div>
    </aside>
  );
}
