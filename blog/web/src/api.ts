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
};

export async function listPosts(): Promise<PostCard[]> {
  const res = await fetch('/api/posts');
  if (!res.ok) throw new Error('list failed');
  return res.json();
}

export async function getPost(slug: string): Promise<Post> {
  const res = await fetch(`/api/posts/${encodeURIComponent(slug)}`);
  if (!res.ok) throw new Error('post missing');
  return res.json();
}