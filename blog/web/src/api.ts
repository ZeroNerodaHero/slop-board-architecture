export type PostCard = {
  slug: string;
  title: string;
  description: string;
  published_at: string | null;
  updated_at: string;
};

export type Post = PostCard & {
  body_html: string;
  author: string;
  tags: string[];
};

export class NotFound extends Error {}

export async function listPosts(): Promise<Post[]> {
  const res = await fetch('/api/posts');
  if (!res.ok) throw new Error('list failed');
  const rows = (await res.json()) as Post[];
  return rows.map((row) => ({ ...row, tags: row.tags ?? [] }));
}

export async function getPost(slug: string): Promise<Post> {
  const res = await fetch('/api/posts/' + encodeURIComponent(slug));
  if (res.status === 404) throw new NotFound('post missing');
  if (!res.ok) throw new Error('post failed');
  const row = (await res.json()) as Post;
  return { ...row, tags: row.tags ?? [] };
}
