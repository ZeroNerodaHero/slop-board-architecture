import { useAtomValue } from 'jotai';
import { type MouseEvent, useEffect, useState } from 'react';

import { approveJoin, joinTickAtom } from '@/infra/atoms/shield-group-atoms';
import { rowPressedTwice } from '@/infra/double-press';
import { groupApi, type JoinRequest } from '@/infra/shield/group-api';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { AltChip, IpBannedChip } from '@/shared-components/FlagChip';
import { signPieces } from '@/shared-components/direction-marks';

export function JoinRequests({ server, sealed = true, run }: { server: string; sealed?: boolean; run: (work: () => Promise<unknown>, doing?: string) => Promise<void> }) {
  const tick = useAtomValue(joinTickAtom);
  const [asks, setAsks] = useState<JoinRequest[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    groupApi
      .requests(server)
      .then((got) => live && setAsks(got))
      .catch(() => live && setAsks([]));
    return () => {
      live = false;
    };
  }, [server, tick]);

  const handle = (e: MouseEvent, name: string, doing: string, work: () => Promise<void>) => {
    if (rowPressedTwice(e.nativeEvent)) return;
    setBusy(name);
    void run(async () => {
      try {
        await work();
        setAsks((now) => now?.filter((a) => a.name !== name) ?? null);
      } finally {
        setBusy(null);
      }
    }, doing);
  };

  if (asks === null) return null;
  return (
    <section id="manage-requests-section" className="flex flex-col gap-2">
      {asks.length === 0 && <p className="text-textTertiary">no requests.</p>}
      <ul id="manage-requests" className="flex flex-col gap-2">
        {asks.map((ask) => (
          <li key={ask.name} data-request={ask.name} className="flex items-start gap-2 rounded-card border border-primaryStroke px-2 py-1.5">
            <Face name={ask.name} version={ask.avatar} className="h-8 w-8 shrink-0" />
            <div className="min-w-0 flex-1">
              <span className="font-semibold">{ask.name}</span>
              {sealed && !ask.kid && <span className="ml-2 text-xs text-textTertiary">no keys yet</span>}
              {ask.ip_banned && <IpBannedChip id={`request-ip-banned-${ask.name}`} className="ml-2" />}
              {ask.possible_alt && <AltChip id={`request-alt-${ask.name}`} className="ml-2" />}
              {ask.note && <p className="whitespace-pre-wrap break-words text-textSecondary">{signPieces(ask.note)}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <Button
                  id={`request-approve-${ask.name}`}
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={(e) =>
                    handle(e, ask.name, 'approved', async () => {
                      if (!sealed) {
                        await groupApi.approve(server, ask.name, []);
                        return;
                      }
                      const failed = await approveJoin(server, ask.name, ask.kid);
                      if (failed) throw new Error(failed);
                    })
                  }
                >
                  approve
                </Button>
                <Button
                  id={`request-deny-${ask.name}`}
                  size="sm"
                  variant="outline-danger"
                  disabled={busy !== null}
                  onClick={(e) =>
                    handle(e, ask.name, 'denied', async () => {
                      await groupApi.deny(server, ask.name);
                    })
                  }
                >
                  deny
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
