import { useState } from 'react';

import { sameAccount } from '@/infra/atoms/auth-atoms';
import { showDmNotice, turnOffChatShield } from '@/infra/atoms/dm-atoms';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { BrokenShield } from '@/shared-components/icons/BrokenShield';
import { BracketFrame } from '@/shared-components/shield/FaceIdHero';
import { useWindowUp } from '@/shared-components/window-hold';

const TURN_OFF_LINE = "new messages won't be encrypted";

const PHONE_SHEET =
  'max-md:open:flex max-md:flex-col max-md:h-[26rem] max-md:pb-[max(16px,env(safe-area-inset-bottom))] max-md:[&>[data-modal-body]]:min-h-0 max-md:[&>[data-modal-body]]:flex-1';

export function TurnOffChat({
  name,
  off = turnOffChatShield,
  onLate = showDmNotice,
  onDone
}: {
  name: string;
  off?: (name: string) => Promise<string | null>;
  onLate?: (failed: string) => void;
  onDone: (off: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = useWindowUp();
  async function turnOff() {
    const same = sameAccount();
    setBusy(true);
    const failed = await off(name);
    if (!here.current) {
      if (failed && same()) onLate(`not turned off: ${failed}`);
      return;
    }
    setBusy(false);
    if (failed) setError(failed);
    else onDone(true);
  }
  return (
    <ConfirmDialog
      id="shield-chat-off-confirm"
      title="turn off shield?"
      className={PHONE_SHEET}
      footer="split"
      closable
      hero={
        <div id="shield-chat-off-hero" className="flex items-center justify-center max-md:min-h-0 max-md:flex-1">
          <BracketFrame className="size-28 text-decrease max-md:size-32">
            <BrokenShield className="size-[56%]" />
          </BracketFrame>
        </div>
      }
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
