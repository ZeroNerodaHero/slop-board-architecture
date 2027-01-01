import { RiArrowRightSLine } from '@remixicon/react';
import { type FormEvent, type ReactNode, useDeferredValue, useState } from 'react';

import { NewsCard } from '@/app/home/news-text';
import { MD_MAX } from '@/infra/markdown';

import { addBan, addNews, ApiError, type BanAsk, type BanScope, type Board, type BoardFields, type BoardThread, createBoard, listPosts, type NewsFields, type NewsItem, patchBoard, patchNews } from './api';
import { changed, clip, Field, plural, Slot, Toggle, useSubmit } from './board-kit';
import { cn } from './cn';
import { HuePick } from './HuePick';
import { MOST_IMAGES, NewsImagesPreview, NewsImageTiles, sameIds, useNewsImages } from './NewsImages';
import { newsSlug } from './news-slug';
import { Button, ConfirmDialog, FIELD, Modal, Notice, Segmented } from './ui';

const AREA = cn(FIELD, 'h-auto min-h-16 resize-y py-2');

const PANE = 'h-[min(24rem,36vh)] max-md:h-[24vh]';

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

export function BoardForm({ categories, onClose, onSaved, onRefused }: { categories: string[]; onClose: () => void; onSaved: () => void; onRefused: () => void }) {
  const base = NEW_BOARD;
  const [slug, setSlug] = useState('');
  const [text, setText] = useState({ title: base.title, description: base.description, belong: base.belong, dont: base.dont, note: base.note });
  const [nums, setNums] = useState<Record<NumberKey, string>>({ hue: String(base.hue), slots: String(base.slots), bumpLimit: String(base.bumpLimit), postMax: String(base.postMax) });
  const [flags, setFlags] = useState({ strictSfw: base.strictSfw, autoArchive: base.autoArchive, siteModsOnly: base.siteModsOnly });
  const [category, setCategory] = useState('');
  const { busy, error, run } = useSubmit(onRefused);

  const parsed = Object.fromEntries(NUMBERS.map((n) => [n.key, whole(nums[n.key], n.min, n.max)])) as Record<NumberKey, number | null>;
  const fields: BoardFields | null =
    text.title.trim() && NUMBERS.every((n) => parsed[n.key] !== null) && tidy(category).length <= CATEGORY_MAX
      ? { ...text, ...(parsed as Record<NumberKey, number>), ...flags, category: tidy(category) }
      : null;
  const slugOk = /^[a-z0-9]{1,32}$/.test(slug);
  const ready = Boolean(fields && slugOk);
  const hue = parsed.hue ?? base.hue;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy || !fields) return;
    run(() => createBoard({ slug, ...fields }), onSaved);
  };

  return (
    <Modal id="board-form" open wide heading="new board" busy={busy} onClose={onClose} footer={<Footer form="board-form-fields" busy={busy} yes="create" ready={ready} onClose={onClose} />}>
      <form id="board-form-fields" onSubmit={submit} className="flex flex-col gap-3">
        <Field label="slug">
          <input id="board-slug" value={slug} autoCapitalize="none" spellCheck={false} aria-invalid={slug !== '' && !slugOk} onChange={(e) => setSlug(e.target.value)} className={FIELD} />
        </Field>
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
        {categories.length > 0 && (
          <span role="group" aria-label="pick a category" className="flex flex-wrap gap-2">
            {categories.map((c, i) => {
              const on = tidy(category) === c;
              return (
                <Button
                  key={c}
                  id={`board-category-${i}`}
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
              {n.key === 'hue' ? (
                <HuePick id="board-hue" value={hue} text={nums.hue} bad={parsed.hue === null} onChange={(v) => setNums({ ...nums, hue: v })} className={cn(FIELD, 'justify-end')} />
              ) : (
                <input
                  id={`board-${n.key}`}
                  inputMode="numeric"
                  value={nums[n.key]}
                  aria-invalid={parsed[n.key] === null}
                  onChange={(e) => setNums({ ...nums, [n.key]: e.target.value })}
                  className={cn(FIELD, 'min-w-0')}
                />
              )}
            </Field>
          ))}
        </div>
        {SWITCHES.map((s) => (
          <Toggle key={s.key} id={`board-${s.key}`} label={s.label} on={flags[s.key]} onPick={(on) => setFlags({ ...flags, [s.key]: on })} />
        ))}
        <Slot error={error} />
      </form>
    </Modal>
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
  const had = item?.images ?? [];
  const base: NewsFields = item ? { title: item.title, body: item.body, publish: item.publishedAt !== null } : { title: '', body: '', publish: false };
  const [draft, setDraft] = useState(base);
  const images = useNewsImages(had, onRefused);
  const { busy, error, run } = useSubmit(onRefused);

  const shown = useDeferredValue(draft);
  const pictures = sameIds(
    images.ids,
    had.map((one) => one.id)
  )
    ? {}
    : { images: images.ids };
  const patch = item ? { ...changed(base, draft), ...pictures } : null;
  const wrong = error ?? (images.full ? `${MOST_IMAGES} images at most` : null);
  const ready = Boolean(images.ready && draft.title.trim() && (!item || (patch && Object.keys(patch).length)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    run(() => (item ? patchNews(item.id, patch ?? {}) : addNews({ slug: newsSlug(draft.title), ...draft, ...pictures })), onDone);
  };

  return (
    <Modal
      id="news-form"
      open
      pinned
      size="w-[min(64rem,calc(100vw-2rem))]"
      heading={item ? 'edit news' : 'add news'}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <div className="flex min-w-0 flex-1 items-center gap-3 max-md:basis-full">
            <span className="text-xs font-semibold text-textTertiary">publish</span>
            <Segmented id="news-publish" label="publish" value={draft.publish ? 'on' : 'off'} options={['off', 'on']} onPick={(v) => setDraft({ ...draft, publish: v === 'on' })} />
            <p id="news-error" aria-live="polite" className="line-clamp-2 min-w-0 flex-1 break-words text-left text-xs leading-4 text-decrease">
              {wrong}
            </p>
          </div>
          <Footer form="news-form-fields" busy={busy} yes={item ? 'save' : 'create'} ready={ready} onClose={onClose} />
        </>
      }
    >
      <form id="news-form-fields" onSubmit={submit} className="flex flex-col gap-3">
        <Field label="title">
          <input id="news-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={FIELD} />
        </Field>
        <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          <Field label="markdown">
            <textarea id="news-body" maxLength={MD_MAX} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className={cn(FIELD, PANE, 'resize-none py-2')} />
          </Field>
          <section aria-labelledby="news-preview-title" className="flex min-w-0 flex-col gap-1 text-left">
            <h3 id="news-preview-title" className="text-xs font-semibold text-textTertiary">
              preview
            </h3>
            <div id="news-preview" tabIndex={0} className={cn(PANE, 'site-look overflow-y-auto rounded-control border border-primaryStroke bg-background focus-visible:border-primaryBlue focus-visible:outline-none')}>
              <NewsCard heading={shown.title} age="just now" body={shown.body}>
                <NewsImagesPreview shots={images.shots} under={Boolean(shown.body.trim())} />
              </NewsCard>
            </div>
          </section>
        </div>
        <NewsImageTiles images={images} />
      </form>
    </Modal>
  );
}

export type Edits = Partial<Record<keyof BoardFields, string | boolean>>;

const LIMITS: Record<NumberKey, [number, number]> = Object.fromEntries(NUMBERS.map((n) => [n.key, [n.min, n.max]])) as Record<NumberKey, [number, number]>;
const TITLE_MAX = 64;

const isNumber = (k: keyof BoardFields): k is NumberKey => k in LIMITS;

const baseOf = (board: Board, k: keyof BoardFields): BoardFields[keyof BoardFields] => (k === 'category' ? (board.category ?? '') : board[k]);

function parse(k: keyof BoardFields, raw: string | boolean): BoardFields[keyof BoardFields] | null {
  if (typeof raw === 'boolean') return raw;
  if (isNumber(k)) return whole(raw, ...LIMITS[k]);
  if (k === 'category') return tidy(raw).length <= CATEGORY_MAX ? tidy(raw) : null;
  if (k === 'title') return raw.trim() && raw.trim().length <= TITLE_MAX ? raw : null;
  return raw;
}

export function sheetState(board: Board, edits: Edits) {
  const raw = (k: keyof BoardFields): string | boolean => {
    const base = baseOf(board, k);
    return k in edits ? (edits[k] as string | boolean) : typeof base === 'boolean' ? base : String(base);
  };
  const keys = Object.keys(edits) as (keyof BoardFields)[];
  const bad = new Set(keys.filter((k) => parse(k, raw(k)) === null));
  const dirty = new Set(keys.filter((k) => bad.has(k) || parse(k, raw(k)) !== baseOf(board, k)));
  return { raw, bad, dirty };
}

const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

const CELL =
  'h-9 w-full min-w-0 border border-transparent bg-transparent px-2.5 text-sm text-textPrimary hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none aria-[invalid=true]:text-decrease read-only:text-textTertiary read-only:hover:border-transparent max-md:h-11 max-md:text-base';
const NUM_CELL = cn(CELL, 'text-right font-code');
const SHEET_AREA =
  'block w-full resize-none border border-primaryStroke bg-background px-2.5 py-1.5 text-sm leading-relaxed text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none max-md:text-base';
const KEY_CELL = 'w-[9.5rem] border-b border-l-2 border-r border-b-primaryStroke border-l-transparent border-r-primaryStroke bg-backgroundSecondary/60 px-2.5 text-left text-sm font-normal text-textSecondary max-md:w-[7.75rem]';

const SHEET_NUMBERS: { key: NumberKey; label: string; unit?: string }[] = [
  { key: 'slots', label: 'max threads' },
  { key: 'bumpLimit', label: 'bump limit', unit: 'replies' },
  { key: 'postMax', label: 'max post length', unit: 'chars' }
];

function Group({ label }: { label: string }) {
  return (
    <tr>
      <th colSpan={2} scope="colgroup" className="h-6 border-b border-primaryStroke bg-backgroundSecondary px-2.5 text-left text-xs font-normal text-textTertiary">
        {label}
      </th>
    </tr>
  );
}

function Row({ id, label, dirty, bad, children }: { id: string; label: string; dirty: boolean; bad: boolean; children: ReactNode }) {
  return (
    <tr data-dirty={dirty || undefined} className="[&:last-child>*]:border-b-0">
      <th scope="row" className={cn(KEY_CELL, dirty && 'border-l-primaryBlue text-textPrimary', bad && 'border-l-decrease')}>
        <label htmlFor={id}>{label}</label>
      </th>
      <td className="border-b border-primaryStroke p-0">{children}</td>
    </tr>
  );
}

function Status({ count, bad, savedAt }: { count: number; bad: boolean; savedAt: string | null }) {
  const tone = bad ? 'text-decrease' : count ? 'text-primaryBlue' : 'text-textTertiary';
  const dot = bad ? 'bg-decrease' : count ? 'bg-primaryBlue' : 'bg-increase';
  return (
    <span id="sheet-status" aria-live="polite" className={cn('flex w-32 max-w-full items-center gap-1.5 text-xs', tone)}>
      <span aria-hidden className={cn('h-2 w-2 shrink-0', dot)} />
      <span className="truncate">{bad ? 'fix red rows' : count ? `${count} unsaved` : savedAt ? `saved ${savedAt}` : 'saved'}</span>
    </span>
  );
}

export function BoardSheet({
  board,
  categories,
  edits,
  onEdit,
  hidden,
  covered,
  collapsed,
  onCollapse,
  onSaved,
  onRefused
}: {
  board: Board;
  categories: string[];
  edits: Edits;
  onEdit: (e: Edits) => void;
  hidden: boolean;
  covered: boolean;
  collapsed: boolean;
  onCollapse: () => void;
  onSaved: () => void;
  onRefused: () => void;
}) {
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [trimming, setTrimming] = useState(false);
  const { busy, error, run, clear } = useSubmit(onRefused);
  const { raw, bad, dirty } = sheetState(board, edits);
  const set = (k: keyof BoardFields, v: string | boolean) => {
    const next = { ...edits, [k]: v };
    const base = baseOf(board, k);
    if (v === (typeof base === 'boolean' ? base : String(base))) delete next[k];
    onEdit(next);
  };
  const text = (k: keyof BoardFields) => raw(k) as string;
  const on = (k: keyof BoardFields) => raw(k) as boolean;
  const hue = parse('hue', raw('hue'));
  const slots = parse('slots', raw('slots'));
  const extra = typeof slots === 'number' && dirty.has('slots') ? board.threads - slots : 0;
  const ready = dirty.size > 0 && bad.size === 0 && !busy;

  const save = () => {
    setTrimming(false);
    if (!ready) return;
    const patch = Object.fromEntries([...dirty].map((k) => [k, parse(k, raw(k))])) as Partial<BoardFields>;
    run(
      () => patchBoard(board.slug, patch),
      () => {
        onEdit({});
        setSavedAt(now());
        onSaved();
      }
    );
  };

  const textRow = (k: 'title', label: string) => (
    <Row id={`sheet-${k}`} label={label} dirty={dirty.has(k)} bad={bad.has(k)}>
      <input id={`sheet-${k}`} value={text(k)} maxLength={TITLE_MAX} aria-invalid={bad.has(k)} onChange={(e) => set(k, e.target.value)} className={CELL} />
    </Row>
  );

  const label = (k: keyof BoardFields, words: string, extraText?: ReactNode) => (
    <span className={cn('mb-1 mt-3 flex justify-between text-xs text-textTertiary', dirty.has(k) && 'text-primaryBlue')}>
      <label htmlFor={`sheet-${k}`}>{words}</label>
      {extraText}
    </span>
  );

  return (
    <aside id="board-sheet" aria-label="settings" className={cn('flex min-w-0 flex-1 flex-col bg-backgroundSecondary/55 lg:border-l lg:border-primaryStroke', hidden && 'max-lg:hidden', covered && 'invisible [&_dialog]:visible', collapsed && 'lg:hidden')}>
      <div className="flex h-12 shrink-0 items-center gap-2 border-primaryStroke px-4 lg:border-b max-lg:sticky max-lg:bottom-0 max-lg:order-last max-lg:h-auto max-lg:border-t max-lg:bg-backgroundSecondary max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))] max-lg:pt-2">
        <h2 className="mr-auto shrink-0 border-l-2 border-primaryBlue pl-2 text-sm font-semibold max-lg:hidden">
          <button
            id="sheet-collapse"
            type="button"
            aria-expanded={!collapsed}
            aria-controls="board-sheet"
            onClick={onCollapse}
            className="-my-1 flex items-center gap-0.5 rounded-control py-1 pr-1 hover:text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
          >
            settings
            <RiArrowRightSLine aria-hidden size={16} />
          </button>
        </h2>
        <span className="min-w-0 max-lg:mr-auto">
          <Status count={dirty.size} bad={bad.size > 0} savedAt={savedAt} />
        </span>
        <Button id="sheet-revert" disabled={!dirty.size || busy} onClick={() => onEdit({})}>
          revert
        </Button>
        <Button id="sheet-save" variant="primary" className="w-16" disabled={!ready} onClick={() => (extra > 0 ? setTrimming(true) : save())}>
          save
        </Button>
      </div>
      <div className="flex flex-col px-4 pb-4 pt-3">
        <table className="w-full table-fixed border-separate border-spacing-0 border border-primaryStroke bg-background text-sm">
          <tbody>
            <Group label="board" />
            <Row id="sheet-slug" label="slug" dirty={false} bad={false}>
              <input id="sheet-slug" value={board.slug} readOnly className={CELL} />
            </Row>
            {textRow('title', 'title')}
            <Row id="sheet-category" label="category" dirty={dirty.has('category')} bad={bad.has('category')}>
              <input
                id="sheet-category"
                list="sheet-category-picks"
                value={text('category')}
                placeholder="other"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={bad.has('category')}
                onChange={(e) => set('category', e.target.value)}
                className={CELL}
              />
              <datalist id="sheet-category-picks">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Row>
            <Row id="sheet-hue" label="color" dirty={dirty.has('hue')} bad={bad.has('hue')}>
              <HuePick id="sheet-hue" value={typeof hue === 'number' ? hue : board.hue} text={text('hue')} bad={bad.has('hue')} onChange={(v) => set('hue', v)} className="ml-auto h-8 px-2" />
            </Row>
            <Group label="limits" />
            {SHEET_NUMBERS.map((n) => (
              <Row key={n.key} id={`sheet-${n.key}`} label={n.label} dirty={dirty.has(n.key)} bad={bad.has(n.key)}>
                <span className="flex items-center pr-2">
                  <input id={`sheet-${n.key}`} inputMode="numeric" value={text(n.key)} aria-invalid={bad.has(n.key)} onChange={(e) => set(n.key, e.target.value)} className={NUM_CELL} />
                  {n.unit && <span className="px-2 font-code text-xs text-textTertiary">{n.unit}</span>}
                </span>
              </Row>
            ))}
            <Group label="switches" />
            {SWITCHES.map((sw) => (
              <Row key={sw.key} id={`sheet-${sw.key}`} label={sw.label} dirty={dirty.has(sw.key)} bad={false}>
                <span className="flex justify-end px-1 py-0.5">
                  <Segmented id={`sheet-${sw.key}`} label={sw.label} value={on(sw.key) ? 'on' : 'off'} options={ONOFF} onPick={(v) => set(sw.key, v === 'on')} />
                </span>
              </Row>
            ))}
          </tbody>
        </table>
        {label('description', 'description')}
        <textarea
          id="sheet-description"
          rows={2}
          value={text('description')}
          onChange={(e) => set('description', e.target.value)}
          className={cn(SHEET_AREA, dirty.has('description') && 'border-l-2 border-l-primaryBlue')}
        />
        <span className="mb-1 mt-3 text-xs text-textTertiary">rules</span>
        <div className="grid grid-cols-2">
          {RULES.map((r, i) => (
            <label key={r.key} htmlFor={`sheet-${r.key}`} className={cn('border border-b-0 border-primaryStroke bg-backgroundSecondary px-2.5 py-1 text-xs text-textTertiary', i > 0 && 'border-l-0', dirty.has(r.key) && 'text-primaryBlue')}>
              {r.label}
            </label>
          ))}
          {RULES.map((r, i) => (
            <textarea
              key={r.key}
              id={`sheet-${r.key}`}
              rows={5}
              value={text(r.key)}
              onChange={(e) => set(r.key, e.target.value)}
              className={cn(SHEET_AREA, i === 0 && 'border-r-0', dirty.has(r.key) && 'border-l-2 border-l-primaryBlue')}
            />
          ))}
        </div>
        {label('note', 'staff note · not on site')}
        <textarea id="sheet-note" rows={2} value={text('note')} onChange={(e) => set('note', e.target.value)} className={cn(SHEET_AREA, dirty.has('note') && 'border-l-2 border-l-primaryBlue')} />
      </div>
      <ConfirmDialog id="board-trim" open={trimming} heading={`archive ${plural(extra, 'thread')}?`} yes="archive" danger busy={busy} onYes={save} onNo={() => setTrimming(false)} />
      <Notice id="sheet-fail" open={error !== null} text={error ?? ''} onClose={clear} />
    </aside>
  );
}

const ONOFF = ['off', 'on'] as const;

const RULES = [
  { key: 'belong', label: 'what belongs' },
  { key: 'dont', label: "what doesn't" }
] as const;

const BAN_FOR = ['1d', '7d', '30d', 'never'] as const;

export function ThreadBan({ slug, thread, onClose, onDone, onRefused }: { slug: string; thread: BoardThread; onClose: () => void; onDone: () => void; onRefused: () => void }) {
  const [reason, setReason] = useState('');
  const [expiry, setExpiry] = useState<(typeof BAN_FOR)[number]>('7d');
  const { busy, error, run } = useSubmit(onRefused);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    run(async () => {
      const first = (await listPosts(slug, thread.slug, 0)).rows[0];
      if (!first || 'removedBy' in first) throw new ApiError('the first post is gone', 404, null);
      await addBan({
        postId: first.id,
        scope: ['poster'],
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(DAYS[expiry] ? { expiresAt: Date.now() + DAYS[expiry] * DAY_MS } : {})
      });
    }, onDone);
  };

  return (
    <Modal id="thread-ban" open heading={`ban poster of ${thread.slug}?`} busy={busy} onClose={onClose} footer={<Footer form="thread-ban-fields" busy={busy} yes="ban" danger ready onClose={onClose} />}>
      <form id="thread-ban-fields" onSubmit={submit} className="flex flex-col gap-3">
        <p className="truncate text-textSecondary">
          {clip(thread.subject || thread.slug)} · {plural(thread.replies, 'reply', 'replies')}
        </p>
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-xs font-semibold text-textTertiary">for</span>
          <Segmented id="thread-ban-for" label="ban for" value={expiry} options={BAN_FOR} onPick={setExpiry} />
        </div>
        <label htmlFor="thread-ban-reason" className="sr-only">
          reason
        </label>
        <input id="thread-ban-reason" maxLength={200} placeholder="reason" value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD} />
        <Slot error={error} />
      </form>
    </Modal>
  );
}
