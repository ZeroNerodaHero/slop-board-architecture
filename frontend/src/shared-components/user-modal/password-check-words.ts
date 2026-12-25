export type CheckKey = 'length' | 'number' | 'symbol' | 'match';

export const CHECKS: { key: CheckKey; word: string }[] = [
  { key: 'length', word: '8–128' },
  { key: 'number', word: 'number' },
  { key: 'symbol', word: 'symbol' },
  { key: 'match', word: 'match' }
];
