import type { ReactNode } from 'react';

import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { cn } from '@/utils/cn';

const ROOM = 'p-3';

export function ProfileEmpty() {
  return <p className="px-5 py-10 text-center font-code text-xs text-textTertiary">nothing here yet</p>;
}

export function PhoneProfileLoading({ known }: { known: boolean }) {
  return (
    <Skeleton id="profile-loading" label="loading profile" className="-mx-4">
      {known && (
        <div className={cn('flex flex-col gap-3', ROOM)}>
          <Bone className="h-24 rounded-card" />
          <Bone className="h-32 rounded-card" />
          <Bone className="h-32 rounded-card" />
        </div>
      )}
    </Skeleton>
  );
}

export function PhoneProfile({ phone = true, editing, children }: { phone?: boolean; editing: boolean; children: ReactNode }) {
  return (
    <div className={phone ? cn(!editing && '-mx-4') : 'contents'}>
      <div className={!phone ? 'contents' : editing ? 'pt-[calc(0.6875rem+4px)]' : ROOM}>{children}</div>
    </div>
  );
}
