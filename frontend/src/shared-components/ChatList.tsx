import { RiUserAddLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type MouseEvent, useState } from 'react';
import { Link } from 'react-router-dom';

import { type AskRequest, incomingAsks, leftWords, outgoingAsks } from '@/contracts/ask';
import { messageOf } from '@/infra/api';
import { chatsFirstAtom, hideDms } from '@/infra/atoms/dm-atoms';
import { followingAtom, followingFailedAtom, retryFollowing, sentRequestsAtom, unfollow } from '@/infra/atoms/follow-atoms';
import { rowPressedTwice } from '@/infra/double-press';
import { acceptRequest, cancelRequest, declineRequest } from '@/infra/friend-asks';
import { FRIEND_WORDS } from '@/infra/friend-words';
import { useAsks } from '@/infra/use-asks';
import { Button } from '@/shared-components/Button';
import { postWords } from '@/shared-components/FriendManager';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { ChatRow, PhoneFace, PhoneSection, PhoneWords, useChats } from '@/shared-components/PhoneRows';
import { profilePath } from '@/shared-components/ProfileLink';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { ago } from '@/utils/since';

const ASK_ROW = 'flex h-14 items-center gap-2 px-3';
const ASK_BUTTON = 'h-11 w-[72px] shrink-0 px-0 text-[13px]';

function askWords(ask: AskRequest, now: number): string {
  const left = leftWords(ask.expiresAt, now);
  return left ? `${postWords(ask)} · ${left}` : postWords(ask);
}

function AskLink({ name, avatar, note }: { name: string; avatar: number | null; note: string }) {
  return (
    <Link
      to={profilePath(name)}
      onClick={hideDms}
      draggable={false}
      className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-card border border-transparent outline-none focus-visible:border-primaryBlue"
    >
      <PhoneFace name={name} avatar={avatar} />
      <PhoneWords name={name} note={note} />
    </Link>
  );
}

export function ChatList() {
  const asks = useAsks().data;
  const following = useAtomValue(followingAtom);
  const failed = useAtomValue(followingFailedAtom);
  const chatsFirst = useAtomValue(chatsFirstAtom);
  const chats = useChats();
  const incoming = incomingAsks(asks);
  const outgoing = outgoingAsks(asks);
  const sent = useAtomValue(sentRequestsAtom);
  const friends = chats.length === 0 ? (following ?? []).filter((f) => f.mutual) : [];
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [now] = useState(Date.now);

  const act = (e: MouseEvent, id: string, run: (id: string) => Promise<unknown>) => {
    if (rowPressedTwice(e.nativeEvent)) return;
    setBusy(id);
    run(id)
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setBusy(null));
  };

  const requests = (
    <>
      <PhoneSection id="friend-list-incoming" word="friend requests" note={`${incoming.length} new`} first={!chatsFirst}>
        {incoming.map((ask) => (
          <li key={ask.id} id={`friend-in-${ask.id}`} className={ASK_ROW}>
            {ask.from ? (
              <AskLink name={ask.from.name} avatar={ask.from.avatar} note={askWords(ask, now)} />
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-avatar bg-backgroundTertiary text-textSecondary">
                  <RiUserAddLine size={16} />
                </span>
                <PhoneWords name="someone" note={askWords(ask, now)} />
              </span>
            )}
            <Button
              id={`friend-in-${ask.id}-yes`}
              size="sm"
              variant="primary"
              disabled={busy === ask.id}
              onClick={(e) => act(e, ask.id, acceptRequest)}
              className={ASK_BUTTON}
            >
              accept
            </Button>
            <Button id={`friend-in-${ask.id}-no`} size="sm" disabled={busy === ask.id} onClick={(e) => act(e, ask.id, declineRequest)} className={ASK_BUTTON}>
              decline
            </Button>
          </li>
        ))}
      </PhoneSection>
      {sent.length + outgoing.length > 0 && (
        <PhoneSection id="friend-list-outgoing" word="requests sent">
          {sent.map((f) => (
            <li key={`to ${f.name}`} id={`friend-sent-${f.name}`} className={ASK_ROW}>
              <AskLink name={f.name} avatar={f.avatar} note={ago(f.followed_at, now)} />
              <Button
                id={`friend-sent-${f.name}-cancel`}
                size="sm"
                aria-label={FRIEND_WORDS.sent.about(f.name)}
                disabled={busy === f.name}
                onClick={(e) => act(e, f.name, unfollow)}
                className={ASK_BUTTON}
              >
                cancel
              </Button>
            </li>
          ))}
          {outgoing.map((ask) => (
            <li key={ask.id} id={`friend-out-${ask.id}`} className={ASK_ROW}>
              <PhoneWords name="anon" note={askWords(ask, now)} />
              <Button id={`friend-out-${ask.id}-cancel`} size="sm" disabled={busy === ask.id} onClick={(e) => act(e, ask.id, cancelRequest)} className={ASK_BUTTON}>
                cancel
              </Button>
            </li>
          ))}
        </PhoneSection>
      )}
    </>
  );
  const recent =
    chats.length > 0 ? (
      <PhoneSection id="friend-chat-recent" word="recent chats" first={chatsFirst}>
        {chats.map((c) => (
          <ChatRow key={c.name} id={`friend-chat-pick-${c.name}`} chat={c} />
        ))}
      </PhoneSection>
    ) : following === undefined && failed ? (
      <div id="friend-chat-pick-failed" className="flex flex-col items-center gap-3 p-6">
        <p className="text-sm text-textSecondary">could not load</p>
        <Button id="friend-chat-pick-retry" size="sm" onClick={() => void retryFollowing()}>
          try again
        </Button>
      </div>
    ) : following === undefined ? (
      <Skeleton id="friend-chat-pick-loading" className="flex flex-col">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="flex h-12 items-center gap-2.5 px-3">
            <Bone className="h-8 w-8 rounded-avatar" />
            <Bone className="h-3.5 w-24" />
          </div>
        ))}
      </Skeleton>
    ) : friends.length > 0 ? (
      <PhoneSection id="friend-chat-friends" word="friends" first={chatsFirst}>
        {friends.map((f) => (
          <ChatRow
            key={f.name}
            id={`friend-chat-pick-${f.name}`}
            chat={{ id: '', name: f.name, avatar: f.avatar, verified: f.verified, bio: f.bio, presence: f.presence, unread: 0 }}
          />
        ))}
      </PhoneSection>
    ) : (
      <p id="friend-chat-pick-empty" className="border-t border-primaryStroke px-5 py-10 text-center font-code text-xs text-textTertiary">
        no chats yet
      </p>
    );

  return (
    <div id="friend-chat-pick" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {!chatsFirst && requests}
      {recent}
      {chatsFirst && requests}
      <TextNotice id="friend-chat-pick-error" text={error} onClose={() => setError('')} />
    </div>
  );
}
