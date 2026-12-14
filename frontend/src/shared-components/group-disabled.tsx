import { createContext, type ReactNode, useContext } from 'react';

const GroupDisabled = createContext(false);

export function DisabledGroup({ off, children }: { off: boolean; children: ReactNode }) {
  return <GroupDisabled.Provider value={off}>{children}</GroupDisabled.Provider>;
}

export const useGroupDisabled = () => useContext(GroupDisabled);
