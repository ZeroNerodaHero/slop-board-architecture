import { RiUserAddLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useState } from 'react';

import { acceptAsk, declineAsk, incomingAsks } from '@/contracts/ask';
import { ApiError } from '@/infra/api';
import { asksChanged, closeFriendAsks, friendAsksOpenAtom } from '@/infra/atoms/ask-atoms';
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { openDmWith } from '@/infra/atoms/dm-atoms';
import { loadFollowing } from '@/infra/atoms/follow-atoms';
import { useAsks } from '@/infra/use-asks';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

export function FriendAsks() {
  const open = useAtomValue(friendAsksOpenAtom);
  if (!open) return null;
  return <FriendAskBox />;
}

function FriendAskBox() {
  const me = useAtomValue(meAtom);
  const asks = useAsks();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const waiting = incomingAsks(asks.data);
  const first = waiting[0];

  if (asks.isPending) return null;
  if (!first) {
    return (
      <ConfirmDialog
        id="friend-asks"
        title="friend requests"
        closable
        alone
        yes="ok"
        heroIcon={RiUserAddLine}
        message="no requests"
        onYes={closeFriendAsks}
        onNo={closeFriendAsks}
      />
    );
  }

  const act = async (accept: boolean) => {
    if (accept && !me) {
      closeFriendAsks();
      openAuthDialog('login');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (accept) {
        const { name } = await acceptAsk(first.id);
        await loadFollowing();
        closeFriendAsks();
        openDmWith(name);
      } else {
        await declineAsk(first.id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'could not reach the server');
    } finally {
      setBusy(false);
      asksChanged();
    }
  };

  return (
    <ConfirmDialog
      id="friend-asks"
      title={waiting.length > 1 ? `friend requests ${waiting.length}` : 'friend request'}
      closable
      heroIcon={RiUserAddLine}
      message={`on your post >>${first.postId} in /${first.board}/`}
      stayOpen
      footer="split"
      no="decline"
      onNoClick={() => void act(false)}
      yes={me ? 'accept' : 'sign in to accept'}
      yesVariant="primary"
      busy={busy}
      error={error}
      onYes={() => void act(true)}
      onNo={closeFriendAsks}
    />
  );
}
