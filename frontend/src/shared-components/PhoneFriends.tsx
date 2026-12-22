import { RiUserAddLine } from '@remixicon/react';
import { useAtom, useAtomValue } from 'jotai';
import { type ReactNode, useEffect } from 'react';
import { Link } from 'react-router-dom';

import { incomingAsks } from '@/contracts/ask';
import { type Followed, groupWords, type Server } from '@/infra/api';
import { asksChanged } from '@/infra/atoms/ask-atoms';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { openChats } from '@/infra/atoms/dm-atoms';
import { followingAtom, followingFailedAtom, followNoteAtom, loadFollowing, searchQueryAtom, setSearchQuery } from '@/infra/atoms/follow-atoms';
import { loadMyServers, loadServers, myServersAtom, SERVERS_FRESH_MS } from '@/infra/atoms/groups-atoms';
import { PRESENCE_WORD } from '@/infra/atoms/presence-atoms';
import { setSidebarFolded, sidebarFoldsAtom, type SidebarList, sidebarListsAtom } from '@/infra/atoms/settings-atoms';
import { groupUnreadAtom } from '@/infra/atoms/unread-atoms';
import { groupPath } from '@/infra/group-slugs';
import { unreadLabel } from '@/infra/unread';
import { useAsks } from '@/infra/use-asks';
import { Button } from '@/shared-components/Button';
import { Results } from '@/shared-components/Friends';
import { FollowingSkeleton } from '@/shared-components/FriendsSkeleton';
import { GroupMark } from '@/shared-components/GroupMark';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { ChatRow, PHONE_ROW, PhoneCount, PhoneFace, PhoneSection, PhoneWords, useChats } from '@/shared-components/PhoneRows';

const RESULTS_GAP = 4;

function PersonLink({ person, onPick }: { person: Followed; onPick: () => void }) {
  return (
    <li>
      <Link id={`friend-${person.name}`} to={`/profile/${encodeURIComponent(person.name)}`} onClick={onPick} draggable={false} data-presence={person.presence} className={PHONE_ROW}>
        <PhoneFace name={person.name} avatar={person.avatar} presence={person.presence} />
        <PhoneWords name={person.name} note={PRESENCE_WORD[person.presence]} />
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

function RequestsRow({ onPick }: { onPick: () => void }) {
  const waiting = incomingAsks(useAsks().data).length;
  return (
    <button
      id="friends-manage"
      type="button"
      aria-label={waiting > 0 ? `friend requests, ${waiting} new` : 'friend requests'}
      onClick={() => {
        asksChanged();
        onPick();
        openChats();
      }}
      className={PHONE_ROW}
    >
      <PhoneWords name="friend requests" />
      <PhoneCount count={waiting} id="friends-manage-count" />
    </button>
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
  const chats = useChats();
  const groupsOn = choices.some((c) => c.list === 'groups' && c.on);
  const searching = query.trim() !== '';

  useEffect(() => {
    if (open) {
      void loadFollowing();
      if (groupsOn) void loadMyServers();
    } else setSearchQuery('');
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
      <PhoneSection key="friends" id="mutual-list" word="friends" note={`${friends.filter((f) => f.presence !== 'offline').length} online`} {...fold('friends')}>
        {friends.map((f) => (
          <PersonLink key={f.name} person={f} onPick={onPick} />
        ))}
      </PhoneSection>
    ),
    following: rest.length > 0 && (
      <PhoneSection key="following" id="friends-list" word="following" {...fold('following')}>
        {rest.map((f) => (
          <PersonLink key={f.name} person={f} onPick={onPick} />
        ))}
      </PhoneSection>
    ),
    groups: groups.length > 0 && (
      <PhoneSection key="groups" id="groups-list" word="joined groups" {...fold('groups')}>
        {groups.map((s) => (
          <GroupLink key={s.name} id={`sidebar-group-${s.name}`} server={s} onPick={onPick} />
        ))}
      </PhoneSection>
    )
  };
  const dms = chats.length > 0 && (
    <PhoneSection key="dms" id="dms-list" word="dms">
      {chats.map((c) => (
        <ChatRow key={c.name} id={`sidebar-dm-${c.name}`} chat={c} />
      ))}
    </PhoneSection>
  );
  const shown = choices.filter((c) => c.on && c.list !== 'friends').map((c) => sections[c.list]);
  const hidden = (!on.has('friends') && friends.length > 0) || (!on.has('following') && rest.length > 0) || (!on.has('groups') && groups.length > 0);
  const empty = !(on.has('friends') && friends.length > 0) && !dms && shown.every((s) => !s);

  let body: ReactNode;
  if (searching) body = <Results side="left" open={open} onPick={onPick} gap={RESULTS_GAP} />;
  else if (all === undefined && failed)
    body = (
      <div id="friends-failed" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-3 text-center">
        <p className="text-sm text-textSecondary">could not load</p>
        <Button id="friends-retry" size="sm" onClick={() => void loadFollowing()}>
          try again
        </Button>
      </div>
    );
  else if (loading) body = <FollowingSkeleton side="left" open />;
  else
    body = (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <RequestsRow onPick={onPick} />
        {on.has('friends') && sections.friends}
        {dms}
        {shown}
        {empty && (
          <div id="friends-empty" className="flex flex-1 flex-col items-center justify-center gap-2 px-3 text-center text-textTertiary">
            <RiUserAddLine aria-hidden size={40} />
            <p className="text-sm">{hidden ? 'your lists are hidden' : 'no one added yet'}</p>
          </div>
        )}
      </div>
    );

  return (
    <div id="friends" role="region" aria-label="friends, dms and groups" className="flex min-h-0 flex-1 flex-col pt-1">
      {body}
      <TextNotice id="friends-note" text={note} onClose={() => setNote('')} />
    </div>
  );
}
