import { useAtomValue } from 'jotai';
import { useEffect } from 'react';

import { askUnlockOnOpen, forgetUnlockAsk, shieldStateAtom } from '@/infra/atoms/shield-state';

export function useUnlockOnOpen(chat: string | null) {
  const state = useAtomValue(shieldStateAtom);

  useEffect(() => {
    if (chat) askUnlockOnOpen(chat);
  }, [chat, state]);

  useEffect(() => {
    if (!chat) return;
    return () => forgetUnlockAsk(chat);
  }, [chat]);
}
