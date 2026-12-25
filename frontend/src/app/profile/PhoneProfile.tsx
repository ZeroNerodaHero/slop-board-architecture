import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { openChats, openDm } from '@/infra/atoms/dm-atoms';
import { follow, followingAtom, followingFailedAtom, loadFollowing, unfollow } from '@/infra/atoms/follow-atoms';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { FRIEND_WORDS, friendState } from '@/infra/friend-words';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import type { ProfilePeek } from '@/shared-components/ProfilePopup';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { cn } from '@/utils/cn';
import { monthOf } from '@/utils/since';

export const CARD = 'flex flex-col gap-3 border-b border-primaryStroke px-4 py-3.5';
export const ACTION = 'h-11 min-w-0 flex-1 px-2 text-[13px]';

export const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const shortMonth = (iso: string) => monthOf(iso).replace(/^(\w{3})\w*/, '$1');

export function Facts({ id, since, count }: { id?: string; since?: string | null; count?: string | null }) {
  return (
    <p id={id} className="h-4 truncate font-code text-xs text-textTertiary">
      {[since && `joined ${shortMonth(since)}`, count].filter(Boolean).join(' · ')}
    </p>
  );
}

export function ProfileEmpty() {
  return <p className="px-5 py-10 text-center font-code text-xs text-textTertiary">nothing here yet</p>;
}

export function PhoneProfileLoading() {
  return (
    <Skeleton id="profile-loading" label="loading profile" className="-mx-4">
      <div className={CARD}>
        <Bone className="h-4 w-40" />
        <div className="flex gap-2">
          <Bone className="h-11 flex-1" />
          <Bone className="h-11 flex-1" />
        </div>
      </div>
      <div className="flex flex-col gap-3 p-3">
        <Bone className="h-24 rounded-card" />
        <Bone className="h-32 rounded-card" />
        <Bone className="h-32 rounded-card" />
      </div>
    </Skeleton>
  );
}

function FriendButton({ name, addedYou }: { name: string; addedYou?: boolean }) {
  const guest = useAtomValue(meAtom) === null;
  const row = useAtomValue(followingAtom)?.find((f) => f.name === name);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const state = friendState({ guest, added: !!row, addedYou: row ? addedYou || (row.mutual ?? addedYou) : addedYou });
  const run = (act: (name: string) => Promise<boolean>) => {
    setBusy(true);
    void act(name).finally(() => {
      setBusy(false);
      setAsking((now) => (now === name ? null : now));
    });
  };
  return (
    <>
      <Button
        id="profile-friend"
        size="sm"
        variant={row ? 'secondary' : 'primary'}
        aria-pressed={!!row}
        disabled={busy}
        onClick={() => (row ? setAsking(name) : run(follow))}
        className={ACTION}
      >
        {state === 'follow' ? 'add friend' : state === 'friends' ? 'friends ✓' : FRIEND_WORDS[state].word}
      </Button>
      {asking === name && row && (
        <ConfirmDialog
          id="profile-unfriend"
          title={guest ? 'stop following?' : `${FRIEND_WORDS[state].act}?`}
          message={name}
          closable
          stayOpen
          busy={busy}
          yes={FRIEND_WORDS[state].act}
          no="keep"
          onYes={() => run(unfollow)}
          onNo={() => setAsking(null)}
        />
      )}
    </>
  );
}

interface PhoneProfileProps {
  phone?: boolean;
  name: string;
  mine: boolean;
  editing: boolean;
  peek: ProfilePeek;
  joined?: string | null;
  followers?: number;
  children: ReactNode;
}

export function PhoneProfile({ phone = true, name, mine, editing, peek, joined, followers, children }: PhoneProfileProps) {
  const following = useAtomValue(followingAtom);
  const unknown = useAtomValue(meAtom) !== null && following === undefined;
  const { card, presence } = peek;
  const friends = (following ?? []).filter((f) => f.mutual);
  const friend = friends.find((f) => f.name === name);
  const since = card?.joined_at ?? joined;
  const fans = card?.followers ?? followers;
  const count = mine ? following && counted(friends.length, 'friend') : typeof fans === 'number' ? counted(fans, 'follower') : null;

  useEffect(() => {
    if (phone && store.get(followingFailedAtom)) void loadFollowing();
  }, [phone]);

  return (
    <div className={phone ? cn(!editing && '-mx-4') : 'contents'}>
      {phone && !editing && (
        <div id="profile-card" className={CARD}>
          <Facts id="profile-facts" since={since} count={count} />
          <div aria-busy={!mine && unknown ? true : undefined} className="flex gap-2">
            {mine ? (
              <>
                <Button id="profile-edit" size="sm" onClick={() => openUserModal('profile')} className={ACTION}>
                  edit profile
                </Button>
                <Button id="profile-friends" size="sm" onClick={openChats} className={ACTION}>
                  friends
                </Button>
              </>
            ) : unknown ? (
              <>
                <Bone className="h-11 flex-1" />
                <Bone className="h-11 flex-1" />
              </>
            ) : (
              <>
                <FriendButton name={name} addedYou={card?.follows_you} />
                <Button
                  id="profile-message"
                  size="sm"
                  disabled={!friend}
                  onClick={() =>
                    friend && openDm({ id: '', name, avatar: friend.avatar, verified: friend.verified, bio: friend.bio, presence: presence ?? friend.presence })
                  }
                  className={ACTION}
                >
                  message
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      <div className={!phone ? 'contents' : editing ? 'pt-[calc(0.6875rem+4px)]' : 'p-3'}>{children}</div>
    </div>
  );
}
