import { atom } from 'jotai';

import type { Socials } from '@/infra/socials';

export const savedSocialsAtom = atom<Record<string, Socials>>({});
