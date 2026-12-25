import { RiShieldLine } from '@remixicon/react';
import { Suspense, useState } from 'react';

import type { ShieldKey } from '@/infra/api';
import { seenKeysChanged, verifyPeer } from '@/infra/atoms/dm-atoms';
import { Button } from '@/shared-components/Button';
import { lazyPart } from '@/shared-components/lazy-part';

const SafetyCodeDialog = lazyPart(() => import('@/shared-components/shield/SafetyCodeDialog').then((m) => ({ default: m.SafetyCodeDialog })), (props) => props.onClose());

export function KeysChangedNotice({ name, them }: { name: string; them: ShieldKey | null }) {
  const [code, setCode] = useState<{ name: string; them: ShieldKey } | null>(null);
  return (
    <div id="friend-chat-keys-changed" role="status" className="my-1 flex flex-wrap items-center gap-2 rounded-card border border-primaryStroke px-2.5 py-1.5 text-xs text-textSecondary">
      <RiShieldLine aria-hidden size={12} className="shrink-0 text-caution" />
      <span className="min-w-0 flex-1">{name}&apos;s keys changed. compare safety codes</span>
      {them && (
        <Button id="friend-chat-keys-compare" size="sm" variant="outline" onClick={() => setCode({ name, them })}>
          compare
        </Button>
      )}
      <Button id="friend-chat-keys-seen" size="sm" onClick={() => seenKeysChanged(name)}>
        ok
      </Button>
      {code && (
        <Suspense fallback={null}>
          <SafetyCodeDialog {...code} verified={false} onVerify={(sure) => void verifyPeer(code.name, sure, code.them)} onClose={() => setCode(null)} />
        </Suspense>
      )}
    </div>
  );
}
