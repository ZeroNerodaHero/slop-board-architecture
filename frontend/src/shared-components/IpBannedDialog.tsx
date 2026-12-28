import { RiForbidLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useLayoutEffect, useState } from 'react';

import { api, messageOf } from '@/infra/api';
import { onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { closeIpBan, ipBannedAtom } from '@/infra/atoms/ip-ban-atoms';
import { store } from '@/infra/store';
import { useUnreadSheet } from '@/shared-components/about/useUnreadSheet';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { TextNotice } from '@/shared-components/NoticeDialog';

export function IpBannedDialog() {
  const group = useAtomValue(ipBannedAtom);
  const [asking, setAsking] = useState<readonly string[]>([]);
  const [error, setError] = useState('');
  const keeps = useUnreadSheet('ip-banned-late-error', true, group === null && error !== '');
  useLayoutEffect(() => onAccountLeft(() => setError('')), []);

  async function ask(group: string) {
    setAsking((now) => [...now, group]);
    setError('');
    const same = sameAccount();
    try {
      await api.askPastIpBan(group);
      if (store.get(ipBannedAtom) === group) closeIpBan();
    } catch (err) {
      if (same()) setError(`not sent: ${messageOf(err)}`);
    } finally {
      setAsking((now) => now.filter((one) => one !== group));
    }
  }

  function close() {
    closeIpBan();
    setError('');
  }

  if (group === null && error) return <TextNotice id="ip-banned-late-error" text={error} keeps={keeps} onClose={() => setError('')} />;
  if (group === null) return null;
  return (
    <ConfirmDialog
      key={group}
      id="ip-banned"
      title="this network is banned here"
      closable
      stayOpen
      late="typing"
      busy={asking.includes(group)}
      error={error}
      yes="ask keepers"
      yesVariant="primary"
      no="ok"
      onYes={() => void ask(group)}
      onNo={close}
    >
      <div className="flex flex-col items-center gap-3 self-center max-md:min-h-56 max-md:self-stretch">
        <span id="ip-banned-icon" className="flex items-center justify-center text-decrease max-md:flex-1 max-md:py-8">
          <RiForbidLine aria-hidden className="size-10 max-md:size-24" />
        </span>
        <p id="ip-banned-message" className="text-sm text-textSecondary">
          ask the keepers to let you in.
        </p>
      </div>
    </ConfirmDialog>
  );
}
