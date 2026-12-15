import { RiAddLine, RiDeleteBinLine, RiEyeLine, RiImageAddLine, RiSaveLine } from '@remixicon/react';
import { type DragEvent, useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, call } from './api';
import { cn } from './cn';
import { groupImages } from './blog-images';
import { TagPicker } from './TagPicker';
import { Button, ConfirmDialog, Notice } from './ui';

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

const TOOL = 'h-8 text-sm max-md:h-11';

const blog = <T,>(path: string, init?: RequestInit) => call<T>(`/api/blog${path}`, init);

export function Blog({ onRefused }: { onRefused: () => void }) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [active, setActive] = useState<Post | 'new' | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [md, setMd] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [drop, setDrop] = useState<Post | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const saveTimer = useRef<number | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const saveKey = useRef<() => void>(() => {});

  const reload = useCallback(() => {
    blog<Post[]>('/posts')
      .then(setPosts)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 403) onRefused();
        setPosts([]);
      });
  }, [onRefused]);

  useEffect(reload, [reload]);

  const open = (p: Post | 'new') => {
    setActive(p);
    if (p === 'new') {
      setTitle('');
      setSlug('');
      setDescription('');
      setMd('');
      setTags([]);
      return;
    }
    setTitle(p.title);
    setSlug(p.slug);
    setDescription(p.description);
    setMd(p.body_md);
    setTags(p.tags ?? []);
  };

  const insert = (before: string, after = '') => {
    const el = area.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const chunk = md.slice(start, end);
    const next = `${md.slice(0, start)}${before}${chunk}${after}${md.slice(end)}`;
    setMd(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + before.length + chunk.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const upload = async (file: File) => {
    if (!active || active === 'new') {
      setNotice('save draft first');
      return;
    }
    const data = await file.arrayBuffer();
    const res = await fetch('/api/blog/media', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: data
    });
    if (!res.ok) {
      setNotice('upload failed');
      return;
    }
    const json = (await res.json()) as { url: string };
    insert(`![${file.name}](${json.url})`);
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

  const scheduleSave = () => {
    if (!active || active === 'new') return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void save(active.id, true);
    }, 1500);
  };

  const save = async (id: string, quiet = false) => {
    setBusy(true);
    try {
      const p = await blog<Post>(`/posts/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ title, slug, description, body_md: md, tags })
      });
      setActive(p);
      reload();
      if (!quiet) setNotice('saved');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) onRefused();
      else setNotice('save failed');
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const p = await blog<Post>('/posts', {
        method: 'POST',
        body: JSON.stringify({ title, description, body_md: md, slug: slug || undefined, tags })
      });
      setActive(p);
      reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) onRefused();
      else setNotice('create failed');
    } finally {
      setBusy(false);
    }
  };

  const togglePub = async (p: Post) => {
    const path = p.published_at ? 'unpublish' : 'publish';
    try {
      const next = await blog<Post>(`/posts/${p.id}/${path}`, { method: 'POST' });
      if (active && active !== 'new' && active.id === p.id) setActive(next);
      reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) onRefused();
    }
  };

  const remove = async () => {
    if (!drop) return;
    try {
      await blog<void>(`/posts/${drop.id}`, { method: 'DELETE' });
      if (active && active !== 'new' && active.id === drop.id) setActive(null);
      setDrop(null);
      reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) onRefused();
    }
  };

  saveKey.current = () => {
    if (!active || busy) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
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

  const previewHtml = preview(md);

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
        {!posts && <p className="text-sm text-textSecondary">loading</p>}
        {posts?.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => open(p)}
            className={cn(
              'rounded-control border px-3 py-2 text-left text-sm',
              active !== 'new' && active?.id === p.id
                ? 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue'
                : 'border-primaryStroke text-textSecondary hover:bg-backgroundTertiary'
            )}
          >
            <span className="block truncate font-semibold">{p.title || 'untitled'}</span>
            <span className="text-xs text-textTertiary">{p.published_at ? 'live' : 'draft'}</span>
          </button>
        ))}
      </aside>
      {active && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                scheduleSave();
              }}
              placeholder="title"
              className="h-10 min-w-[12rem] flex-1 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <input
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value);
                scheduleSave();
              }}
              placeholder="slug"
              className="h-10 w-40 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <input
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                scheduleSave();
              }}
              placeholder="seo line"
              className="h-10 min-w-[10rem] flex-1 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <TagPicker
              tags={tags}
              known={[...new Set((posts ?? []).flatMap((p) => p.tags ?? []))]}
              onChange={(next) => {
                setTags(next);
                scheduleSave();
              }}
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
            <label className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm font-semibold text-textPrimary hover:border-secondaryStroke hover:bg-backgroundTertiary max-md:h-11">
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
                <Button size="sm" className={TOOL} disabled={busy} onClick={() => void save(active.id)}>
                  <RiSaveLine aria-hidden size={16} />
                  save
                </Button>
                <Button size="sm" className={TOOL} onClick={() => void togglePub(active)}>
                  <RiEyeLine aria-hidden size={16} />
                  {active.published_at ? 'unpublish' : 'publish'}
                </Button>
                <Button size="sm" variant="outline-danger" className={TOOL} onClick={() => setDrop(active)}>
                  <RiDeleteBinLine aria-hidden size={16} />
                  delete
                </Button>
                {active.published_at && (
                  <a
                    href={`https://blog.nodentity.xyz/${active.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm font-semibold text-textPrimary hover:border-secondaryStroke hover:bg-backgroundTertiary max-md:h-11"
                  >
                    open live
                  </a>
                )}
              </>
            )}
          </div>
          <div className="grid min-h-[24rem] flex-1 gap-3 lg:grid-cols-2">
            <textarea
              ref={area}
              value={md}
              onChange={(e) => {
                setMd(e.target.value);
                scheduleSave();
              }}
              onPaste={onPaste}
              onDrop={onDrop}
              onDragOver={(e) => e.preventDefault()}
              className="min-h-[20rem] w-full resize-y rounded-panel border border-primaryStroke bg-backgroundSecondary p-3 font-code text-sm leading-relaxed focus-visible:border-primaryBlue focus-visible:outline-none"
            />
            <div
              ref={previewRef}
              className="prose-admin min-h-[20rem] overflow-auto rounded-panel border border-primaryStroke bg-backgroundSecondary p-3 text-sm"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          </div>
        </div>
      )}
      {!active && <p className="text-sm text-textTertiary">pick or make a post</p>}
      <ConfirmDialog id="blog-drop" open={Boolean(drop)} heading="delete post?" yes="delete" no="keep" danger busy={busy} onYes={() => void remove()} onNo={() => setDrop(null)} />
      <Notice id="blog-note" open={Boolean(notice)} text={notice ?? ''} onClose={() => setNotice(null)} />
    </div>
  );
}

function preview(md: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const blocks = md.split(/```/);
  let html = '';
  blocks.forEach((block, i) => {
    if (i % 2 === 1) {
      const nl = block.indexOf('\n');
      const lang = nl === -1 ? '' : block.slice(0, nl).trim();
      const code = nl === -1 ? block : block.slice(nl + 1);
      html += `<pre><code class="language-${esc(lang)}">${esc(code)}</code></pre>`;
      return;
    }
    html += esc(block)
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^# (.+)$/gm, '<h1>$1</h1>')
      .replace(/!\[([^\]]*)\]\((\/media\/[^)]+)\)/g, '<img src="/api/blog$2" alt="$1" />')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n\n/g, '</p><p>')
      .replace(/^/, '<p>')
      .replace(/$/, '</p>');
  });
  return html;
}