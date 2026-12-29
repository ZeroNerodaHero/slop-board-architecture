import type { Socials } from '@/infra/socials';

export interface OwnRead {
  bio?: string;
  avatar?: number | null;
  socials?: Socials;
  rev?: number;
}
export type OwnAsk = 'card' | 'page';
type Hear = (read: OwnRead) => void;

type Asks = (name: string, what: OwnAsk, early: boolean) => Hear | null;

const listeners = new Set<Asks>();

export function onOwnReads(asks: Asks) {
  listeners.add(asks);
}

export function askOwn(name: string, what: OwnAsk = 'card'): Hear {
  const hears = [...listeners].map((asks) => asks(name, what, false) ?? ((read: OwnRead) => asks(name, what, true)?.(read)));
  return (read) => {
    for (const hear of hears) hear(read);
  };
}

export async function pageOf<T extends OwnRead>(name: string, ask: () => Promise<T>): Promise<T> {
  const hear = askOwn(name, 'page');
  const page = await ask();
  hear({ avatar: page.avatar, socials: page.socials, rev: page.rev });
  return page;
}
