import { RiArrowDownSLine, RiArrowRightSLine, RiUserAddLine } from '@remixicon/react';
import { useAtom, useAtomValue } from 'jotai';
import { type ReactNode, useEffect } from 'react';
import { Link } from 'react-router-dom';

import { type Followed, groupWords, type Server } from '@/infra/api';
import { openOverAccount } from '@/infra/atoms/account-over';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { openDmWith } from '@/infra/atoms/dm-atoms';
import { followingAtom, followingFailedAtom, followNoteAtom, loadFollowing, retryFollowing, searchQueryAtom } from '@/infra/atoms/follow-atoms';
import { loadMyServers, loadServers, myServersAtom, SERVERS_FRESH_MS } from '@/infra/atoms/groups-atoms';
import { PRESENCE_WORD } from '@/infra/atoms/presence-atoms';
import { setSidebarFolded, sidebarFoldsAtom, type SidebarList, sidebarListsAtom } from '@/infra/atoms/settings-atoms';
import { dmUnreadAtom, groupUnreadAtom } from '@/infra/atoms/unread-atoms';
import { groupPath } from '@/infra/group-slugs';
import { unreadLabel } from '@/infra/unread';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { Results } from '@/shared-components/Friends';
import { FollowingSkeleton } from '@/shared-components/FriendsSkeleton';
import { GroupMark } from '@/shared-components/GroupMark';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { PHONE_ROW, PhoneCount, PhoneWords } from '@/shared-components/PhoneRows';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';

const RESULTS_GAP = 4;

const ROW = cn(PHONE_ROW, 'gap-3 px-[13px]');

function AccountSection({ id, word, note, folded, onFold, children }: { id: string; word: string; note: string; folded: boolean; onFold: () => void; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-head`} className="group/list">
      <h2 id={`${id}-head`}>
        <button
          id={`${id}-fold`}
          type="button"
          aria-expanded={!folded}
          aria-controls={id}
          onClick={onFold}
          className="group/fold flex h-[34px] w-full group-first/list:h-[26px] items-end gap-2 px-3.5 pb-1.5 font-code text-[11px] leading-[14px] text-textTertiary outline-none"
        >
          <span className="font-medium text-textSecondary group-focus-visible/fold:text-primaryBlue">{word}</span>
          {note}
          {folded && <RiArrowDownSLine aria-hidden size={14} className="-rotate-90" />}
        </button>
      </h2>
      <ul id={id} hidden={folded}>
        {children}
      </ul>
    </section>
  );
}

function RowFace({ person, dot = false }: { person: Followed; dot?: boolean }) {
  return (
    <span className="relative block shrink-0">
      <Face name={person.name} version={person.avatar} className="block h-8 w-8 border-secondaryStroke bg-backgroundSecondary text-sm" />
      {dot && <PresenceSquare status={person.presence} className="border-background" />}
    </span>
  );
}

function RowEnd({ unread, children }: { unread: number; children?: ReactNode }) {
  return <span className={cn('shrink-0 font-code text-[11px]', unread > 0 ? 'text-primaryBlue' : 'text-textTertiary')}>{unread > 0 ? `${compactCount(unread)} new` : children}</span>;
}

function FriendRow({ person }: { person: Followed }) {
  const unread = useAtomValue(dmUnreadAtom).get(person.name) ?? 0;
  const word = PRESENCE_WORD[person.presence];
  return (
    <li>
      <button
        id={`friend-${person.name}`}
        type="button"
        data-presence={person.presence}
        aria-label={`chat with ${person.name} · ${word}${unread > 0 ? ` · ${unreadLabel(unread)}` : ''}`}
        onClick={() => openOverAccount(() => openDmWith(person.name))}
        className={ROW}
      >
        <RowFace person={person} dot />
        <PhoneWords name={person.name} note={word} />
        <RowEnd unread={unread}>dm</RowEnd>
      </button>
    </li>
  );
}

function PersonLink({ person, onPick }: { person: Followed; onPick: () => void }) {
  return (
    <li>
      <Link id={`friend-${person.name}`} to={`/profile/${encodeURIComponent(person.name)}`} onClick={onPick} draggable={false} data-presence={person.presence} className={ROW}>
        <RowFace person={person} />
        <PhoneWords name={person.name} note={PRESENCE_WORD[person.presence]} />
        <RiArrowRightSLine aria-hidden size={16} className="shrink-0 text-textTertiary" />
      </Link>
    </li>
  );
}

function JoinedRow({ server, onPick }: { server: Server; onPick: () => void }) {
  const unread = useAtomValue(groupUnreadAtom).get(server.name) ?? 0;
  const { title, tag } = groupWords(server);
  const name = tag ? `${title} #${tag}` : title;
  const count = `${server.members} ${server.members === 1 ? 'member' : 'members'}`;
  return (
    <li>
      <Link
        id={`sidebar-group-${server.name}`}
        to={groupPath(server.name)}
        onClick={onPick}
        draggable={false}
        aria-label={`${name} · ${count}${unread > 0 ? ` · ${unreadLabel(unread)}` : ''}`}
        className={ROW}
      >
        <GroupMark name={server.name} color={server.color} icon={server.icon} className="h-8 w-8 shrink-0 rounded-control border border-secondaryStroke text-base" />
        <PhoneWords name={name} note={count} />
        <RowEnd unread={unread} />
      </Link>
    </li>
  );
}

export function GroupLink({ id, server, onPick }: { id: string; server: Server; onPick?: () => void }) {
  const unread = useAtomValue(groupUnreadAtom).get(server.name) ?? 0;
  const { title } = groupWords(server);
  const count = `${server.members} ${server.members === 1 ? 'member' : 'members'}`;
  return (
    <li>
      <Link
        id={id}
        to={groupPath(server.name)}
        onClick={onPick}
        draggable={false}
        aria-label={`${title} · ${count}${unread > 0 ? ` · ${unreadLabel(unread)}` : ''}`}
        className={PHONE_ROW}
      >
        <GroupMark name={server.name} color={server.color} icon={server.icon} className="h-8 w-8 shrink-0 rounded-control border border-primaryStroke text-base" />
        <PhoneWords name={title} note={count} />
        <PhoneCount count={unread} />
      </Link>
    </li>
  );
}

export function PhoneFriends({ open, onPick }: { open: boolean; onPick: () => void }) {
  const me = useAtomValue(meAtom);
  const all = useAtomValue(followingAtom);
  const failed = useAtomValue(followingFailedAtom);
  const servers = useAtomValue(myServersAtom);
  const choices = useAtomValue(sidebarListsAtom);
  const folds = useAtomValue(sidebarFoldsAtom);
  const query = useAtomValue(searchQueryAtom);
  const [note, setNote] = useAtom(followNoteAtom);
  const groupsOn = choices.some((c) => c.list === 'groups' && c.on);
  const searching = query.trim() !== '';

  useEffect(() => {
    if (!open) return;
    void loadFollowing();
    if (groupsOn) void loadMyServers();
  }, [open, groupsOn]);

  useEffect(() => {
    if (searching) void loadServers(SERVERS_FRESH_MS);
  }, [searching]);

  const friends = all?.filter((f) => f.mutual) ?? [];
  const rest = all?.filter((f) => !f.mutual) ?? [];
  const groups = me ? (servers ?? []) : [];
  const loading = all === undefined || (!!me && groupsOn && servers === undefined);
  const on = new Set(choices.filter((c) => c.on).map((c) => c.list));
  const fold = (kind: SidebarList) => ({ folded: folds[kind], onFold: () => setSidebarFolded(kind, !folds[kind]) });

  const sections: Record<SidebarList, ReactNode> = {
    friends: friends.length > 0 && (
      <AccountSection key="friends" id="mutual-list" word="friends" note={`${friends.filter((f) => f.presence !== 'offline').length} online`} {...fold('friends')}>
        {[...friends.filter((f) => f.presence !== 'offline'), ...friends.filter((f) => f.presence === 'offline')].map((f) => (
          <FriendRow key={f.name} person={f} />
        ))}
      </AccountSection>
    ),
    following: rest.length > 0 && (
      <AccountSection key="following" id="friends-list" word="following" note={compactCount(rest.length)} {...fold('following')}>
        {rest.map((f) => (
          <PersonLink key={f.name} person={f} onPick={onPick} />
        ))}
      </AccountSection>
    ),
    groups: groups.length > 0 && (
      <AccountSection key="groups" id="groups-list" word="joined groups" note={compactCount(groups.length)} {...fold('groups')}>
        {groups.map((s) => (
          <JoinedRow key={s.name} server={s} onPick={onPick} />
        ))}
      </AccountSection>
    )
  };
  const shown = choices.filter((c) => c.on && c.list !== 'friends').map((c) => sections[c.list]);
  const hidden = (!on.has('friends') && friends.length > 0) || (!on.has('following') && rest.length > 0) || (!on.has('groups') && groups.length > 0);
  const empty = !(on.has('friends') && friends.length > 0) && shown.every((s) => !s);

  let body: ReactNode;
  if (searching) body = <Results side="left" open={open} onPick={onPick} gap={RESULTS_GAP} className="overflow-visible" />;
  else if (all === undefined && failed)
    body = (
      <div id="friends-failed" className="flex flex-col items-center justify-center gap-3 px-3 py-12 text-center">
        <p className="text-sm text-textSecondary">could not load</p>
        <Button id="friends-retry" size="sm" onClick={() => void retryFollowing()}>
          try again
        </Button>
      </div>
    );
  else if (loading) body = <FollowingSkeleton side="left" open />;
  else
    body = (
      <div className="pb-3">
        {on.has('friends') && sections.friends}
        {shown}
        {empty && (
          <div id="friends-empty" className="flex flex-col items-center justify-center gap-2 px-3 py-12 text-center text-textTertiary">
            <RiUserAddLine aria-hidden size={40} />
            <p className="text-sm">{hidden ? 'your lists are hidden' : 'no one added yet'}</p>
          </div>
        )}
      </div>
    );

  return (
    <div id="friends" role="region" aria-label="friends, dms and groups" className="flex flex-col">
      {body}
      <TextNotice id="friends-note" text={note} onClose={() => setNote('')} />
    </div>
  );
}
