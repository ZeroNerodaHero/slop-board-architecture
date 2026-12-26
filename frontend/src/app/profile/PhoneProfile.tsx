import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { openDm } from '@/infra/atoms/dm-atoms';
import { follow, followingAtom, followingFailedAtom, loadFollowing, unfollow } from '@/infra/atoms/follow-atoms';
import { FRIEND_WORDS, friendState } from '@/infra/friend-words';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import type { ProfilePeek } from '@/shared-components/ProfilePopup';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { cn } from '@/utils/cn';

export const ACTIONS = 'flex gap-2 px-3 pt-3';
export const ACTION = 'h-11 min-w-0 flex-1 px-2 text-[13px]';

const room = (tab: boolean) => (tab ? 'px-3 pb-3 pt-0.5' : 'p-3');

export function ProfileEmpty() {
  return <p className="px-5 py-10 text-center font-code text-xs text-textTertiary">nothing here yet</p>;
}

function ActionBones() {
  return (
    <>
      <Bone className="h-11 flex-1" />
      <Bone className="h-11 flex-1" />
    </>
  );
}

export function PhoneProfileLoading({ mine, tab = false }: { mine: boolean | undefined; tab?: boolean }) {
  return (
    <Skeleton id="profile-loading" label="loading profile" className="-mx-4">
      {mine === false && (
        <div className={ACTIONS}>
          <ActionBones />
        </div>
      )}
      {mine !== undefined && (
        <div className={cn('flex flex-col gap-3', room(tab))}>
          <Bone className="h-24 rounded-card" />
          <Bone className="h-32 rounded-card" />
          <Bone className="h-32 rounded-card" />
        </div>
      )}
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
  tab?: boolean;
  name: string;
  mine: boolean;
  editing: boolean;
  peek: ProfilePeek;
  children: ReactNode;
}

export function PhoneProfile({ phone = true, tab = false, name, mine, editing, peek, children }: PhoneProfileProps) {
  const following = useAtomValue(followingAtom);
  const unknown = useAtomValue(meAtom) !== null && following === undefined;
  const { card, presence } = peek;
  const friend = following?.find((f) => f.mutual && f.name === name);

  useEffect(() => {
    if (phone && !mine && store.get(followingFailedAtom)) void loadFollowing();
  }, [phone, mine]);

  return (
    <div className={phone ? cn(!editing && '-mx-4') : 'contents'}>
      {phone && !mine && (
        <div id="profile-actions" aria-busy={unknown ? true : undefined} className={ACTIONS}>
          {unknown ? (
            <ActionBones />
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
      )}
      <div className={!phone ? 'contents' : editing ? 'pt-[calc(0.6875rem+4px)]' : room(tab)}>{children}</div>
    </div>
  );
}
