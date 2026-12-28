import { useAtomValue } from 'jotai';
import { useCallback, useEffect, useRef, useState } from 'react';

import { sameAccount } from '@/infra/atoms/auth-atoms';
import { joinTickAtom } from '@/infra/atoms/shield-group-atoms';
import { groupApi, type JoinRequest } from '@/infra/shield/group-api';

export interface JoinAsks {
  list: JoinRequest[] | null;
  failed: boolean;
  asking: boolean;
  again: () => void;
  drop: (ask: JoinRequest) => void;
}

interface Answer {
  of: string;
  server: string;
  turn: number;
  list: JoinRequest[] | null;
  failed: boolean;
}

type Handled = Map<string, { turn: number; at: number }>;

const askKey = (server: string, ask: JoinRequest) => `${server} ${ask.name}`;

function withoutHandled(answer: Answer, handled: Handled): Answer {
  const waits = (ask: JoinRequest) => {
    const done = handled.get(askKey(answer.server, ask));
    return !done || answer.turn > done.turn || ask.requested_at > done.at;
  };
  return { ...answer, list: answer.list?.filter(waits) ?? null };
}

export function useJoinAsks(server: string, kind: 'all' | 'banned' | null, open: boolean): JoinAsks {
  const tick = useAtomValue(joinTickAtom);
  const [tries, setTries] = useState(0);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const sent = useRef(0);
  const taken = useRef(0);
  const asked = useRef('');
  const handled = useRef<Handled>(new Map());
  const of = kind === null ? '' : `${kind}:${server}`;

  useEffect(() => {
    const turn = `${of} ${tick} ${tries}`;
    if (!of || (!open && asked.current === turn)) return;
    asked.current = turn;
    sent.current += 1;
    const mine = sent.current;
    const same = sameAccount();
    const take = (next: (was: Answer | null) => Answer) => {
      if (mine <= taken.current || !same()) return;
      taken.current = mine;
      setAsking(false);
      setAnswer((was) => withoutHandled(next(was), handled.current));
    };
    groupApi.requests(server).then(
      (list) => take(() => ({ of, server, turn: mine, list, failed: false })),
      () => take((was) => (was?.of === of ? { ...was, failed: true } : { of, server, turn: mine, list: null, failed: true }))
    );
  }, [server, of, open, tick, tries]);

  const again = useCallback(() => {
    setAsking(true);
    setTries((n) => n + 1);
  }, []);

  const drop = useCallback(
    (ask: JoinRequest) => {
      const key = askKey(server, ask);
      handled.current.set(key, { turn: sent.current, at: Math.max(ask.requested_at, handled.current.get(key)?.at ?? 0) });
      setAnswer((was) => was && withoutHandled(was, handled.current));
    },
    [server]
  );

  const here = answer?.of === of ? answer : null;
  return { list: here?.list ?? null, failed: here?.failed ?? false, asking, again, drop };
}
