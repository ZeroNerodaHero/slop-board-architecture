export function postPath(board: string, slug: string, post: { id: number; op: boolean }): string {
  return post.op ? `/board/${board}/${slug}` : `/board/${board}/${slug}/${post.id}`;
}

export function threadAtPost(path: string): string | null {
  const [, board, slug, no] = /^\/board\/([^/]+)\/([^/]+)\/(\d{1,15})\/?$/.exec(path) ?? [];
  if (!board || !slug || !no || slug === 'archive') return null;
  return `/board/${board}/${slug}#p${Number(no)}`;
}

export function openAtPost(place: Pick<Location, 'pathname' | 'search'>, history: Pick<History, 'state' | 'replaceState'>): void {
  const to = threadAtPost(place.pathname);
  if (!to) return;
  const [path, hash] = to.split('#');
  history.replaceState(history.state, '', `${path}${place.search}#${hash}`);
}

type Shared = 'shared' | 'copied' | 'failed' | 'closed';

const LEFT = new Set(['AbortError', 'InvalidStateError']);

export async function shareLink(url: string, copy: (text: string) => Promise<boolean>, share?: (data: ShareData) => Promise<void>): Promise<Shared> {
  if (share) {
    try {
      await share({ url });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && LEFT.has(err.name)) return 'closed';
    }
  }
  return (await copy(url)) ? 'copied' : 'failed';
}
