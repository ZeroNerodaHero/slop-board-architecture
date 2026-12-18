import { RiRssLine } from '@remixicon/react';
import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';

import { getPost, listPosts, NotFound, type Post } from './api';
import { cn } from './cn';
import { Prose } from './Prose';
import { ThemeToggle } from './theme';
import { buttonClass } from './ui';

type Route = { kind: 'home' } | { kind: 'post'; slug: string };

function routeOf(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/') return { kind: 'home' };
  return { kind: 'post', slug: decodeURIComponent(p.slice(1)) };
}

function sameRoute(a: Route, b: Route): boolean {
  if (a.kind === 'home' || b.kind === 'home') return a.kind === b.kind;
  return a.slug === b.slug;
}

function tagFromUrl(): string | null {
  const tag = new URLSearchParams(window.location.search).get('tag');
  return tag ? tag.toLowerCase() : null;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : '');

const SITE = 'nodentity blog';
const ABOUT = 'tech writing from nodentity';
const DAY_MS = 86_400_000;

function readTime(html: string): string {
  const words = html
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 230)) + ' min read';
}

function updatedLater(post: Post): boolean {
  if (!post.published_at) return false;
  return new Date(post.updated_at).getTime() - new Date(post.published_at).getTime() > DAY_MS;
}

function saveScroll() {
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  window.history.replaceState({ ...state, y: window.scrollY }, '');
}

function savedScroll(): number | null {
  const y = (window.history.state as { y?: unknown } | null)?.y;
  return typeof y === 'number' ? y : null;
}

function holdScroll(apply: () => void): () => void {
  apply();
  const pending = [...document.images].filter((img) => !img.complete);
  if (pending.length === 0) return () => {};
  const stops = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const stop = () => {
    window.clearTimeout(timer);
    for (const img of pending) {
      img.removeEventListener('load', apply);
      img.removeEventListener('error', apply);
    }
    for (const name of stops) window.removeEventListener(name, stop);
  };
  for (const img of pending) {
    img.addEventListener('load', apply);
    img.addEventListener('error', apply);
  }
  for (const name of stops) window.addEventListener(name, stop, { passive: true });
  const timer = window.setTimeout(stop, 4000);
  return stop;
}

type Failure = 'missing' | 'failed';

export function App() {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.pathname));
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [post, setPost] = useState<Post | null>(null);
  const [err, setErr] = useState<Failure | null>(null);
  const [tag, setTag] = useState<string | null>(() => tagFromUrl());
  const [attempt, setAttempt] = useState(0);
  const [restore, setRestore] = useState(0);
  const restoreY = useRef<number | null>(savedScroll());

  const shownPost =
    route.kind === 'post'
      ? post?.slug === route.slug
        ? post
        : (posts?.find((p) => p.slug === route.slug) ?? null)
      : null;

  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    const sync = () => {
      const next = routeOf(window.location.pathname);
      setRoute((prev) => (sameRoute(prev, next) ? prev : next));
      setTag(tagFromUrl());
      restoreY.current = savedScroll();
      setRestore((n) => n + 1);
    };
    let timer = 0;
    const onScroll = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        saveScroll();
      }, 200);
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('pagehide', saveScroll);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('popstate', sync);
      window.removeEventListener('pagehide', saveScroll);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  useEffect(() => {
    let live = true;
    setErr(null);
    const fail = (e: unknown) => {
      if (live) setErr(e instanceof NotFound ? 'missing' : 'failed');
    };
    if (route.kind === 'home') {
      if (!posts) {
        listPosts()
          .then((rows) => {
            if (live) setPosts(rows);
          })
          .catch(fail);
      }
    } else if (!shownPost) {
      getPost(route.slug)
        .then((p) => {
          if (live) setPost(p);
        })
        .catch(fail);
    }
    return () => {
      live = false;
    };
  }, [route, attempt]);

  useEffect(() => {
    if (route.kind === 'home') {
      document.title = SITE;
      setMeta(SITE, ABOUT, '/', 'website');
    } else if (shownPost) {
      document.title = shownPost.title + ' · ' + SITE;
      setMeta(shownPost.title, shownPost.description || ABOUT, '/' + shownPost.slug, 'article');
    } else {
      document.title = err === 'missing' ? 'post not found · ' + SITE : SITE;
      setMeta(SITE, ABOUT, '/', 'website');
    }
  }, [route, shownPost, err]);

  const ready = route.kind === 'home' ? !!posts : !!shownPost;

  useEffect(() => {
    if (!ready) return;
    const y = restoreY.current;
    restoreY.current = null;
    if (y !== null) return holdScroll(() => window.scrollTo(0, y));
    const hash = route.kind === 'home' ? decodeURIComponent(window.location.hash.slice(1)) : '';
    if (!hash) {
      window.scrollTo(0, 0);
      return;
    }
    return holdScroll(() => document.getElementById('post-' + hash)?.scrollIntoView());
  }, [ready, route, restore]);

  const loading = !err && !ready;

  const go = (path: string) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname === window.location.pathname && url.search === window.location.search) return;
    saveScroll();
    window.history.pushState(null, '', url.pathname + url.search + url.hash);
    restoreY.current = null;
    setRoute(routeOf(url.pathname));
    setTag(tagFromUrl());
    if (!url.hash) window.scrollTo(0, 0);
  };

  const home = (e: MouseEvent) => {
    e.preventDefault();
    go('/');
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
          onClick={home}
          className="flex min-h-11 min-w-0 items-center gap-2 text-lg font-semibold text-textPrimary hover:text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          <img src="/icon-192.png" alt="" draggable={false} className="h-7 w-7 shrink-0" />
          <span className="truncate">{SITE}</span>
        </a>
        <ThemeToggle />
      </header>
      {err === 'missing' && (
        <div id="blog-missing" className="flex min-h-[50dvh] flex-col items-center justify-center gap-3 text-center">
          <p className="text-sm text-textSecondary">post not found</p>
        </div>
      )}
      {err === 'failed' && (
        <div id="blog-error" className="flex min-h-[50dvh] flex-col items-center justify-center gap-3 text-center">
          <p className="text-sm text-decrease">{route.kind === 'home' ? 'could not load posts' : 'could not load this post'}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className={buttonClass('h-9 px-3 max-md:h-11')}>
            try again
          </button>
        </div>
      )}
      {loading && <Loading />}
      {route.kind === 'home' && posts && <Feed posts={posts} tag={tag} go={go} />}
      {shownPost && (
        <>
          <div className="flex flex-col gap-2">
            <h1 className="break-words text-3xl font-semibold">{shownPost.title}</h1>
            {shownPost.description && <p className="text-textSecondary">{shownPost.description}</p>}
            <p className="text-xs text-textTertiary">
              {day(shownPost.published_at)}
              {' · ' + readTime(shownPost.body_html)}
              {updatedLater(shownPost) ? ' · updated ' + day(shownPost.updated_at) : ''}
              {shownPost.author ? ' · ' + shownPost.author : ''}
            </p>
            <TagChips tags={shownPost.tags} go={go} />
          </div>
          <Prose html={shownPost.body_html} />
        </>
      )}
      <footer className="mt-auto flex border-t border-primaryStroke pt-4">
        <a href="/feed.xml" className={buttonClass('h-8 px-3 max-md:h-11')}>
          <RiRssLine aria-hidden size={14} />
          rss
        </a>
      </footer>
    </div>
  );
}

type Go = (path: string) => void;

function Loading() {
  return (
    <div id="blog-loading" role="status" aria-busy="true" aria-label="loading" className="flex min-h-[50dvh] flex-col gap-4">
      <div className="h-9 w-2/3 animate-pulse rounded-card bg-backgroundSecondary motion-reduce:animate-none" />
      <div className="h-4 w-1/3 animate-pulse rounded-card bg-backgroundSecondary motion-reduce:animate-none" />
      <div className="h-48 w-full animate-pulse rounded-card bg-backgroundSecondary motion-reduce:animate-none" />
    </div>
  );
}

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

function Toc({ shown, compact }: { shown: Post[]; compact: boolean }) {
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

  const jump = (slug: string) => {
    const el = document.getElementById('post-' + slug);
    if (!el) return;
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + '#' + slug);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setCurrent(slug);
  };

  return (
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
}

function Feed({ posts, tag, go }: { posts: Post[]; tag: string | null; go: Go }) {
  const shown = useMemo(() => (tag ? posts.filter((p) => p.tags.includes(tag)) : posts), [posts, tag]);
  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of posts) for (const t of p.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [posts]);

  const pick = (next: string | null) => go(next ? '/?tag=' + encodeURIComponent(next) : '/');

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
    </ul>
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[13rem_minmax(0,1fr)_10rem] lg:gap-8">
      <aside className="hidden lg:block">
        <nav aria-label="posts" className="sticky top-8 flex max-h-[calc(100dvh-4rem)] flex-col gap-3 overflow-auto">
          <p className="text-xs font-semibold text-textTertiary">posts</p>
          <Toc shown={shown} compact={false} />
        </nav>
      </aside>
      <div className="flex flex-col gap-2 lg:hidden">
        <nav aria-label="posts"><Toc shown={shown} compact /></nav>
        {tags.length > 0 && <nav aria-label="tags">{tagList}</nav>}
      </div>
      <main className="flex min-w-0 flex-col gap-12">
        {shown.length === 0 && posts.length === 0 && <p className="text-sm text-textTertiary">no posts yet</p>}
        {shown.length === 0 && posts.length > 0 && (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-textTertiary">no posts with this tag</p>
            <a
              id="blog-all-posts"
              href="/"
              onClick={(e) => {
                e.preventDefault();
                pick(null);
              }}
              className={buttonClass('h-9 px-3 max-md:h-11')}
            >
              show all posts
            </a>
          </div>
        )}
        {shown.map((p) => (
          <article key={p.slug} id={'post-' + p.slug} className="flex scroll-mt-6 flex-col gap-4 border-b border-primaryStroke pb-10 last:border-b-0">
            <div className="flex flex-col gap-2">
              <h2 className="break-words text-3xl font-semibold">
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

function setMeta(title: string, description: string, path: string, type: 'website' | 'article') {
  const pairs: [string, string][] = [
    ['description', description],
    ['og:description', description],
    ['og:title', title],
    ['og:url', window.location.origin + path],
    ['og:type', type]
  ];
  for (const [name, content] of pairs) {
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
