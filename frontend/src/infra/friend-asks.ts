import { acceptAsk, cancelAsk, declineAsk } from '@/contracts/ask';
import { lastPress } from '@/infra/atoms/account-over';
import { asksChanged, closeFriendManager } from '@/infra/atoms/ask-atoms';
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { openDmWith } from '@/infra/atoms/dm-atoms';
import { askAfterChange } from '@/infra/atoms/follow-atoms';
import { closeNotifications, dropFriendAskRows } from '@/infra/atoms/notification-atoms';
import { store } from '@/infra/store';

export async function acceptRequest(id: string): Promise<void> {
  const me = store.get(meAtom);
  if (!me) {
    closeFriendManager();
    closeNotifications();
    openAuthDialog('login');
    return;
  }
  const stillLast = lastPress();
  try {
    const { name } = await acceptAsk(id);
    if (store.get(meAtom) !== me) return;
    dropFriendAskRows(id);
    await askAfterChange();
    if (store.get(meAtom) !== me || !stillLast()) return;
    closeFriendManager();
    closeNotifications();
    openDmWith(name);
  } finally {
    asksChanged();
  }
}

export async function declineRequest(id: string): Promise<void> {
  try {
    await declineAsk(id);
    dropFriendAskRows(id);
  } finally {
    asksChanged();
  }
}

export async function cancelRequest(id: string): Promise<void> {
  try {
    await cancelAsk(id);
  } finally {
    asksChanged();
  }
}
