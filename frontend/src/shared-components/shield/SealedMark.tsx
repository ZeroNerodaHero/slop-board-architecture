import { RiShieldCheckFill, RiShieldFill } from '@remixicon/react';

import { Tooltip } from '@/shared-components/Tooltip';

export function SealedMark({ verified = false }: { verified?: boolean }) {
  return (
    <Tooltip content="private">
      <span role="img" aria-label="private" className="text-increase">
        {verified ? <RiShieldCheckFill aria-hidden size={12} /> : <RiShieldFill aria-hidden size={12} />}
      </span>
    </Tooltip>
  );
}
