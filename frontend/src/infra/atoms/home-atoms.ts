import { api, type Trending } from '@/infra/api';
import { onPrefetch, prefetch, takePrefetched } from '@/infra/prefetch';

export const homeGroups = () => takePrefetched<Trending>('home:trending')?.answer ?? api.trendingGroups();

onPrefetch('home', () => {
  prefetch('home:trending', null, 'drop', () => api.trendingGroups());
});
