import { useAtomValue } from 'jotai';
import type { ReactNode } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { friendsOpenAtom } from '@/infra/atoms/follow-atoms';
import { myAvatarVersionAtom } from '@/infra/atoms/profile-atoms';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { CallBarSlot } from '@/shared-components/PageFrame';
import { Bone, Skeleton } from '@/shared-components/Skeleton';

const openAccount = () => store.set(friendsOpenAtom, true);

function You() {
  const me = useAtomValue(meAtom);
  const avatar = useAtomValue(myAvatarVersionAtom);
  const open = useAtomValue(friendsOpenAtom);
  if (me === undefined) {
    return (
      <Skeleton label="loading who you are">
        <Bone className="h-10 w-10 rounded-avatar" />
      </Skeleton>
    );
  }
  if (me === null) {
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
        name={me}
        version={avatar}
        className="block h-10 w-10 border-secondaryStroke bg-backgroundSecondary group-focus-visible/you:border-primaryBlue group-aria-expanded/you:border-primaryBlue"
      />
    </button>
  );
}

export function PhoneTop({ children }: { children: ReactNode }) {
  return (
    <div className="shrink-0">
      <header className="relative flex h-[calc(3.5rem+var(--safe-top,0px))] items-stretch bg-background pt-[var(--safe-top,0px)]">
        {children}
        <div id="phone-you" className="flex w-14 shrink-0 items-center justify-center border-l border-primaryStroke pb-[5px]">
          <You />
        </div>
      </header>
      <CallBarSlot />
    </div>
  );
}
