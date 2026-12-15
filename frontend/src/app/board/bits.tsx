import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { BoardLink, BoardPost } from '@/infra/api';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const YOURS = 'board-yours';

export const boardPath = (slug: string) => `/board/${encodeURIComponent(slug)}`;
export const threadPath = (board: string, thread: string) => `/board/${encodeURIComponent(board)}/${encodeURIComponent(thread)}`;
export const archivePath = (slug: string) => `/board/${encodeURIComponent(slug)}/archive`;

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

export function PostImage({ id, alt }: { id: string; alt: string }) {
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
        className={cn('max-w-full rounded-card border border-primaryStroke object-contain', open ? 'max-h-[70vh]' : 'max-h-48')}
      />
    </button>
  );
}

function QuoteBody({ post }: { post: BoardPost }) {
  return (
    <span className="block max-w-xs whitespace-normal text-left font-normal">
      <span className="font-semibold text-textSecondary">
        anon {post.anon} #{post.id}
      </span>
      <span className="mt-1 block whitespace-pre-wrap text-textPrimary">{post.text}</span>
    </span>
  );
}

export function PostBody({ body, posts }: { body: string; posts: readonly BoardPost[] }) {
  const parts = body.split(/(>>\d+)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm text-textPrimary">
      {parts.map((part, i) => {
        const hit = /^>>(\d+)$/.exec(part);
        if (!hit) return <span key={i}>{part}</span>;
        const no = Number(hit[1]);
        const post = posts.find((item) => item.id === no);
        const link = (
          <a href={`#post-${no}`} className="text-primaryBlue hover:underline">
            {part}
          </a>
        );
        if (!post) return <span key={i}>{link}</span>;
        return (
          <Tooltip key={i} beside content={<QuoteBody post={post} />} className="whitespace-normal px-3 py-2 font-normal">
            {link}
          </Tooltip>
        );
      })}
    </p>
  );
}

export function Backlinks({ no, posts }: { no: number; posts: readonly BoardPost[] }) {
  const hits = posts.filter((post) => new RegExp(`(^|\\D)>>${no}(?!\\d)`).test(post.text));
  if (hits.length === 0) return null;
  return (
    <p className="mt-2 flex flex-wrap gap-x-2 text-xs text-textTertiary">
      <span>replies</span>
      {hits.map((post) => (
        <a key={post.id} href={`#post-${post.id}`} className="text-primaryBlue hover:underline">
          &gt;&gt;{post.id}
        </a>
      ))}
    </p>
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
