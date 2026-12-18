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
  const [saved, setSaved] = useState<'idle' | 'saved' | 'failed'>('idle');
  const savedTimer = useRef<number | null>(null);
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

  useEffect(
    () => () => {
      if (savedTimer.current) window.clearTimeout(savedTimer.current);
    },
    []
  );

  const flash = (state: 'saved' | 'failed') => {
    if (savedTimer.current) window.clearTimeout(savedTimer.current);
    setSaved(state);
    if (state === 'saved') savedTimer.current = window.setTimeout(() => setSaved('idle'), 1500);
  };

  const open = (p: Post | 'new') => {
    setActive(p);
    setSaved('idle');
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
      setPosts((list) => list?.map((x) => (x.id === p.id ? p : x)) ?? list);
      if (quiet) setSaved('idle');
      else flash('saved');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) onRefused();
      else flash('failed');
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
              onChange={(e) => {
                setTitle(e.target.value);
                scheduleSave();
              }}
              placeholder="title"
              aria-label="title"
              className="h-10 min-w-[12rem] flex-1 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <input
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value);
                scheduleSave();
              }}
              placeholder="slug"
              aria-label="slug"
              className="h-10 w-40 rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm"
            />
            <input
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                scheduleSave();
              }}
              placeholder="summary"
              aria-label="summary"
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
                    href={`https://blog.nodentity.xyz/${active.slug}`}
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
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer nofollow">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n\n/g, '</p><p>')
      .replace(/^/, '<p>')
      .replace(/$/, '</p>');
  });
  return html;
}