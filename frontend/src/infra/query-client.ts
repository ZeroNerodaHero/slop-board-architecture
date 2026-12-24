import { QueryClient } from '@tanstack/react-query';

import { NoAnswer } from '@/infra/ask-beside';

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: (count, err) => count < 1 && !(err instanceof NoAnswer) } } });
