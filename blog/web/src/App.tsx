import { useEffect, useMemo, useState } from 'react';

import { getPost, listPosts, type Post } from './api';
import { cn } from './cn';
import { Prose } from './Prose';
import { ThemeToggle } from './theme';

type Route = { kind: 'home' } | { kind: 'post'; slug: string };

function routeOf(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/') return { kind: 'home' };
  return { kind: 'post', slug: decodeURIComponent(p.slice(1)) };
}

function tagFromUrl(): string | null {
  const tag = new URLSearchParams(window.location.search).get('tag');
  return tag ? tag.toLowerCase() : null;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : '');

export function App() {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.pathname));
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [post, setPost] = useState<Post | null>(null);
  const [err, setErr] = useState(false);
  const [tag, setTag] = useState<string | null>(() => tagFromUrl());

  useEffect(() => {
    const sync = () => {
      setRoute(routeOf(window.location.pathname));
      setTag(tagFromUrl());
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    setErr(false);
    if (route.kind === 'home') {
      setPost(null);
      listPosts()
        .then(setPosts)
        .catch(() => setErr(true));
      document.title = 'nodentity blog';
      return;
    }
    setPosts(null);
    getPost(route.slug)
      .then((p) => {
        setPost(p);
        document.title = p.title + ' · nodentity blog';
        setMeta(p.title, p.description, '/' + p.slug);
      })
      .catch(() => setErr(true));
  }, [route]);

  const go = (path: string) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname === window.location.pathname && url.search === window.location.search) return;
    window.history.pushState(null, '', url.pathname + url.search + url.hash);
    setRoute(routeOf(url.pathname));
    setTag(tagFromUrl());
    if (!url.hash) window.scrollTo(0, 0);
  };

  return (
    <div
      className={cn(
        'mx-auto flex min-h-dvh w-full flex-col gap-6 px-4 py-8 md:px-6',
        route.kind === 'home' ? 'max-w-6xl' : 'max-w-3xl'
      )}
    >
      <header className="flex items-center justify-between gap-4 border-b border-primaryStroke pb-4">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            go('/');
          }}
          className="flex items-center gap-2 text-lg font-semibold text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          <img src="/icon-192.png" alt="" draggable={false} className="h-7 w-7 shrink-0" />
          nodentity blog
        </a>
        <ThemeToggle />
      </header>
      {err && <p className="text-sm text-decrease">could not load posts</p>}
      {route.kind === 'home' && posts && <Feed posts={posts} tag={tag} go={go} />}
      {route.kind === 'post' && post && (
        <>
          <div className="flex flex-col gap-2">
            <h1 className="text-3xl font-semibold">{post.title}</h1>
            {post.description && <p className="text-textSecondary">{post.description}</p>}
            <p className="text-xs text-textTertiary">
              {day(post.published_at)}
              {post.author ? ' · ' + post.author : ''}
            </p>
            <TagChips tags={post.tags} go={go} />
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

type Go = (path: string) => void;

function TagChips({ tags, go }: { tags: string[]; go: Go }) {
  if (tags.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {tags.map((t) => (
        <li key={t}>
          <a
            href={'/?tag=' + encodeURIComponent(t)}
            onClick={(e) => {
              e.preventDefault();
              go('/?tag=' + encodeURIComponent(t));
            }}
            className="inline-flex h-6 items-center rounded-control border border-primaryStroke px-2 text-xs text-textSecondary hover:border-primaryBlue hover:text-primaryBlue"
          >
            {t}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Feed({ posts, tag, go }: { posts: Post[]; tag: string | null; go: Go }) {
  const shown = useMemo(() => (tag ? posts.filter((p) => p.tags.includes(tag)) : posts), [posts, tag]);
  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of posts) for (const t of p.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [posts]);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    if (shown.length === 0) {
      setCurrent(null);
      return;
    }
    setCurrent(shown[0]!.slug);
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting);
        const first = shown.find((p) => seen.get('post-' + p.slug));
        if (first) setCurrent(first.slug);
      },
      { rootMargin: '-10% 0px -60% 0px' }
    );
    for (const p of shown) {
      const el = document.getElementById('post-' + p.slug);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [shown]);

  useEffect(() => {
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (!hash) return;
    const el = document.getElementById('post-' + hash);
    if (el) el.scrollIntoView();
  }, [shown]);

  const pick = (next: string | null) => go(next ? '/?tag=' + encodeURIComponent(next) : '/');

  const jump = (slug: string) => {
    const el = document.getElementById('post-' + slug);
    if (!el) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search + '#' + slug);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setCurrent(slug);
  };

  const toc = (compact: boolean) => (
    <ol className={cn('flex gap-1', compact ? 'flex-row gap-2 overflow-x-auto' : 'flex-col')}>
      {shown.map((p) => (
        <li key={p.slug}>
          <a
            href={'#' + p.slug}
            aria-current={current === p.slug ? 'true' : undefined}
            onClick={(e) => {
              e.preventDefault();
              jump(p.slug);
            }}
            className={cn(
              'block text-sm',
              compact ? 'whitespace-nowrap rounded-control border px-2 py-1' : 'border-l-2 py-1 pl-3',
              current === p.slug ? 'border-primaryBlue text-primaryBlue' : 'border-primaryStroke text-textSecondary hover:text-textPrimary'
            )}
          >
            <span className="block truncate">{p.title}</span>
            <span className="block text-xs text-textTertiary">{day(p.published_at)}</span>
          </a>
        </li>
      ))}
    </ol>
  );

  const tagList = (
    <ul className="flex flex-wrap gap-1.5 lg:flex-col lg:items-start">
      {tags.map(([t, n]) => (
        <li key={t}>
          <button
            type="button"
            aria-pressed={tag === t}
            onClick={() => pick(tag === t ? null : t)}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-control border px-2 text-xs',
              tag === t
                ? 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue'
                : 'border-primaryStroke text-textSecondary hover:border-secondaryStroke hover:text-textPrimary'
            )}
          >
            {t}
            <span className="tabular-nums text-textTertiary">{n}</span>
          </button>
        </li>
      ))}
      {tag && (
        <li>
          <button
            type="button"
            onClick={() => pick(null)}
            className="inline-flex h-7 items-center rounded-control border border-primaryStroke px-2 text-xs text-textSecondary hover:text-textPrimary"
          >
            clear
          </button>
        </li>
      )}
    </ul>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)_10rem] lg:gap-8">
      <aside className="hidden lg:block">
        <nav aria-label="posts" className="sticky top-8 flex max-h-[calc(100dvh-4rem)] flex-col gap-3 overflow-auto">
          <p className="text-xs font-semibold text-textTertiary">posts</p>
          {toc(false)}
        </nav>
      </aside>
      <div className="flex flex-col gap-2 lg:hidden">
        <nav aria-label="posts">{toc(true)}</nav>
        {tags.length > 0 && <nav aria-label="tags">{tagList}</nav>}
      </div>
      <main className="flex min-w-0 flex-col gap-12">
        {shown.length === 0 && <p className="text-sm text-textTertiary">{posts.length === 0 ? 'no posts yet' : 'no posts with this tag'}</p>}
        {shown.map((p) => (
          <article key={p.slug} id={'post-' + p.slug} className="flex scroll-mt-6 flex-col gap-4 border-b border-primaryStroke pb-10 last:border-b-0">
            <div className="flex flex-col gap-2">
              <h2 className="text-3xl font-semibold">
                <a
                  href={'/' + p.slug}
                  onClick={(e) => {
                    e.preventDefault();
                    go('/' + p.slug);
                  }}
                  className="hover:text-primaryBlue"
                >
                  {p.title}
                </a>
              </h2>
              {p.description && <p className="text-textSecondary">{p.description}</p>}
              <p className="text-xs text-textTertiary">
                {day(p.published_at)}
                {p.author ? ' · ' + p.author : ''}
              </p>
              <TagChips tags={p.tags} go={go} />
            </div>
            <Prose html={p.body_html} />
          </article>
        ))}
      </main>
      <aside className="hidden lg:block">
        {tags.length > 0 && (
          <nav aria-label="tags" className="sticky top-8 flex flex-col gap-3">
            <p className="text-xs font-semibold text-textTertiary">tags</p>
            {tagList}
          </nav>
        )}
      </aside>
    </div>
  );
}

function setMeta(title: string, description: string, path: string) {
  const url = window.location.origin + path;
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
    let el = document.querySelector('meta[' + attr + '="' + name + '"]') as HTMLMetaElement | null;
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, name);
      document.head.appendChild(el);
    }
    el.content = content;
  }
}
