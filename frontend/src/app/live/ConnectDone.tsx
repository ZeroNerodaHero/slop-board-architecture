import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';

import { handBack } from '@/infra/destination-connect';
import type { Landing } from '@/infra/destination-handback';
import { wordsOf } from '@/infra/destination-handback';
import { flagsAtom } from '@/infra/flags';
import { Button } from '@/shared-components/Button';
import { PageFrame } from '@/shared-components/PageFrame';

export function ConnectDone({ landing }: { landing: Landing }) {
  const studio = useAtomValue(flagsAtom).studio;
  const [done, setDone] = useState(false);
  useEffect(() => {
    void handBack(landing).then((acked) => {
      if (!acked) {
        location.replace(location.href);
        return;
      }
      window.close();
      setDone(true);
    });
  }, [landing]);
  const words = wordsOf(landing);
  return (
    <PageFrame title={landing.error ? 'not connected' : 'connected'}>
      {done ? (
        <>
          <p id="destination-connect-done" className={landing.error ? 'text-decrease' : 'text-textSecondary'}>
            {words}. you can close this tab.
          </p>
          <p className="mt-4">
            <Button id="destination-connect-back" size="sm" onClick={() => location.assign(studio ? '/live' : '/')}>
              {studio ? 'back to the studio' : 'back home'}
            </Button>
          </p>
        </>
      ) : (
        <p id="destination-connect-handing" className="text-textSecondary">
          taking you back…
        </p>
      )}
    </PageFrame>
  );
}
