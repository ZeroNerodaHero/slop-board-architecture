import type { AuditEntry } from './api';

function capText(n: unknown, fallback: number | undefined): string {
  if (typeof n === 'number') return String(n);
  return fallback == null ? 'default' : String(fallback);
}

const THREAD = '^boards/[^/]+/threads/[^/]+';

const BOARD_WORDS: [string, RegExp, (slug: string, on: boolean) => string][] = [
  ['post', /^boards$/, () => 'added board'],
  ['patch', /^boards\/([^/]+)$/, (slug) => `edited /${slug}/`],
  ['post', /^boards\/([^/]+)\/archive$/, (slug) => `archived /${slug}/`],
  ['post', /^boards\/([^/]+)\/restore$/, (slug) => `restored /${slug}/`],
  ['put', /^board-order$/, () => 'set board order'],
  ['delete', new RegExp(`${THREAD}$`), () => 'closed thread'],
  ['post', new RegExp(`${THREAD}/restore$`), () => 'restored thread'],
  ['post', new RegExp(`${THREAD}/sticky$`), (_, on) => (on ? 'stuck thread' : 'unstuck thread')],
  ['post', new RegExp(`${THREAD}/lock$`), (_, on) => (on ? 'locked thread' : 'unlocked thread')],
  ['post', new RegExp(`${THREAD}/sink$`), (_, on) => (on ? 'sunk thread' : 'raised thread')],
  ['post', /^board-bans$/, () => 'banned'],
  ['delete', /^board-bans\/[^/]+$/, () => 'lifted ban'],
  ['post', /^news$/, () => 'added news'],
  ['post', /^news-images$/, () => 'added news image'],
  ['patch', /^news\/[^/]+$/, () => 'edited news'],
  ['delete', /^news\/[^/]+$/, () => 'deleted news'],
  ['post', /^board-uploads\/[^/]+\/take-down$/, () => 'took down upload']
];

function boardWords(a: AuditEntry): string {
  const verb = (a.action ?? '').slice('boards.'.length);
  const path = a.path ?? '';
  const on = (a.body as { on?: unknown } | null | undefined)?.on === true;
  for (const [method, pattern, words] of BOARD_WORDS) {
    const m = method === verb ? path.match(pattern) : null;
    if (m) return words(m[1] ?? '', on);
  }
  return `${verb} ${path}`.trim();
}

export function actionWords(a: AuditEntry): string {
  if (a.action?.startsWith('boards.')) return boardWords(a);
  switch (a.action) {
    case 'groups_cap.set':
      return a.to == null ? `group cap ${capText(a.from, a.default)} → default` : `group cap ${capText(a.from, a.default)} → ${a.to}`;
    case 'groups_cap.refused':
      return `group cap ${capText(a.from, a.default)} → ${capText(a.to, a.default)}`;
    case 'login':
      return a.site === 'stats' ? 'logged in to stats' : 'logged in';
    case 'logout':
      return 'logged out';
    case 'login.failed':
      return `${a.site === 'stats' ? 'stats login' : 'login'} failed${a.username ? ` as ${a.username}` : ''}`;
    case 'github.login':
    case 'github.signin':
      return a.github ? `github sign-in as @${a.github}` : 'github sign-in';
    case 'github.denied':
      return a.github ? `github @${a.github} refused` : 'github refused';
    case 'group.add':
      return `added to ${a.group ?? 'a group'}`;
    case 'group.remove':
      return `removed from ${a.group ?? 'a group'}`;
    case 'admin.created':
      return `added admin ${a.target_name ?? ''}`.trim();
    case 'admin.password_reset':
      return `new password for ${a.target_name ?? 'an admin'}`;
    case 'admin.revoked':
      return `revoked admin ${a.target_name ?? ''}`.trim();
    case 'admin.refused':
      return a.reason ?? 'admin change refused';
    case 'account.created':
      return `added user ${a.target_name ?? ''}`.trim();
    case 'account.levels_set':
      return `levels for ${a.target_name ?? 'a user'}: ${levelsText(a.from)} → ${levelsText(a.to)}`;
    case 'account.password_reset':
      return `reset password for ${a.target_name ?? 'a user'}`;
    case 'account.password_changed':
      return a.site === 'stats' ? 'changed password on stats' : 'changed password';
    case 'account.removed':
      return `removed user ${a.target_name ?? ''}`.trim();
    case 'account.refused':
      return a.reason ?? 'account change refused';
    default:
      return (a.action ?? 'unknown').replace(/[._]/g, ' ');
  }
}

function levelsText(v: unknown): string {
  if (!v || typeof v !== 'object') return '?';
  const l = v as { admin?: string; stats?: string };
  return `admin ${l.admin ?? '?'}, stats ${l.stats ?? '?'}`;
}

export function failed(a: AuditEntry): boolean {
  return (a as AuditEntry & { failed?: unknown }).failed === true;
}

export function refused(a: AuditEntry): boolean {
  return failed(a) || a.action === 'groups_cap.refused' || a.action === 'login.failed' || a.action === 'admin.refused' || a.action === 'account.refused' || a.action === 'github.denied';
}

export function actorOf(a: AuditEntry): string {
  return a.actor || 'unknown';
}

export function exact(at: string | number | null | undefined): string {
  if (!at) return 'unknown time';
  return new Date(at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

export function ago(at: string | number | null | undefined, now: number = Date.now()): string {
  if (!at) return '?';
  const s = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (s < 60) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

const KB = 1024;

export function size(bytes: number | null | undefined): string {
  if (!bytes || bytes < 0) return '';
  const kb = Math.max(1, Math.round(bytes / KB));
  if (kb < KB) return `${kb} KB`;
  const mb = bytes / (KB * KB);
  return `${mb < 9.95 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
