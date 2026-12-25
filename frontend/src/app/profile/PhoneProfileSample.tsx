import { RiArrowLeftLine, RiNotification3Line } from '@remixicon/react';

import { ACTION, CARD, counted, Facts } from '@/app/profile/PhoneProfile';
import { BIO, NAME, WORDS } from '@/app/profile/PhoneProfileBar';
import { PhonePicture } from '@/app/profile/ProfileHeader';
import { FRIEND_WORDS } from '@/infra/friend-words';
import { buttonClassName } from '@/shared-components/Button';
import type { ProfilePeek } from '@/shared-components/ProfilePopup';
import { signPieces } from '@/shared-components/direction-marks';
import { cn } from '@/utils/cn';

const ICON = 'flex size-11 shrink-0 items-center justify-center text-textSecondary';

export function PhoneBarSample({ name, avatar, peek }: { name: string; avatar: number | null; peek: ProfilePeek }) {
  const { card, presence } = peek;
  return (
    <div id="about-preview-phone-bar" className="shrink-0 border-b border-primaryStroke bg-backgroundSecondary">
      <div className="flex h-16 min-w-0 items-center px-0.5">
        <span aria-hidden className={ICON}>
          <RiArrowLeftLine size={18} />
        </span>
        <span className="flex size-11 shrink-0 items-center justify-center">
          <PhonePicture name={name} version={card ? card.avatar : avatar} presence={presence} />
        </span>
        <div className={WORDS}>
          <p className={NAME}>{name}</p>
          {card?.bio && <p dir="auto" className={BIO}>{signPieces(card.bio)}</p>}
        </div>
        <span aria-hidden className={ICON}>
          <RiNotification3Line size={18} />
        </span>
      </div>
    </div>
  );
}

export function PhoneCardSample({ peek, joined, followers }: { peek: ProfilePeek; joined?: string | null; followers?: number }) {
  const fans = peek.card?.followers ?? followers;
  return (
    <div id="about-preview-phone-card" className={CARD}>
      <Facts since={peek.card?.joined_at ?? joined} count={typeof fans === 'number' ? counted(fans, 'follower') : null} />
      <div aria-hidden className="pointer-events-none flex gap-2">
        <span className={buttonClassName('primary', ACTION, 'sm')}>{FRIEND_WORDS.none.word}</span>
        <span className={buttonClassName('secondary', cn(ACTION, 'opacity-50'), 'sm')}>message</span>
      </div>
    </div>
  );
}
