import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { BoardAuthor, BoardLink, BoardPost } from '@/infra/api';
import { Badge } from '@/shared-components/Badge';
import { Face } from '@/shared-components/Face';
import { Who } from '@/shared-components/PersonRow';
import { cn } from '@/utils/cn';

const YOURS = 'board-yours';

export const boardPath = (slug: string) => `/board/${encodeURIComponent(slug)}`;
export const threadPath = (board: string, thread: string) => `/board/${encodeURIComponent(board)}/${encodeURIComponent(thread)}`;
export const archivePath = (slug: string) => `/board/${encodeURIComponent(slug)}/archive`;

export function PostAuthor({ author }: { author: BoardAuthor }) {
  const marks = author.groups.length > 0 ? author.groups : author.badge ? [author.badge] : [];
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <Face name={author.name} version={author.avatar} className="h-4 w-4 rounded-avatar" />
      <Who name={author.name} verified={author.verified} oauthVerified={author.oauth_verified} className="text-xs" />
      {marks.map((group) => (
        <Badge key={group.name} group={group} size="xs" />
      ))}
    </span>
  );
}

export function rememberYours(thread: string, no: number): void {
  const key = `${thread}:${no}`;
  try {
    const raw = localStorage.getItem(YOURS);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    if (!list.includes(key)) localStorage.setItem(YOURS, JSON.stringify([...list, key].slice(-400)));
  } catch {
    return;
  }
}

export function yoursLocal(thread: string, no: number): boolean {
  try {
    const raw = localStorage.getItem(YOURS);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    return list.includes(`${thread}:${no}`);
  } catch {
    return false;
  }
}

export function PostImage({ id, alt, aspect }: { id: string; alt: string; aspect?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={open ? 'collapse image' : 'expand image'}
      onClick={() => setOpen((was) => !was)}
      className="mt-2 block max-w-full rounded-card border border-transparent outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
    >
      <img
        src={`/api/chat-images/${encodeURIComponent(id)}`}
        alt={alt}
        style={aspect ? { aspectRatio: String(aspect) } : undefined}
        className={cn('max-w-full rounded-card border border-primaryStroke object-contain', open ? 'max-h-[70vh]' : 'max-h-48')}
      />
    </button>
  );
}

export function PostBody({ body }: { body: string }) {
  return <p className="whitespace-pre-wrap break-words text-sm text-textPrimary">{body}</p>;
}

export function ReplyJump({ reply }: { reply: BoardPost['reply'] }) {
  if (!reply) return null;
  const who = reply.author?.name ?? 'anon';
  return (
    <a href={`#post-${reply.id}`} className="mb-2 block rounded-control border border-primaryStroke px-2 py-1 text-xs text-textSecondary hover:border-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue">
      <span className="font-semibold text-textPrimary">{who}</span> {reply.text}
    </a>
  );
}

export function YouMark({ on }: { on: boolean }) {
  if (!on) return null;
  return <span className="text-xs font-semibold text-primaryBlue">(you)</span>;
}

export function ContLinks({ label, links }: { label: string; links: BoardLink[] }) {
  if (links.length === 0) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-textSecondary">
      <span>{label}</span>
      {links.map((link) => (
        <Link key={`${link.board}/${link.slug}`} to={threadPath(link.board, link.slug)} className="text-primaryBlue hover:underline">
          {link.subject}
        </Link>
      ))}
    </p>
  );
}
