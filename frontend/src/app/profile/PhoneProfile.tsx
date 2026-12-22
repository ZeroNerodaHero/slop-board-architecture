import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useId, useState } from 'react';

import { openChats, openDm } from '@/infra/atoms/dm-atoms';
import { follow, followingAtom, unfollow } from '@/infra/atoms/follow-atoms';
import { loadMyServers, myServersAtom } from '@/infra/atoms/groups-atoms';
import { myAvatarVersionAtom } from '@/infra/atoms/profile-atoms';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import type { Socials as SocialsDoc } from '@/infra/socials';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { Face } from '@/shared-components/Face';
import { GroupLink } from '@/shared-components/PhoneFriends';
import type { ProfilePeek } from '@/shared-components/ProfilePopup';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Socials } from '@/shared-components/Socials';
import { cn } from '@/utils/cn';
import { monthOf } from '@/utils/since';
import { roveTabs } from '@/utils/tabs';

type Tab = 'about' | 'socials' | 'groups';

const CARD = 'm-2.5 flex flex-col gap-2.5 rounded-card border border-primaryStroke bg-backgroundSecondary p-3';
const ACTION = 'h-11 min-w-0 flex-1 px-2 text-[13px]';

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const shortMonth = (iso: string) => monthOf(iso).replace(/^(\w{3})\w*/, '$1');

export function ProfileEmpty({ words = 'nothing here yet' }: { words?: string }) {
  return <p className="px-5 py-10 text-center font-code text-xs text-textTertiary">{words}</p>;
}

export function PhoneProfileLoading() {
  return (
    <Skeleton id="profile-loading" label="loading profile" className="-mx-4">
      <div className={CARD}>
        <div className="flex items-center gap-3">
          <Bone className="h-[72px] w-[72px] shrink-0 rounded-avatar" />
          <div className="flex flex-1 flex-col gap-2">
            <Bone className="h-5 w-32" />
            <Bone className="h-3 w-40" />
          </div>
        </div>
        <Bone className="h-4 w-3/4" />
        <div className="flex gap-2">
          <Bone className="h-11 flex-1" />
          <Bone className="h-11 flex-1" />
        </div>
      </div>
    </Skeleton>
  );
}

function FriendButton({ name }: { name: string }) {
  const row = useAtomValue(followingAtom)?.find((f) => f.name === name);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const run = (act: (name: string) => Promise<boolean>) => {
    setBusy(true);
    void act(name).finally(() => {
      setBusy(false);
      setAsking(false);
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
        onClick={() => (row ? setAsking(true) : run(follow))}
        className={ACTION}
      >
        {row ? (row.mutual ? 'friends ✓' : 'following') : 'add friend'}
      </Button>
      {asking && row && (
        <ConfirmDialog
          id="profile-unfriend"
          title={row.mutual ? 'remove friend?' : 'stop following?'}
          message={name}
          closable
          stayOpen
          busy={busy}
          yes={row.mutual ? 'remove' : 'unfollow'}
          no="keep"
          onYes={() => run(unfollow)}
          onNo={() => setAsking(false)}
        />
      )}
    </>
  );
}

function MyGroups() {
  const servers = useAtomValue(myServersAtom);
  useEffect(() => {
    void loadMyServers();
  }, []);
  if (servers === undefined) return <ProfileEmpty words="loading" />;
  if (servers.length === 0) return <ProfileEmpty />;
  return (
    <ul id="profile-groups">
      {servers.map((s) => (
        <GroupLink key={s.name} id={`profile-group-${s.name}`} server={s} />
      ))}
    </ul>
  );
}

interface PhoneProfileProps {
  name: string;
  mine: boolean;
  editing: boolean;
  peek: ProfilePeek;
  avatar: number | null;
  joined?: string | null;
  followers?: number;
  socials: SocialsDoc;
  children: ReactNode;
}

export function PhoneProfile({ name, mine, editing, peek, avatar, joined, followers, socials, children }: PhoneProfileProps) {
  const [tab, setTab] = useState<Tab>('about');
  const base = useId();
  const following = useAtomValue(followingAtom);
  const myAvatar = useAtomValue(myAvatarVersionAtom);
  const { card, presence } = peek;
  const friends = (following ?? []).filter((f) => f.mutual);
  const friend = friends.find((f) => f.name === name);
  const since = card?.joined_at ?? joined;
  const fans = card?.followers ?? followers;
  const facts = [since && `joined ${shortMonth(since)}`, mine ? following && counted(friends.length, 'friend') : typeof fans === 'number' && counted(fans, 'follower')].filter(Boolean);
  const tabs: Tab[] = mine ? ['about', 'socials', 'groups'] : ['about', 'socials'];

  return (
    <div className={cn(!editing && '-mx-4')}>
      {!editing && (
        <>
          <div id="profile-card" className={CARD}>
            <div className="flex items-center gap-3">
              <Face name={name} version={mine ? (myAvatar ?? avatar) : avatar} className="h-[72px] w-[72px] rounded-avatar text-3xl" />
              <div className="min-w-0">
                <h1 id="profile-title" className="truncate text-xl font-semibold leading-tight">
                  {name}
                </h1>
                <p id="profile-facts" className="mt-1 font-code text-[11px] text-textTertiary">
                  {facts.join(' · ')}
                </p>
              </div>
            </div>
            {card?.bio && (
              <p id="profile-bio" className="text-[13.5px] leading-normal text-textSecondary [overflow-wrap:anywhere]">
                {card.bio}
              </p>
            )}
            <div className="flex gap-2">
              {mine ? (
                <>
                  <Button id="profile-edit" size="sm" onClick={() => openUserModal('profile')} className={ACTION}>
                    edit profile
                  </Button>
                  <Button id="profile-friends" size="sm" onClick={openChats} className={ACTION}>
                    friends
                  </Button>
                </>
              ) : (
                <>
                  <FriendButton name={name} />
                  <Button
                    id="profile-message"
                    size="sm"
                    disabled={!friend}
                    onClick={() => friend && openDm({ id: '', name, avatar: friend.avatar, verified: friend.verified, bio: friend.bio, presence: presence ?? friend.presence })}
                    className={ACTION}
                  >
                    message
                  </Button>
                </>
              )}
            </div>
          </div>
          <div role="tablist" aria-label="profile" onKeyDown={roveTabs} className="grid auto-cols-fr grid-flow-col border-b border-primaryStroke">
            {tabs.map((t) => (
              <button
                key={t}
                id={`${base}-${t}`}
                type="button"
                role="tab"
                aria-selected={t === tab}
                aria-controls={`${base}-panel`}
                tabIndex={t === tab ? 0 : -1}
                onClick={() => setTab(t)}
                className={cn(
                  'h-11 border-b-2 text-sm font-semibold outline-none focus-visible:text-primaryBlue',
                  t === tab ? 'border-primaryBlue text-textPrimary' : 'border-transparent text-textTertiary'
                )}
              >
                {t}
              </button>
            ))}
          </div>
        </>
      )}
      <div id={`${base}-panel`} role={editing ? undefined : 'tabpanel'} aria-labelledby={editing ? undefined : `${base}-${tab}`}>
        <div hidden={!editing && tab !== 'about'} className={cn(!editing && 'px-4 pt-4')}>
          {children}
        </div>
        {!editing && tab === 'socials' && (socials.links.length > 0 ? <div className="p-4"><Socials id="profile-socials" name={name} doc={socials} /></div> : <ProfileEmpty />)}
        {!editing && tab === 'groups' && <MyGroups />}
      </div>
    </div>
  );
}
