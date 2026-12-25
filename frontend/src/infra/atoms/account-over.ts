import type { Atom } from 'jotai';

import { authDialogAtom, closeAuthDialog } from '@/infra/atoms/auth-atoms';
import { chatCoveredWhen, chatOpensUnasked } from '@/infra/atoms/chat-unasked';
import { dmOpenAtom, hideDms } from '@/infra/atoms/dm-atoms';
import { friendsOpenAtom } from '@/infra/atoms/follow-atoms';
import { closeNotifications, notificationsOpenAtom } from '@/infra/atoms/notification-atoms';
import { logoutWarningAtom } from '@/infra/atoms/shield-state';
import { closeUserModal, userModalOpenAtom } from '@/infra/atoms/user-modal-atoms';
import { MOBILE_QUERY } from '@/infra/mobile';
import { store } from '@/infra/store';

export type AccountOver = 'notifications' | 'settings' | 'chat' | 'login';

function dropSettings() {
  store.set(logoutWarningAtom, false);
  closeUserModal();
}

const SHEETS: Record<AccountOver, { atom: Atom<unknown>; close: () => void }> = {
  notifications: { atom: notificationsOpenAtom, close: closeNotifications },
  settings: { atom: userModalOpenAtom, close: dropSettings },
  chat: { atom: dmOpenAtom, close: hideDms },
  login: { atom: authDialogAtom, close: closeAuthDialog }
};
const NAMES = Object.keys(SHEETS) as AccountOver[];

const arrived = new Set<AccountOver>();
const pressed = new Set<AccountOver>();
let presses = 0;
let closes = 0;

const onPhoneSheet = () => store.get(friendsOpenAtom) && window.matchMedia(MOBILE_QUERY).matches;

function dropLate(which: (name: AccountOver) => boolean) {
  for (const name of NAMES) if (!arrived.has(name) && store.get(SHEETS[name].atom) && which(name)) SHEETS[name].close();
}

for (const name of NAMES) {
  store.sub(SHEETS[name].atom, () => {
    if (!store.get(SHEETS[name].atom)) return void pressed.delete(name);
    if (chatOpensUnasked() || !onPhoneSheet()) return;
    presses += 1;
    pressed.add(name);
    dropLate((other) => other !== name);
  });
}

store.sub(friendsOpenAtom, () => {
  if (store.get(friendsOpenAtom)) return;
  closes += 1;
  dropLate((name) => pressed.has(name));
});

chatCoveredWhen(() => onPhoneSheet() && NAMES.some((name) => name !== 'chat' && store.get(SHEETS[name].atom)));

export function overArrived(name: AccountOver) {
  arrived.add(name);
}

export function lastPress(): () => boolean {
  const mine = presses;
  return () => mine === presses;
}

export function pressOnAccount(): () => boolean {
  presses += 1;
  dropLate(() => true);
  const stillLast = lastPress();
  const mine = closes;
  return () => stillLast() && mine === closes;
}

export function openOverAccount(open: () => void) {
  pressOnAccount();
  open();
}
