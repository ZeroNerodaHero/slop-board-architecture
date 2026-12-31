import { RiCheckLine, RiImageLine, RiPencilLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, type Ref, useContext, useEffect, useRef, useState } from 'react';

import { OwnStatus } from '@/app/profile/OwnStatus';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import { textSizeAtom } from '@/infra/atoms/settings-atoms';
import { myPresenceAtom, type Presence, PRESENCE_CHOICES, PRESENCE_TEXT, PRESENCE_WORD, type PresenceChoice, presenceChoiceAtom, presenceChoiceNoteAtom, setPresenceChoice } from '@/infra/atoms/presence-atoms';
import { loadMyProfile, myCustomAvatarAtom } from '@/infra/atoms/profile-atoms';
import { settingsTells, standingAtom, tellIfTabGone } from '@/infra/atoms/profile-refusals';
import { openProfilePopup } from '@/infra/atoms/profile-popup-atoms';
import { focusFromNowhere } from '@/infra/focus-back';
import { store } from '@/infra/store';
import { useUnreadSheet } from '@/shared-components/about/useUnreadSheet';
import { AvatarDialog } from '@/shared-components/AvatarDialog';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { MenuButton, type MenuItem } from '@/shared-components/MenuButton';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { NotificationsBell } from '@/shared-components/NotificationsBell';
import { HomeLink } from '@/shared-components/PageFrame';
import { PresenceSquare, presenceStatus } from '@/shared-components/PresenceSquare';
import { type ProfilePeek, useProfileCard } from '@/shared-components/ProfilePopup';
import { Bone } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { KeptWindow } from '@/shared-components/WindowKeeper';
import { signPieces } from '@/shared-components/direction-marks';
import { cn } from '@/utils/cn';

export const GHOST = 'h-9 w-9 border-transparent bg-transparent text-textSecondary hover:border-transparent hover:bg-backgroundTertiary hover:text-textPrimary';
const PICTURE =
  'relative flex size-8 shrink-0 rounded-avatar transition-transform duration-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:active:scale-100 [@media(hover:hover)]:[&:hover>:first-child]:outline [@media(hover:hover)]:[&:hover>:first-child]:outline-1 [@media(hover:hover)]:[&:hover>:first-child]:outline-secondaryStroke';
const PHONE_PICTURE =
  'flex size-11 shrink-0 items-center justify-center rounded-avatar focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue';
const BELL = cn(GHOST, '[&>span]:right-[3px] [&>span]:top-[3px] [&>svg]:size-[18px]');
const CHOICE_WORD: Record<PresenceChoice, string> = { online: 'online', dnd: 'do not disturb', invisible: 'appear offline' };

export function PhonePicture({ name, version, presence, labelled = false }: { name: string; version: number | null; presence?: Presence; labelled?: boolean }) {
  return (
    <span className="relative flex shrink-0">
      <Face name={name} version={version} className="size-9 text-base" />
      {presence && <PresenceSquare status={presence} labelled={labelled} className="border-backgroundSecondary" />}
    </span>
  );
}

function PictureFace({ name, version, presence }: { name: string; version: number | null; presence?: Presence }) {
  return (
    <>
      <Face name={name} version={version} className="size-8 text-sm" />
      {presence && <PresenceSquare status={presence} className="border-backgroundSecondary" />}
    </>
  );
}

function MyAvatarDialog({ name, avatar, onClose }: { name: string; avatar: number | null; onClose: () => void }) {
  const custom = useAtomValue(myCustomAvatarAtom);
  const card = useAtomValue(peeksAtom)[name]?.card;
  return <AvatarDialog name={name} version={card ? card.avatar : avatar} custom={custom} onClose={onClose} />;
}

function StatusRefused({ text, onClose }: { text: string; onClose: () => void }) {
  const keeps = useUnreadSheet('profile-status-error', true, true);
  const stands = useAtomValue(standingAtom).presence !== undefined;
  useEffect(() => {
    if (!stands) onClose();
  }, [stands]);
  return <TextNotice id="profile-status-error" text={text} what="presence" keeps={keeps} onClose={onClose} />;
}

export function MyPicture({ name, avatar, phone = false }: { name: string; avatar: number | null; phone?: boolean }) {
  const presence = useAtomValue(myPresenceAtom);
  const choice = useAtomValue(presenceChoiceAtom);
  const show = useContext(KeptWindow);
  const choose = async (next: PresenceChoice) => {
    const settled = await setPresenceChoice(name, next);
    if (settled || store.get(meAtom) !== name) return;
    const notice = settingsTells() ? '' : store.get(presenceChoiceNoteAtom);
    const shown = show('notice', notice && <StatusRefused text={notice} onClose={() => show('notice', null)} />);
    if (!shown) tellIfTabGone('presence', presenceChoiceNoteAtom);
  };
  const items: MenuItem[] = [
    {
      key: 'picture',
      id: 'profile-change-picture',
      label: 'change picture',
      icon: <RiImageLine size={16} aria-hidden />,
      onPick: () => {
        void loadMyProfile();
        show('picture', <MyAvatarDialog name={name} avatar={avatar} onClose={() => show('picture', null)} />);
      }
    },
    ...PRESENCE_CHOICES.map((c, i) => {
      const status = presenceStatus(c);
      return {
        key: c,
        id: `profile-status-${c}`,
        label: CHOICE_WORD[c],
        heading: i === 0 ? 'status' : undefined,
        divider: i === 0,
        checked: c === choice,
        tone: PRESENCE_TEXT[status],
        icon: <PresenceSquare status={status} size="word" />,
        trail: <RiCheckLine size={14} aria-hidden className={cn('text-primaryBlue', c !== choice && 'invisible')} />,
        onPick: () => choose(c)
      };
    })
  ];
  return (
    <MenuButton
      id="profile-picture"
      menuId="profile-picture-menu"
      label={`you · ${PRESENCE_WORD[presence]}, change picture or status`}
      tipText={`you · ${PRESENCE_WORD[presence]}`}
      fromLeft
      items={items}
      className={phone ? PHONE_PICTURE : PICTURE}
      menuClassName="min-w-48"
    >
      {phone ? <PhonePicture name={name} version={avatar} presence={presence} /> : <PictureFace name={name} version={avatar} presence={presence} />}
    </MenuButton>
  );
}

function TheirPicture({ name, avatar, peek }: { name: string; avatar: number | null; peek: ProfilePeek }) {
  const { presence } = peek;
  const word = presence ? `${name} · ${PRESENCE_WORD[presence]}` : name;
  return (
    <Tooltip content={word}>
      <button
        id="profile-picture"
        type="button"
        aria-label={word}
        aria-haspopup="dialog"
        onClick={() => openProfilePopup({ name, verified: peek.card?.verified ?? false, oauth_verified: peek.card?.oauth_verified, avatar, has_page: peek.card?.has_page })}
        className={PICTURE}
      >
        <PictureFace name={name} version={avatar} presence={presence} />
      </button>
    </Tooltip>
  );
}

function Who({ name, picture, editing = false, children }: { name: string; picture: ReactNode; editing?: boolean; children?: ReactNode }) {
  return (
    <>
      {picture}
      <div className="flex h-9 min-w-0 max-w-[300px] flex-1 flex-col">
        <h1 id="profile-title" className="truncate text-[15px] font-semibold leading-[18px]">
          {name}
        </h1>
        <div className={cn('flex h-[18px] min-w-0 items-center gap-x-2 text-[13px] leading-[18px] text-textSecondary', editing && '-mr-2 flex-wrap content-end overflow-hidden')}>{children}</div>
      </div>
    </>
  );
}

interface ProfileHeaderProps {
  name: string;
  mine: boolean | undefined;
  state: 'loading' | 'page' | 'gone' | 'failed';
  pageAvatar: number | null;
  editing: boolean;
  opening: boolean;
  pending: boolean;
  onEdit: () => void;
  startRef: Ref<HTMLDivElement>;
  endRef: Ref<HTMLDivElement>;
  noteRef: Ref<HTMLSpanElement>;
}

function Person({ name, mine, state, pageAvatar, editing, noteRef }: ProfileHeaderProps) {
  const peek = useProfileCard(name, true, false, true);
  const ready = mine !== undefined && Boolean(peek.card || peek.failed);
  const avatar = peek.card ? peek.card.avatar : pageAvatar;
  useEffect(() => {
    if (state !== 'failed' && peek.failed) peek.retry();
  }, [state]);
  const picture = !ready ? (
    <Bone className="size-8 shrink-0 rounded-avatar" />
  ) : mine ? (
    <MyPicture name={name} avatar={avatar} />
  ) : (
    <TheirPicture name={name} avatar={avatar} peek={peek} />
  );
  return (
    <Who name={name} picture={picture} editing={editing}>
      {editing ? (
        <>
          <span className="shrink-0 text-textPrimary">editing about</span>
          <span ref={noteRef} className="contents" />
        </>
      ) : ready && mine ? (
        <OwnStatus saved={peek.card?.bio ?? ''} />
      ) : ready ? (
        <p id="profile-line" dir="auto" className="truncate">
          {signPieces(peek.card?.bio ?? '')}
        </p>
      ) : (
        <Bone className="h-2.5 w-48" />
      )}
    </Who>
  );
}

function EditButton({ state, opening, pending, onEdit, focus }: { state: ProfileHeaderProps['state']; opening: boolean; pending: boolean; onEdit: () => void; focus: boolean }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (focus) focusFromNowhere(ref.current);
  }, [focus]);
  if (state === 'gone') return null;
  if (state === 'loading') return <Bone className="h-9 w-[118px] shrink-0" />;
  return (
    <Tooltip content={pending ? 'draft not published' : null}>
      <Button
        id="about-edit"
        ref={ref}
        size="sm"
        variant="primary"
        disabled={state !== 'page'}
        aria-busy={opening || undefined}
        className="relative h-9 w-[118px] shrink-0 gap-1.5 whitespace-nowrap px-0 py-0 text-[13px] font-medium"
        aria-label={pending ? 'edit about, draft waiting' : 'edit about'}
        onClick={onEdit}
      >
        <RiPencilLine size={18} aria-hidden className={opening ? 'motion-safe:animate-pulse' : undefined} />
        edit about
        {pending && <span id="about-edit-draft" aria-hidden className="absolute -right-[5px] -top-[5px] size-3 rounded-control border-2 border-backgroundSecondary bg-caution" />}
      </Button>
    </Tooltip>
  );
}

export function ProfileHeader(props: ProfileHeaderProps) {
  const { name, mine, state, editing, opening, pending, onEdit, startRef, endRef } = props;
  const [edited, setEdited] = useState(false);
  if (editing && !edited) setEdited(true);
  const tight = useAtomValue(textSizeAtom) > 100 && editing;
  return (
    <div className={cn('grid h-16 grid-cols-[minmax(0,1fr)_auto_minmax(min-content,1fr)] items-center gap-3 rounded-panel border border-primaryStroke bg-backgroundSecondary px-[11px] bubble:border-transparent', tight && 'max-[960px]:gap-[12px]')}>
      <div className="flex min-w-0 items-center gap-2.5">
        <HomeLink arrow className={GHOST} />
        {state === 'gone' ? (
          <Who name={name} picture={<span aria-hidden className="size-8 shrink-0 rounded-avatar bg-backgroundTertiary" />} />
        ) : (
          <Person {...props} />
        )}
      </div>
      <div>{editing && <div ref={startRef} className={cn('flex h-[38px] min-w-[164px]', tight && 'max-[960px]:min-w-0')} />}</div>
      <div className="flex items-center justify-end gap-2">
        <span className={cn('flex shrink-0', mine === undefined && 'invisible')}>
          <NotificationsBell className={cn(BELL, tight && 'max-[960px]:w-[36px]')} />
        </span>
        {editing && <div ref={endRef} className={cn('flex h-9 min-w-[215px] bubble:min-w-[219px] shrink-0 justify-end gap-2', tight && 'max-[960px]:min-w-0 max-[960px]:bubble:min-w-0')} />}
        {mine && !editing && <EditButton state={state} opening={opening} pending={pending} onEdit={onEdit} focus={edited} />}
      </div>
    </div>
  );
}
