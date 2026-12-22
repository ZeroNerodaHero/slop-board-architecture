import { RiArrowDownSLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, useState } from 'react';

import type { DmLine } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { type Dm, dmsAtom, dmThreadsAtom, openDm } from '@/infra/atoms/dm-atoms';
import { followingAtom } from '@/infra/atoms/follow-atoms';
import { type Presence, PRESENCE_WORD } from '@/infra/atoms/presence-atoms';
import { shieldOptinAtom } from '@/infra/atoms/shield-state';
import { plainEmotes } from '@/infra/emotes';
import { mascotPreview } from '@/infra/mascot';
import { noticeWords, PRIVATE_PREVIEW } from '@/infra/shield/dm-logic';
import { unreadLabel } from '@/infra/unread';
import { Face } from '@/shared-components/Face';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { cn } from '@/utils/cn';
import { agoShort } from '@/utils/since';

export const PHONE_ROW =
  'flex h-12 w-full shrink-0 items-center gap-2.5 rounded-card border border-transparent px-[11px] text-left outline-none focus-visible:border-primaryBlue active:bg-backgroundTertiary';

const HEAD = 'flex h-8 w-full shrink-0 items-center gap-1 px-3 font-code text-[10px] tracking-[0.06em] text-textTertiary';

interface SectionProps {
  id: string;
  word: string;
  note?: string;
  first?: boolean;
  folded?: boolean;
  onFold?: () => void;
  children: ReactNode;
}

export function PhoneSection({ id, word, note, first = false, folded = false, onFold, children }: SectionProps) {
  const inside = (
    <>
      {word}
      {folded && <RiArrowDownSLine aria-hidden size={14} className="-rotate-90" />}
      {note && <span className="ml-auto text-textSecondary">{note}</span>}
    </>
  );
  return (
    <section aria-labelledby={`${id}-head`} className={cn('relative border-t border-primaryStroke', !first && 'mt-1')}>
      <h2 id={`${id}-head`}>
        {onFold ? (
          <button
            id={`${id}-fold`}
            type="button"
            aria-expanded={!folded}
            aria-controls={id}
            onClick={onFold}
            className={cn(HEAD, "relative outline-none after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] focus-visible:text-primaryBlue")}
          >
            {inside}
          </button>
        ) : (
          <span className={HEAD}>{inside}</span>
        )}
      </h2>
      <ul id={id} hidden={folded}>
        {children}
      </ul>
    </section>
  );
}

export function PhoneFace({ name, avatar, presence }: { name: string; avatar: number | null; presence?: Presence }) {
  return (
    <span className="relative block shrink-0">
      <Face name={name} version={avatar} className="h-8 w-8 text-sm" />
      {presence && <PresenceSquare status={presence} className="border-backgroundSecondary" />}
    </span>
  );
}

export function PhoneWords({ name, note, strong = false }: { name: string; note?: string; strong?: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col leading-tight">
      <span className="truncate text-sm font-semibold">{name}</span>
      {note && <span className={cn('truncate text-xs', strong ? 'text-textSecondary' : 'text-textTertiary')}>{note}</span>}
    </span>
  );
}

export function PhoneCount({ count, id }: { count: number; id?: string }) {
  if (count <= 0) return null;
  return (
    <span
      id={id}
      aria-hidden
      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-control bg-primaryBlue px-1 font-code text-[11px] font-semibold leading-none text-background"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function lastWords(last: DmLine | undefined, me: string | null | undefined, optin: boolean): string {
  if (!last) return '';
  if (last.notice) return noticeWords(last.notice, last.from, me, optin);
  const who = last.from === me ? 'you: ' : '';
  if (last.sealed && last.lock !== 'ok') return `${who}${PRIVATE_PREVIEW}`;
  if (last.kind === 'mascot') return mascotPreview(last.from, me, last.text);
  const said = plainEmotes(last.text) || (last.images.length > 0 ? 'a picture' : last.video ? 'a video' : last.audio ? 'a voice message' : last.call ? 'a call' : '');
  return said && `${who}${said}`;
}

export interface Chat extends Dm {
  line?: DmLine;
}

export function useChats(): Chat[] {
  const dms = useAtomValue(dmsAtom);
  const threads = useAtomValue(dmThreadsAtom);
  const following = useAtomValue(followingAtom);
  return dms
    .map((d) => {
      const now = following?.find((f) => f.name === d.name);
      return { ...d, ...(now ? { avatar: now.avatar, verified: now.verified, bio: now.bio, presence: now.presence } : {}), line: threads[d.name]?.lines.at(-1) ?? d.last };
    })
    .sort((a, b) => (b.line?.at ?? 0) - (a.line?.at ?? 0));
}

export function ChatRow({ id, chat }: { id: string; chat: Chat }) {
  const me = useAtomValue(meAtom);
  const optin = useAtomValue(shieldOptinAtom);
  const [now] = useState(Date.now);
  const { line, unread, ...person } = chat;
  const when = line ? agoShort(new Date(line.at).toISOString(), now).replace('just now', 'now') : '';
  return (
    <li>
      <button
        id={id}
        type="button"
        data-unread={unread || undefined}
        aria-label={`chat with ${chat.name} · ${PRESENCE_WORD[chat.presence]}${unread > 0 ? ` · ${unreadLabel(unread)}` : ''}`}
        onClick={() => openDm(person)}
        className={PHONE_ROW}
      >
        <PhoneFace name={chat.name} avatar={chat.avatar} presence={chat.presence} />
        <PhoneWords name={chat.name} note={lastWords(line, me, optin)} strong={unread > 0} />
        {unread > 0 ? <PhoneCount count={unread} /> : when && <span className="shrink-0 font-code text-[10px] text-textTertiary">{when}</span>}
      </button>
    </li>
  );
}
