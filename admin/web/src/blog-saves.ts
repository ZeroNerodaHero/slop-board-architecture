import { ApiError, call } from './api';

export type Post = {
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

export type Form = {
  title: string;
  slug: string;
  description: string;
  md: string;
  tags: string[];
};

export type View = {
  post: (post: Post) => void;
  form: (id: string, form: Form) => void;
  busy: (on: boolean) => void;
  saved: (quiet: boolean) => void;
  failed: (error: unknown, words: string) => void;
  unsaved: (id: string) => void;
};

type Job = {
  kind: 'read' | 'save' | 'publish' | 'unpublish' | 'delete';
  quiet: boolean;
  moveLink: boolean;
  again: boolean;
  textSent: boolean;
  worked: boolean;
  error: unknown;
  done: Promise<Job>;
  end: () => void;
};

type Run = { job: Job; version: number; stop: AbortController; outlives: number };

type Sheet = {
  post: Post;
  form: Form;
  version: number;
  kept: number;
  tried: Form | null;
  clash: boolean;
  timer: number | undefined;
  queue: Job[];
  run: Run | null;
};

const AUTOSAVE_MS = 1500;
const READ_MS = 10_000;
const WRITE_MS = 60_000;
const SIGN_OUT_MS = 5000;
const OUTLIVES_BYTES = 60_000;
const FIELDS = ['title', 'slug', 'description', 'md', 'tags'] as const;

let owner: string | null = null;
let away = false;
let view: View | null = null;
const sheets = new Map<string, Sheet>();
const settled = new Set<() => void>();

export const blog = <T>(path: string, init?: RequestInit) => call<T>(`/api/blog${path}`, init);

const formOf = (p: Post): Form => ({ title: p.title, slug: p.slug, description: p.description, md: p.body_md, tags: p.tags ?? [] });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const unsaved = (s: Sheet) => s.version > s.kept;
const sheetOf = (post: Post, form: Form): Sheet => ({ post, form, version: 0, kept: 0, tried: null, clash: false, timer: undefined, queue: [], run: null });

function jobOf(kind: Job['kind'], more: Partial<Job> = {}): Job {
  let end = () => {};
  const job: Job = { kind, quiet: true, moveLink: false, again: false, textSent: false, worked: false, error: null, done: new Promise((done) => (end = () => done(job))), end: () => end(), ...more };
  return job;
}

const writes = (s: Sheet) => [...(s.run ? [s.run.job] : []), ...s.queue].some((job) => job.kind !== 'read');

function tellBusy() {
  const busy = [...sheets.values()].some(writes);
  view?.busy(busy);
  if (busy) return;
  for (const done of settled) done();
  settled.clear();
}

function bodyOf(s: Sheet, moveLink: boolean): string {
  const { title, slug, description, md, tags } = s.form;
  return JSON.stringify({ title, slug: s.post.published_at && !moveLink ? s.post.slug : slug, description, body_md: md, tags });
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length;
const roomLeft = () => [...sheets.values()].reduce((left, s) => left - (s.run?.outlives ?? 0), OUTLIVES_BYTES);

function ask(s: Sheet, run: Run, outlive: boolean): Promise<Post> {
  const path = `/posts/${s.post.id}`;
  const { signal } = run.stop;
  const { kind, moveLink } = run.job;
  if (kind === 'read') return blog<Post>(path, { signal });
  if (kind === 'delete') return blog<Post>(path, { method: 'DELETE', signal });
  if (kind !== 'save') return blog<Post>(`${path}/${kind}`, { method: 'POST', keepalive: true, signal });
  const body = bodyOf(s, moveLink);
  s.tried = s.form;
  if (outlive) run.outlives = bytesOf(body);
  return blog<Post>(path, { method: 'PUT', body, signal, keepalive: outlive });
}

function start(s: Sheet, job: Job, outlive = false) {
  const run: Run = { job, version: s.version, stop: new AbortController(), outlives: 0 };
  s.run = run;
  const limit = window.setTimeout(() => run.stop.abort(), job.kind === 'read' ? READ_MS : WRITE_MS);
  const finish = (then: () => void) => {
    window.clearTimeout(limit);
    if (s.run !== run) return;
    s.run = null;
    then();
    job.end();
    next(s);
  };
  ask(s, run, outlive).then(
    (post) => finish(() => worked(s, run, post)),
    (error: unknown) => finish(() => failed(s, job, error))
  );
}

function next(s: Sheet) {
  if (away) drop(s, () => true);
  while (!s.run) {
    const first = s.queue[0];
    if (!first) break;
    if (first.kind === 'publish' && unsaved(s) && !first.textSent) {
      first.textSent = true;
      const waiting = s.queue.findIndex((job) => job.kind === 'save');
      s.queue.unshift(waiting < 0 ? jobOf('save') : s.queue.splice(waiting, 1)[0]);
      continue;
    }
    s.queue.shift();
    if (first.kind === 'save' && first.quiet && !first.moveLink && !unsaved(s)) first.end();
    else start(s, first);
  }
  tellBusy();
}

function drop(s: Sheet, which: (job: Job) => boolean) {
  const out = s.queue.filter(which);
  s.queue = s.queue.filter((job) => !which(job));
  for (const job of out) job.end();
}

function worked(s: Sheet, { job, version }: Run, post: Post) {
  job.worked = true;
  if (job.kind === 'delete') {
    sheets.delete(s.post.id);
    return;
  }
  if (job.kind === 'read') {
    reread(s, job, post);
    return;
  }
  s.post = post;
  view?.post(post);
  if (job.kind !== 'save') return;
  s.kept = Math.max(s.kept, version);
  if (job.moveLink && s.form.slug !== post.slug) show(s, { ...s.form, slug: post.slug });
  const waiting = s.queue.find((later) => later.kind === 'save');
  if (waiting) waiting.quiet &&= job.quiet;
  else view?.saved(job.quiet);
}

function reread(s: Sheet, job: Job, post: Post) {
  const was = formOf(s.post);
  const now = formOf(post);
  const typed = FIELDS.filter((key) => !same(s.form[key], was[key]));
  const clash = typed.some((key) => ![was[key], s.form[key], s.tried?.[key]].some((known) => same(now[key], known)));
  s.post = post;
  view?.post(post);
  const form = { ...now, ...Object.fromEntries(typed.map((key) => [key, s.form[key]])) };
  if (!same(form, s.form)) show(s, form);
  if (!job.again || !unsaved(s)) return;
  s.clash = clash;
  if (clash) view?.unsaved(post.id);
  else s.queue.push(jobOf('save'));
}

function failed(s: Sheet, job: Job, error: unknown) {
  job.error = error;
  const refused = error instanceof ApiError && error.status === 403;
  if (refused) drop(s, () => true);
  if (job.kind === 'read') {
    if (refused) view?.failed(error, '');
    else if (job.again && unsaved(s)) view?.unsaved(s.post.id);
    return;
  }
  if (job.kind === 'delete') {
    if (unsaved(s)) wait(s);
    return;
  }
  if (job.kind === 'save') {
    const waiting = s.queue.find((later) => later.kind === 'save');
    if (waiting) {
      waiting.quiet &&= job.quiet;
      for (const later of s.queue) later.textSent = false;
      return;
    }
    drop(s, (later) => later.kind === 'publish');
  }
  view?.failed(error, `${job.kind} failed`);
}

function show(s: Sheet, form: Form) {
  s.form = form;
  view?.form(s.post.id, form);
}

function wait(s: Sheet) {
  window.clearTimeout(s.timer);
  s.timer = window.setTimeout(() => void savePost(s.post.id, true), AUTOSAVE_MS);
}

function add(s: Sheet, job: Job): Promise<Job> {
  s.queue.push(job);
  next(s);
  return job.done;
}

export function latestPost(p: Post): Post {
  const known = sheets.get(p.id)?.post;
  return known && Date.parse(known.updated_at) >= Date.parse(p.updated_at) ? known : p;
}

export function openPost(p: Post): Form {
  const s = sheets.get(p.id) ?? sheetOf(p, formOf(p));
  sheets.set(p.id, s);
  const again = unsaved(s);
  if (!again) {
    s.post = latestPost(p);
    s.form = formOf(s.post);
  }
  const reading = [...(s.run ? [s.run.job] : []), ...s.queue].find((job) => job.kind === 'read');
  if (reading) reading.again ||= again;
  else void add(s, jobOf('read', { again }));
  return s.form;
}

export function openMade(post: Post, form: Form, typed: boolean, shown: boolean) {
  const s = sheetOf(post, form);
  sheets.set(post.id, s);
  if (!typed) return;
  s.version = 1;
  if (shown) wait(s);
  else void savePost(post.id, true);
}

export function editPost(id: string, form: Form, autosave: boolean) {
  const s = sheets.get(id);
  if (!s) return;
  s.form = form;
  if (!autosave) return;
  s.version += 1;
  s.clash = false;
  wait(s);
}

export async function savePost(id: string, quiet: boolean, moveLink = false): Promise<void> {
  const s = sheets.get(id);
  if (!s) return;
  window.clearTimeout(s.timer);
  if (quiet && (!unsaved(s) || s.clash)) return;
  s.clash = false;
  if (moveLink) s.version += 1;
  const waiting = s.queue.find((job) => job.kind === 'save');
  if (!waiting) {
    await add(s, jobOf('save', { quiet, moveLink }));
    return;
  }
  waiting.quiet &&= quiet;
  waiting.moveLink ||= moveLink;
  await waiting.done;
}

export async function publishPost(id: string, kind: 'publish' | 'unpublish'): Promise<boolean> {
  const s = sheets.get(id);
  if (!s) return false;
  if (kind === 'publish') {
    window.clearTimeout(s.timer);
    s.clash = false;
  }
  return (await add(s, jobOf(kind))).worked;
}

export async function deletePost(id: string): Promise<void> {
  const s = sheets.get(id);
  if (!s) return;
  window.clearTimeout(s.timer);
  drop(s, () => true);
  replace(s);
  const job = jobOf('delete');
  start(s, job);
  tellBusy();
  await job.done;
  if (job.error) throw job.error;
}

function replace(s: Sheet): Job | null {
  const run = s.run;
  s.run = null;
  if (!run) return null;
  run.stop.abort();
  run.job.end();
  return run.job;
}

export function saveOpenPosts() {
  for (const id of [...sheets.keys()]) void savePost(id, true);
}

function sendBeforeLeaving(closing: boolean) {
  if (away) return;
  for (const s of [...sheets.values()]) {
    window.clearTimeout(s.timer);
    const running = s.run?.job.kind;
    if (running === 'delete') continue;
    if (closing) {
      for (const job of s.queue.filter((waiting) => waiting.kind === 'publish' || waiting.kind === 'unpublish')) {
        void blog(`/posts/${s.post.id}/${job.kind}`, { method: 'POST', keepalive: true }).catch(() => {});
      }
      drop(s, (job) => job.kind === 'publish' || job.kind === 'unpublish');
    }
    if (!unsaved(s) || s.clash) continue;
    if (s.run?.outlives && s.run.version === s.version) continue;
    const waiting = s.queue.find((job) => job.kind === 'save');
    const moving = [waiting, running === 'save' ? s.run?.job : undefined].filter((job) => job !== undefined);
    const moveLink = moving.some((job) => job.moveLink);
    const fits = bytesOf(bodyOf(s, moveLink)) <= roomLeft() + (s.run?.outlives ?? 0);
    const publishing = running === 'publish' || running === 'unpublish';
    if (!closing && (!fits || publishing)) {
      void savePost(s.post.id, true);
      continue;
    }
    drop(s, (job) => job.kind === 'save');
    if (publishing) s.run = null;
    else replace(s);
    start(s, jobOf('save', { quiet: moving.every((job) => job.quiet), moveLink }), fits);
  }
  tellBusy();
}

export async function sendBeforeSignOut(): Promise<void> {
  sendBeforeLeaving(false);
  if (![...sheets.values()].some(writes)) return;
  await new Promise<void>((done) => {
    settled.add(done);
    window.setTimeout(done, SIGN_OUT_MS);
  });
}

export function watchLeaving(): () => void {
  const hidden = () => {
    if (document.visibilityState === 'hidden') sendBeforeLeaving(false);
  };
  const closing = () => sendBeforeLeaving(true);
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', closing);
  return () => {
    document.removeEventListener('visibilitychange', hidden);
    window.removeEventListener('pagehide', closing);
  };
}

export function showIn(shown: View | null) {
  view = shown;
  if (shown) tellBusy();
}

export function writeAs(account: string | null) {
  away = account === null;
  if (away) {
    for (const s of sheets.values()) window.clearTimeout(s.timer);
    return;
  }
  if (account === owner) return;
  owner = account;
  for (const s of sheets.values()) {
    window.clearTimeout(s.timer);
    drop(s, () => true);
    replace(s);
  }
  sheets.clear();
  tellBusy();
}
