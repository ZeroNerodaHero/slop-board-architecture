import { type RemixiconComponentType, RiChat3Line, RiUserAddLine, RiUserFollowLine, RiUserReceivedFill } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { openDm } from '@/infra/atoms/dm-atoms';
import { follow, followingAtom, followingFailedAtom, loadFollowing, unfollow } from '@/infra/atoms/follow-atoms';
import { FRIEND_WORDS, type FriendState, friendState } from '@/infra/friend-words';
import { store } from '@/infra/store';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import type { ProfilePeek } from '@/shared-components/ProfilePopup';
import { Tooltip } from '@/shared-components/Tooltip';
import { UserClockIcon } from '@/shared-components/UserClockIcon';
import { cn } from '@/utils/cn';

const ICON =
  'flex size-[44px] shrink-0 items-center justify-center rounded-control border border-transparent hover:bg-backgroundTertiary focus-visible:border-primaryBlue focus-visible:outline-none disabled:opacity-50';
const GLYPH = 20;
export const ACTIONS = 'flex h-[44px] w-[88px] shrink-0 justify-end';

const LOOKS: Record<FriendState, { icon: RemixiconComponentType | typeof UserClockIcon; tone: string }> = {
  follow: { icon: RiUserAddLine, tone: 'text-primaryBlue' },
  unknown: { icon: RiUserAddLine, tone: 'text-primaryBlue' },
  none: { icon: RiUserAddLine, tone: 'text-primaryBlue' },
  asked: { icon: RiUserReceivedFill, tone: 'text-primaryBlue' },
  sent: { icon: UserClockIcon, tone: 'text-textSecondary' },
  added: { icon: RiUserFollowLine, tone: 'text-textSecondary' },
  following: { icon: RiUserFollowLine, tone: 'text-increase' },
  friends: { icon: RiUserFollowLine, tone: 'text-increase' }
};

export function ActionsRoom({ busy, one = false, children }: { busy?: boolean; one?: boolean; children?: ReactNode }) {
  return (
    <div id="profile-actions" aria-busy={busy || undefined} className={cn(ACTIONS, one && 'w-[44px]')}>
      {children}
    </div>
  );
}

function FriendGlyph({ state }: { state: FriendState }) {
  const { icon: Icon } = LOOKS[state];
  return <Icon aria-hidden size={GLYPH} />;
}

export function FriendIconSample() {
  return (
    <span className={cn(ICON, LOOKS.none.tone)}>
      <FriendGlyph state="none" />
    </span>
  );
}

function FriendButton({ name, addedYou }: { name: string; addedYou?: boolean }) {
  const guest = useAtomValue(meAtom) === null;
  const row = useAtomValue(followingAtom)?.find((f) => f.name === name);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const state = friendState({ guest, added: !!row, addedYou: row ? addedYou || (row.mutual ?? addedYou) : addedYou });
  const { act, about } = FRIEND_WORDS[state];
  const run = (send: (name: string) => Promise<boolean>) => {
    setBusy(true);
    void send(name).finally(() => {
      setBusy(false);
      setAsking((now) => (now === name ? null : now));
    });
  };
  return (
    <>
      <Tooltip content={act} hideOnPress>
        <button
          id="profile-friend"
          type="button"
          data-state={state}
          aria-label={about(name)}
          disabled={busy}
          onClick={() => (row ? setAsking(name) : run(follow))}
          className={cn(ICON, LOOKS[state].tone)}
        >
          <FriendGlyph state={state} />
        </button>
      </Tooltip>
      {asking === name && row && (
        <ConfirmDialog
          id="profile-unfriend"
          title={guest ? 'stop following?' : `${act}?`}
          message={name}
          closable
          stayOpen
          busy={busy}
          yes={act}
          no="keep"
          onYes={() => run(unfollow)}
          onNo={() => setAsking(null)}
        />
      )}
    </>
  );
}

export function PhoneProfileActions({ name, ready, peek }: { name: string; ready: boolean; peek: ProfilePeek }) {
  const following = useAtomValue(followingAtom);
  const unknown = useAtomValue(meAtom) !== null && following === undefined;
  const { card, presence } = peek;
  const friend = following?.find((f) => f.mutual && f.name === name);

  useEffect(() => {
    if (store.get(followingFailedAtom)) void loadFollowing();
  }, []);

  if (!ready || unknown) return <ActionsRoom busy={ready} />;
  return (
    <ActionsRoom one={!friend}>
      <FriendButton name={name} addedYou={card?.follows_you} />
      {friend && (
        <Tooltip content="message" hideOnPress>
          <button
            id="profile-message"
            type="button"
            aria-label={`message ${name}`}
            onClick={() => openDm({ id: '', name, avatar: friend.avatar, verified: friend.verified, bio: friend.bio, presence: presence ?? friend.presence })}
            className={cn(ICON, 'text-textSecondary hover:text-textPrimary')}
          >
            <RiChat3Line aria-hidden size={GLYPH} />
          </button>
        </Tooltip>
      )}
    </ActionsRoom>
  );
}
