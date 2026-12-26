import { useAtomValue } from 'jotai';
import type { MouseEvent } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { friendsOpenAtom } from '@/infra/atoms/follow-atoms';
import { myAvatarVersionAtom } from '@/infra/atoms/profile-atoms';
import { useLastWho } from '@/infra/last-who';
import { store } from '@/infra/store';
import { useWhoWait } from '@/infra/use-who-wait';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { cn } from '@/utils/cn';

const openAccount = (e: MouseEvent<HTMLButtonElement>) => {
  e.currentTarget.focus({ preventScroll: true });
  store.set(friendsOpenAtom, true);
};

function You() {
  const me = useAtomValue(meAtom);
  const avatar = useAtomValue(myAvatarVersionAtom);
  const open = useAtomValue(friendsOpenAtom);
  const waiting = useWhoWait();
  const who = useLastWho();
  const name = me === undefined ? who?.name : me;
  if (name === undefined) {
    if (waiting) return null;
    return (
      <Skeleton label="loading who you are">
        <Bone className="h-10 w-10 rounded-avatar" />
      </Skeleton>
    );
  }
  if (name === null) {
    return (
      <Button
        id="user-drawer-open"
        size="sm"
        aria-label="log in or sign up"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="user-drawer"
        onClick={openAccount}
        className="relative h-7 w-[46px] whitespace-nowrap border-secondaryStroke px-0 py-0 text-xs font-medium after:absolute after:-inset-x-[5px] after:-bottom-[17px] after:-top-[12px] after:content-[''] max-md:min-h-7"
      >
        log in
      </Button>
    );
  }
  return (
    <button
      id="user-drawer-open"
      type="button"
      aria-label="you, friends and dms"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls="user-drawer"
      onClick={openAccount}
      className="group/you -mb-[5px] flex h-14 w-full items-center justify-center rounded-avatar pb-[5px] outline-none"
    >
      <Face
        name={name}
        version={me === undefined ? (who?.avatar ?? null) : avatar}
        ready
        className="block h-10 w-10 border-secondaryStroke bg-backgroundSecondary group-focus-visible/you:border-primaryBlue group-aria-expanded/you:border-primaryBlue"
      />
    </button>
  );
}

export function PhoneYou({ className }: { className?: string }) {
  return (
    <div id="phone-you" className={cn('flex h-14 w-14 shrink-0 items-center justify-center pb-[5px] pl-px', className)}>
      <You />
    </div>
  );
}
