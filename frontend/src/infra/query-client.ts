import { QueryClient } from '@tanstack/react-query';

import { NoAnswer } from '@/infra/ask-beside';

export const onceMore = (count: number, err: unknown): boolean => count < 1 && !(err instanceof NoAnswer);

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: onceMore } } });

export const TAB_LONG = { gcTime: Infinity } as const;
