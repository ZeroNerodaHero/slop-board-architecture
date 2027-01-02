import { RiErrorWarningLine, RiUserAddLine } from '@remixicon/react';
import { type MouseEvent, useState } from 'react';

import { EmptyNote } from '@/app/explore/ModLists';
import { presses } from '@/infra/atoms/group-presses';
import { approveJoin } from '@/infra/atoms/shield-group-atoms';
import { rowPressedTwice } from '@/infra/double-press';
import type { JoinRequest } from '@/infra/shield/group-api';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { AltChip, IpBannedChip } from '@/shared-components/FlagChip';
import { signPieces } from '@/shared-components/direction-marks';
import type { Run } from '@/shared-components/late-error';
import { askIsGone, type JoinAsks } from '@/shared-components/shield/join-asks';
import { SECTION_TITLE } from '@/shared-components/user-modal/parts';

interface Props {
  server: string;
  asks: JoinAsks;
  run: Run;
}

const NOTE = 'flex flex-col items-center gap-2 px-4 text-center';

const MIDDLE = 'flex grow flex-col items-center justify-center gap-3 max-md:pt-4 md:pb-12';

export function JoinRequests({ server, sealed, asks, run }: Props & { sealed: boolean }) {
  const { list, failed, asking, again, drop } = asks;
  if (list?.length) return <AskRows server={server} sealed={sealed} list={list} drop={drop} run={run} />;
  if (failed)
    return (
      <div className={MIDDLE}>
        <EmptyNote id="manage-requests-failed" empty={{ icon: <RiErrorWarningLine aria-hidden size={22} />, text: "couldn't load" }} query="" className={NOTE} />
        <Button id="manage-requests-retry" size="sm" disabled={asking} onClick={again}>
          try again
        </Button>
      </div>
    );
  if (list === null) return null;
  return (
    <div className={MIDDLE}>
      <EmptyNote id="manage-requests-empty" empty={{ icon: <RiUserAddLine aria-hidden size={22} />, text: 'no requests' }} query="" className={NOTE} />
    </div>
  );
}

export function BannedAsks({ server, asks, run }: Props) {
  const { list, failed, asking, again, drop } = asks;
  if (!list?.length && !failed) return null;
  return (
    <section id="bans-asks" aria-labelledby="bans-asks-title" className="flex flex-col gap-2 pb-2">
      <h3 id="bans-asks-title" className={SECTION_TITLE}>
        asking to be let in
      </h3>
      {list?.length ? (
        <AskRows server={server} sealed={false} list={list} drop={drop} run={run} />
      ) : (
        <div id="bans-asks-failed" className="flex items-center gap-3">
          <span className="text-textSecondary">couldn't load</span>
          <Button id="bans-asks-retry" size="sm" disabled={asking} onClick={again}>
            try again
          </Button>
        </div>
      )}
    </section>
  );
}

function AskRows({ server, sealed, list, drop, run }: { server: string; sealed: boolean; list: JoinRequest[]; drop: JoinAsks['drop']; run: Run }) {
  const [busy, setBusy] = useState<string | null>(null);

  const handle = (e: MouseEvent, ask: JoinRequest, doing: string, work: () => Promise<void>) => {
    if (rowPressedTwice(e.nativeEvent)) return;
    setBusy(ask.name);
    void run(async () => {
      try {
        await work();
        drop(ask);
      } catch (err) {
        if (askIsGone(err)) drop(ask);
        throw err;
      } finally {
        setBusy(null);
      }
    }, doing, ask.name, undefined, { about: { ask: ask.name } });
  };

  return (
    <ul id="manage-requests" className="flex flex-col gap-2">
      {list.map((ask) => (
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
                  handle(e, ask, 'approved', async () => {
                    if (!sealed) {
                      await presses.approve(server, ask.name, []);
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
                  handle(e, ask, 'denied', async () => {
                    await presses.deny(server, ask.name);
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
  );
}
