import { RiArrowRightLine, RiCloseLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { lazy, type RefObject, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { openDm } from '@/infra/atoms/dm-atoms';
import { followingAtom, askPeek, goneNamesAtom, loadPeek, peeksAtom, peeksForgottenAtom } from '@/infra/atoms/follow-atoms';
import { presencesAtom } from '@/infra/atoms/presence-atoms';
import { myNameAtom } from '@/infra/atoms/profile-atoms';
import { closeProfilePopup, profilePopupAtom, type ProfilePopupTarget } from '@/infra/atoms/profile-popup-atoms';
import { askUntilAnswered } from '@/infra/ask-until-answered';
import { onEvents, wantsPresence } from '@/infra/events';
import { worthAsking } from '@/infra/first-load';
import { useIsMobile } from '@/infra/mobile';
import { cleanSocials } from '@/infra/socials';
import { store } from '@/infra/store';
import { useTopic } from '@/infra/use-topic';
import { Badge } from '@/shared-components/Badge';
import { buttonClassName } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { FollowButton } from '@/shared-components/FollowButton';
import { NoSuchUser } from '@/shared-components/NoSuchUser';
import { SHEET_CLOSE, SHEET_DIALOG, SHEET_TALL, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { Who, Word } from '@/shared-components/PersonRow';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Socials } from '@/shared-components/Socials';
import { Tooltip } from '@/shared-components/Tooltip';
import { useHeardUid, VoiceLevel } from '@/shared-components/VoiceLevel';
import { cn } from '@/utils/cn';
import { monthOf } from '@/utils/since';
import { roveTabs, TAB, TAB_OFF, TAB_ON } from '@/utils/tabs';
import { useTabTitle } from '@/infra/use-tab-title';

type PopupTab = 'about' | 'socials';
const POPUP_TABS: readonly PopupTab[] = ['about', 'socials'];
const WORDS = 'text-sm font-semibold text-primaryBlue underline-offset-2 hover:underline';
const SMALL = 'px-3 py-1.5 text-sm max-md:min-h-11';

const About = lazy(() => import('@/shared-components/About').then((m) => ({ default: m.About })));

export function ProfilePopup() {
  const target = useAtomValue(profilePopupAtom);
  return target ? <ProfileDialog key={target.name} target={target} /> : null;
}

export function useProfileCard(name: string, on = true, popup = false) {
  const [tries, setTries] = useState(0);
  const [failed, setFailed] = useState(false);
  const card = useAtomValue(peeksAtom)[name]?.card;
  const gone = useAtomValue(goneNamesAtom)[name] === true;
  const forgotten = useAtomValue(peeksForgottenAtom);
  const heard = useAtomValue(presencesAtom).get(name);
  const [trusted, setTrusted] = useState(() => wantsPresence(name));

  useEffect(() => {
    if (!popup) return;
    const shows = () => !!store.get(peeksAtom)[name] || !!store.get(goneNamesAtom)[name];
    return askUntilAnswered(
      (again, timeoutMs) => askPeek(name, timeoutMs, again),
      () => setFailed(false),
      () => setFailed(!shows()),
      (err) => worthAsking(err) && !shows()
    );
  }, [name, tries, forgotten, popup]);

  useEffect(() => {
    if (failed || !on || popup) return;
    let left = false;
    void loadPeek(name).then(() => {
      if (!left && store.get(peeksForgottenAtom) === forgotten && !store.get(peeksAtom)[name] && !store.get(goneNamesAtom)[name]) setFailed(true);
    });
    return () => {
      left = true;
    };
  }, [name, failed, forgotten, on, popup]);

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
  const peek = useProfileCard(name, true, true);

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
    if (pathname !== openedOn) closeProfilePopup();
  }, [pathname, openedOn]);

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
        SHEET_TALL,
        'md:mx-auto md:mb-auto md:mt-[8dvh] md:h-fit md:max-h-[calc(92dvh-1.5rem)] md:min-h-[min(22rem,calc(92dvh-1.5rem))] md:w-[min(720px,calc(100vw-3rem))]',
        'backdrop:bg-black/60 md:backdrop:backdrop-blur-sm'
      )}
    >
      <SheetGrab onDismiss={close} tall />
      <ProfileCard target={target} peek={peek} openedOn={openedOn} close={close} closeRef={closeRef} />
    </dialog>
  );
}

export function ProfileCard({
  target,
  peek,
  openedOn,
  close,
  closeRef
}: {
  target: ProfilePopupTarget;
  peek: ProfilePeek;
  openedOn: string;
  close: () => void;
  closeRef?: RefObject<HTMLButtonElement | null>;
}) {
  const { name } = target;
  const { card, presence, failed } = peek;
  const [tab, setTab] = useState<PopupTab>('about');
  const friend = useAtomValue(followingAtom)?.find((f) => f.name === name && f.mutual);
  const mine = useAtomValue(myNameAtom) === name;
  const mobile = useIsMobile();
  const shownTab = mobile ? 'about' : tab;
  const heardUid = useHeardUid(name);

  const verified = card?.verified ?? target.verified;
  const oauthVerified = card?.oauth_verified ?? target.oauth_verified;
  const avatar = card ? card.avatar : target.avatar;
  const socials = useMemo(() => cleanSocials(card?.socials), [card?.socials]);
  const page = `/profile/${encodeURIComponent(name)}`;
  const closeButton = (
    <button
      ref={closeRef}
      id="profile-popup-close"
      type="button"
      aria-label="close"
      aria-keyshortcuts="Escape"
      onClick={close}
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors duration-150 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue',
        SHEET_CLOSE
      )}
    >
      <RiCloseLine aria-hidden size={20} />
    </button>
  );

  if (peek.gone) {
    return (
      <>
        <header className="flex shrink-0 items-start justify-between gap-4 px-5 pt-5 max-md:pt-0">
          <h2 id="profile-popup-title" className="min-w-0 truncate text-xl leading-tight">
            {name}
          </h2>
          {closeButton}
        </header>
        <div id="profile-popup-body" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
          <NoSuchUser id="profile-popup-gone" onHome={close} />
        </div>
      </>
    );
  }

  return (
    <>
      <header className="flex shrink-0 items-start gap-4 px-5 pt-5 max-md:pt-0">
        <Face name={name} version={avatar} className="h-14 w-14 text-2xl" />
        <div className="min-w-0 flex-1">
          <h2 id="profile-popup-title" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xl leading-tight">
            <Who name={name} verified={verified} oauthVerified={oauthVerified} />
            {presence && <Word presence={presence} className="font-normal" />}
          </h2>
          <div id="profile-popup-meta" className="mt-1 flex flex-wrap items-center gap-2 text-sm text-textSecondary">
            {!card && !failed && <Bone className="my-0.5 h-4 w-28" />}
            {card?.badge && <Badge group={card.badge} card className="min-w-0" />}
            {typeof card?.followers === 'number' && (
              <span id="profile-popup-followers">
                {card.followers} {card.followers === 1 ? 'follower' : 'followers'}
              </span>
            )}
          </div>
          {!card && !failed && <Bone className="mb-1 mt-2 h-4 w-48 max-w-full" />}
          {card?.bio && (
            <p id="profile-popup-bio" className="mt-1 line-clamp-3 text-textSecondary [overflow-wrap:anywhere]">
              {card.bio}
            </p>
          )}
        </div>
        {closeButton}
      </header>

      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-primaryStroke px-5 py-3 bubble:border-b-0 bubble:pb-4 max-md:grid max-md:auto-cols-fr max-md:grid-flow-col max-md:items-stretch max-md:gap-x-2">
        <FollowButton id="profile-popup-follow" name={name} added={card?.following} addedYou={card?.follows_you} asks className="max-md:min-h-11" />
        {friend && (
          <button
            id="profile-popup-message"
            type="button"
            className={buttonClassName('secondary', SMALL)}
            onClick={() => {
              openDm({ id: '', name, avatar: friend.avatar, verified: friend.verified, bio: friend.bio, presence: friend.presence });
              close();
            }}
          >
            message
          </button>
        )}
        {openedOn !== page && (
          <Link
            id="profile-popup-page"
            to={page}
            onClick={close}
            draggable={false}
            className={buttonClassName('secondary', cn('ml-auto gap-1.5 max-md:ml-0 max-md:px-2 max-md:leading-tight', SMALL))}
          >
            {mine ? 'go to your page' : 'go to their page'}
            <RiArrowRightLine aria-hidden size={16} />
          </Link>
        )}
      </div>

      {mobile && heardUid && <VoiceLevel id="profile-popup-voice" name={name} uid={heardUid} className="shrink-0 border-b border-t-0 px-5 py-3 bubble:border-b-0" />}

      <div
        id="profile-popup-body"
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 bubble:mx-2 bubble:mb-2 bubble:rounded-panel bubble:bg-background bubble:px-3 bubble:py-3"
      >
        {failed ? (
          <p id="profile-popup-failed" className="text-textSecondary">
            could not load {name}.{' '}
            <button type="button" className={WORDS} onClick={peek.retry}>
              try again
            </button>
          </p>
        ) : !card ? (
          <Skeleton id="profile-popup-loading" label={`loading ${name}`} className="flex flex-col gap-3">
            <Bone className="h-9 w-64 max-w-full max-md:hidden" />
            <Bone className="h-4 w-3/4" />
            <Bone className="h-4 w-1/2" />
          </Skeleton>
        ) : (
          <>
            <div id="profile-popup-tabs">
              {!mobile && (
                <div role="tablist" aria-label="about them" onKeyDown={roveTabs} className="flex gap-1 border-b border-primaryStroke bubble:border-transparent">
                  {POPUP_TABS.map((t) => {
                    const on = t === tab;
                    return (
                      <button
                        key={t}
                        id={`profile-popup-tab-${t}`}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        aria-controls={on ? `profile-popup-panel-${t}` : undefined}
                        tabIndex={on ? 0 : -1}
                        onClick={() => setTab(t)}
                        className={cn(TAB, on ? TAB_ON : TAB_OFF)}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              )}
              <div
                id={`profile-popup-panel-${shownTab}`}
                role={mobile ? undefined : 'tabpanel'}
                aria-labelledby={mobile ? undefined : `profile-popup-tab-${shownTab}`}
                className="md:pt-4"
              >
                {shownTab === 'about' ? (
                  <Suspense fallback={null}>
                    <About key={name} name={name} id="profile-popup-about" hideSocials={mobile && !mine} />
                  </Suspense>
                ) : (
                  <div className="flex flex-col gap-3">
                    {card.joined_at && (
                      <p id="profile-popup-joined" className="text-sm text-textSecondary">
                        joined{' '}
                        <Tooltip content={new Date(card.joined_at).toLocaleDateString()}>
                          <time dateTime={card.joined_at}>{monthOf(card.joined_at)}</time>
                        </Tooltip>
                      </p>
                    )}
                    <Socials id="profile-popup-socials" name={name} doc={socials} />
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
