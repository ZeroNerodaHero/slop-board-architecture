import { useAtomValue } from 'jotai';
import { createContext, Fragment, type ReactNode, useCallback, useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { useWindowUp } from '@/shared-components/window-hold';

type ShowWindow = (id: string, shown: ReactNode) => boolean;

export const KeptWindow = createContext<ShowWindow>(() => false);

export function WindowKeeper({ children }: { children: ReactNode }) {
  const me = useAtomValue(meAtom);
  const [owner, setOwner] = useState(me);
  const [windows, setWindows] = useState<Record<string, ReactNode>>({});
  const here = useWindowUp();
  if (owner !== me) {
    setOwner(me);
    setWindows({});
  }
  const show = useCallback<ShowWindow>((id, shown) => {
    setWindows((was) => ({ ...was, [id]: shown }));
    return here.current;
  }, []);
  return (
    <KeptWindow value={show}>
      {children}
      {Object.entries(windows).map(([id, shown]) => (
        <Fragment key={id}>{shown}</Fragment>
      ))}
    </KeptWindow>
  );
}
