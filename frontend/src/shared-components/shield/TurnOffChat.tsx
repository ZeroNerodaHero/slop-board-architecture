import { RiLockLine } from '@remixicon/react';
import { useState } from 'react';

import { turnOffChatShield } from '@/infra/atoms/dm-atoms';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

const TURN_OFF_LINE = "new messages won't be encrypted";

export function TurnOffChat({
  name,
  off = turnOffChatShield,
  onDone
}: {
  name: string;
  off?: (name: string) => Promise<string | null>;
  onDone: (off: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function turnOff() {
    setBusy(true);
    const failed = await off(name);
    setBusy(false);
    if (failed) setError(failed);
    else onDone(true);
  }
  return (
    <ConfirmDialog
      id="shield-chat-off-confirm"
      title="turn off shield?"
      icon={<RiLockLine aria-hidden size={20} />}
      closable
      message={error ?? TURN_OFF_LINE}
      yes="turn off"
      no="keep"
      stayOpen
      busy={busy}
      onYes={() => void turnOff()}
      onNo={() => onDone(false)}
    />
  );
}
