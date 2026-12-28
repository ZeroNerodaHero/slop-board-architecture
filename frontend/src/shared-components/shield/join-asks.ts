import { useAtomValue } from 'jotai';
import { useCallback, useEffect, useRef, useState } from 'react';

import { joinTickAtom } from '@/infra/atoms/shield-group-atoms';
import { groupApi, type JoinRequest } from '@/infra/shield/group-api';

export interface JoinAsks {
  list: JoinRequest[] | null;
  failed: boolean;
  asking: boolean;
  again: () => void;
  drop: (name: string) => void;
}

interface Answer {
  of: string;
  list: JoinRequest[] | null;
  failed: boolean;
}

export function useJoinAsks(server: string, kind: 'all' | 'banned' | null, open: boolean): JoinAsks {
  const tick = useAtomValue(joinTickAtom);
  const [tries, setTries] = useState(0);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const sent = useRef(0);
  const taken = useRef(0);
  const asked = useRef('');
  const of = kind === null ? '' : `${kind}:${server}`;

  useEffect(() => {
    const turn = `${of} ${tick} ${tries}`;
    if (!of || (!open && asked.current === turn)) return;
    asked.current = turn;
    sent.current += 1;
    const mine = sent.current;
    const take = (next: (was: Answer | null) => Answer) => {
      if (mine <= taken.current) return;
      taken.current = mine;
      setAsking(false);
      setAnswer(next);
    };
    groupApi.requests(server).then(
      (list) => take(() => ({ of, list, failed: false })),
      () => take((was) => ({ of, list: was?.of === of ? was.list : null, failed: true }))
    );
  }, [server, of, open, tick, tries]);

  const again = useCallback(() => {
    setAsking(true);
    setTries((n) => n + 1);
  }, []);

  const drop = useCallback((name: string) => {
    taken.current = sent.current;
    setAsking(false);
    setAnswer((was) => was && { ...was, list: was.list?.filter((ask) => ask.name !== name) ?? null });
  }, []);

  const here = answer?.of === of ? answer : null;
  return { list: here?.list ?? null, failed: here?.failed ?? false, asking, again, drop };
}
