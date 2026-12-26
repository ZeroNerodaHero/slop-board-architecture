import { useAtomValue } from 'jotai';
import { useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { follow, followingAtom, followingNamesAtom, unfollow } from '@/infra/atoms/follow-atoms';
import { friendState } from '@/infra/friend-words';

export function useFriendship({ name, added, addedYou }: { name: string; added?: boolean; addedYou?: boolean }) {
  const me = useAtomValue(meAtom);
  const list = useAtomValue(followingAtom);
  const listed = useAtomValue(followingNamesAtom).has(name);
  const following = listed || (!!me && !list && !!added);
  const mutual = list?.find((f) => f.name === name)?.mutual;
  const [busy, setBusy] = useState(false);
  const guest = me === null;
  const state = friendState({ guest, added: following, addedYou: following ? addedYou || (mutual ?? addedYou) : addedYou });

  async function toggle(): Promise<boolean> {
    if (me === undefined || busy) return false;
    setBusy(true);
    const ok = following ? await unfollow(name) : await follow(name);
    setBusy(false);
    return ok;
  }

  return { me, guest, following, state, busy, toggle };
}
