import { RiArrowLeftLine, RiPencilLine } from '@remixicon/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { BioReader, useCut } from '@/app/profile/PhoneBio';
import { BELL, MyPicture, PhonePicture } from '@/app/profile/ProfileHeader';
import type { PhoneBack } from '@/infra/back-trail';
import { Button } from '@/shared-components/Button';
import { NotificationsBell } from '@/shared-components/NotificationsBell';
import { useProfileCard } from '@/shared-components/ProfilePopup';
import { Bone } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { signPieces } from '@/shared-components/direction-marks';

export const WORDS = 'relative ml-0.5 mr-1.5 flex h-9 min-w-0 flex-1 flex-col justify-center';
export const NAME = 'truncate text-[0.9375rem] font-semibold leading-[1.125rem]';
export const BIO = 'truncate text-left text-[0.8125rem] leading-[1.125rem] text-textSecondary';
const SLOT = 'rounded-control empty:bg-backgroundTertiary';

function Bar({ back, children }: { back: PhoneBack | null; children?: ReactNode }) {
  if (!back) {
    return (
      <div id="phone-profile-bar" className="flex h-16 min-w-0 items-center pl-3 pr-4 [&_[data-presence]]:border-background">
        {children}
      </div>
    );
  }
  return (
    <div
      id="phone-profile-bar"
      className="-mt-[var(--safe-top,0px)] flex h-[calc(4rem+var(--safe-top,0px))] min-w-0 items-center bg-backgroundSecondary pl-0.5 pr-0.5 pt-[var(--safe-top,0px)]"
    >
      <Tooltip content="back">
        <Link
          id="phone-back"
          to={back.to}
          onClick={back.onClick}
          aria-label={`back to ${back.label === 'back' ? 'last page' : back.label}`}
          className="flex size-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none"
        >
          <RiArrowLeftLine aria-hidden size={18} />
        </Link>
      </Tooltip>
      {children}
    </div>
  );
}

function PersonLoading({ name }: { name: string }) {
  return (
    <>
      <span className="flex size-11 shrink-0 items-center justify-center">
        <Bone className="size-9 rounded-avatar" />
      </span>
      <div className={WORDS}>
        <h1 id="profile-title" className="sr-only">
          {name}
        </h1>
        <Bone className="mb-1.5 h-3 w-28 max-w-full" />
        <Bone className="h-2.5 w-40 max-w-full" />
      </div>
    </>
  );
}

function Person({ name, mine, avatar, state }: { name: string; mine: boolean; avatar: number | null; state: PhoneProfileBarProps['state'] }) {
  const loading = state === 'loading';
  const { card, presence, failed, gone, retry } = useProfileCard(name);
  const bio = card?.bio;
  const [line, setLine] = useState<HTMLElement | null>(null);
  const cut = useCut(line, bio);
  useEffect(() => {
    if (state !== 'failed' && failed) retry();
  }, [state]);
  const real = mine || Boolean(card) || state === 'page';
  if ((!card && !failed && !gone) || (!real && loading)) return <PersonLoading name={name} />;
  const version = card ? card.avatar : avatar;
  return (
    <>
      {mine ? (
        <MyPicture name={name} avatar={version} phone />
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center">
          {real && <PhonePicture name={name} version={version} presence={presence} labelled />}
        </span>
      )}
      <div className={WORDS}>
        <h1 id="profile-title" className={NAME}>
          {name}
        </h1>
        {bio && (
          <p ref={setLine} id="profile-line" dir="auto" className={BIO}>
            {signPieces(bio)}
          </p>
        )}
        {bio && cut && <BioReader name={name} bio={bio} />}
      </div>
    </>
  );
}

function EditButton({ pending, ready, wasEditing, onEdit }: { pending: boolean; ready: boolean; wasEditing: boolean; onEdit: () => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (wasEditing) ref.current?.focus({ preventScroll: true });
  }, [wasEditing]);
  return (
    <Tooltip content={pending ? 'draft not published' : 'edit about'}>
      <Button
        id="about-edit"
        ref={ref}
        size="sm"
        variant="primary"
        disabled={!ready}
        className="relative size-11 shrink-0 p-0"
        aria-label={pending ? 'edit about, draft waiting' : 'edit about'}
        onClick={onEdit}
      >
        <RiPencilLine size={18} aria-hidden />
        {pending && (
          <span
            id="about-edit-draft"
            aria-hidden
            className="absolute -right-[calc(0.125rem+1px)] -top-[4px] size-3 rounded-control border-2 border-backgroundSecondary bg-caution bubble:-right-px bubble:-top-px"
          />
        )}
      </Button>
    </Tooltip>
  );
}

interface PhoneProfileBarProps {
  name: string;
  back: PhoneBack | null;
  state: 'loading' | 'page' | 'gone' | 'failed';
  known: boolean;
  mine: boolean;
  avatar: number | null;
  pending: boolean;
  editing: boolean;
  onEdit: () => void;
  startRef: (el: HTMLElement | null) => void;
  endRef: (el: HTMLElement | null) => void;
  noteRef: (el: HTMLElement | null) => void;
}

export function PhoneProfileBar({ name, back, state, known, mine, avatar, pending, editing, onEdit, startRef, endRef, noteRef }: PhoneProfileBarProps) {
  const [edited, setEdited] = useState(editing);
  if (editing && !edited) setEdited(true);
  if (editing) {
    return (
      <Bar back={back}>
        <div className="flex min-w-0 flex-1 justify-center px-1.5">
          <div ref={startRef} className={`h-[calc(2.75rem+2px)] w-full max-w-[202px] ${SLOT}`} />
        </div>
        <div ref={endRef} className={`relative mr-1.5 h-11 w-[101px] shrink-0 max-[359px]:w-[89px] ${SLOT}`} />
        <div ref={noteRef} className="contents" />
      </Bar>
    );
  }
  return (
    <Bar back={back}>
      {state === 'gone' ? (
        <div className={WORDS}>
          <h1 id="profile-title" className={NAME}>
            {name}
          </h1>
        </div>
      ) : known ? (
        <Person key={String(mine)} name={name} mine={mine} avatar={avatar} state={state} />
      ) : (
        <PersonLoading name={name} />
      )}
      {known && <NotificationsBell className={BELL} />}
      {known && mine && state === 'loading' && <Bone className="size-11 shrink-0" />}
      {known && mine && (state === 'page' || state === 'failed') && <EditButton pending={pending} ready={state === 'page'} wasEditing={edited} onEdit={onEdit} />}
    </Bar>
  );
}
