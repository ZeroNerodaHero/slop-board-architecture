import { RiForbidLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useLayoutEffect, useState } from 'react';

import { api, messageOf, refusedForSure } from '@/infra/api';
import { NoAnswer } from '@/infra/ask-beside';
import { accountAtom, onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { asMe } from '@/infra/atoms/group-presses';
import { closeIpBan, ipBannedAtom } from '@/infra/atoms/ip-ban-atoms';
import { press } from '@/infra/press';
import { titleOf } from '@/infra/refusal-told';
import { store } from '@/infra/store';
import { NAMES_THE_PRESS } from '@/infra/unsaved';
import { useUnreadSheet } from '@/shared-components/about/useUnreadSheet';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { TextNotice } from '@/shared-components/NoticeDialog';

interface Ask {
  group: string;
  account: unknown;
}

interface Refused {
  group: string;
  title: string;
  why: string;
  unsent: boolean;
}

class NotSent extends Error {}

const AGAIN = 'you can ask again';
const staysToTell = () => undefined;

const askKeepers = async (group: string) => {
  let missing = false;
  const answer = press<object | null>({
    at: [group, 'ip appeal'],
    doing: 'sent',
    send: () => api.askPastIpBan(group),
    look: async () => {
      const room = await asMe(group);
      if (room.mine || room.join?.pending) return room;
      if (!room.join) throw new NoAnswer();
      missing = true;
      return null;
    }
  });
  try {
    await answer;
  } catch (err) {
    throw missing || refusedForSure(err) ? new NotSent(messageOf(err).replace(NAMES_THE_PRESS, '')) : err;
  }
};

export function IpBannedDialog() {
  const group = useAtomValue(ipBannedAtom);
  const account = useAtomValue(accountAtom);
  const [asks, setAsks] = useState<readonly Ask[]>([]);
  const [refused, setRefused] = useState<readonly Refused[]>([]);
  const told = group === null ? refused[0] : refused.find((one) => one.group === group);
  const error = !told ? '' : told.unsent ? `not sent: ${told.why}` : `${told.why}: ${AGAIN}`;
  const forget = (group: string) => setRefused((now) => now.filter((one) => one.group !== group));
  const keeps = useUnreadSheet('ip-banned-late-error', true, group === null && error !== '');
  useLayoutEffect(() => onAccountLeft(() => setRefused([])), []);

  async function ask(group: string) {
    const mine = { group, account };
    setAsks((now) => [...now, mine]);
    forget(group);
    const same = sameAccount();
    try {
      await askKeepers(group);
      if (same() && store.get(ipBannedAtom) === group) closeIpBan();
    } catch (err) {
      if (same()) setRefused((now) => [...now.filter((one) => one.group !== group), { group, title: titleOf(group), why: messageOf(err), unsent: err instanceof NotSent }]);
    } finally {
      setAsks((now) => now.filter((one) => one !== mine));
    }
  }

  function close() {
    closeIpBan();
    if (group !== null) forget(group);
  }

  if (group === null && told)
    return (
      <TextNotice
        key={told.group}
        id="ip-banned-late-error"
        group={told.title}
        text={`${told.unsent ? 'ask not sent' : 'ask to keepers'}: ${told.why}`}
        more={told.unsent ? undefined : AGAIN}
        keeps={keeps}
        onGone={staysToTell}
        onClose={() => forget(told.group)}
      />
    );
  if (group === null) return null;
  return (
    <ConfirmDialog
      key={group}
      id="ip-banned"
      title="this network is banned here"
      closable
      stayOpen
      late="typing"
      busy={asks.some((one) => one.group === group && one.account === account)}
      error={error}
      yes="ask keepers"
      yesVariant="primary"
      no="ok"
      onYes={() => void ask(group)}
      onNo={close}
    >
      <div className="flex flex-col items-center gap-3 self-center max-md:min-h-56 max-md:self-stretch">
        <span id="ip-banned-icon" className="flex items-center justify-center text-decrease max-md:flex-1 max-md:py-8">
          <RiForbidLine aria-hidden className="size-10 max-md:size-24" />
        </span>
        <p id="ip-banned-message" className="text-sm text-textSecondary">
          ask the keepers to let you in.
        </p>
      </div>
    </ConfirmDialog>
  );
}
