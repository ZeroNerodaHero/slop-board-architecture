import { useCallback, useLayoutEffect, useState } from 'react';
import { useNavigationType } from 'react-router-dom';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { readKept, writeKept } from '@/infra/session-kept';

const KEY = 'kept-words';

function load(): Map<string, string> {
  const { list, left } = readKept<[string, string]>(KEY);
  if (left) writeKept(KEY, []);
  return new Map(left ? [] : list);
}

const words = load();

function keep(place: string, text: string): void {
  if ((words.get(place) ?? '') === text) return;
  if (text) words.set(place, text);
  else words.delete(place);
  writeKept(KEY, [...words]);
}

onAccountLeft(() => {
  words.clear();
  writeKept(KEY, []);
});

export function dropWords(place: string): void {
  keep(place, '');
}

export function useKeptWords(place: string, on: boolean): [string, (text: string) => void] {
  const arrived = useNavigationType();
  const [text, setText] = useState(() => (on && arrived === 'POP' ? (words.get(place) ?? '') : ''));
  const [fresh] = useState(text === '');
  useLayoutEffect(() => {
    if (on && fresh) keep(place, '');
  }, [place, on, fresh]);
  const change = useCallback(
    (next: string) => {
      setText(next);
      if (on) keep(place, next);
    },
    [place, on]
  );
  return [text, change];
}
