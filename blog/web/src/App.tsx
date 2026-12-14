import { useEffect, useState } from 'react';

import { getPost, listPosts, type Post, type PostCard } from './api';
import { Prose } from './Prose';
import { ThemeToggle } from './theme';

type Route = { kind: 'home' } | { kind: 'post'; slug: string };

function routeOf(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/') return { kind: 'home' };
  return { kind: 'post', slug: decodeURIComponent(p.slice(1)) };
}

export function App() {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.pathname));
  const [cards, setCards] = useState<PostCard[] | null>(null);
  const [post, setPost] = useState<Post | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    const sync = () => setRoute(routeOf(window.location.pathname));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    setErr(false);
    if (route.kind === 'home') {
      setPost(null);
      listPosts()
        .then(setCards)
        .catch(() => setErr(true));
      document.title = 'nodentity blog';
      return;
    }
    setCards(null);
    getPost(route.slug)
      .then((p) => {
        setPost(p);
        document.title = `${p.title} · nodentity blog`;
        setMeta(p.title, p.description, `/${p.slug}`);
      })
      .catch(() => setErr(true));
  }, [route]);

  const go = (path: string) => {
    if (window.location.pathname === path) return;
    window.history.pushState(null, '', path);
    setRoute(routeOf(path));
    window.scrollTo(0, 0);
  };

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-6 px-4 py-8 md:px-6">
      <header className="flex items-center justify-between gap-4 border-b border-primaryStroke pb-4">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            go('/');
          }}
          className="text-lg font-semibold text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          nodentity blog
        </a>
        <ThemeToggle />
      </header>
      {err && <p className="text-sm text-decrease">could not load posts</p>}
      {route.kind === 'home' && cards && (
        <ul className="flex flex-col gap-4">
          {cards.length === 0 && <p className="text-sm text-textTertiary">no posts yet</p>}
          {cards.map((c) => (
            <li key={c.slug}>
              <a
                href={`/${c.slug}`}
                onClick={(e) => {
                  e.preventDefault();
                  go(`/${c.slug}`);
                }}
                className="group block rounded-panel border border-primaryStroke bg-backgroundSecondary p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
              >
                <h2 className="text-lg font-semibold text-textPrimary group-hover:text-primaryBlue">{c.title}</h2>
                {c.description && <p className="mt-2 text-sm text-textSecondary">{c.description}</p>}
                {c.published_at && (
                  <p className="mt-3 text-xs text-textTertiary">{new Date(c.published_at).toLocaleDateString()}</p>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
      {route.kind === 'post' && post && (
        <>
          <div className="flex flex-col gap-2">
            <h1 className="text-3xl font-semibold">{post.title}</h1>
            {post.description && <p className="text-textSecondary">{post.description}</p>}
            <p className="text-xs text-textTertiary">
              {post.published_at ? new Date(post.published_at).toLocaleDateString() : ''}
              {post.author ? ` · ${post.author}` : ''}
            </p>
          </div>
          <Prose html={post.body_html} />
        </>
      )}
      <footer className="mt-auto border-t border-primaryStroke pt-4 text-xs text-textTertiary">
        <a href="/feed.xml" className="text-primaryBlue hover:underline">
          rss
        </a>
      </footer>
    </div>
  );
}

function setMeta(title: string, description: string, path: string) {
  const url = `${window.location.origin}${path}`;
  let tag = document.querySelector('meta[property="og:title"]') as HTMLMetaElement | null;
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute('property', 'og:title');
    document.head.appendChild(tag);
  }
  tag.content = title;
  const pairs: [string, string][] = [
    ['description', description],
    ['og:description', description],
    ['og:title', title],
    ['og:url', url],
    ['og:type', 'article']
  ];
  for (const [name, content] of pairs) {
    if (!content) continue;
    const attr = name.startsWith('og:') ? 'property' : 'name';
    let el = document.querySelector(`meta[${attr}="${name}"]`) as HTMLMetaElement | null;
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, name);
      document.head.appendChild(el);
    }
    el.content = content;
  }
}