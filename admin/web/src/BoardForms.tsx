import { type FormEvent, useState } from 'react';

import { addBan, addNews, type BanAsk, type BanScope, type Board, type BoardFields, createBoard, type NewsFields, type NewsItem, patchBoard, patchNews } from './api';
import { changed, Field, plural, Slot, Toggle, useSubmit } from './board-kit';
import { cn } from './cn';
import { Button, ConfirmDialog, FIELD, Modal, Segmented } from './ui';

const AREA = cn(FIELD, 'h-auto min-h-16 resize-y py-2');

const NEW_BOARD: BoardFields = {
  title: '',
  description: '',
  belong: '',
  dont: '',
  note: '',
  hue: 210,
  slots: 150,
  bumpLimit: 300,
  postMax: 2000,
  strictSfw: false,
  autoArchive: true,
  siteModsOnly: false,
  category: ''
};

const CATEGORY_MAX = 32;

const tidy = (raw: string) => raw.trim().split(/\s+/).filter(Boolean).join(' ').toLowerCase();

const TEXTS = [
  { key: 'description', label: 'description' },
  { key: 'belong', label: 'what belongs' },
  { key: 'dont', label: "what doesn't" },
  { key: 'note', label: 'staff note, not shown on site' }
] as const;

const NUMBERS = [
  { key: 'hue', label: 'color', min: 0, max: 359 },
  { key: 'slots', label: 'max threads', min: 1, max: 100000 },
  { key: 'bumpLimit', label: 'bump limit', min: 1, max: 100000 },
  { key: 'postMax', label: 'max post length', min: 1, max: 8000 }
] as const;

const SWITCHES = [
  { key: 'strictSfw', label: 'strict sfw' },
  { key: 'autoArchive', label: 'auto archive' },
  { key: 'siteModsOnly', label: 'mods only' }
] as const;

type NumberKey = (typeof NUMBERS)[number]['key'];

function whole(s: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(s.trim())) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

function Footer({ form, busy, yes, ready, danger = false, onClose }: { form: string; busy: boolean; yes: string; ready: boolean; danger?: boolean; onClose: () => void }) {
  return (
    <>
      <Button size="md" disabled={busy} onClick={onClose}>
        cancel
      </Button>
      <Button type="submit" form={form} size="md" variant={danger ? 'outline-danger' : 'primary'} disabled={busy || !ready}>
        {yes}
      </Button>
    </>
  );
}

export function BoardForm({
  board,
  categories,
  onClose,
  onSaved,
  onRefused
}: {
  board: Board | null;
  categories: string[];
  onClose: () => void;
  onSaved: () => void;
  onRefused: () => void;
}) {
  const base = board ?? NEW_BOARD;
  const [slug, setSlug] = useState('');
  const [text, setText] = useState({ title: base.title, description: base.description, belong: base.belong, dont: base.dont, note: base.note });
  const [nums, setNums] = useState<Record<NumberKey, string>>({ hue: String(base.hue), slots: String(base.slots), bumpLimit: String(base.bumpLimit), postMax: String(base.postMax) });
  const [flags, setFlags] = useState({ strictSfw: base.strictSfw, autoArchive: base.autoArchive, siteModsOnly: base.siteModsOnly });
  const [category, setCategory] = useState(base.category ?? '');
  const [trimming, setTrimming] = useState(false);
  const { busy, error, run } = useSubmit(onRefused);

  const parsed = Object.fromEntries(NUMBERS.map((n) => [n.key, whole(nums[n.key], n.min, n.max)])) as Record<NumberKey, number | null>;
  const fields: BoardFields | null =
    text.title.trim() && NUMBERS.every((n) => parsed[n.key] !== null) && tidy(category).length <= CATEGORY_MAX
      ? { ...text, ...(parsed as Record<NumberKey, number>), ...flags, category: tidy(category) }
      : null;
  const patch = board && fields ? changed<BoardFields>({ ...board, category: board.category ?? '' }, fields) : null;
  const picks = [...new Set([...categories, ...(board?.category ? [board.category] : [])])];
  const slugOk = /^[a-z0-9]{1,32}$/.test(slug);
  const ready = Boolean(fields && (board ? patch && Object.keys(patch).length : slugOk));
  const hue = parsed.hue ?? base.hue;
  const extra = board && patch?.slots !== undefined ? board.threads - patch.slots : 0;

  const save = () => {
    setTrimming(false);
    if (!ready || busy || !fields) return;
    run(() => (board ? patchBoard(board.slug, patch ?? {}) : createBoard({ slug, ...fields })), onSaved);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy || !fields) return;
    if (extra > 0) setTrimming(true);
    else save();
  };

  return (
    <>
      <Modal
        id="board-form"
        open
        wide
        heading={board ? `edit /${board.slug}/` : 'new board'}
        busy={busy}
        onClose={onClose}
        footer={<Footer form="board-form-fields" busy={busy} yes={board ? 'save' : 'create'} ready={ready} onClose={onClose} />}
      >
        <form id="board-form-fields" onSubmit={submit} className="flex flex-col gap-3">
          {!board && (
            <Field label="slug">
              <input id="board-slug" value={slug} autoCapitalize="none" spellCheck={false} aria-invalid={slug !== '' && !slugOk} onChange={(e) => setSlug(e.target.value)} className={FIELD} />
            </Field>
          )}
          <Field label="title">
            <input id="board-title" value={text.title} onChange={(e) => setText({ ...text, title: e.target.value })} className={FIELD} />
          </Field>
          <Field label="category">
            <input
              id="board-category"
              value={category}
              placeholder="other"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={tidy(category).length > CATEGORY_MAX}
              onChange={(e) => setCategory(e.target.value)}
              className={FIELD}
            />
          </Field>
          {picks.length > 0 && (
            <span role="group" aria-label="pick a category" className="flex flex-wrap gap-2">
              {picks.map((c) => {
                const on = tidy(category) === c;
                return (
                  <Button
                    key={c}
                    id={`board-category-${c.replace(/[^a-z0-9]+/g, '-')}`}
                    aria-pressed={on}
                    variant={on ? 'outline' : 'secondary'}
                    onClick={() => setCategory(on ? '' : c)}
                  >
                    {c}
                  </Button>
                );
              })}
            </span>
          )}
          {TEXTS.map((t) => (
            <Field key={t.key} label={t.label}>
              <textarea id={`board-${t.key}`} rows={2} value={text[t.key]} onChange={(e) => setText({ ...text, [t.key]: e.target.value })} className={AREA} />
            </Field>
          ))}
          <div className="grid grid-cols-2 gap-3">
            {NUMBERS.map((n) => (
              <Field key={n.key} label={n.label}>
                <span className="flex items-center gap-2">
                  <input
                    id={`board-${n.key}`}
                    inputMode="numeric"
                    value={nums[n.key]}
                    aria-invalid={parsed[n.key] === null}
                    onChange={(e) => setNums({ ...nums, [n.key]: e.target.value })}
                    className={cn(FIELD, 'min-w-0')}
                  />
                  {n.key === 'hue' && <span aria-hidden className="h-11 w-11 shrink-0 rounded-control border border-primaryStroke" style={{ backgroundColor: `hsl(${hue} 70% 50%)` }} />}
                </span>
              </Field>
            ))}
          </div>
          {SWITCHES.map((s) => (
            <Toggle key={s.key} id={`board-${s.key}`} label={s.label} on={flags[s.key]} onPick={(on) => setFlags({ ...flags, [s.key]: on })} />
          ))}
          <Slot error={error} />
        </form>
      </Modal>
      <ConfirmDialog
        id="board-trim"
        open={trimming}
        heading={`archive ${plural(extra, 'thread')}?`}
        yes="archive"
        danger
        busy={busy}
        onYes={save}
        onNo={() => setTrimming(false)}
      />
    </>
  );
}

const BY = ['account', 'post'] as const;
const SCOPES: { scope: BanScope; label: string }[] = [
  { scope: 'poster', label: 'this poster' },
  { scope: 'net', label: 'their network' }
];
const EXPIRY = ['never', '1d', '7d', '30d'] as const;
const DAYS: Record<(typeof EXPIRY)[number], number> = { never: 0, '1d': 1, '7d': 7, '30d': 30 };
const DAY_MS = 86_400_000;

export function BanForm({ postId, onClose, onDone, onRefused }: { postId: number | null; onClose: () => void; onDone: () => void; onRefused: () => void }) {
  const [by, setBy] = useState<(typeof BY)[number]>(postId === null ? 'account' : 'post');
  const [name, setName] = useState('');
  const [post, setPost] = useState(postId === null ? '' : String(postId));
  const [scope, setScope] = useState<BanScope[]>(['poster']);
  const [reason, setReason] = useState('');
  const [expiry, setExpiry] = useState<(typeof EXPIRY)[number]>('never');
  const { busy, error, run } = useSubmit(onRefused);

  const postNum = whole(post, 1, Number.MAX_SAFE_INTEGER);
  const target = by === 'account' ? (name.trim() ? { user: name.trim() } : null) : postNum !== null && scope.length ? { postId: postNum, scope } : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!target || busy) return;
    const ask: BanAsk = { ...target, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(DAYS[expiry] ? { expiresAt: Date.now() + DAYS[expiry] * DAY_MS } : {}) };
    run(() => addBan(ask), onDone);
  };

  return (
    <Modal id="ban-form" open heading="add ban" busy={busy} onClose={onClose} footer={<Footer form="ban-form-fields" busy={busy} yes="ban" danger ready={Boolean(target)} onClose={onClose} />}>
      <form id="ban-form-fields" onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex justify-center">
          <Segmented id="ban-by" label="ban by" value={by} options={BY} onPick={setBy} />
        </div>
        <div className="grid">
          <div className={cn('flex flex-col gap-3 [grid-area:1/1]', by !== 'account' && 'invisible')}>
            <Field label="name">
              <input id="ban-name" value={name} autoCapitalize="none" spellCheck={false} onChange={(e) => setName(e.target.value)} className={FIELD} />
            </Field>
          </div>
          <div className={cn('flex flex-col gap-3 [grid-area:1/1]', by !== 'post' && 'invisible')}>
            <Field label="post id">
              <input id="ban-post" inputMode="numeric" value={post} aria-invalid={post !== '' && postNum === null} onChange={(e) => setPost(e.target.value)} className={FIELD} />
            </Field>
            <div role="group" aria-labelledby="ban-scope-label" className="flex flex-col gap-1 text-left">
              <span id="ban-scope-label" className="text-xs font-semibold text-textTertiary">
                ban who
              </span>
              <span className="flex flex-wrap gap-2">
                {SCOPES.map(({ scope: s, label }) => {
                  const on = scope.includes(s);
                  return (
                    <Button
                      key={s}
                      id={`ban-scope-${s}`}
                      aria-pressed={on}
                      onClick={() => setScope(on ? scope.filter((x) => x !== s) : [...scope, s])}
                      className={cn(on && 'border-primaryBlue text-primaryBlue hover:border-primaryBlue')}
                    >
                      {label}
                    </Button>
                  );
                })}
              </span>
            </div>
          </div>
        </div>
        <Field label="reason (poster sees this)">
          <input id="ban-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD} />
        </Field>
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-xs font-semibold text-textTertiary">expires</span>
          <Segmented id="ban-expiry" label="expires" value={expiry} options={EXPIRY} onPick={setExpiry} />
        </div>
        <Slot error={error} />
      </form>
    </Modal>
  );
}

export function NewsForm({ item, onClose, onDone, onRefused }: { item: NewsItem | null; onClose: () => void; onDone: () => void; onRefused: () => void }) {
  const base: NewsFields = item ? { title: item.title, body: item.body, href: item.href ?? '', publish: item.publishedAt !== null } : { title: '', body: '', href: '', publish: false };
  const [slug, setSlug] = useState('');
  const [draft, setDraft] = useState(base);
  const { busy, error, run } = useSubmit(onRefused);

  const fields: NewsFields = { ...draft, href: draft.href.trim() };
  const patch = item ? changed(base, fields) : null;
  const ready = Boolean(draft.title.trim() && (item ? patch && Object.keys(patch).length : slug.trim()));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    run(() => (item ? patchNews(item.id, patch ?? {}) : addNews({ slug: slug.trim(), ...fields, href: fields.href || null })), onDone);
  };

  return (
    <Modal
      id="news-form"
      open
      wide
      heading={item ? 'edit news' : 'add news'}
      busy={busy}
      onClose={onClose}
      footer={<Footer form="news-form-fields" busy={busy} yes={item ? 'save' : 'create'} ready={ready} onClose={onClose} />}
    >
      <form id="news-form-fields" onSubmit={submit} className="flex flex-col gap-3">
        {!item && (
          <Field label="slug">
            <input id="news-slug" value={slug} autoCapitalize="none" spellCheck={false} onChange={(e) => setSlug(e.target.value)} className={FIELD} />
          </Field>
        )}
        <Field label="title">
          <input id="news-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={FIELD} />
        </Field>
        <Field label="body">
          <textarea id="news-body" rows={5} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className={AREA} />
        </Field>
        <Field label="link">
          <input id="news-link" inputMode="url" autoCapitalize="none" spellCheck={false} value={draft.href} onChange={(e) => setDraft({ ...draft, href: e.target.value })} className={FIELD} />
        </Field>
        <Toggle id="news-publish" label="publish" on={draft.publish} onPick={(publish) => setDraft({ ...draft, publish })} />
        <Slot error={error} />
      </form>
    </Modal>
  );
}
