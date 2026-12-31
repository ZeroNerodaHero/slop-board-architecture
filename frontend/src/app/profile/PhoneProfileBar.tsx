import { RiArrowLeftLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { OwnStatus } from '@/app/profile/OwnStatus';
import { BioReader, useCut } from '@/app/profile/PhoneBio';
import { ActionsRoom, PhoneProfileActions } from '@/app/profile/PhoneProfileActions';
import { MyPicture, PhonePicture } from '@/app/profile/ProfileHeader';
import { textSizeAtom } from '@/infra/atoms/settings-atoms';
import { backWords, type PhoneBack } from '@/infra/back-trail';
import { focusFromNowhere } from '@/infra/focus-back';
import { EditAboutIcon } from '@/shared-components/EditAboutIcon';
import { PhoneYou } from '@/shared-components/PhoneYou';
import { useProfileCard } from '@/shared-components/ProfilePopup';
import { Bone } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { signPieces } from '@/shared-components/direction-marks';
import { cn } from '@/utils/cn';

export const WORDS = 'relative ml-0.5 mr-2.5 flex h-9 min-w-0 flex-1 flex-col justify-center';
export const NAME = 'truncate text-[0.9375rem] font-semibold leading-[1.125rem]';
export const BIO = 'truncate text-left text-[0.8125rem] leading-[1.125rem] text-textSecondary';
const SLOT = 'rounded-control empty:bg-backgroundTertiary';

function Bar({ back, you = false, children }: { back: PhoneBack; you?: boolean; children?: ReactNode }) {
  return (
    <div
      id="phone-profile-bar"
      className={cn('-mt-[var(--safe-top,0px)] flex h-[calc(3.5rem+var(--safe-top,0px))] min-w-0 items-start bg-backgroundSecondary pl-0.5 pt-[var(--safe-top,0px)]', !you && 'pr-0.5')}
    >
      <div className="flex h-14 min-w-0 flex-1 items-center pb-[5px]">
        <Tooltip content="back">
          <Link
            id="phone-back"
            to={back.to}
            onClick={back.onClick}
            aria-label={backWords(back.label)}
            className="flex size-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none"
          >
            <RiArrowLeftLine aria-hidden size={18} />
          </Link>
        </Tooltip>
        {children}
      </div>
      {you && <PhoneYou />}
    </div>
  );
}

function useTight(): string | false {
  return useAtomValue(textSizeAtom) > 100 && 'max-[359px]:hidden';
}

function PersonLoading({ name, mine }: { name: string; mine: boolean }) {
  const tight = useTight();
  return (
    <>
      <span className={cn('flex size-11 shrink-0 items-center justify-center', !mine && tight)}>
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
  const tight = useTight();
  const peek = useProfileCard(name, true, false, true);
  const { card, presence, failed, gone, retry } = peek;
  const bio = card?.bio;
  const [low, setLow] = useState<boolean | null>(null);
  if (low === null && card) setLow(!card.bio);
  const [line, setLine] = useState<HTMLElement | null>(null);
  const cut = useCut(line, bio);
  useEffect(() => {
    if (state !== 'failed' && failed) retry();
  }, [state]);
  const real = mine || Boolean(card) || state === 'page';
  if ((!card && !failed && !gone) || (!real && loading)) {
    return (
      <>
        <PersonLoading name={name} mine={mine} />
        {!mine && <ActionsRoom busy />}
      </>
    );
  }
  const version = card ? card.avatar : avatar;
  return (
    <>
      {mine ? (
        <MyPicture name={name} avatar={version} phone />
      ) : (
        <span className={cn('flex size-11 shrink-0 items-center justify-center', tight)}>
          {real && <PhonePicture name={name} version={version} presence={presence} labelled />}
        </span>
      )}
      <div className={WORDS}>
        <h1 id="profile-title" className={NAME}>
          {name}
        </h1>
        {mine && <OwnStatus phone saved={bio ?? ''} low={low !== false} />}
        {!mine && bio && (
          <p ref={setLine} id="profile-line" dir="auto" className={BIO}>
            {signPieces(bio)}
          </p>
        )}
        {bio && cut && <BioReader name={name} bio={bio} />}
      </div>
      {!mine && <PhoneProfileActions name={name} ready={state === 'page'} peek={peek} />}
    </>
  );
}

function EditButton({ pending, ready, opening, wasEditing, onEdit }: { pending: boolean; ready: boolean; opening: boolean; wasEditing: boolean; onEdit: () => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (wasEditing) focusFromNowhere(ref.current);
  }, [wasEditing]);
  return (
    <EditAboutIcon
      id="about-edit"
      ref={ref}
      pending={pending}
      disabled={!ready}
      opening={opening}
      className="relative size-11 shrink-0 p-0"
      dotClassName="-right-[calc(0.125rem+1px)] -top-[4px] border-backgroundSecondary bubble:-right-px bubble:-top-px"
      onClick={onEdit}
    />
  );
}

interface PhoneProfileBarProps {
  name: string;
  back: PhoneBack;
  state: 'loading' | 'page' | 'gone' | 'failed';
  known: boolean;
  mine: boolean;
  avatar: number | null;
  pending: boolean;
  editing: boolean;
  opening: boolean;
  onEdit: () => void;
  startRef: (el: HTMLElement | null) => void;
  endRef: (el: HTMLElement | null) => void;
  noteRef: (el: HTMLElement | null) => void;
}

export function PhoneProfileBar({ name, back, state, known, mine, avatar, pending, editing, opening, onEdit, startRef, endRef, noteRef }: PhoneProfileBarProps) {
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
    <Bar back={back} you>
      {state === 'gone' ? (
        <div className={WORDS}>
          <h1 id="profile-title" className={NAME}>
            {name}
          </h1>
        </div>
      ) : known ? (
        <Person key={String(mine)} name={name} mine={mine} avatar={avatar} state={state} />
      ) : (
        <>
          <PersonLoading name={name} mine={false} />
          <ActionsRoom busy />
        </>
      )}
      {known && mine && state === 'loading' && <Bone className="size-11 shrink-0" />}
      {known && mine && (state === 'page' || state === 'failed') && <EditButton pending={pending} ready={state === 'page'} opening={opening} wasEditing={edited} onEdit={onEdit} />}
    </Bar>
  );
}
