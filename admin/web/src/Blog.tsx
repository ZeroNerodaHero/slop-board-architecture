import { RiAddLine, RiCheckLine, RiDeleteBinLine, RiErrorWarningLine, RiEyeLine, RiImageAddLine, RiSaveLine } from '@remixicon/react';
import { type DragEvent, useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, call } from './api';
import { cn } from './cn';
import { groupImages } from './blog-images';
import { TagPicker } from './TagPicker';
import { Button, buttonClass, ConfirmDialog, ExternalLink, Notice, Tooltip } from './ui';

type Post = {
  id: string;
  slug: string;
  title: string;
  description: string;
  body_md: string;
  tags: string[];
  published_at: string | null;
  updated_at: string;
  author: string;
};

type Form = {
  title: string;
  slug: string;
  description: string;
  md: string;
  tags: string[];
};

const EMPTY: Form = { title: '', slug: '', description: '', md: '', tags: [] };

const TOOL = 'h-8 text-sm max-md:h-11';

const BLOG_SITE = 'https://blog.nodentity.xyz';

const blog = <T,>(path: string, init?: RequestInit) => call<T>(`/api/blog${path}`, init);

export function Blog({ onRefused }: { onRefused: () => void }) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [active, setActiveState] = useState<Post | 'new' | null>(null);
  const [form, setFormState] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<'idle' | 'saved' | 'failed'>('idle');
  const savedTimer = useRef<number | null>(null);
  const [drop, setDrop] = useState<Post | null>(null);
  const [relink, setRelink] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const saveTimer = useRef<number | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const previewFor = useRef<string | null>(null);
  const saveKey = useRef<() => void>(() => {});
  const flushRef = useRef<() => void>(() => {});
  const latest = useRef<Form>(EMPTY);
  const shown = useRef<Post | 'new' | null>(null);
  const { title, slug, description, md, tags } = form;

  const setActive = (p: Post | 'new' | null) => {
    shown.current = p;
    setActiveState(p);
  };

  const setForm = (next: Form) => {
    latest.current = next;
    setFormState(next);
  };

  const fail = useCallback(
    (e: unknown, fallback: string) => {
      if (e instanceof ApiError && e.status === 403) {
        onRefused();
        return;
      }
      setNotice(e instanceof ApiError ? e.message : fallback);
    },
    [onRefused]
  );

  const reload = useCallback(() => {
    setListFailed(false);
    blog<Post[]>('/posts')
      .then(setPosts)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 403) onRefused();
        else setListFailed(true);
      });
  }, [onRefused]);

  useEffect(reload, [reload]);

  useEffect(
    () => () => {
      if (savedTimer.current) window.clearTimeout(savedTimer.current);
      flushRef.current();
    },
    []
  );

  const flash = (state: 'saved' | 'failed') => {
    if (savedTimer.current) window.clearTimeout(savedTimer.current);
    setSaved(state);
    if (state === 'saved') savedTimer.current = window.setTimeout(() => setSaved('idle'), 1500);
  };

  const openId = () => {
    const p = shown.current;
    return p && p !== 'new' ? p.id : null;
  };

  const live = (id: string) => {
    const p = shown.current;
    return p && p !== 'new' && p.id === id && p.published_at ? p : null;
  };

  const save = async (id: string, quiet = false, moveLink = false) => {
    const f = latest.current;
    const was = live(id);
    const moved = Boolean(was && f.slug !== was.slug);
    if (moved && !quiet && !moveLink) {
      setRelink(id);
      return;
    }
    const out = was && moved && !moveLink ? was.slug : f.slug;
    setBusy(true);
    try {
      const p = await blog<Post>(`/posts/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ title: f.title, slug: out, description: f.description, body_md: f.md, tags: f.tags })
      });
      const open = shown.current;
      if (open && open !== 'new' && open.id === p.id) {
        setActive(p);
        if (moveLink && latest.current.slug !== p.slug) setForm({ ...latest.current, slug: p.slug });
      }
      setPosts((list) => list?.map((x) => (x.id === p.id ? p : x)) ?? list);
      if (quiet) setSaved('idle');
      else flash('saved');
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 403)) flash('failed');
      fail(e, 'save failed');
    } finally {
      setBusy(false);
    }
  };

  const flush = () => {
    if (!saveTimer.current) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const p = shown.current;
    if (p && p !== 'new') void save(p.id, true);
  };
  flushRef.current = flush;

  const scheduleSave = () => {
    const p = shown.current;
    if (!p || p === 'new') return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void save(p.id, true);
    }, 1500);
  };

  const edit = (patch: Partial<Form>, autosave = true) => {
    setForm({ ...latest.current, ...patch });
    if (autosave) scheduleSave();
  };

  const open = (p: Post | 'new') => {
    flush();
    setRelink(null);
    previewFor.current = null;
    setActive(p);
    setSaved('idle');
    if (p === 'new') {
      setForm(EMPTY);
      return;
    }
    setForm({ title: p.title, slug: p.slug, description: p.description, md: p.body_md, tags: p.tags ?? [] });
  };

  const insert = (before: string, after = '') => {
    const el = area.current;
    if (!el) return;
    const text = latest.current.md;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const chunk = text.slice(start, end);
    edit({ md: `${text.slice(0, start)}${before}${chunk}${after}${text.slice(end)}` });
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + before.length + chunk.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const upload = async (file: File) => {
    const p = shown.current;
    if (!p || p === 'new') {
      setNotice('save draft first');
      return;
    }
    try {
      const json = await blog<{ url: string }>('/media', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: await file.arrayBuffer()
      });
      if (openId() !== p.id) return;
      insert(`![${file.name}](${json.url})`);
    } catch (e) {
      fail(e, 'upload failed');
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const item = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'));
    const file = item?.getAsFile();
    if (!file) return;
    e.preventDefault();
    void upload(file);
  };

  const onDrop = (e: DragEvent) => {
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    void upload(file);
  };

  const create = async () => {
    const f = latest.current;
    if (!f.title.trim()) return;
    setBusy(true);
    try {
      const p = await blog<Post>('/posts', {
        method: 'POST',
        body: JSON.stringify({ title: f.title, description: f.description, body_md: f.md, slug: f.slug || undefined, tags: f.tags })
      });
      if (shown.current === 'new') {
        setActive(p);
        const typed = latest.current !== f;
        if (latest.current.slug === f.slug && latest.current.slug !== p.slug) setForm({ ...latest.current, slug: p.slug });
        if (typed) scheduleSave();
      }
      reload();
    } catch (e) {
      fail(e, 'create failed');
    } finally {
      setBusy(false);
    }
  };

  const togglePub = async (p: Post) => {
    const path = p.published_at ? 'unpublish' : 'publish';
    setBusy(true);
    try {
      const next = await blog<Post>(`/posts/${p.id}/${path}`, { method: 'POST' });
      const open = shown.current;
      if (open && open !== 'new' && open.id === p.id) setActive(next);
      reload();
    } catch (e) {
      fail(e, `${path} failed`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!drop) return;
    const open = shown.current;
    const isOpen = open && open !== 'new' && open.id === drop.id;
    if (isOpen && saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    setBusy(true);
    try {
      await blog<void>(`/posts/${drop.id}`, { method: 'DELETE' });
      if (isOpen && openId() === drop.id) setActive(null);
      setDrop(null);
      reload();
    } catch (e) {
      setDrop(null);
      fail(e, 'delete failed');
    } finally {
      setBusy(false);
    }
  };

  const keepLink = () => {
    const p = relink ? live(relink) : null;
    setRelink(null);
    if (p) edit({ slug: p.slug });
  };

  const moveLink = async () => {
    const id = relink;
    if (!id) return;
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    await save(id, false, true);
    setRelink(null);
  };

  saveKey.current = () => {
    if (!active || busy) return;
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (active === 'new') {
      if (title.trim()) void create();
      return;
    }
    void save(active.id);
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      saveKey.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const postKey = active === 'new' ? 'new' : (active?.id ?? null);

  useEffect(() => {
    if (!postKey) return;
    const switched = previewFor.current !== postKey && previewFor.current !== 'new';
    previewFor.current = postKey;
    if (switched) {
      setPreviewHtml('');
      setPreviewFailed(false);
    }
    let stale = false;
    const timer = window.setTimeout(
      () => {
        if (!md.trim()) {
          setPreviewHtml('');
          setPreviewFailed(false);
          return;
        }
        blog<{ html: string }>('/preview', { method: 'POST', body: JSON.stringify({ md }) })
          .then(({ html }) => {
            if (stale) return;
            setPreviewHtml(forAdmin(html));
            setPreviewFailed(false);
          })
          .catch((e: unknown) => {
            if (stale) return;
            if (e instanceof ApiError && e.status === 403) onRefused();
            else setPreviewFailed(true);
          });
      },
      switched ? 0 : 400
    );
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [md, postKey, onRefused]);

  useEffect(() => {
    if (previewRef.current) groupImages(previewRef.current);
  }, [previewHtml, active]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
      <aside className="flex w-full shrink-0 flex-col gap-2 lg:w-56">
        <Button variant="primary" size="sm" className="w-full" onClick={() => open('new')}>
          <RiAddLine aria-hidden size={16} />
          new post
        </Button>
        {!posts && !listFailed && <p className="text-sm text-textSecondary">loading</p>}
        {!posts && listFailed && (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-textSecondary">could not load posts</p>
            <Button size="sm" onClick={reload}>
              retry
            </Button>
          </div>
        )}
        {posts?.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={active !== 'new' && active?.id === p.id}
            onClick={() => open(p)}
            className={buttonClass(
              'secondary',
              'sm',
              cn(
                'h-auto w-full flex-col items-start gap-0 py-2 text-left font-normal max-md:h-auto',
                active !== 'new' && active?.id === p.id ? 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue hover:border-primaryBlue' : 'text-textSecondary'
              )
            )}
          >
            <span className="block max-w-full truncate font-semibold">{p.title || 'untitled'}</span>
            <span className="text-xs text-textTertiary">{p.published_at ? 'live' : 'draft'}</span>
          </button>
        ))}
      </aside>
      {active && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <input
              value={title}
              onChange={(e) => edit({ title: e.target.value })}
              placeholder="title"
              aria-label="title"
              className="h-10 min-w-[12rem] flex-1 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <input
              value={slug}
              onChange={(e) => edit({ slug: e.target.value }, !(active !== 'new' && active.published_at))}
              onBlur={() => {
                if (active !== 'new' && active.published_at && latest.current.slug !== active.slug) setRelink(active.id);
              }}
              placeholder="slug"
              aria-label="slug"
              className="h-10 w-40 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <input
              value={description}
              onChange={(e) => edit({ description: e.target.value })}
              placeholder="summary"
              aria-label="summary"
              className="h-10 min-w-[10rem] flex-1 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <TagPicker
              tags={tags}
              known={[...new Set((posts ?? []).flatMap((p) => p.tags ?? []))]}
              onChange={(next) => edit({ tags: next })}
            />
          </div>
          <div className="flex flex-wrap items-stretch gap-2">
            <Button size="sm" className={TOOL} onClick={() => insert('**', '**')}>
              bold
            </Button>
            <Button size="sm" className={TOOL} onClick={() => insert('*', '*')}>
              em
            </Button>
            <Button size="sm" className={TOOL} onClick={() => insert('`', '`')}>
              code
            </Button>
            <Button size="sm" className={TOOL} onClick={() => insert('## ')}>
              h2
            </Button>
            <Button size="sm" className={TOOL} onClick={() => insert('- ')}>
              list
            </Button>
            <Button size="sm" className={TOOL} onClick={() => insert('[](https://)')}>
              link
            </Button>
            <label className={buttonClass('secondary', 'sm', 'relative cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primaryBlue')}>
              <RiImageAddLine aria-hidden size={16} />
              image
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void upload(f);
                  e.target.value = '';
                }}
              />
            </label>
            {active === 'new' ? (
              <Button variant="primary" size="sm" className={TOOL} disabled={busy || !title.trim()} onClick={() => void create()}>
                create
              </Button>
            ) : (
              <>
                <Tooltip content={saved === 'failed' ? 'save failed' : null}>
                  <Button size="sm" aria-label={saved === 'failed' ? 'save failed' : undefined} className={cn(TOOL, saved === 'failed' && 'border-decrease/60 text-decrease')} disabled={busy} onClick={() => void save(active.id)}>
                    {saved === 'saved' ? <RiCheckLine aria-hidden size={16} /> : saved === 'failed' ? <RiErrorWarningLine aria-hidden size={16} /> : <RiSaveLine aria-hidden size={16} />}
                    save
                  </Button>
                </Tooltip>
                <Button size="sm" className={TOOL} onClick={() => void togglePub(active)}>
                  <RiEyeLine aria-hidden size={16} />
                  {active.published_at ? 'unpublish' : 'publish'}
                </Button>
                <Button size="sm" variant="outline-danger" className={TOOL} onClick={() => setDrop(active)}>
                  <RiDeleteBinLine aria-hidden size={16} />
                  delete
                </Button>
                {active.published_at && (
                  <ExternalLink
                    href={`${BLOG_SITE}/${active.slug}`}
                    className={buttonClass('secondary', 'sm')}
                  >
                    open live
                  </ExternalLink>
                )}
              </>
            )}
          </div>
          <div className="grid min-h-[24rem] flex-1 gap-3 lg:grid-cols-2">
            <textarea
              ref={area}
              value={md}
              onChange={(e) => edit({ md: e.target.value })}
              onPaste={onPaste}
              onDrop={onDrop}
              onDragOver={(e) => e.preventDefault()}
              className="min-h-[20rem] w-full resize-y rounded-panel border border-primaryStroke bg-backgroundSecondary p-3 font-code text-sm leading-relaxed focus-visible:border-primaryBlue focus-visible:outline-none"
            />
            <div className="relative min-h-[20rem]">
              <div
                ref={previewRef}
                className="prose-admin h-full min-h-[20rem] overflow-auto rounded-panel border border-primaryStroke bg-backgroundSecondary p-3"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
              {previewFailed && (
                <p role="status" className="absolute right-2 top-2 flex items-center gap-1 border border-decrease/60 bg-backgroundSecondary px-2 py-1 text-xs text-decrease">
                  <RiErrorWarningLine aria-hidden size={14} />
                  preview failed
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      {!active && <p className="text-sm text-textTertiary">pick or make a post</p>}
      <ConfirmDialog id="blog-drop" open={Boolean(drop)} heading="delete post?" yes="delete" no="keep" danger busy={busy} onYes={() => void remove()} onNo={() => setDrop(null)} />
      <ConfirmDialog id="blog-relink" open={Boolean(relink)} heading="change the link?" text="old links will stop working" yes="change link" no="keep old link" busy={busy} onYes={() => void moveLink()} onNo={keepLink} />
      <Notice id="blog-note" open={Boolean(notice)} text={notice ?? ''} onClose={() => setNotice(null)} />
    </div>
  );
}

function forAdmin(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (src.startsWith('/media/')) img.setAttribute('src', `/api/blog${src}`);
  }
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) continue;
    if (href.startsWith('/') && !href.startsWith('//')) a.setAttribute('href', `${BLOG_SITE}${href}`);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer nofollow');
  }
  return doc.body.innerHTML;
}
