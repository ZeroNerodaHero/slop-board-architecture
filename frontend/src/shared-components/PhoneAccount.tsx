import { RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine, RiLogoutBoxRLine, RiNotification3Line, RiSettings3Line } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { lazy, type ReactNode, Suspense } from 'react';
import { Link } from 'react-router-dom';

import { incomingAsks } from '@/contracts/ask';
import { asksChanged } from '@/infra/atoms/ask-atoms';
import { openAuthDialog } from '@/infra/atoms/auth-atoms';
import { openChats } from '@/infra/atoms/dm-atoms';
import { searchQueryAtom, setSearchQuery } from '@/infra/atoms/follow-atoms';
import { toggleNotifications, unreadNotificationsAtom } from '@/infra/atoms/notification-atoms';
import { dmUnreadAtom } from '@/infra/atoms/unread-atoms';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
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
const DIVIDED = 'min-w-0 border-l border-primaryStroke first:border-l-0';

function Tally({ id, count, word, lit = false, onClick }: { id: string; count: number; word: string; lit?: boolean; onClick: () => void }) {
  return (
    <div className={DIVIDED}>
      <button id={id} type="button" aria-haspopup="dialog" onClick={onClick} className={cn(CELL, 'flex h-16 w-full flex-col justify-center gap-1 px-2 text-left min-[360px]:px-3.5')}>
        <span className={cn('font-code text-lg font-medium leading-none', lit && count > 0 && 'text-primaryBlue')}>{compactCount(count)}</span>
        <span className="whitespace-nowrap text-xs text-textSecondary">{word}</span>
      </button>
    </div>
  );
}

function Tallies({ onClose }: { onClose: () => void }) {
  const waiting = incomingAsks(useAsks().data).length;
  const unread = [...useAtomValue(dmUnreadAtom).values()].reduce((sum, n) => sum + n, 0);
  const news = useAtomValue(unreadNotificationsAtom);
  const chats = () => {
    asksChanged();
    openChats();
  };
  return (
    <div className="grid grid-cols-3 border-b border-primaryStroke">
      <Tally id="friends-manage" count={waiting} word={waiting === 1 ? 'friend request' : 'friend requests'} lit onClick={chats} />
      <Tally id="dms-open" count={unread} word={unread === 1 ? 'unread dm' : 'unread dms'} lit onClick={chats} />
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
    <div className="shrink-0 border-t border-primaryStroke">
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
        className={cn(CELL, 'flex h-14 w-full items-center justify-center gap-2 text-[13px] font-medium text-textSecondary disabled:opacity-50 max-[359px]:gap-1.5 max-[359px]:text-xs', className)}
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

interface PhoneAccountProps {
  shown: boolean;
  me: string | null;
  page: string | null;
  avatar: number | null;
  onClose: () => void;
}

export function PhoneAccount({ shown, me, page, avatar, onClose }: PhoneAccountProps) {
  const query = useAtomValue(searchQueryAtom);
  const forward = <RiArrowRightSLine aria-hidden size={20} className="shrink-0 text-textTertiary" />;
  return (
    <>
      <div className="flex h-14 shrink-0 border-b-2 border-primaryStroke">
        <button id="user-drawer-back" type="button" aria-label="back" onClick={onClose} className={cn(CELL, 'flex min-w-0 flex-1 items-center gap-1.5 pl-2 text-left text-lg font-bold tracking-[-0.015em]')}>
          <RiArrowLeftSLine aria-hidden size={24} className="shrink-0 text-textTertiary" />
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
      <div id="account-page" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="border-b border-primaryStroke">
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
          <div id="you-auth" className="flex flex-col gap-2.5 border-b border-primaryStroke px-3.5 py-5">
            <Button id="signup-link" variant="primary" onClick={() => openAuthDialog('signup')} className="h-11 w-full py-0 text-sm">
              sign up
            </Button>
            <Button id="account-login" onClick={() => openAuthDialog('login')} className="h-11 w-full py-0 text-sm">
              log in
            </Button>
          </div>
        )}
        <div className="px-3.5 pb-1 pt-3">
          <SearchInput
            id="friends-search"
            label="find a friend or group"
            value={query}
            onChange={(e) => setSearchQuery(e.target.value)}
            onClear={() => setSearchQuery('')}
            maxLength={32}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className="bg-backgroundSecondary max-md:min-h-11"
          />
        </div>
        <Suspense fallback={<FollowingSkeleton side="left" open />}>
          <PhoneFriends open={shown} onPick={onClose} />
        </Suspense>
      </div>
      {!me && <GuestRequests />}
      <div id="user-drawer-tools" className={cn('grid shrink-0 border-t border-primaryStroke', me ? 'grid-cols-3' : 'grid-cols-1')}>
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
    </>
  );
}
