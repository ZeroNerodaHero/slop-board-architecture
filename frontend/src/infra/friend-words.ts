export type FriendState = 'follow' | 'following' | 'unknown' | 'none' | 'asked' | 'added' | 'sent' | 'friends';

interface FriendWords {
  word: string;
  act: string;
  about: (name: string) => string;
}

export const FRIEND_WORDS: Record<FriendState, FriendWords> = {
  follow: { word: 'follow', act: 'follow', about: (name) => `follow ${name}` },
  following: { word: 'following', act: 'unfollow', about: (name) => `stop following ${name}` },
  unknown: { word: 'add friend', act: 'add friend', about: (name) => `add ${name} as a friend` },
  none: { word: 'send friend request', act: 'send friend request', about: (name) => `send ${name} a friend request` },
  asked: { word: 'accept request', act: 'accept request', about: (name) => `accept ${name}'s friend request` },
  added: { word: 'added', act: 'remove', about: (name) => `remove ${name}` },
  sent: { word: 'request sent', act: 'cancel request', about: (name) => `cancel friend request to ${name}` },
  friends: { word: 'friends', act: 'unfriend', about: (name) => `unfriend ${name}` }
};

export const SMALL_FRIEND_WORDS: Record<FriendState, string> = {
  follow: 'add friend',
  following: 'added',
  unknown: 'add friend',
  none: 'add friend',
  asked: 'accept',
  added: 'added',
  sent: 'request sent',
  friends: 'friend'
};

interface Pair {
  guest: boolean;
  added: boolean;
  addedYou: boolean | undefined;
}

export function friendState({ guest, added, addedYou }: Pair): FriendState {
  if (guest) return added ? 'following' : 'follow';
  if (addedYou === undefined) return added ? 'added' : 'unknown';
  if (added) return addedYou ? 'friends' : 'sent';
  return addedYou ? 'asked' : 'none';
}

const TOGETHER_MS = 5_000;

export function addedYouWords(at: number, yours: { followed_at: string } | undefined, known: boolean): string {
  if (!known) return 'added you as a friend';
  if (!yours) return 'sent you a friend request';
  const after = at - Date.parse(yours.followed_at);
  if (Math.abs(after) < TOGETHER_MS) return 'added you as a friend';
  return after > 0 ? 'accepted your friend request' : 'sent you a friend request';
}
