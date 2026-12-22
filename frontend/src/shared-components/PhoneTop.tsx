import { RiMenuLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';

import { followingAtom, friendsOpenAtom } from '@/infra/atoms/follow-atoms';
import { dmUnreadAtom } from '@/infra/atoms/unread-atoms';
import { store } from '@/infra/store';
import { Face } from '@/shared-components/Face';
import { CallBarSlot } from '@/shared-components/PageFrame';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';

const FACES = 4;
const FOCUS = 'rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue';

function FriendsPeek() {
  const friends = useAtomValue(followingAtom) ?? [];
  const unread = [...useAtomValue(dmUnreadAtom).values()].reduce((sum, n) => sum + n, 0);
  const open = useAtomValue(friendsOpenAtom);
  const online = friends.filter((friend) => friend.presence !== 'offline');
  const shown = [...online, ...friends.filter((friend) => friend.presence === 'offline')].slice(0, FACES);
  return (
    <button
      id="user-drawer-open"
      type="button"
      aria-label="open friends and dms"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls="user-drawer"
      onClick={() => store.set(friendsOpenAtom, true)}
      className={cn('relative flex h-full w-full items-center justify-end overflow-hidden', FOCUS)}
    >
      <span className="absolute left-2 top-[7px] whitespace-nowrap font-code text-[10px] leading-[13px] text-textTertiary">
        {friends.length > 0 || unread > 0 ? (
          <>
            {compactCount(online.length)} on · <b className={cn('font-semibold', unread > 0 && 'text-decrease')}>{compactCount(unread)} dm</b>
          </>
        ) : (
          'friends'
        )}
      </span>
      {shown.length > 0 ? (
        <span className={cn('mt-3.5 flex', shown.length === FACES ? '-mr-3.5' : 'mr-2')}>
          {shown.map((friend) => (
            <span key={friend.name} className="relative -ml-[9px] h-[34px] w-[34px] shrink-0">
              <Face
                name={friend.name}
                version={friend.avatar}
                className={cn('block h-[34px] w-[34px] border-2 border-backgroundSecondary bg-backgroundTertiary', friend.presence === 'offline' && 'opacity-[0.55]')}
              />
              <PresenceSquare
                status={friend.presence}
                className="bottom-0.5 left-0.5 right-auto h-[7px] w-[7px] border border-backgroundSecondary bubble:bottom-0.5 bubble:left-0.5 bubble:right-auto bubble:h-2 bubble:w-2"
              />
            </span>
          ))}
        </span>
      ) : (
        <RiMenuLine aria-hidden size={20} className="mr-3 mt-3 text-textSecondary" />
      )}
    </button>
  );
}

export function PhoneTop({ onBrand }: { onBrand?: (e: MouseEvent<HTMLAnchorElement>) => void }) {
  return (
    <div className="shrink-0">
      <header className="flex h-[calc(3.5rem+var(--safe-top,0px))] items-stretch border-b border-primaryStroke bg-background pt-[var(--safe-top,0px)]">
        <div className="flex min-w-0 flex-1 items-center pl-3">
          <Link to="/" aria-label="nodentity, back to bulletin" onClick={onBrand} className={cn('flex h-11 min-w-0 items-center gap-[9px] pr-2', FOCUS)}>
            <img src="/icon-192.png" alt="" width={34} height={34} className="block h-[34px] w-[34px] shrink-0 rounded-card border border-secondaryStroke bg-backgroundTertiary" />
            <strong className="truncate text-[17px] font-semibold leading-tight tracking-[-0.015em] text-textPrimary">nodentity</strong>
          </Link>
        </div>
        <div className="w-32 shrink-0 border-l border-primaryStroke bg-backgroundSecondary">
          <FriendsPeek />
        </div>
      </header>
      <CallBarSlot />
    </div>
  );
}
