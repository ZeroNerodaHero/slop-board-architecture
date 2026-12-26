import { useAtomValue } from 'jotai'

import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms'
import { openUserModal } from '@/infra/atoms/user-modal-atoms'
import { isValidName } from '@/infra/names'
import { Button } from '@/shared-components/Button'
import { lazyPart, PartGate } from '@/shared-components/lazy-part'
import { Bone, Skeleton } from '@/shared-components/Skeleton'

const ProfileTab = lazyPart(() => import('@/app/profile/ProfilePage').then((m) => ({ default: m.ProfileTab })))

function ProfileBones() {
  return (
    <Skeleton label="loading profile">
      <div className="flex h-16 items-center pl-2 pr-3">
        <span className="flex size-11 shrink-0 items-center justify-center">
          <Bone className="size-9 rounded-avatar" />
        </span>
        <div className="ml-0.5 mr-2.5 min-w-0 flex-1">
          <Bone className="mb-1.5 h-3 w-28 max-w-full" />
          <Bone className="h-2.5 w-40 max-w-full" />
        </div>
        <Bone className="size-11 shrink-0" />
      </div>
      <div className="flex flex-col gap-3 px-3 pb-3 pt-0.5">
        <Bone className="h-24 rounded-card" />
        <Bone className="h-32 rounded-card" />
        <Bone className="h-32 rounded-card" />
      </div>
    </Skeleton>
  )
}

const CHOICES = 'mx-auto flex w-full max-w-xs flex-1 flex-col justify-center gap-2.5 px-4 pb-14'

function PickName() {
  return (
    <div className={CHOICES}>
      <Button id="home-profile-name" variant="primary" onClick={() => openUserModal('profile')} className="h-11 w-full py-0 text-sm">
        pick a name
      </Button>
    </div>
  )
}

function SignIn() {
  return (
    <div id="home-profile-auth" className={CHOICES}>
      <Button id="home-profile-signup" variant="primary" onClick={() => openAuthDialog('signup')} className="h-11 w-full py-0 text-sm">
        sign up
      </Button>
      <Button id="home-profile-login" onClick={() => openAuthDialog('login')} className="h-11 w-full py-0 text-sm">
        log in
      </Button>
    </div>
  )
}

export function PhoneProfileTab({ near }: { near: boolean }) {
  const me = useAtomValue(meAtom)
  if (me === null) return <SignIn />
  if (!me || !near) return <ProfileBones />
  if (!isValidName(me)) return <PickName />
  return (
    <PartGate fallback={<ProfileBones />}>
      <ProfileTab name={me} />
    </PartGate>
  )
}
