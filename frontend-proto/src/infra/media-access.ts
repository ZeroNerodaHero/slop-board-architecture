import { atom, useAtomValue } from 'jotai';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { myGroupsAtom } from '@/infra/atoms/groups-atoms';
import { roomAtom } from '@/infra/atoms/room-atoms';
import { accessKey } from '@/infra/media-gone';

export { type GoneMark, goneNow } from '@/infra/media-gone';

export const mediaAccessAtom = atom((get) => {
  const room = get(roomAtom);
  const groups = get(myGroupsAtom).map((g) => g.name);
  return accessKey(get(meAtom), room?.mine ? [...groups, room.name] : groups);
});

export function useMediaAccess(): string {
  return useAtomValue(mediaAccessAtom);
}
