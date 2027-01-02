import { useEffect, useRef, useState } from 'react';

import { sameAccount } from '@/infra/atoms/auth-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { revokedInvitesAtom, roomNameAtom } from '@/infra/atoms/room-atoms';
import { store } from '@/infra/store';
import { withFirst } from '@/app/explore/mod-lists';
import { LONGEST_WAIT_MS } from '@/infra/refusal-told';
import { copyText } from '@/infra/copy-text';
import { rowPressedTwice } from '@/infra/double-press';
import { groupApi, type GroupInvite } from '@/infra/shield/group-api';
import type { Run } from '@/shared-components/late-error';
import { Button } from '@/shared-components/Button';
import { Segmented, type SegmentedOption } from '@/shared-components/Segmented';

const DAY = 24 * 60 * 60;
type Expiry = '1' | '7' | '30';
const EXPIRIES: SegmentedOption<Expiry>[] = [
  { value: '1', label: '1 day' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' }
];
type Approve = 'ask' | 'auto';
const APPROVES: SegmentedOption<Approve>[] = [
  { value: 'ask', label: 'ask first' },
  { value: 'auto', label: 'let in' }
];

const CODE_START = 6;

const shortCode = ({ code }: GroupInvite): string => (code.length > CODE_START ? `${code.slice(0, CODE_START)}…` : code);

function inviteWords(invite: GroupInvite): string {
  const uses = invite.max_uses === null ? `${invite.uses} used` : `${invite.uses}/${invite.max_uses} used`;
  const until = invite.expires_at === null ? '' : ` · until ${new Date(invite.expires_at).toLocaleDateString()}`;
  return `${uses}${until}${invite.auto_approve ? ' · lets in' : ''}`;
}

export function InvitesSection({ server, run }: { server: string; run: Run }) {
  const [invites, setInvites] = useState<GroupInvite[] | null>(null);
  const [expiry, setExpiry] = useState<Expiry>('7');
  const [approve, setApprove] = useState<Approve>('ask');
  const [copied, setCopied] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const loaded = useRef(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(true);
  const [asks, setAsks] = useState(0);

  useEffect(() => {
    let live = true;
    const same = sameAccount();
    groupApi
      .invites(server)
      .then((got) => {
        loaded.current = true;
        if (same() && store.get(roomNameAtom) === server) store.set(revokedInvitesAtom, new Set(got.flatMap((one) => (one.revoked ? one.code : []))));
        if (!live) return;
        setInvites(got);
        setFailed(false);
      })
      .catch(() => live && setFailed(true))
      .finally(() => live && setAsking(false));
    return () => {
      live = false;
    };
  }, [server, asks]);

  const shown = (invites ?? []).filter((i) => !i.revoked && (i.expires_at === null || i.expires_at > now));

  const ends = Math.min(...shown.map(({ expires_at }) => expires_at ?? Infinity));
  useEffect(() => {
    if (ends === Infinity) return;
    const over = setTimeout(() => setNow(Date.now()), Math.min(Math.max(ends - Date.now(), 0), LONGEST_WAIT_MS));
    return () => clearTimeout(over);
  }, [ends, now]);

  return (
    <section id="manage-invites-section" className="flex flex-col gap-3">
      <div id="manage-invite-new" className="flex flex-wrap items-center gap-2">
        <Segmented id="invite-expiry" label="expires" options={EXPIRIES} value={expiry} onChange={setExpiry} className="h-8 shrink-0 max-md:h-10" />
        <Segmented id="invite-approve" label="joining" options={APPROVES} value={approve} onChange={setApprove} className="h-8 shrink-0 max-md:h-10" />
        <Button
          id="invite-create"
          size="sm"
          variant="outline"
          onClick={() =>
            void run(async () => {
              const made = await presses.invite(server, { expires_in_secs: Number(expiry) * DAY, auto_approve: approve === 'auto' }, loaded.current ? invites : null);
              setInvites((now) => withFirst(now ?? [], made, (invite) => invite.code));
            }, 'made', 'invite')
          }
        >
          new invite
        </Button>
      </div>
      {failed && (
        <div id="manage-invites-failed" className="flex items-center gap-3">
          <span className="text-textSecondary">couldn't load</span>
          <Button
            id="manage-invites-retry"
            size="sm"
            disabled={asking}
            onClick={() => {
              setAsking(true);
              setAsks((n) => n + 1);
            }}
          >
            try again
          </Button>
        </div>
      )}
      {!failed && invites !== null && shown.length === 0 && <p className="text-textTertiary">no invites.</p>}
      <ul id="manage-invites" className="flex flex-col gap-2">
        {shown.map((invite) => (
          <li key={invite.code} data-invite={invite.code} className="flex flex-wrap items-center gap-2 rounded-card border border-primaryStroke px-2 py-1.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-xs">{invite.url}</span>
              <span className="block text-xs text-textTertiary">{inviteWords(invite)}</span>
            </span>
            <Button
              id={`invite-copy-${invite.code}`}
              size="sm"
              onClick={() =>
                void copyText(new URL(invite.url, location.origin).href).then((ok) => {
                  setCopied(ok ? invite.code : null);
                })
              }
            >
              {copied === invite.code ? 'copied' : 'copy link'}
            </Button>
            <Button
              id={`invite-revoke-${invite.code}`}
              size="sm"
              variant="outline-danger"
              onClick={(e) => {
                if (rowPressedTwice(e.nativeEvent)) return;
                void run(async () => {
                  await presses.revokeInvite(server, invite.code);
                  setInvites((now) => now?.filter((i) => i.code !== invite.code) ?? null);
                }, 'revoked', 'invite', undefined, { press: `revoke ${invite.code}`, named: `invite ${shortCode(invite)} not revoked`, asks: `revoke invite ${shortCode(invite)}`, about: { invite } });
              }}
            >
              revoke
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
