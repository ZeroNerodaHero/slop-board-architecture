import { RiShieldKeyholeLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';

import { closeVpn, vpnAtom } from '@/infra/atoms/vpn-atoms';
import { VPN_WORDS } from '@/infra/vpn';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

export function VpnDialog() {
  const open = useAtomValue(vpnAtom);
  if (!open) return null;
  return (
    <ConfirmDialog id="vpn" title="vpn detected" closable alone yes="ok" late="typing" onYes={closeVpn} onNo={closeVpn}>
      <div className="flex flex-col items-center gap-3 self-center max-md:min-h-56 max-md:self-stretch">
        <span id="vpn-icon" className="flex items-center justify-center text-primaryBlue max-md:flex-1 max-md:py-8">
          <RiShieldKeyholeLine aria-hidden className="size-12 max-md:size-24" />
        </span>
        <p id="vpn-message" className="text-sm text-textSecondary">
          {VPN_WORDS}
        </p>
      </div>
    </ConfirmDialog>
  );
}
