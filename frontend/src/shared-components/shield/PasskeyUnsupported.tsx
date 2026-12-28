import { RiKey2Line } from '@remixicon/react';

import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

export function PasskeyUnsupported({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <ConfirmDialog
      id={id}
      title="passkeys not supported"
      heroIcon={RiKey2Line}
      closable
      alone
      message="try another browser or device"
      yes="ok"
      late="cursor"
      onYes={onClose}
      onNo={onClose}
    />
  );
}
