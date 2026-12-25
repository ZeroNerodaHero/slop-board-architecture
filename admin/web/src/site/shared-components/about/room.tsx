import { createContext, type ReactNode, useContext, useMemo } from 'react';

import { type Limits, NO_LIMITS, type Room, roomOf } from './drawing-cost.ts';

const RoomContext = createContext<Room>({ wide: 320, share: 1, ...NO_LIMITS });

export const useRoom = (): Room => useContext(RoomContext);

export function CellRoom({ width, share, pad, limits, children }: { width: number; share: number; pad: number; limits?: Limits; children: ReactNode }) {
  const room = useMemo(() => roomOf(width, share, pad, limits), [width, share, pad, limits]);
  return <RoomContext.Provider value={room}>{children}</RoomContext.Provider>;
}
