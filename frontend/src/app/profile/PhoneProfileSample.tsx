import { RiArrowLeftLine } from '@remixicon/react';

import { ACTIONS, FriendIconSample } from '@/app/profile/PhoneProfileActions';
import { BIO, NAME, WORDS } from '@/app/profile/PhoneProfileBar';
import { PhonePicture } from '@/app/profile/ProfileHeader';
import type { ProfilePeek } from '@/shared-components/ProfilePopup';
import { signPieces } from '@/shared-components/direction-marks';
import { cn } from '@/utils/cn';

export function PhoneBarSample({ name, avatar, peek }: { name: string; avatar: number | null; peek: ProfilePeek }) {
  const { card, presence } = peek;
  return (
    <div id="about-preview-phone-bar" className="shrink-0 border-b border-primaryStroke bg-backgroundSecondary">
      <div className="flex h-14 min-w-0 items-center px-0.5 pb-[5px]">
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
        <span aria-hidden className={cn(ACTIONS, 'mr-2 w-[44px]')}>
          <FriendIconSample />
        </span>
        <span aria-hidden className="mr-1.5 size-10 shrink-0 rounded-avatar bg-backgroundTertiary" />
      </div>
    </div>
  );
}
