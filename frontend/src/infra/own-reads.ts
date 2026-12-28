import type { Socials } from '@/infra/socials';

export interface OwnRead {
  bio?: string;
  avatar?: number | null;
  socials?: Socials;
}
export type OwnAsk = 'card' | 'page';
type Hear = (read: OwnRead) => void;

const listeners = new Set<(name: string, what: OwnAsk) => Hear | null>();

export function onOwnReads(asks: (name: string, what: OwnAsk) => Hear | null) {
  listeners.add(asks);
}

export function askOwn(name: string, what: OwnAsk = 'card'): Hear {
  const hears = [...listeners].flatMap((asks) => asks(name, what) ?? []);
  return (read) => {
    for (const hear of hears) hear(read);
  };
}

export async function pageOf<T extends OwnRead>(name: string, ask: () => Promise<T>): Promise<T> {
  const hear = askOwn(name, 'page');
  const page = await ask();
  hear({ avatar: page.avatar, socials: page.socials });
  return page;
}
