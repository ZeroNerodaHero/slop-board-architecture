import { RiForbidLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useState } from 'react';

import { api, messageOf } from '@/infra/api';
import { closeIpBan, ipBannedAtom } from '@/infra/atoms/ip-ban-atoms';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

export function IpBannedDialog() {
  const group = useAtomValue(ipBannedAtom);
  if (group === null) return null;
  return <IpBannedBox key={group} group={group} />;
}

function IpBannedBox({ group }: { group: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function ask() {
    setBusy(true);
    setError('');
    try {
      await api.askPastIpBan(group);
      closeIpBan();
    } catch (err) {
      setError(`not sent: ${messageOf(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      id="ip-banned"
      title="this network is banned here"
      closable
      stayOpen
      busy={busy}
      error={error}
      yes="ask keepers"
      yesVariant="primary"
      no="ok"
      onYes={() => void ask()}
      onNo={closeIpBan}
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
