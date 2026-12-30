import { RiChat3Line, RiCloseLine, RiSendPlaneLine, RiUserAddLine, RiUserHeartLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { type AskFrom, type AskRequest, incomingAsks, leftWords, outgoingAsks } from '@/contracts/ask';
import { ApiError, type Followed, messageOf } from '@/infra/api';
import { closeFriendManager, friendManagerAtom, type FriendTab, openFriendManager } from '@/infra/atoms/ask-atoms';
import { meAtom, onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { openChats, openDm } from '@/infra/atoms/dm-atoms';
import { followingAtom, followingFailedAtom, sentRequestsAtom, unfollow } from '@/infra/atoms/follow-atoms';
import { rowPressedTwice } from '@/infra/double-press';
import { acceptRequest, cancelRequest, declineRequest } from '@/infra/friend-asks';
import { FRIEND_WORDS } from '@/infra/friend-words';
import { useIsMobile } from '@/infra/mobile';
import { useAsks } from '@/infra/use-asks';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { Face } from '@/shared-components/Face';
import { Who } from '@/shared-components/PersonRow';
import { Segmented } from '@/shared-components/Segmented';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';
import { ago } from '@/utils/since';

const ROW = 'flex min-h-12 items-center gap-3 rounded-control px-2 py-1.5';
const ICON = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-avatar bg-backgroundTertiary text-textSecondary';
const TOOL =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary hover:border-primaryStroke hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none';

export function postWords(ask: Pick<AskRequest, 'board' | 'postId'>): string {
  return `>>${ask.postId} in /${ask.board}/`;
}

function withLeft(words: string, ask: AskRequest, now: number): string {
  const left = leftWords(ask.expiresAt, now);
  return left ? `${words} · ${left}` : words;
}

export function FriendManager() {
  const tab = useAtomValue(friendManagerAtom);
  const mobile = useIsMobile();
  useEffect(() => {
    if (!tab || !mobile) return;
    closeFriendManager();
    openChats();
  }, [tab, mobile]);
  if (!tab || mobile) return null;
  return <ManagerBox tab={tab} />;
}

function ManagerBox({ tab }: { tab: FriendTab }) {
  const me = useAtomValue(meAtom);
  const asks = useAsks();
  const following = useAtomValue(followingAtom);
  const failed = useAtomValue(followingFailedAtom);
  const friends = me ? (following ?? []).filter((f) => f.mutual) : [];
  const sent = useAtomValue(sentRequestsAtom);
  const none = (words: string) => (me && !following ? (failed ? 'could not load' : 'loading') : words);
  const incoming = incomingAsks(asks.data);
  const outgoing = outgoingAsks(asks.data);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [now] = useState(Date.now);

  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        setBusy(null);
        setError('');
      }),
    []
  );

  const act = (e: MouseEvent, key: string, run: () => Promise<unknown>) => {
    if (rowPressedTwice(e.nativeEvent)) return;
    const same = sameAccount();
    setBusy(key);
    setError('');
    run()
      .catch((err: unknown) => {
        if (same()) setError(err instanceof ApiError ? messageOf(err) : 'could not reach the server');
      })
      .finally(() => {
        if (same()) setBusy(null);
      });
  };

  const tabs = [
    { value: 'friends' as const, label: `friends ${friends.length}`, id: 'friend-tab-friends' },
    { value: 'incoming' as const, label: `incoming ${incoming.length}`, id: 'friend-tab-incoming' },
    { value: 'outgoing' as const, label: `requests sent ${sent.length + outgoing.length}`, id: 'friend-tab-outgoing' }
  ];

  let list: ReactNode;
  if (tab === 'friends') {
    list =
      friends.length === 0 ? (
        <Empty icon={<RiUserHeartLine aria-hidden size={40} />} words={none('no friends yet')} />
      ) : (
        friends.map((f) => <FriendRow key={f.name} person={f} busy={busy === f.name} onRemove={(e) => act(e, f.name, () => unfollow(f.name))} />)
      );
  } else if (tab === 'incoming') {
    list =
      incoming.length === 0 ? (
        <Empty icon={<RiUserAddLine aria-hidden size={40} />} words="no requests" />
      ) : (
        incoming.map((ask) => (
          <li key={ask.id} id={`friend-in-${ask.id}`} className={cn(ROW, 'flex-wrap')}>
            <Asker from={ask.from} />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <AskerName from={ask.from} onPick={closeFriendManager} />
              <span className="truncate text-xs text-textSecondary">{withLeft(`on your post ${postWords(ask)}`, ask, now)}</span>
            </span>
            <span className="flex shrink-0 gap-2 max-md:basis-full max-md:justify-end">
              <Button id={`friend-in-${ask.id}-no`} size="sm" variant="secondary" disabled={busy === ask.id} onClick={(e) => act(e, ask.id, () => declineRequest(ask.id))}>
                decline
              </Button>
              <Button id={`friend-in-${ask.id}-yes`} size="sm" variant="primary" disabled={busy === ask.id} onClick={(e) => act(e, ask.id, () => acceptRequest(ask.id))}>
                accept
              </Button>
            </span>
          </li>
        ))
      );
  } else {
    list =
      sent.length + outgoing.length === 0 ? (
        <Empty icon={<RiSendPlaneLine aria-hidden size={40} />} words={none('nothing sent')} />
      ) : (
        <>
          {sent.map((f) => (
            <li key={`to ${f.name}`} id={`friend-sent-${f.name}`} className={ROW}>
              <Asker from={f} />
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <AskerName from={f} onPick={closeFriendManager} />
                <span className="truncate text-xs text-textSecondary">{ago(f.followed_at, now)}</span>
              </span>
              <Button
                id={`friend-sent-${f.name}-cancel`}
                size="sm"
                variant="secondary"
                aria-label={FRIEND_WORDS.sent.about(f.name)}
                disabled={busy === f.name}
                onClick={(e) => act(e, f.name, () => unfollow(f.name))}
              >
                cancel
              </Button>
            </li>
          ))}
          {outgoing.map((ask) => (
            <li key={ask.id} id={`friend-out-${ask.id}`} className={ROW}>
              <span aria-hidden className={ICON}>
                <RiSendPlaneLine size={18} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="text-sm">anon</span>
                <span className="truncate text-xs text-textSecondary">{withLeft(`on post ${postWords(ask)}`, ask, now)}</span>
              </span>
              <Button
                id={`friend-out-${ask.id}-cancel`}
                size="sm"
                variant="secondary"
                disabled={busy === ask.id}
                onClick={(e) => act(e, ask.id, () => cancelRequest(ask.id))}
              >
                cancel
              </Button>
            </li>
          ))}
        </>
      );
  }

  return (
    <ConfirmDialog
      id="friend-manager"
      title="friends"
      className="md:w-[min(480px,calc(100vw-3rem))]"
      alone
      yes="done"
      yesVariant="secondary"
      error={error}
      onYes={closeFriendManager}
      onNo={closeFriendManager}
    >
      <div className="flex w-full flex-col gap-3 self-stretch text-left">
        <Segmented id="friend-tabs" label="friend lists" options={tabs} value={tab} onChange={openFriendManager} labeled className="w-full" />
        <ul id={`friend-list-${tab}`} aria-label={tab === 'outgoing' ? 'requests sent' : tab} className="flex h-80 flex-col gap-1 overflow-y-auto max-md:h-[50dvh]">
          {list}
        </ul>
      </div>
    </ConfirmDialog>
  );
}

export function Asker({ from }: { from?: AskFrom | null }) {
  if (from) return <Face name={from.name} version={from.avatar} className="h-9 w-9 shrink-0 text-sm" />;
  return (
    <span aria-hidden className={ICON}>
      <RiUserAddLine size={18} />
    </span>
  );
}

export function AskerName({ from, onPick }: { from?: AskFrom | null; onPick: () => void }) {
  if (!from) return <span className="text-sm">someone</span>;
  return (
    <Link
      to={`/profile/${encodeURIComponent(from.name)}`}
      onClick={onPick}
      className="flex min-w-0 text-sm hover:underline focus-visible:text-primaryBlue focus-visible:outline-none"
    >
      <Who name={from.name} verified={from.verified} className="max-w-full" />
    </Link>
  );
}

function Empty({ icon, words }: { icon: ReactNode; words: string }) {
  return (
    <li className="flex flex-1 flex-col items-center justify-center gap-2 text-textTertiary">
      {icon}
      <p className="text-sm">{words}</p>
    </li>
  );
}

function FriendRow({ person, busy, onRemove }: { person: Followed; busy: boolean; onRemove: (e: MouseEvent) => void }) {
  return (
    <li id={`friend-row-${person.name}`} className={ROW}>
      <Face name={person.name} version={person.avatar} className="h-9 w-9 text-sm" />
      <span className="flex min-w-0 flex-1">
        <Who name={person.name} verified={person.verified} oauthVerified={person.oauth_verified} className="max-w-full text-sm" />
      </span>
      <Tooltip content="message">
        <button
          id={`friend-row-${person.name}-chat`}
          type="button"
          aria-label={`message ${person.name}`}
          onClick={() => {
            closeFriendManager();
            openDm({ id: '', name: person.name, avatar: person.avatar, verified: person.verified, bio: person.bio, presence: person.presence });
          }}
          className={TOOL}
        >
          <RiChat3Line aria-hidden size={16} />
        </button>
      </Tooltip>
      <Tooltip content="unfriend">
        <button
          id={`friend-row-${person.name}-remove`}
          type="button"
          aria-label={`unfriend ${person.name}`}
          disabled={busy}
          onClick={onRemove}
          className={cn(TOOL, 'hover:text-decrease')}
        >
          <RiCloseLine aria-hidden size={16} />
        </button>
      </Tooltip>
    </li>
  );
}
