import { useState } from 'react';

import { logout, sameAccount } from '@/infra/atoms/auth-atoms';
import { identityChanged } from '@/infra/atoms/profile-atoms';
import { logoutCheck, logoutWarnKindAtom, logoutWarningAtom, PASSKEY_TOAST } from '@/infra/atoms/shield-state';
import { toastAtom } from '@/infra/atoms/toast-atom';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { store } from '@/infra/store';

export function useLogout(press?: () => () => boolean) {
  const [busy, setBusy] = useState(false);
  const leave = () => {
    if (busy) return;
    const stillLast = press?.();
    const same = sameAccount();
    setBusy(true);
    void logoutCheck()
      .then((w) => {
        if (!same()) return;
        if (w === 'none' || w === 'toast') {
          if (w === 'toast') store.set(toastAtom, PASSKEY_TOAST);
          return logout().then((left) => left && identityChanged());
        }
        if (stillLast && !stillLast()) return;
        store.set(logoutWarnKindAtom, w);
        store.set(logoutWarningAtom, true);
        openUserModal('security');
      })
      .finally(() => setBusy(false));
  };
  return { busy, leave };
}
