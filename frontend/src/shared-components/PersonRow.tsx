import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { type Presence, PRESENCE_TEXT, PRESENCE_WORD } from '@/infra/atoms/presence-atoms';
import { Face } from '@/shared-components/Face';
import { OAuthMark } from '@/shared-components/OAuthMark';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export function Who({
  name,
  verified,
  oauthVerified,
  lift,
  className
}: {
  name: string;
  verified: boolean;
  oauthVerified?: boolean;
  lift?: boolean;
  className?: string;
}) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', className)}>
      <span className="truncate font-semibold">{name}</span>
      <Marks verified={verified} oauthVerified={oauthVerified} lift={lift} />
    </span>
  );
}

export function Marks({ verified, oauthVerified, lift }: { verified: boolean; oauthVerified?: boolean; lift?: boolean }) {
  if (!verified) return null;
  return (
    <>
      <Tooltip content="has an account">
        <span role="img" aria-label="has an account" className={cn('shrink-0 text-increase', lift && 'relative')}>
          ✓
        </span>
      </Tooltip>
      {oauthVerified && <OAuthMark className={lift ? 'relative' : undefined} />}
    </>
  );
}

export function Word({ presence, square = true, className }: { presence: Presence; square?: boolean; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center gap-1.5 text-sm', PRESENCE_TEXT[presence], className)}>
      {square && <PresenceSquare status={presence} size="word" />}
      {PRESENCE_WORD[presence]}
    </span>
  );
}

interface PersonRowProps {
  id: string;
  name: string;
  verified: boolean;
  oauthVerified?: boolean;
  avatar: number | null;
  presence: Presence;
  onPick?: () => void;
  size?: 'row' | 'card';
  note?: ReactNode;
  stretch?: boolean;
}

export function PersonRow({ id, name, verified, oauthVerified, avatar, presence, onPick, size = 'row', note, stretch }: PersonRowProps) {
  const card = size === 'card';
  return (
    <Link
      id={id}
      to={`/profile/${encodeURIComponent(name)}`}
      onClick={onPick}
      className={cn(
        'flex min-w-0 flex-1 items-center gap-2.5 rounded-card border border-transparent outline-none',
        stretch ? "before:absolute before:inset-0 before:rounded-[inherit] before:content-['']" : 'focus-visible:border-primaryBlue',
        card && 'gap-3'
      )}
    >
      <span className="relative flex shrink-0">
        <Face name={name} version={avatar} className={card ? 'h-12 w-12 text-lg' : 'h-8 w-8 text-sm'} />
        <PresenceSquare status={presence} className={card ? 'border-backgroundSecondary' : 'border-background'} />
      </span>
      {card ? (
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Who name={name} verified={verified} oauthVerified={oauthVerified} lift={stretch} className="text-base" />
          <Word presence={presence} square={false} />
          {note && <span className="text-sm text-textSecondary">{note}</span>}
        </span>
      ) : (
        <>
          <Who name={name} verified={verified} oauthVerified={oauthVerified} lift={stretch} />
          <Word presence={presence} square={false} className="ml-auto" />
        </>
      )}
    </Link>
  );
}
