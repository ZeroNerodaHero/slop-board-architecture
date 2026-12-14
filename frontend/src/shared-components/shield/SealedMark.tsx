import { RiShieldFill, RiShieldLine } from '@remixicon/react';

import { UNSEALED_MARK } from '@/infra/shield/dm-logic';
import { Tooltip } from '@/shared-components/Tooltip';

export function SealedMark() {
  return (
    <Tooltip content="private">
      <span role="img" aria-label="private" className="text-textTertiary">
        <RiShieldFill aria-hidden size={12} />
      </span>
    </Tooltip>
  );
}

export function UnsealedMark() {
  return (
    <Tooltip content={UNSEALED_MARK}>
      <span role="img" aria-label={UNSEALED_MARK} data-unsealed-mark className="text-caution">
        <RiShieldLine aria-hidden size={12} />
      </span>
    </Tooltip>
  );
}
