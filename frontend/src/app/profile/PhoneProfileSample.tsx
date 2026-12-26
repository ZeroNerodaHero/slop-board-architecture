import { RiArrowLeftLine } from '@remixicon/react';

import { ACTION, ACTIONS } from '@/app/profile/PhoneProfile';
import { BIO, NAME, WORDS } from '@/app/profile/PhoneProfileBar';
import { PhonePicture } from '@/app/profile/ProfileHeader';
import { FRIEND_WORDS } from '@/infra/friend-words';
import { buttonClassName } from '@/shared-components/Button';
import type { ProfilePeek } from '@/shared-components/ProfilePopup';
import { signPieces } from '@/shared-components/direction-marks';
import { cn } from '@/utils/cn';

export function PhoneBarSample({ name, avatar, peek }: { name: string; avatar: number | null; peek: ProfilePeek }) {
  const { card, presence } = peek;
  return (
    <div id="about-preview-phone-bar" className="shrink-0 border-b border-primaryStroke bg-backgroundSecondary">
      <div className="flex h-16 min-w-0 items-center px-0.5">
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center text-textSecondary">
          <RiArrowLeftLine size={18} />
        </span>
        <span className="flex size-11 shrink-0 items-center justify-center">
          <PhonePicture name={name} version={card ? card.avatar : avatar} presence={presence} />
        </span>
        <div className={WORDS}>
          <p className={NAME}>{name}</p>
          {card?.bio && <p dir="auto" className={BIO}>{signPieces(card.bio)}</p>}
        </div>
      </div>
    </div>
  );
}

export function PhoneActionsSample() {
  return (
    <div id="about-preview-phone-actions" aria-hidden className={cn('pointer-events-none', ACTIONS)}>
      <span className={buttonClassName('primary', ACTION, 'sm')}>{FRIEND_WORDS.none.word}</span>
      <span className={buttonClassName('secondary', cn(ACTION, 'opacity-50'), 'sm')}>message</span>
    </div>
  );
}
