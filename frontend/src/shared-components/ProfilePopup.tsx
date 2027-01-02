import { RiCloseLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, type RefObject, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { openDm } from '@/infra/atoms/dm-atoms';
import { followingAtom, askPeek, goneNamesAtom, loadPeek, peeksAtom, peeksForgottenAtom } from '@/infra/atoms/follow-atoms';
import { presencesAtom } from '@/infra/atoms/presence-atoms';
import { myNameAtom } from '@/infra/atoms/profile-atoms';
import { closeProfilePopup, profilePopupAtom, type ProfilePopupTarget } from '@/infra/atoms/profile-popup-atoms';
import { askUntilAnswered } from '@/infra/ask-until-answered';
import { onEvents, wantsPresence } from '@/infra/events';
import { worthAsking } from '@/infra/first-load';
import { knownPage } from '@/infra/known-page';
import { useIsMobile } from '@/infra/mobile';
import { usePageTurns } from '@/infra/page-turns';
import { store } from '@/infra/store';
import { useTopic } from '@/infra/use-topic';
import { Badge } from '@/shared-components/Badge';
import { buttonClassName } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { FollowButton } from '@/shared-components/FollowButton';
import { lazyPart } from '@/shared-components/lazy-part';
import { NoSuchUser } from '@/shared-components/NoSuchUser';
import { SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { Marks, Word } from '@/shared-components/PersonRow';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { useHeardUid, VoiceLevel } from '@/shared-components/VoiceLevel';
import { cn } from '@/utils/cn';
import { useTabTitle } from '@/infra/use-tab-title';

const WORDS = 'text-sm font-semibold text-primaryBlue underline-offset-2 hover:underline';
const NAME = 'min-w-0 max-w-full truncate text-[1.375rem] font-[650] leading-8 max-md:text-xl max-md:leading-7';
const NAME_LINK = cn(
  'relative -ml-2 -mr-1 inline-flex h-8 min-w-0 items-center rounded-control border border-transparent px-2 outline-none transition-colors duration-150 max-md:h-7',
  'hover:border-secondaryStroke hover:bg-backgroundTertiary hover:text-primaryBlueHover focus-visible:border-primaryBlue',
  "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-bottom-1 max-md:after:-top-3 max-md:after:content-['']"
);
const FACE = 'h-20 w-20 text-3xl max-md:h-14 max-md:w-14 max-md:text-2xl';
const FACE_LINK =
  'group/face flex shrink-0 cursor-pointer self-start rounded-avatar outline-none transition-transform duration-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100';
const FACE_LIT = 'transition-colors duration-150 group-hover/face:border-primaryBlue group-has-[#profile-popup-page:focus-visible]/head:border-primaryBlue';
const PAD = 'px-6 pb-8 pt-5 max-md:px-4 max-md:pb-[calc(2.5rem+env(safe-area-inset-bottom))] max-md:pt-[1.125rem]';
const MIDDLE = 'absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center text-sm text-textSecondary max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]';
const SIZE = {
  full: 'md:h-[min(31.625rem,calc(92dvh-1.5rem))] max-md:h-[min(89dvh,calc(var(--vvh,100dvh)-env(safe-area-inset-top)))]',
  short: 'md:h-[min(15.6875rem,calc(92dvh-1.5rem))] max-md:h-[calc(19.125rem+env(safe-area-inset-bottom))]',
  voiced: 'md:h-[min(15.6875rem,calc(92dvh-1.5rem))] max-md:h-[calc(26.6875rem+env(safe-area-inset-bottom))]'
};

const About = lazyPart(() => import('@/shared-components/About').then((m) => ({ default: m.About })));

export function ProfilePopup() {
  const target = useAtomValue(profilePopupAtom);
  return target ? <ProfileDialog key={target.name} target={target} /> : null;
}

export function useProfileCard(name: string, on = true, popup = false, visit = false) {
  const [tries, setTries] = useState(0);
  const [failed, setFailed] = useState(false);
  const card = useAtomValue(peeksAtom)[name]?.card;
  const gone = useAtomValue(goneNamesAtom)[name] === true;
  const forgotten = useAtomValue(peeksForgottenAtom);
  const heard = useAtomValue(presencesAtom).get(name);
  const [trusted, setTrusted] = useState(() => wantsPresence(name));
  const visited = useRef('');

  useEffect(() => {
    if (!popup) return;
    const shows = () => !!store.get(peeksAtom)[name] || !!store.get(goneNamesAtom)[name];
    return askUntilAnswered(
      (options) => askPeek(name, options),
      () => setFailed(false),
      () => setFailed(!shows()),
      (err) => worthAsking(err) && !shows()
    );
  }, [name, tries, forgotten, popup]);

  useEffect(() => {
    if (failed || !on || popup) return;
    let left = false;
    const visits = visit && visited.current !== name;
    visited.current = name;
    void loadPeek(name, visits).then(() => {
      if (!left && store.get(peeksForgottenAtom) === forgotten && !store.get(peeksAtom)[name] && !store.get(goneNamesAtom)[name]) setFailed(true);
    });
    return () => {
      left = true;
    };
  }, [name, failed, forgotten, on, popup, visit]);

  useTopic(on ? `presence:${name}` : null);
  useEffect(
    () =>
      onEvents((event) => {
        if (event.type === 'presence' && event.name === name) setTrusted(true);
      }),
    [name]
  );

  const presence = (trusted ? heard : undefined) ?? card?.presence;
  const retry = () => {
    setFailed(false);
    if (popup) setTries((n) => n + 1);
  };
  return { card, presence, failed, gone, retry };
}

export type ProfilePeek = ReturnType<typeof useProfileCard>;

function ProfileDialog({ target }: { target: ProfilePopupTarget }) {
  const { name } = target;
  useTabTitle(name);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const pressedBackdrop = useRef(false);
  const { pathname } = useLocation();
  const [openedOn] = useState(pathname);
  const turns = usePageTurns();
  const peek = useProfileCard(name, true, true);
  const heard = useHeardUid(name) !== null;
  const [short] = useState(() => knownPage(target) === false);
  const [size] = useState<keyof typeof SIZE>(() => (!short ? 'full' : heard ? 'voiced' : 'short'));

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    closeRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    if (turns > 0) closeProfilePopup();
  }, [turns]);

  const close = () => dialogRef.current?.close();
  useSheetBack(close);
  const mobile = useIsMobile();

  return (
    <dialog
      ref={dialogRef}
      id="profile-popup"
      data-card-beside=""
      data-name={name}
      data-presence={peek.presence}
      data-sheet={mobile ? '' : undefined}
      data-size={size}
      aria-labelledby="profile-popup-title"
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close();
      }}
      onClose={(event) => {
        if (event.target !== event.currentTarget) return;
        closeProfilePopup();
      }}
      className={cn(
        'overflow-hidden bg-backgroundSecondary p-0 text-base text-textPrimary',
        'open:flex flex-col',
        'm-0 max-h-none w-full max-w-none border border-primaryStroke md:rounded-panel',
        SHEET_DIALOG,
        'max-md:overflow-hidden max-md:pb-0 max-md:[html[data-keyboard]_&]:pb-0',
        SIZE[size],
        'md:mx-auto md:mb-auto md:mt-[8dvh] md:w-[min(720px,calc(100vw-3rem))]',
        'backdrop:bg-black/60 md:backdrop:backdrop-blur-sm'
      )}
    >
      <SheetGrab onDismiss={close} />
      <ProfileCard target={target} peek={peek} openedOn={openedOn} close={close} closeRef={closeRef} short={short} />
    </dialog>
  );
}

function NoPage({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} data-no-page="" className={MIDDLE}>
      <span aria-hidden className="flex flex-col items-center gap-[5px]">
        <span className="h-[7px] w-[54px] rounded-control bg-primaryStroke" />
        <span className="h-[7px] w-[34px] rounded-control bg-primaryStroke" />
        <span className="h-[7px] w-[54px] rounded-control bg-primaryStroke" />
      </span>
      <p className="max-w-full [overflow-wrap:anywhere]">{children}</p>
    </div>
  );
}

function PageLoading({ name, short }: { name: string; short: boolean }) {
  if (short) {
    return (
      <Skeleton id="profile-popup-loading" label={`loading ${name}`} className={MIDDLE}>
        <Bone className="h-3.5 w-[13.75rem] max-w-full" />
      </Skeleton>
    );
  }
  return (
    <Skeleton id="profile-popup-loading" label={`loading ${name}`} className="flex flex-col gap-3">
      <Bone className="h-[1.625rem] w-[55%]" />
      <Bone className="h-3.5" />
      <Bone className="h-3.5 w-4/5" />
      <Bone className="h-[11.875rem] rounded-card" />
      <Bone className="h-3.5 w-[65%]" />
    </Skeleton>
  );
}

export function ProfileCard({
  target,
  peek,
  openedOn,
  close,
  closeRef,
  short = false,
  sample = false
}: {
  target: ProfilePopupTarget;
  peek: ProfilePeek;
  openedOn: string;
  close: () => void;
  closeRef?: RefObject<HTMLButtonElement | null>;
  short?: boolean;
  sample?: boolean;
}) {
  const { name } = target;
  const { card, presence, failed } = peek;
  const friend = useAtomValue(followingAtom)?.find((f) => f.name === name && f.mutual);
  const mine = useAtomValue(myNameAtom) === name;
  const mobile = useIsMobile();
  const heardUid = useHeardUid(name);

  const verified = card?.verified ?? target.verified;
  const oauthVerified = card?.oauth_verified ?? target.oauth_verified;
  const avatar = card ? card.avatar : target.avatar;
  const page = `/profile/${encodeURIComponent(name)}`;
  const goWords = mine ? 'go to your page' : 'go to their page';
  const closeButton = (
    <button
      ref={closeRef}
      id="profile-popup-close"
      type="button"
      aria-label="close"
      aria-keyshortcuts="Escape"
      onClick={close}
      className={cn(
        'absolute right-4 top-[1.125rem] flex h-8 w-8 items-center justify-center rounded-control border border-secondaryStroke bg-backgroundSecondary text-textPrimary transition-colors duration-150 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue max-md:top-0',
        SHEET_CLOSE
      )}
    >
      <RiCloseLine aria-hidden size={20} />
    </button>
  );

  if (peek.gone) {
    return (
      <>
        <header className="relative shrink-0 py-[1.125rem] pl-5 pr-16 max-md:pb-4 max-md:pl-4 max-md:pr-[4.5rem] max-md:pt-0">
          <h2 id="profile-popup-title" className={NAME}>
            {name}
          </h2>
          {closeButton}
        </header>
        <div id="profile-popup-body" className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-background">
          <div className="my-auto">
            <NoSuchUser id="profile-popup-gone" onHome={close} />
          </div>
        </div>
      </>
    );
  }

  const loading = <PageLoading name={name} short={short} />;
  return (
    <>
      <header
        className={cn(
          'group/head relative flex shrink-0 gap-4 border-b px-5 py-[1.125rem] max-md:grid max-md:grid-cols-[3.5rem_minmax(0,1fr)] max-md:gap-3.5 max-md:px-4 max-md:pb-4 max-md:pt-0',
          short ? 'border-transparent' : 'border-primaryStroke'
        )}
      >
        {openedOn === page ? (
          <Face name={name} version={avatar} className={FACE} />
        ) : (
          <Tooltip content={goWords}>
            <Link id="profile-popup-face" to={page} onClick={close} draggable={false} tabIndex={-1} aria-hidden className={FACE_LINK}>
              <Face name={name} version={avatar} className={cn(FACE, FACE_LIT)} />
            </Link>
          </Tooltip>
        )}
        <div className={cn('flex min-w-0 flex-1 flex-col gap-2.5 max-md:contents', mine ? 'justify-center' : 'justify-between')}>
          <div className="flex min-w-0 items-center gap-2.5 pr-11 max-md:flex-col max-md:items-stretch max-md:gap-1 max-md:pr-[3.25rem]">
            <h2 className="flex min-w-0 items-center gap-2.5 text-base">
              {openedOn === page ? (
                <span id="profile-popup-title" className={NAME}>
                  {name}
                </span>
              ) : (
                <Tooltip content={goWords}>
                  <Link id="profile-popup-page" to={page} onClick={close} draggable={false} aria-label={`${name}, ${goWords}`} className={NAME_LINK}>
                    <span id="profile-popup-title" className={NAME}>
                      {name}
                    </span>
                  </Link>
                </Tooltip>
              )}
              <Marks verified={verified} oauthVerified={oauthVerified} />
            </h2>
            <div id="profile-popup-meta" className="flex h-6 shrink-0 items-center gap-2.5 max-md:min-w-0 max-md:flex-row-reverse max-md:justify-end">
              {!card && !failed && <Bone className="h-4 w-28" />}
              {(card || failed) && presence && <Word presence={presence} className="text-[0.8125rem] font-normal text-textSecondary" />}
              {card?.badge && <Badge group={card.badge} card className="min-w-0" />}
            </div>
          </div>
          {!mine && (
            <div
              id="profile-popup-actions"
              className="flex h-[2.125rem] shrink-0 gap-2.5 max-md:col-span-2 max-md:grid max-md:h-11 max-md:auto-cols-[minmax(0,1fr)] max-md:grid-flow-col"
            >
              <FollowButton id="profile-popup-follow" name={name} added={card?.following} addedYou={card?.follows_you} asks className="h-full w-[11.1875rem] max-md:w-full" />
              {friend && (
                <button
                  id="profile-popup-message"
                  type="button"
                  className={buttonClassName('secondary', 'h-full border-secondaryStroke px-5 py-0 text-sm')}
                  onClick={() => {
                    openDm({ id: '', name, avatar: friend.avatar, verified: friend.verified, bio: friend.bio, presence: friend.presence });
                    close();
                  }}
                >
                  message
                </button>
              )}
            </div>
          )}
        </div>
        {closeButton}
      </header>

      {mobile && heardUid && <VoiceLevel id="profile-popup-voice" name={name} uid={heardUid} className="shrink-0 border-b border-t-0 px-4 py-3" />}

      <div id="profile-popup-body" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background">
        <div className={PAD}>
          {failed ? (
            <p id="profile-popup-failed" className={MIDDLE}>
              <span className="max-w-full [overflow-wrap:anywhere]">could not load {name}.</span>
              <button type="button" className={WORDS} onClick={peek.retry}>
                try again
              </button>
            </p>
          ) : !card ? (
            loading
          ) : (
            <Suspense fallback={loading}>
              <About
                key={name}
                name={name}
                id="profile-popup-about"
                hideSocials={mobile && !mine}
                loading={loading}
                empty={(words) => <NoPage id="profile-popup-about">{mine && !sample ? 'nothing on your about yet.' : words}</NoPage>}
              />
            </Suspense>
          )}
        </div>
      </div>
    </>
  );
}
