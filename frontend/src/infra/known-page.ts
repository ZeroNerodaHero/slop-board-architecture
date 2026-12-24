import { dmsAtom } from '@/infra/atoms/dm-atoms';
import { followingAtom, peeksAtom } from '@/infra/atoms/follow-atoms';
import { type ProfilePopupTarget, seenPagesAtom } from '@/infra/atoms/profile-popup-atoms';
import { roomAtom } from '@/infra/atoms/room-atoms';
import { store } from '@/infra/store';

export function knownPage({ name, has_page }: Pick<ProfilePopupTarget, 'name' | 'has_page'>): boolean | undefined {
  const seen = store.get(seenPagesAtom)[name];
  const peek = store.get(peeksAtom)[name];
  if (seen && (typeof peek?.card.has_page !== 'boolean' || seen.at >= peek.at)) return seen.has;
  const room = store.get(roomAtom);
  const named = <T extends { name: string; has_page?: boolean }>(list: readonly T[] | null | undefined) => list?.find((p) => p.name === name)?.has_page;
  const said = [
    peek?.card.has_page,
    has_page,
    named(store.get(followingAtom)),
    named(room?.roster),
    named(Object.values(room?.voice ?? {}).flat()),
    named(store.get(dmsAtom))
  ];
  return said.find((has) => typeof has === 'boolean');
}
