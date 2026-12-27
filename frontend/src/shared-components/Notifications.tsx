import { RiAtLine, RiChat3Line, RiCloseLine, RiHashtag, RiNotification3Line, RiSettings3Line, RiShieldLine, RiUserAddLine, RiUserFollowLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type CSSProperties, type MouseEvent, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { messageOf, type Notification, roomOf } from '@/infra/api';
import { openFriendManager } from '@/infra/atoms/ask-atoms';
import { incomingAsks } from '@/contracts/ask';
import { rowPressedTwice } from '@/infra/double-press';
import { acceptRequest, declineRequest } from '@/infra/friend-asks';
import { useFirstLoad } from '@/infra/first-load';
import { addedYouWords } from '@/infra/friend-words';
import { asksKey, useAsks } from '@/infra/use-asks';
import { Asker, AskerName, postWords } from '@/shared-components/FriendManager';
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { dmsAtom, openDm } from '@/infra/atoms/dm-atoms';
import { followingAtom, friendsOpenAtom } from '@/infra/atoms/follow-atoms';
import { myServersAtom } from '@/infra/atoms/groups-atoms';
import {
  closeNotifications,
  dismissNotification,
  loadNotifications,
  markNotificationsRead,
  notificationsAtom,
  notificationsFailedAtom,
  notificationsOpenAtom,
  notificationsOverAtom,
  notificationsSheetAtom
} from '@/infra/atoms/notification-atoms';
import { openUserModal, openUserModalOver } from '@/infra/atoms/user-modal-atoms';
import type { NotificationKind } from '@/infra/frames';
import { QUIET } from '@/infra/focus-trap';
import { useIsMobile } from '@/infra/mobile';
import { plainEmotes } from '@/infra/emotes';
import { store } from '@/infra/store';
import { CLOSES, DRAWERS, stackOrder, stackZ, subscribeStack } from '@/infra/window-stack';
import { Badge } from '@/shared-components/Badge';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { SHEET_CLOSE, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { panelClassName } from '@/shared-components/Panel';
import { Who } from '@/shared-components/PersonRow';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { useFocusBack } from '@/shared-components/useFocusBack';
import { behindBox, closesFirst } from '@/shared-components/useLooseEscape';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';
import { ago } from '@/utils/since';
import { groupPath } from '@/infra/group-slugs';
import { shouldIgnore } from '@/infra/save-shortcut';
import { signPieces } from '@/shared-components/direction-marks';

const WIDTH = 400;
const ROWS_GUESS = 4;
const EDGE = 8;
const GAP = 8;
const TICK_MS = 30_000;

const ICON_BUTTON =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none';
const REMOVE_BUTTON = cn(
  ICON_BUTTON,
  'absolute right-2 top-2 bg-backgroundSecondary opacity-0 transition-opacity duration-150 focus-visible:opacity-100',
  'group-hover/notification:opacity-100 group-focus-within/notification:opacity-100 max-md:h-9 max-md:w-9 max-md:opacity-100 [@media(hover:none)]:opacity-100',
  "max-md:after:absolute max-md:after:-inset-[5px] max-md:after:content-['']"
);

const KIND_ICON: Record<NotificationKind, typeof RiUserFollowLine> = {
  follow: RiUserFollowLine,
  dm: RiChat3Line,
  chat: RiHashtag,
  mention: RiAtLine,
  shield: RiShieldLine,
  friend_ask: RiUserAddLine
};
const KIND_WORDS: Record<NotificationKind, string> = {
  follow: '',
  dm: '',
  chat: '',
  mention: 'mentioned you',
  shield: 'private messages',
  friend_ask: 'wants to be friends'
};

function channelPath(at: { server: string; channel: string }): string {
  const server = encodeURIComponent(at.server);
  return at.channel === 'general' ? groupPath(server) : groupPath(server, at.channel);
}

function backToBell(how: FocusOptions) {
  const chat = document.querySelector<HTMLElement>('[data-sheet-open] > #friend-chat');
  if (chat) return chat.focus(how);
  const bell = document.getElementById('notifications');
  if (bell && !behindBox(bell)) bell.focus(how);
}

function leaveByTap() {
  backToBell(QUIET);
  closeNotifications();
}

function leaveForPage() {
  if (store.get(notificationsOverAtom)) store.set(friendsOpenAtom, false);
  closeNotifications();
}

const underOpen = () => stackOrder().some((id) => id !== 'notifications' && (CLOSES.includes(id) || DRAWERS.includes(id)));

function Dim({ stacked }: { stacked: boolean }) {
  const dim = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = dim.current;
    if (!stacked || !el) return;
    const paint = () => {
      el.style.zIndex = String(stackZ('notifications'));
    };
    const unsubscribe = subscribeStack(paint);
    paint();
    return () => {
      unsubscribe();
      el.style.removeProperty('z-index');
    };
  }, [stacked]);
  return <div ref={dim} id="notifications-dim" aria-hidden data-sheet-open="" onClick={leaveByTap} className="fixed inset-0 z-50 touch-none bg-black/60" />;
}

function Layers() {
  const mobile = useIsMobile();
  const opener = useAtomValue(notificationsOverAtom);
  const under = useSyncExternalStore(subscribeStack, underOpen);
  const [was, setWas] = useState(under);
  const stacked = !mobile || opener !== null || (was && under);
  if (stacked !== was) setWas(stacked);
  return (
    <>
      {mobile && <Dim stacked={stacked} />}
      <NotificationsList opener={opener} stacked={stacked} />
    </>
  );
}

export function Notifications() {
  return useAtomValue(notificationsOpenAtom) ? <Layers /> : null;
}

function personOf(n: Notification) {
  const dm = store.get(dmsAtom).find((d) => d.name === n.name);
  if (dm) return { id: dm.id, name: dm.name, avatar: dm.avatar, verified: dm.verified, bio: dm.bio, presence: dm.presence };
  const f = store.get(followingAtom)?.find((p) => p.name === n.name);
  if (f) return { id: '', name: f.name, avatar: f.avatar, verified: f.verified, bio: f.bio, presence: f.presence };
  return { id: '', name: n.name, avatar: n.avatar, verified: n.verified, bio: '', presence: 'offline' as const };
}

interface RowProps {
  n: Notification;
  fresh: boolean;
  now: number;
  onPick: () => void;
}

function Row({ n, fresh, now, onPick }: RowProps) {
  const Icon = KIND_ICON[n.kind];
  const when = new Date(n.at);
  const at = roomOf(n);
  const [onTime, setOnTime] = useState(false);
  const lined = n.kind === 'dm' || n.kind === 'chat' || n.kind === 'mention' || n.kind === 'shield';
  const servers = useAtomValue(myServersAtom);
  const following = useAtomValue(followingAtom);
  const found = at ? (n.badge ?? servers?.find((s) => s.name === at.server)) : null;
  const group = found?.badge ? found : null;
  const className = cn(
    'flex w-full items-start gap-3 rounded-card border border-transparent py-2 pl-3 pr-11 text-left transition-colors duration-150 max-md:pr-12',
    'group-hover/notification:border-primaryStroke group-hover/notification:bg-backgroundTertiary/60 focus-visible:border-primaryBlue focus-visible:outline-none'
  );
  const inner = (
    <>
      <span className="relative mt-0.5 shrink-0">
        {n.kind === 'friend_ask' ? (
          <span className="flex h-9 w-9 items-center justify-center rounded-avatar bg-backgroundTertiary text-textSecondary">
            <RiUserAddLine aria-hidden size={18} />
          </span>
        ) : (
          <Face name={n.name} version={n.avatar} className="h-9 w-9 text-sm" />
        )}
        <span
          aria-hidden
          className={cn(
            'absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-avatar border border-backgroundSecondary',
            'bg-background text-textSecondary'
          )}
        >
          <Icon size={10} />
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm">
          {n.kind === 'friend_ask' ? <span>someone</span> : <Who name={n.name} verified={n.verified} className="max-w-full" />}
          {(n.kind === 'mention' || n.kind === 'shield') && <span className="text-textSecondary">{KIND_WORDS[n.kind]}</span>}
          {(n.kind === 'chat' || n.kind === 'mention') && at && (
            <span className="flex min-w-0 max-w-full items-center gap-1.5 text-textSecondary">
              <span className="truncate">
                in #{at.channel}
                {!group && ` of ${at.server}`}
              </span>
              {group && (
                <span role="img" aria-label={`of ${at.server}`} className="inline-flex shrink-0">
                  <Badge group={group} />
                </span>
              )}
            </span>
          )}
          {!lined && <span className="text-textSecondary">{n.kind === 'follow' ? addedYouWords(n.at, following?.find((f) => f.name === n.name), following !== undefined) : KIND_WORDS[n.kind]}</span>}
        </span>
        {lined && <span className="truncate text-sm text-textSecondary [overflow-wrap:anywhere]">{signPieces(plainEmotes(n.text) || 'a picture or a video')}</span>}
        <Tooltip content={when.toLocaleString()}>
          <span className="text-xs text-textTertiary" onPointerEnter={() => setOnTime(true)} onPointerLeave={() => setOnTime(false)}>
            {ago(when.toISOString(), now)}
          </span>
        </Tooltip>
      </span>
    </>
  );
  const tip = (words: string) => (onTime ? null : words);
  if ((n.kind === 'chat' || n.kind === 'mention') && at) {
    return (
      <Tooltip content={tip(`open #${at.channel} in ${at.server}`)}>
        <Link
          id={`notification-${n.id}`}
          to={channelPath(at)}
          data-kind={n.kind}
          data-fresh={fresh || undefined}
          data-channel={n.channel ?? undefined}
          onClick={leaveForPage}
          className={className}
        >
          {inner}
        </Link>
      </Tooltip>
    );
  }
  if (n.kind === 'friend_ask') {
    return <FriendAskRow n={n} fresh={fresh} now={now} className={className} onPick={onPick} />;
  }
  if (n.kind === 'dm') {
    return (
      <Tooltip content={tip(`open the chat with ${n.name}`)}>
        <button
          id={`notification-${n.id}`}
          type="button"
          data-kind={n.kind}
          data-fresh={fresh || undefined}
          onClick={() => {
            onPick();
            openDm(personOf(n));
          }}
          className={className}
        >
          {inner}
        </button>
      </Tooltip>
    );
  }
  return (
    <Tooltip content={tip(`${n.name}'s page`)}>
      <Link
        id={`notification-${n.id}`}
        to={`/profile/${encodeURIComponent(n.name)}`}
        data-kind={n.kind}
        data-fresh={fresh || undefined}
        onClick={leaveForPage}
        className={className}
      >
        {inner}
      </Link>
    </Tooltip>
  );
}

function FriendAskRow({ n, fresh, now, className, onPick }: { n: Notification; fresh: boolean; now: number; className: string; onPick: () => void }) {
  const asks = useAsks('always');
  const ask = incomingAsks(asks.data).find((a) => a.id === n.text);
  const { failure } = useFirstLoad(asksKey(useAtomValue(meAtom)), asks.refetch);
  const open = !!ask || (asks.isPending && !failure);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const act = (e: MouseEvent, run: (id: string) => Promise<void>) => {
    if (rowPressedTwice(e.nativeEvent)) return;
    setBusy(true);
    setFailed('');
    run(n.text)
      .catch((err: unknown) => setFailed(err instanceof Error ? messageOf(err) : 'could not reach the server'))
      .finally(() => setBusy(false));
  };
  if (!open) return null;
  return (
    <div id={`notification-${n.id}`} data-kind={n.kind} data-fresh={fresh || undefined} className={cn(className, 'cursor-default')}>
      <span className="mt-0.5 shrink-0">
        <Asker from={{ name: n.name, avatar: n.avatar, verified: n.verified }} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 leading-tight">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm">
          <AskerName from={{ name: n.name, avatar: n.avatar, verified: n.verified }} onPick={leaveForPage} />
          <button
            type="button"
            onClick={() => {
              onPick();
              openFriendManager('incoming');
            }}
            className="text-textSecondary outline-none hover:text-textPrimary focus-visible:text-primaryBlue"
          >
            {KIND_WORDS.friend_ask}
          </button>
        </span>
        <span className="truncate text-xs text-textTertiary">{ask ? `on your post ${postWords(ask)}` : ago(new Date(n.at).toISOString(), now)}</span>
        {open && (
          <span className="flex gap-2">
            <Button id={`notification-${n.id}-no`} size="sm" variant="secondary" disabled={busy || !ask} onClick={(e) => act(e, declineRequest)}>
              decline
            </Button>
            <Button id={`notification-${n.id}-yes`} size="sm" variant="primary" disabled={busy || !ask} onClick={(e) => act(e, acceptRequest)}>
              accept
            </Button>
          </span>
        )}
        <TextNotice id={`notification-${n.id}-error`} text={failed} onClose={() => setFailed('')} />
      </span>
    </div>
  );
}

function RemoveButton({ id }: { id: number }) {
  return (
    <Tooltip content="remove">
      <button
        id={`notification-remove-${id}`}
        type="button"
        aria-label="remove notification"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const li = e.currentTarget.closest('li');
          const next = (li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector<HTMLElement>('[id^="notification-remove-"]');
          (next ?? document.getElementById('notifications-close'))?.focus();
          dismissNotification(id);
        }}
        className={REMOVE_BUTTON}
      >
        <RiCloseLine aria-hidden size={16} />
      </button>
    </Tooltip>
  );
}

function NotificationsList({ opener, stacked }: { opener: string | null; stacked: boolean }) {
  const me = useAtomValue(meAtom);
  const list = useAtomValue(notificationsAtom);
  const failed = useAtomValue(notificationsFailedAtom);
  const { pathname } = useLocation();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [style, setStyle] = useState<CSSProperties | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const known = useRef<Set<number> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<number>>(() => new Set());
  const openedAt = useRef(pathname);
  const mobile = useIsMobile();
  const over = opener !== null;
  useStackedWindow(dialogRef, 'notifications', stacked);

  useLayoutEffect(() => {
    store.set(notificationsSheetAtom, true);
    return () => store.set(notificationsSheetAtom, false);
  }, []);

  useFocusBack(opener);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!over && document.querySelector('dialog:modal')) return closeNotifications();
    if (dialog && !dialog.open) {
      dialog.show();
      dialog.focus({ preventScroll: true });
    }
    const place = () => {
      const bell = document.getElementById('notifications')?.getBoundingClientRect();
      const room = document.documentElement.clientWidth;
      if (!bell) {
        setStyle(undefined);
        return;
      }
      const right = Math.max(EDGE, room - bell.right);
      setStyle({ top: bell.bottom + GAP, left: 'auto', right, width: Math.min(WIDTH, room - right - EDGE) });
    };
    place();
    window.addEventListener('resize', place);
    if (store.get(notificationsAtom) === undefined) void loadNotifications();
    const clock = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      window.removeEventListener('resize', place);
      window.clearInterval(clock);
      if (dialog?.contains(document.activeElement)) backToBell({ preventScroll: true });
      if (dialog?.open) dialog.close();
      const bellNow = document.getElementById('notifications');
      if (bellNow && bellNow === document.activeElement && behindBox(bellNow)) bellNow.blur();
    };
  }, []);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || dialogRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('#notifications, #drawer-notifications, #notifications-dim')) return;
      closeNotifications();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e) || closesFirst('notifications') || document.querySelector('dialog:modal')) return;
      if (over) e.stopPropagation();
      closeNotifications();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [over]);

  useEffect(() => {
    if (pathname !== openedAt.current) closeNotifications();
  }, [pathname]);

  useEffect(() => {
    if (!list || !store.get(notificationsOpenAtom)) return;
    if (!known.current) {
      known.current = new Set(list.map((n) => n.id));
      setFresh(new Set(list.filter((n) => !n.read).map((n) => n.id)));
    } else {
      const came = list.filter((n) => !known.current?.has(n.id)).map((n) => n.id);
      if (came.length > 0) {
        for (const id of came) known.current.add(id);
        setFresh((prev) => new Set([...prev, ...came]));
      }
    }
    markNotificationsRead();
  }, [list]);

  const toSettings = () => {
    closeNotifications();
    if (opener) openUserModalOver(opener, 'notifications');
    else openUserModal('notifications');
  };

  useSheetBack(closeNotifications, true, 'notifications');

  return (
    <dialog
      ref={dialogRef}
      id="notifications-panel"
      data-sheet={mobile ? '' : undefined}
      aria-labelledby="notifications-title"
      tabIndex={-1}
      onClose={closeNotifications}
      style={mobile ? undefined : style}
      className={panelClassName(
        cn(
          'fixed m-0 flex max-h-[min(560px,calc(100dvh-5.5rem))] flex-col overflow-hidden p-0 text-base text-textPrimary outline-none open:flex',
          mobile && 'z-50',
          !style && !mobile && 'left-auto right-5 top-[4.5rem] w-[min(400px,calc(100vw-2.5rem))]',
          mobile && 'inset-x-0 bottom-0 top-auto w-full max-w-none max-h-[85dvh] rounded-b-none border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)]'
        )
      )}
    >
      {mobile && <SheetGrab onDismiss={closeNotifications} />}
      <header className="flex shrink-0 items-center gap-2 border-b border-primaryStroke px-3 py-2">
        <RiNotification3Line aria-hidden size={16} className="shrink-0 text-textSecondary" />
        <h2 id="notifications-title" className="min-w-0 flex-1 truncate text-sm font-semibold">
          notifications
        </h2>
        {me && (
          <Tooltip content="which kinds are kept">
            <button id="notifications-settings" type="button" aria-label="notification settings" onClick={toSettings} className={cn(ICON_BUTTON, SHEET_CLOSE)}>
              <RiSettings3Line aria-hidden size={16} />
            </button>
          </Tooltip>
        )}
        <button id="notifications-close" type="button" aria-label="close" onClick={closeNotifications} className={cn(ICON_BUTTON, SHEET_CLOSE)}>
          <RiCloseLine aria-hidden size={18} />
        </button>
      </header>

      {!me ? (
        <p id="notifications-nobody" className="px-4 py-4 text-sm text-textSecondary">
          <button
            type="button"
            onClick={() => {
              closeNotifications();
              openAuthDialog('login');
            }}
            className="text-primaryBlue underline-offset-2 hover:underline"
          >
            sign in for notifications
          </button>
        </p>
      ) : list === undefined && failed ? (
        <div id="notifications-failed" className="flex h-56 flex-col items-center justify-center gap-3 text-center">
          <p className="text-sm text-textSecondary">could not load</p>
          <Button id="notifications-retry" size="sm" onClick={() => void loadNotifications()}>
            try again
          </Button>
        </div>
      ) : list === undefined ? (
        <Skeleton id="notifications-loading" className="py-1">
          {Array.from({ length: ROWS_GUESS }, (_, i) => (
            <div key={i} className="flex items-start gap-3 px-3 py-2">
              <Bone className="mt-0.5 h-9 w-9 shrink-0 rounded-avatar" />
              <div className="flex flex-1 flex-col gap-1.5 py-0.5">
                <Bone className="h-3.5 w-2/3" />
                <Bone className="h-3 w-1/4" />
              </div>
            </div>
          ))}
        </Skeleton>
      ) : list.length === 0 ? (
        <p id="notifications-empty" className="px-4 py-4 text-sm text-textSecondary">
          no notifications yet
        </p>
      ) : (
        <>
          <ul id="notifications-list" aria-label="notifications" className="min-h-0 flex-auto overflow-y-auto overscroll-contain py-1">
            {list.map((n) => (
              <li key={n.id} className="group/notification relative">
                <Row n={n} fresh={fresh.has(n.id) || !n.read} now={now} onPick={closeNotifications} />
                <RemoveButton id={n.id} />
              </li>
            ))}
          </ul>
        </>
      )}
    </dialog>
  );
}
