import {
  RiAddLine,
  RiArrowLeftSLine,
  RiArrowUpLine,
  RiChatOffLine,
  RiCloseLine,
  RiHand,
  RiLoader4Line,
  RiPhoneFill,
  RiPhoneLine,
  RiSearchLine,
  RiShieldCheckFill,
  RiShieldLine
} from '@remixicon/react';
import { atom, useAtomValue } from 'jotai';
import {
  type CSSProperties,
  type DOMAttributes,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Link } from 'react-router-dom';

import { type DmLine } from '@/infra/api';
import { accountAtom, meAtom } from '@/infra/atoms/auth-atoms';
import { anyAttached, attachedKeys, type Attached, attachError as attachedError, idsOf, isPictureRefusal, MAX_CHAT_IMAGES, refusedPictures, releaseAttached, settledAttached } from '@/infra/chat-attach';
import { WINDOW_LINES } from '@/infra/chat-window';
import { trimBlankLines } from '@/infra/code-text';
import { type ChatBox as Box, keepDmBox, keptDmBox } from '@/infra/atoms/chat-layout-atoms';
import {
  askAhead,
  boxKey,
  clearDmNotice,
  clearDmPrompt,
  clearDmResults,
  type Dm,
  deleteDm,
  dmActiveAtom,
  dmArrived,
  dmAttach,
  dmAttachPeers,
  dmBackAs,
  dmDeletedAtom,
  dmHeldAs,
  dmJumpAtom,
  dmMovedAtom,
  dmNoticeAtom,
  dmOpenAtom,
  dmPeerOf,
  dmPlace,
  dmPress,
  dmPromptAtom,
  dmSheetAtom,
  dmsShown,
  dmReadingAtom,
  dmResultsAtom,
  dmSign,
  dmThreadsAtom,
  dmsAtom,
  hideDmEmbed,
  hideDms,
  lastDmId,
  latestDm,
  letGoDm,
  loadNewerDm,
  loadOlderDm,
  loadThread,
  markRead,
  moveDmAttach,
  nudgeShield,
  openDm,
  openDmLine,
  pickDm,
  reactDm,
  removeDm,
  retryDmNotice,
  sealedParts,
  searchDm,
  selectDm,
  sendDm,
  sendMascot,
  settleDm,
  shieldMediaAtom,
  showDmNotice
} from '@/infra/atoms/dm-atoms';
import { type ComposerAction, type ComposerFlash, type ComposerState, fieldDisabled, DM_PROMPT_WORDS, type DmPrompt, dmShieldPrompt, READY } from '@/infra/composer-state';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { dmCallAtom, dmCallBusyAtom, endDmCall, startDmCall } from '@/infra/atoms/dm-call-atoms';
import { followingAtom, followingFailedAtom, retryFollowing } from '@/infra/atoms/follow-atoms';
import { myAvatarVersionAtom } from '@/infra/atoms/profile-atoms';
import { type ChatStyle, chatStyleAtom, type PanelSide, panelSideAtom } from '@/infra/atoms/settings-atoms';
import { openShieldSetup, openUnlockSheet, shieldDmsAtom, shieldOptinAtom, shieldStateAtom, shieldUnlockOnAtom } from '@/infra/atoms/shield-state';
import { useUnlockOnOpen } from '@/shared-components/shield/useUnlockOnOpen';
import { FACE_SIZE } from '@/infra/chat-face';
import { fingerInGlide, forgetScroll, GLIDE_MS, handOn, keepFocus, stuckAfterScroll, useBottomPin, userScrolling } from '@/infra/keyboard';
import { briefPhase } from '@/infra/dm-call';
import { typesElsewhere } from '@/infra/late-notice';
import { beforeTurn, COMPOSER_BOTTOM, PHONE_LAYER, useIsMobile, useTouchChat } from '@/infra/mobile';
import { EASE_OUT_CLASS } from '@/infra/motion';
import { isMascot, type Mascot as MascotKind, mascotSaid } from '@/infra/mascot';
import { usePageTurns } from '@/infra/page-turns';
import { usePrefetchOnPointerDown } from '@/infra/prefetch';
import { beforeEmotesGo } from '@/infra/emotes';
import { eventsPhaseAtom } from '@/infra/events';
import { BOX_REST_MS, type BoxedLine, type Edit, type FailedLine, failedLinesAtom, holdingNames, holdNames, keepFailed, markEdit, type Marked, nameNow, nextTurn, placeNow, takeFailed, typedSince, type Way } from '@/infra/failed-lines';
import { holdsKey, keepKey, ownKey, type SendKey, takeKey } from '@/infra/send-key';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { ATTACH_ACCEPT, pasteFiles, splitFiles } from '@/shared-components/ChatAttach';
import { ChatLineShape, clock, LineActions, placeOf, quoteWords, ReplyQuote, stamp } from '@/shared-components/ChatLine';
import { ChatList } from '@/shared-components/ChatList';
import { ChatEmbeds } from '@/shared-components/ChatEmbeds';
import { ChatAudioPlayer } from '@/shared-components/ChatAudioPlayer';
import { LinkEmbed } from '@/shared-components/LinkEmbed';
import { ChatVideoPlayer } from '@/shared-components/ChatVideoPlayer';
import { MediaGallery, MediaKeeper, MediaPlace, type ShownLine } from '@/shared-components/MediaGallery';
import { type AttachHandle, type AttachImages, AttachMenu, type AttachVoice } from '@/shared-components/AttachMenu';
import { AttachPanel, attachPicked } from '@/shared-components/AttachViews';
import { fitPictures } from '@/infra/attach-menu';
import { ChatImages } from '@/shared-components/ChatPanel';
import { SearchField, SearchFilters, SearchHit, SearchResults, useChatSearch } from '@/shared-components/ChatSearch';
import { ChatLatestButton, ChatPausedBar, isEndKey, FOLLOW_PX, smoothOnPhone, smoothResume, useSettledPause } from '@/shared-components/ChatPausedBar';
import { ScrollFades } from '@/shared-components/ScrollFade';
import { Face } from '@/shared-components/Face';
import { DropTarget, useFileDrop } from '@/shared-components/FileDrop';
import { useEmoteComplete } from '@/shared-components/EmoteComplete';
import { useMentionComplete } from '@/shared-components/MentionComplete';
import { LineInUse } from '@/shared-components/line-in-use';
import { LinkedText } from '@/shared-components/LinkedText';
import { SHEET_FLICK, SHEET_MS, SHEET_SNAP, useSheetBack, useSheetPlace } from '@/shared-components/MobileSheet';
import { panelClassName } from '@/shared-components/Panel';
import { PersonCard } from '@/shared-components/PersonCard';
import { usePeek } from '@/shared-components/peek';
import { ReactionChips } from '@/shared-components/Reactions';
import { Who } from '@/shared-components/PersonRow';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { useChats } from '@/shared-components/PhoneRows';
import { ProfileLink, profilePath, useShowProfile } from '@/shared-components/ProfileLink';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { ChatSkeleton } from '@/shared-components/ChatSkeleton';
import { COMPOSER_SLOT as SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, FIELD_TAP, IN_PILL, INPUT, INPUT_BUTTON, PILL } from '@/shared-components/input';
import { ChatTextBox, type ComposerElement, isSendKey } from '@/shared-components/ChatTextBox';
import { pickBackward, pickedBackward } from '@/shared-components/composer-dom';
import { ComposerSlot } from '@/shared-components/ComposerSlot';
import { Tooltip } from '@/shared-components/Tooltip';
import { type RecordedClip, useChatRecorder } from '@/shared-components/useVoiceRecorder';
import { type RetryFocus, useRetryFocus } from '@/shared-components/useRetryFocus';
import { behindBox, closesFirst, useLooseEscape } from '@/shared-components/useLooseEscape';
import { useStackLayer, useStackPlace } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';
import { Mascot, useMascotColor } from '@/shared-components/Mascot';
import { MoodGrid } from '@/shared-components/MoodGrid';
import { useTabTitle } from '@/infra/use-tab-title';
import { lockedLine, NO_MEDIA, noticeWords, OPTIN_OFF_LABEL, OPTIN_ON_DETAIL, OPTIN_ON_LABEL, plainHere } from '@/infra/shield/dm-logic';
import { KeysChangedNotice } from '@/shared-components/shield/KeysChangedNotice';
import { SealedMark } from '@/shared-components/shield/SealedMark';
import { SealedMedia } from '@/shared-components/shield/SealedMedia';
import { SealedPlaceholder } from '@/shared-components/shield/SealedPlaceholder';
import { SealedRaw } from '@/shared-components/shield/SealedRaw';
import { ShieldAsk, ShieldToggle } from '@/shared-components/shield/ShieldToggle';
import { type Held, heldPlace, movedBy, showSpot, type Spot, spotIn } from '@/infra/keep-place';
import { cantGrab } from '@/infra/modal-guard';
import { shouldIgnore } from '@/infra/save-shortcut';
import { signPieces } from '@/shared-components/direction-marks';

type DmFailed = FailedLine<DmLine>;
type Out = Marked & { peer: string; line: DmFailed; sending: SendKey | null; boxed: boolean; aside: boolean; keys: ReadonlySet<string>; held: Attached | null; uploading: boolean; press: number };

const fromBox = (outs: Out[], peer: string) => outs.find((one) => one.peer === peer && one.boxed && !one.aside);

const GRIP = 'touch-none select-none [-webkit-touch-callout:none]';
const MIN_W = 300;
const MIN_H = 260;
const PEEK_MS = 100;
const MAX_CHARS = 1500;
const OLDER_PX = 48;
const NEWER_PX = 1500;
const NEWER_AGAIN_MS = 3100;
const REST_MS = 150;
const ANCHOR_MS = 60;
const MOST_IN_USE = 3;
const PUT_AWAY: CSSProperties = { position: 'absolute', height: 0, minHeight: 0, padding: 0, overflow: 'hidden', visibility: 'hidden', pointerEvents: 'none' };

const roomIn = (el: HTMLElement) => Number(el.dataset.room ?? 0);

function giveRoom(el: HTMLElement, px: number) {
  if (px === roomIn(el)) return;
  if (px > 0) {
    el.dataset.room = String(px);
    el.style.setProperty('--room', `${px - (parseFloat(getComputedStyle(el).rowGap) || 0)}px`);
  } else delete el.dataset.room;
}

function takeRoom(el: HTMLElement) {
  const [room, at] = [roomIn(el), el.scrollTop];
  if (room === 0) return;
  giveRoom(el, 0);
  el.scrollTop = Math.max(0, at - room);
}

const shifted = ({ scroll, rows }: Held, by: number): Held => ({ scroll: scroll - by, rows: rows.map(({ id, top }) => ({ id, top: top - by })) });

function holdStill(el: HTMLElement, held: Held): boolean {
  const moved = movedBy(el, held);
  if (moved === null) return false;
  const cut = el.scrollTop < held.scroll && el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
  const from = cut ? held.scroll : el.scrollTop;
  if (moved < 0 && handOn(el)) {
    giveRoom(el, roomIn(el) - moved);
    if (cut) el.scrollTop = from;
    return true;
  }
  const taken = moved > 0 ? Math.min(roomIn(el), moved) : 0;
  giveRoom(el, roomIn(el) - taken);
  if (cut || Math.abs(moved - taken) > 0.01) el.scrollTop = from + moved - taken;
  return true;
}

const SQUARE = 'relative block shrink-0 border transition-[border-color] duration-150 focus-visible:outline-none';
const SQUARE_OFF = 'border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue';
const SQUARE_ON = 'border-primaryBlue';
const HEADER_BUTTON =
  'shrink-0 rounded-control border border-transparent p-0.5 transition-colors duration-150 bubble:p-px hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const room = () => ({ w: document.documentElement.clientWidth, h: document.documentElement.clientHeight });

function moved(rect: DOMRect, dx: number, dy: number): Box {
  const r = room();
  return {
    x: clamp(rect.left + dx, 0, Math.max(0, r.w - rect.width)),
    y: clamp(rect.top + dy, 0, Math.max(0, r.h - rect.height)),
    w: rect.width,
    h: rect.height
  };
}

function resized(rect: DOMRect, dx: number, dy: number, sx: number, sy: number): Box {
  const r = room();
  let x = rect.left;
  let y = rect.top;
  let w = rect.width;
  let h = rect.height;
  if (sx > 0) w = clamp(w + dx, MIN_W, Math.max(MIN_W, r.w - x));
  else {
    w = clamp(w - dx, MIN_W, rect.right);
    x = rect.right - w;
  }
  if (sy > 0) h = clamp(h + dy, MIN_H, Math.max(MIN_H, r.h - y));
  else {
    h = clamp(h - dy, MIN_H, rect.bottom);
    y = rect.bottom - h;
  }
  return { x, y, w, h };
}

function fitted(box: Box): Box {
  const r = room();
  const w = Math.min(Math.max(box.w, MIN_W), r.w);
  const h = Math.min(Math.max(box.h, MIN_H), r.h);
  return { w, h, x: clamp(box.x, 0, Math.max(0, r.w - w)), y: clamp(box.y, 0, Math.max(0, r.h - h)) };
}

const CORNERS = [
  { id: 'nw', sx: -1, sy: -1, className: '-left-px -top-px cursor-nwse-resize border-l-2 border-t-2' },
  { id: 'ne', sx: 1, sy: -1, className: '-right-px -top-px cursor-nesw-resize border-r-2 border-t-2' },
  { id: 'sw', sx: -1, sy: 1, className: '-bottom-px -left-px cursor-nesw-resize border-b-2 border-l-2' },
  { id: 'se', sx: 1, sy: 1, className: '-bottom-px -right-px cursor-nwse-resize border-b-2 border-r-2' }
] as const;

const tabId = (name: string) => `friend-chat-tab-${name}`;
const keyTip = () => [...document.querySelectorAll('[data-shown="focus"]')].some((tip) => !tip.querySelector('#notifications'));
const tipHolds = (given = false) => !!document.querySelector('[data-shown="alone"]') || (!given && keyTip());

const RING = 'border-backgroundSecondary';

interface TabProps {
  dm: Dm;
  selected: boolean;
  reachable: boolean;
  side: PanelSide;
  bare: boolean;
  onKey: (e: KeyboardEvent<HTMLButtonElement>) => void;
}

function Tab({ dm, selected, reachable, side, bare, onKey }: TabProps) {
  const peek = usePeek(PEEK_MS);
  const profile = useShowProfile();
  const prefetch = usePrefetchOnPointerDown(selected && !profile.popup ? profilePath(dm.name) : null);
  return (
    <span
      className="group/tab relative shrink-0"
      onPointerEnter={(e) => peek.show(e, e.currentTarget.closest('#friend-chat-rail'))}
      onPointerLeave={(e) => peek.leave(e.currentTarget)}
      onFocus={(e) => peek.focus(e, e.currentTarget.closest('#friend-chat-rail'))}
      onBlur={peek.blur}
      onKeyDown={bare ? undefined : peek.keyDown}
    >
      <button
        id={tabId(dm.name)}
        role="tab"
        type="button"
        aria-selected={selected}
        aria-controls="friend-chat-thread"
        tabIndex={reachable ? 0 : -1}
        aria-label={`chat with ${dm.name}${dm.unread > 0 ? `, ${dm.unread} new` : ''}`}
        aria-haspopup={selected && profile.popup ? 'dialog' : undefined}
        data-unread={dm.unread || undefined}
        {...prefetch}
        onClick={() => {
          if (selected) {
            profile.show(dm);
            return;
          }
          selectDm(dm.name);
          document.getElementById('friend-chat-text')?.focus();
        }}
        onKeyDown={onKey}
        className={cn(SQUARE, 'rounded-control', selected ? SQUARE_ON : SQUARE_OFF)}
      >
        <span className="relative flex">
          <Face name={dm.name} version={dm.avatar} />
          <PresenceSquare status={dm.presence} className={RING} />
        </span>
        {dm.unread > 0 && (
          <span
            id={`friend-chat-unread-${dm.name}`}
            aria-hidden
            className="absolute -left-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-control border border-backgroundSecondary bg-primaryBlue px-0.5 text-[10px] font-semibold leading-none text-background"
          >
            {dm.unread > 99 ? '99+' : dm.unread}
          </span>
        )}
      </button>
      <Tooltip content="close chat">
        <button
          id={`friend-chat-remove-${dm.name}`}
          type="button"
          aria-label={`close the chat with ${dm.name}`}
          onClick={(e) => {
            if (e.currentTarget.matches(':focus-visible')) {
              const tabs = [...document.querySelectorAll<HTMLElement>('#friend-chat-tabs [role="tab"]')];
              const at = tabs.findIndex((t) => t.id === tabId(dm.name));
              (tabs[at + 1] ?? tabs[at - 1] ?? document.getElementById('friend-chat-new'))?.focus();
            }
            removeDm(dm.name);
          }}
          className={cn(
            'absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary',
            'opacity-0 transition-opacity duration-150 hover:border-primaryBlue hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:opacity-100 focus-visible:outline-none group-hover/tab:opacity-100'
          )}
        >
          <RiCloseLine aria-hidden size={10} />
        </button>
      </Tooltip>
      {peek.at && !bare && <PersonCard id={`friend-chat-peek-${dm.name}`} person={dm} at={peek.at} side={side} hold={peek.hold} />}
    </span>
  );
}

function Rail({ dms, active, side, bare }: { dms: Dm[]; active: string | null; side: PanelSide; bare: boolean }) {
  function onKey(e: KeyboardEvent<HTMLButtonElement>, at: number) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const next = dms[(at + (e.key === 'ArrowDown' ? 1 : -1) + dms.length) % dms.length];
    if (!next) return;
    selectDm(next.name);
    document.getElementById(tabId(next.name))?.focus();
  }
  return (
    <div
      id="friend-chat-rail"
      className={cn(
        'flex shrink-0 flex-col gap-2 overflow-y-auto p-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        side === 'right' ? 'border-l border-primaryStroke' : 'border-r border-primaryStroke'
      )}
    >
      <div id="friend-chat-tabs" role="tablist" aria-orientation="vertical" aria-label="open chats" className="flex flex-col gap-2">
        {dms.map((d, i) => (
          <Tab key={d.name} dm={d} selected={d.name === active} reachable={d.name === active || (active === null && i === 0)} side={side} bare={bare} onKey={(e) => onKey(e, i)} />
        ))}
      </div>
      <Tooltip content="new chat: pick a friend">
        <button
          id="friend-chat-new"
          type="button"
          aria-pressed={active === null}
          aria-label="new chat"
          onClick={pickDm}
          className={cn(
            SQUARE,
            'flex h-[calc(2.5rem+2px)] w-[calc(2.5rem+2px)] rounded-control items-center justify-center',
            active === null ? cn(SQUARE_ON, 'text-primaryBlue') : cn(SQUARE_OFF, 'text-textSecondary')
          )}
        >
          <RiAddLine aria-hidden size={20} />
        </button>
      </Tooltip>
    </div>
  );
}

function NoFriends({ name }: { name: string }) {
  const color = useMascotColor(name);
  return (
    <div id="friend-chat-pick-empty" className="flex h-full flex-col items-center justify-center gap-3 p-4">
      <Mascot kind="sleepy" color={color} size={96} />
      <p className="text-center text-textTertiary">no friends yet</p>
    </div>
  );
}

function PickFailed() {
  return (
    <div id="friend-chat-pick-failed" className="flex h-full flex-col items-center justify-center gap-3 p-4">
      <p className="text-center text-sm text-textSecondary">could not load</p>
      <Button id="friend-chat-pick-retry" size="sm" onClick={() => void retryFollowing()}>
        try again
      </Button>
    </div>
  );
}

function Picker({ dms }: { dms: Dm[] }) {
  const following = useAtomValue(followingAtom);
  const failed = useAtomValue(followingFailedAtom);
  const me = useAtomValue(meAtom);
  const friends = following?.filter((f) => f.mutual) ?? [];
  const open = new Set(dms.map((d) => d.name));
  return (
    <div id="friend-chat-pick" className="min-h-0 flex-1 overflow-y-auto p-3">
      {following === undefined && failed ? (
        <PickFailed />
      ) : following === undefined ? (
        <Skeleton id="friend-chat-pick-loading" className="grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex flex-col items-center gap-1.5 p-2">
              <Bone className="h-10 w-10 rounded-avatar" />
              <Bone className="h-3 w-12" />
            </div>
          ))}
        </Skeleton>
      ) : friends.length === 0 ? (
        <NoFriends name={me ?? ''} />
      ) : (
        <>
          <p className="mb-3 text-sm text-textSecondary">pick a friend to chat with.</p>
          <ul aria-label="friends" className="grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-2">
            {friends.map((f) => (
              <li key={f.name}>
                <Tooltip content={f.bio || f.name}>
                  <button
                    id={`friend-chat-pick-${f.name}`}
                    type="button"
                    aria-label={`chat with ${f.name}`}
                    onClick={() => openDm({ id: '', name: f.name, avatar: f.avatar, verified: f.verified, bio: f.bio, presence: f.presence })}
                    className={cn('select-inherit', SQUARE, 'flex w-full flex-col items-center gap-1.5 rounded-card p-2', open.has(f.name) ? SQUARE_ON : SQUARE_OFF)}
                  >
                    <span className="relative block">
                      <Face name={f.name} version={f.avatar} />
                      <PresenceSquare status={f.presence} className={RING} />
                    </span>
                    <span className="w-full truncate text-center text-xs">{f.name}</span>
                  </button>
                </Tooltip>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const SHEET_SLIDE = `duration-200 ${EASE_OUT_CLASS} motion-reduce:transition-none`;
const SHEET_DIM = 0.6;
const SHEET_TURN_PX = 48;
const SHEET_TAP_PX = 6;
const SHEET_FULL = 'min(100dvh - 60px, var(--vvh, 100dvh) - 24px)';
const SHEET_HALF = 'min(57dvh, var(--vvh, 100dvh) - 24px)';

type SheetGrip = Pick<DOMAttributes<HTMLElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>;

function sheetHeight(full: boolean, drag: number): string {
  if (full) return SHEET_FULL;
  return `min(${SHEET_FULL}, ${SHEET_HALF} + ${Math.max(0, -drag)}px)`;
}

function useSheet(place: ReturnType<typeof useSheetPlace>, active: boolean, full: boolean, onDismiss: () => void, onFull: () => void, given: () => boolean) {
  const [entered, setEntered] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [sizing, setSizing] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  const [wasFull, setWasFull] = useState(full);
  if (wasActive !== active) {
    setWasActive(active);
    setEntered(false);
    setLeaving(false);
    setDrag(null);
  }
  if (wasFull !== full) {
    setWasFull(full);
    setSizing((n) => n + 1);
  }
  const held = useRef<{ id: number; y: number; lastY: number; lastT: number; speed: number } | null>(null);
  const dragged = useRef(false);
  const dismiss = useRef(onDismiss);
  const wasGiven = useRef(given);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
    wasGiven.current = given;
  });

  useEffect(() => {
    if (!active) return;
    const frame = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [active]);

  useEffect(() => {
    if (!leaving) return;
    const done = window.setTimeout(() => dismiss.current(), SHEET_MS);
    return () => window.clearTimeout(done);
  }, [leaving]);

  useEffect(() => {
    if (!sizing) return;
    const done = window.setTimeout(() => setSizing(0), SHEET_MS + 50);
    return () => window.clearTimeout(done);
  }, [sizing]);

  useSheetBack(() => setLeaving(true), active, 'dm', place);

  useEffect(() => {
    if (!active) return;
    let held = false;
    let named = false;
    const look = () => {
      held = tipHolds(true) || closesFirst('dm');
      named = keyTip();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e) || held || (named && !wasGiven.current()) || document.querySelector('dialog:modal')) return;
      setLeaving(true);
    };
    window.addEventListener('keydown', look, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', look, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [active]);

  const turn = () => (full ? setLeaving(true) : onFull());

  const grip: SheetGrip = {
    onPointerDown(e) {
      const control = (e.target as Element).closest('button, input, textarea, a, [contenteditable="true"]');
      if (e.button !== 0 || held.current || cantGrab(e) || (control && control !== e.currentTarget)) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragged.current = false;
      held.current = { id: e.pointerId, y: e.clientY, lastY: e.clientY, lastT: e.timeStamp, speed: 0 };
    },
    onPointerMove(e) {
      const h = held.current;
      if (!h || e.pointerId !== h.id) return;
      const dt = e.timeStamp - h.lastT;
      if (dt > 0) h.speed = (e.clientY - h.lastY) / dt;
      h.lastY = e.clientY;
      h.lastT = e.timeStamp;
      const by = e.clientY - h.y;
      if (Math.abs(by) > SHEET_TAP_PX) dragged.current = true;
      if (dragged.current) setDrag(by);
    },
    onPointerUp(e) {
      const h = held.current;
      if (!h || e.pointerId !== h.id) return;
      held.current = null;
      if (!dragged.current) return;
      const by = e.clientY - h.y;
      const tall = e.currentTarget.closest('#friend-chat')?.getBoundingClientRect().height ?? window.innerHeight;
      setDrag(null);
      setSizing((n) => n + 1);
      if (by < 0 && !full && (h.speed < -SHEET_FLICK || by < -SHEET_TURN_PX)) onFull();
      else if (by > 0 && (h.speed > SHEET_FLICK || by > (full ? tall * SHEET_SNAP : SHEET_TURN_PX))) setLeaving(true);
    },
    onPointerCancel(e) {
      if (held.current?.id !== e.pointerId) return;
      held.current = null;
      setDrag(null);
    }
  };

  const tap = () => {
    if (!dragged.current) turn();
    dragged.current = false;
  };

  return { drag, full, sizing: sizing > 0, up: entered && !leaving, leave: () => setLeaving(true), grip, tap };
}

type Sheet = ReturnType<typeof useSheet>;

function MobileSheet({ sheet, label, with: name, children }: { sheet: Sheet; label: string; with?: string; children: ReactNode }) {
  const { drag, full, sizing, up, grip, tap } = sheet;
  const layer = useRef<HTMLDivElement | null>(null);
  useStackLayer(layer, 'dm');
  const box = useRef<HTMLElement | null>(null);
  const [opener] = useState(() => document.activeElement);
  const [keyed] = useState(() => !!document.activeElement?.matches(':focus-visible'));
  useLayoutEffect(() => {
    store.set(dmSheetAtom, true);
    return () => store.set(dmSheetAtom, false);
  }, []);
  useEffect(() => {
    if (!closesFirst('dm') && !typesElsewhere(box.current) && !box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body) return;
      if (!(opener instanceof HTMLElement) || opener === document.body || !opener.isConnected || opener.matches('input, textarea, [contenteditable]')) return;
      opener.focus({ preventScroll: true });
      if (!keyed && opener.matches(':focus-visible')) opener.blur();
    };
  }, [opener, keyed]);
  const pulled = Math.max(0, drag ?? 0);
  const shown = up ? 1 - Math.min(1, pulled / Math.max(1, window.innerHeight / 2)) : 0;
  return createPortal(
    <div ref={layer} data-sheet-open="" className={PHONE_LAYER}>
      <div
        aria-hidden
        onClick={sheet.leave}
        className={cn('absolute inset-0 touch-none', drag === null && cn('transition-colors', SHEET_SLIDE))}
        style={{ backgroundColor: `rgb(0 0 0 / ${shown * SHEET_DIM})` }}
      />
      <section
        ref={box}
        id="friend-chat"
        role="dialog"
        aria-modal
        tabIndex={-1}
        aria-label={label}
        data-with={name}
        data-size={full ? 'full' : 'half'}
        className={cn(
          'absolute inset-x-0 bottom-0 flex flex-col overflow-x-hidden rounded-t-panel border-t outline-none border-secondaryStroke bg-backgroundSecondary pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-base text-textPrimary',
          drag === null && cn(sizing ? 'transition-[transform,height]' : 'transition-transform', SHEET_SLIDE)
        )}
        style={{ height: sheetHeight(full, drag ?? 0), transform: up ? `translateY(${pulled}px)` : 'translateY(100%)' }}
      >
        <button
          id="friend-chat-grab"
          type="button"
          aria-label={full ? 'close the chat' : 'open latest chat'}
          {...grip}
          onClick={tap}
          className={cn('group/grab flex h-11 w-full shrink-0 cursor-grab items-center justify-center outline-none', GRIP)}
        >
          <span aria-hidden className="h-1 w-11 rounded-control bg-secondaryStroke group-focus-visible/grab:bg-primaryBlue" />
        </button>
        {children}
      </section>
    </div>,
    document.body
  );
}

interface DmRowProps {
  line: DmLine;
  peer: string;
  me: string | null | undefined;
  shape: ChatStyle;
  myAvatar: number | null;
  dmVerified: boolean;
  dmAvatar: number | null;
  mine: boolean;
  first: boolean;
  bucket: boolean;
  last: boolean;
  flashed: boolean;
  shieldVerified: boolean;
  away: boolean;
  onReply: (line: DmLine) => void;
  onJump: (id: number) => void;
  onUse: (line: DmLine, on: boolean) => void;
}

const DmRow = memo(function DmRow({
  line,
  peer,
  me,
  shape,
  myAvatar,
  dmVerified,
  dmAvatar,
  mine,
  first,
  bucket,
  last,
  flashed,
  shieldVerified,
  away,
  onReply,
  onJump,
  onUse
}: DmRowProps) {
  const now = useRef(line);
  useLayoutEffect(() => {
    now.current = line;
  }, [line]);
  const use = useCallback((on: boolean) => onUse(now.current, on), [onUse]);
  const person = { name: line.from, verified: mine || dmVerified, avatar: mine ? myAvatar : dmAvatar };
  const mascot = line.kind === 'mascot' && isMascot(line.mascot) ? line.mascot : null;
  const locked = line.sealed && line.lock && line.lock !== 'ok' ? line.lock : null;
  const text = mascot ? '' : line.text;
  const row = (
    <ChatLineShape
      shape={shape}
      mine={mine}
      at={line.at}
      name={line.from}
      who={
        <ProfileLink person={person} className={cn('font-semibold underline-offset-2 hover:underline', mine && 'text-primaryBlue')}>
          {line.from}
        </ProfileLink>
      }
      face={
        <ProfileLink person={person} twin className="flex">
          <Face name={line.from} version={person.avatar} className={FACE_SIZE[shape]} />
        </ProfileLink>
      }
      faced
      words={
        mascot ? (
          <MascotWords line={line} kind={mascot} me={me} />
        ) : locked === 'locked' ? (
          <SealedRaw sealed={line.sealed} />
        ) : locked ? (
          <SealedPlaceholder state={locked} />
        ) : text ? (
          <span className="whitespace-pre-wrap">
            <LinkedText text={text} mentions={line.mentions} />
            {line.skew && <span className="ml-1.5 text-xs text-textTertiary">time doesn&apos;t match</span>}
          </span>
        ) : null
      }
      mark={line.sealed ? <SealedMark verified={shieldVerified} /> : undefined}
      media={
        line.images.length > 0 || line.video ? (
          <SealedMedia media={line.sealedMedia} ids={line.video ? [...line.images, line.video.id, line.video.poster] : line.images} shaped>
            <MediaGallery line={{ ...line, avatar: person.avatar }}>
              <ChatImages ids={line.images} sizes={line.sizes} />
              {line.video && <ChatVideoPlayer video={line.video} />}
            </MediaGallery>
          </SealedMedia>
        ) : undefined
      }
      pictures={
        line.audio || text || line.embed ? (
          <>
            {line.audio && (
              <SealedMedia media={line.sealedMedia} ids={[line.audio.id]}>
                <ChatAudioPlayer audio={line.audio} />
              </SealedMedia>
            )}
            <ChatEmbeds text={text} card={line.sealed ? null : line.embed} />
            <SealedMedia
              media={line.sealedMedia}
              ids={line.embed?.image ? [line.embed.image.id] : []}
              fallback={<LinkEmbed embed={line.embed && { ...line.embed, image: undefined }} text={text} onHide={mine ? () => hideDmEmbed(peer, line) : undefined} />}
              shaped
            >
              <LinkEmbed embed={line.embed} text={text} onHide={mine ? () => hideDmEmbed(peer, line) : undefined} />
            </SealedMedia>
          </>
        ) : undefined
      }
      actions={
        <LineActions
          onReact={(emoji) => void reactDm(peer, line, emoji)}
          reactions={line.reactions}
          me={me}
          onReply={() => onReply(line)}
          text={text}
          onDelete={mine ? () => void deleteDm(peer, line) : undefined}
        />
      }
      reactions={<ReactionChips reactions={line.reactions ?? []} me={me} onReact={(emoji) => void reactDm(peer, line, emoji)} />}
      quote={
        line.reply && (
          <ReplyQuote
            shape={shape}
            quote={{
              from: line.reply.from ?? '',
              text: line.reply.text ?? '',
              avatar: line.reply.avatar ?? null,
              images: line.reply.images ?? 0,
              video: line.reply.video,
              audio: line.reply.audio,
              gone: line.reply.gone,
              waiting: line.reply.waiting
            }}
            onJump={() => void onJump(line.reply!.id)}
          />
        )
      }
      flash={flashed}
      attrs={
        away
          ? { 'data-put-away': line.id, 'aria-hidden': true, style: PUT_AWAY }
          : {
              'data-id': line.id,
              'data-mine': mine || undefined,
              'data-reply-to': line.reply?.id,
              'data-sealed': line.sealed ? '1' : undefined
            }
      }
      first={first}
      bucket={bucket}
      last={last}
    />
  );
  return <LineInUse.Provider value={use}>{row}</LineInUse.Provider>;
});

function WaveHello({ name }: { name: string }) {
  const color = useMascotColor(name);
  const [busy, setBusy] = useState(false);
  return (
    <div id="friend-chat-empty" className="m-auto flex flex-col items-center gap-3 p-4">
      <Mascot kind="wave" color={color} size={96} />
      <p className="text-center text-textTertiary">nothing yet. say hi to {name}.</p>
      <Button
        id="friend-chat-wave"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void sendMascot(name, 'wave').finally(() => setBusy(false));
        }}
        className="gap-1.5"
      >
        <RiHand aria-hidden size={16} className="shrink-0" />
        wave
      </Button>
    </div>
  );
}

function TryAgain({ id, name, focus, className }: { id: string; name: string; focus: RetryFocus; className?: string }) {
  const button = useRef<HTMLButtonElement | null>(null);
  useEffect(() => focus.returned(button.current), [focus]);
  return (
    <Button
      ref={button}
      id={id}
      size="sm"
      className={className}
      {...focus.hand}
      onClick={() => {
        focus.pressed();
        void loadThread(name);
      }}
    >
      try again
    </Button>
  );
}

function ThreadFailed({ name, focus }: { name: string; focus: RetryFocus }) {
  return (
    <div id="friend-chat-failed" className="m-auto flex flex-col items-center gap-3 p-4 text-center">
      <RiChatOffLine aria-hidden size={32} className="text-textTertiary" />
      <p className="text-textSecondary">could not load</p>
      <TryAgain id="friend-chat-retry" name={name} focus={focus} />
    </div>
  );
}

const OLDER_ROW = 'min-h-[calc(2rem+2px)] max-md:min-h-11';

function OlderFailed({ name, focus }: { name: string; focus: RetryFocus }) {
  return (
    <div id="friend-chat-older-failed" className={cn('mb-auto flex shrink-0 items-center justify-center gap-2 text-xs text-textTertiary', OLDER_ROW)}>
      <span className="min-w-0 truncate">older messages did not load</span>
      <TryAgain id="friend-chat-older-retry" name={name} focus={focus} className="shrink-0" />
    </div>
  );
}

function MascotWords({ line, kind, me }: { line: DmLine; kind: MascotKind; me: string | null | undefined }) {
  const color = useMascotColor(line.from);
  return (
    <span
      role="img"
      aria-label={kind === 'wave' ? mascotSaid(line.from, me, line.text) : `${mascotSaid(line.from, me, line.text)}, ${kind}`}
      data-mascot={kind}
      className="inline-block align-top"
    >
      <Mascot kind={kind} color={color} size="3.5em" />
    </span>
  );
}

function ShieldMarker({ line, me, optin }: { line: DmLine; me: string | null | undefined; optin: boolean }) {
  const on = line.notice === 'shield_on';
  const Icon = on ? RiShieldCheckFill : RiShieldLine;
  const label = optin ? (on ? OPTIN_ON_LABEL : OPTIN_OFF_LABEL) : noticeWords(on ? 'shield_on' : 'shield_off', line.from, me, false);
  return (
    <div
      data-id={line.id}
      data-notice={line.notice}
      data-sealed={line.sealed ? '1' : undefined}
      data-shield-marker={on ? 'on' : 'off'}
      className="my-3 flex items-center gap-2 px-1 [container-type:inline-size]"
    >
      <span aria-hidden className={on ? 'h-px min-w-3 flex-1 bg-increase/30' : 'h-px min-w-3 flex-1 bg-textTertiary/30'} />
      <p
        className={
          on
            ? 'inline-flex h-6 min-w-0 shrink items-center gap-1.5 whitespace-nowrap rounded-control border border-increase/35 bg-increase/[0.12] px-2.5 text-xs'
            : 'inline-flex h-6 min-w-0 shrink items-center gap-1.5 whitespace-nowrap rounded-control border border-textTertiary/35 bg-textTertiary/[0.12] px-2.5 text-xs'
        }
      >
        <Icon aria-hidden size={14} className={on ? 'shrink-0 text-increaseInk' : 'shrink-0 text-textSecondary'} />
        <span className={on ? 'min-w-0 truncate font-medium text-increaseInk' : 'min-w-0 truncate font-medium text-textSecondary'}>{label}</span>
        {on && optin && (
          <span data-shield-detail className="shrink-0 text-textSecondary [@container(max-width:300px)]:hidden">
            · {OPTIN_ON_DETAIL}
          </span>
        )}
        <Tooltip content={stamp(line.at)}>
          <time dateTime={new Date(line.at).toISOString()} className="shrink-0 tabular-nums text-textSecondary">
            {clock(line.at)}
          </time>
        </Tooltip>
      </p>
      <span aria-hidden className={on ? 'h-px min-w-3 flex-1 bg-increase/30' : 'h-px min-w-3 flex-1 bg-textTertiary/30'} />
    </div>
  );
}

function NoticeLine({ line, me }: { line: DmLine; me: string | null | undefined }) {
  const optin = useAtomValue(shieldOptinAtom);
  if (!line.notice) return null;
  const bad = line.sealed && line.lock && line.lock !== 'ok' && line.lock !== 'pending' && line.lock !== 'locked' ? line.lock : null;
  if (!bad && (line.notice === 'shield_on' || line.notice === 'shield_off')) return <ShieldMarker line={line} me={me} optin={optin} />;
  return (
    <p
      data-id={line.id}
      data-notice={line.notice}
      data-sealed={line.sealed ? '1' : undefined}
      className="flex items-center gap-1.5 px-1 py-0.5 text-xs text-textTertiary"
    >
      <RiShieldLine aria-hidden size={12} className="shrink-0" />
      <span className="min-w-0 truncate">{bad ? <SealedPlaceholder state={bad} /> : noticeWords(line.notice, line.from, me, optin)}</span>
      <Tooltip content={stamp(line.at)}>
        <time dateTime={new Date(line.at).toISOString()} className="shrink-0 tabular-nums">
          {clock(line.at)}
        </time>
      </Tooltip>
    </p>
  );
}

function CallLine({ line }: { line: DmLine }) {
  return (
    <p data-id={line.id} data-call={line.call?.outcome} className="flex items-center gap-1.5 px-1 py-0.5 text-xs text-textTertiary">
      <RiPhoneLine aria-hidden size={12} className="shrink-0" />
      <span className="min-w-0 truncate">{signPieces(line.text)}</span>
      <Tooltip content={stamp(line.at)}>
        <time dateTime={new Date(line.at).toISOString()} className="shrink-0 tabular-nums">
          {clock(line.at)}
        </time>
      </Tooltip>
    </p>
  );
}

function useFailedKeys(me: string | null | undefined, name: string | undefined): string {
  const keysAtom = useMemo(
    () =>
      atom((get) => {
        if (!me || !name) return '';
        const here = dmPlace(name);
        return get(failedLinesAtom)
          .filter((line) => line.who === me && line.place === here)
          .map((line) => line.key)
          .join();
      }),
    [me, name]
  );
  return useAtomValue(keysAtom);
}

function useLatest<T>(value: T) {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);
  return latest;
}

export function FriendChat() {
  const account = useAtomValue(accountAtom);
  const me = useAtomValue(meAtom);
  const dmCall = useAtomValue(dmCallAtom);
  const callBusy = useAtomValue(dmCallBusyAtom);
  const dms = useAtomValue(dmsAtom);
  const active = useAtomValue(dmActiveAtom);
  const open = useAtomValue(dmOpenAtom);
  const threads = useAtomValue(dmThreadsAtom);
  const deleted = useAtomValue(dmDeletedAtom);
  const notice = useAtomValue(dmNoticeAtom);
  const results = useAtomValue(dmResultsAtom);
  const jump = useAtomValue(dmJumpAtom);
  const side = useAtomValue(panelSideAtom);
  const shape = useAtomValue(chatStyleAtom);
  const myAvatar = useAtomValue(myAvatarVersionAtom);
  const following = useAtomValue(followingAtom);
  const mobile = useIsMobile();
  const chats = useChats();
  const newest = chats[0]?.name;
  useStackPlace('dm', open);
  const place = useSheetPlace(open);
  const sheet = useSheet(
    place,
    mobile && open,
    dms.some((d) => d.name === active),
    hideDms,
    () => {
      if (newest) selectDm(newest);
    },
    () => given()
  );
  const [listed, setListed] = useState(false);
  if (listed && !open) setListed(false);
  if (!listed && open && active === null) setListed(true);
  useSheetBack(pickDm, mobile && open && listed && active !== null, 'dm', place);
  const turns = usePageTurns();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [searching, setSearching] = useState(false);
  const [replies, setReplies] = useState<Record<string, DmLine | null>>({});
  const [flash, setFlash] = useState<number | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sendingTo, setSendingTo] = useState<string[]>([]);
  const [box, setBox] = useState<Box | null>(() => {
    const kept = keptDmBox();
    return kept && fitted(kept);
  });
  useLayoutEffect(() => (open ? dmsShown(() => log.current) : undefined), [open]);
  const ref = useRef<HTMLElement | null>(null);
  useStackLayer(ref, 'dm', open && !mobile);
  useLayoutEffect(() => {
    if (!open || mobile) return;
    const opener = document.activeElement;
    const section = ref.current;
    return () => {
      const now = document.activeElement;
      if (store.get(dmOpenAtom)) return;
      if (now && now !== document.body && !section?.contains(now)) return;
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected && !behindBox(opener)) opener.focus();
    };
  }, [open, mobile]);
  const input = useRef<ComposerElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const cursor = useRef<{ start: number; end: number; backward: boolean } | null>(null);
  useLayoutEffect(() => {
    const letGoOfBox = () => {
      for (const box of [input.current, searchInput.current]) if (box && box === document.activeElement) box.blur();
    };
    const left = () => {
      if (!store.get(dmOpenAtom) || store.get(dmActiveAtom) === null) letGoOfBox();
    };
    const turning = () => {
      const box = input.current;
      cursor.current = box && box === document.activeElement ? { start: box.selectionStart ?? 0, end: box.selectionEnd ?? 0, backward: pickedBackward() } : null;
      letGoOfBox();
      const at = document.activeElement;
      if (store.get(dmOpenAtom) && at instanceof HTMLElement && at.id === 'chat-text') at.blur();
    };
    const stops = [store.sub(dmOpenAtom, left), store.sub(dmActiveAtom, left), beforeTurn(turning)];
    return () => {
      for (const stopped of stops) stopped();
    };
  }, []);
  useLayoutEffect(() => {
    const was = cursor.current;
    const box = input.current;
    cursor.current = null;
    if (!was || !box || (document.activeElement && document.activeElement !== document.body)) return;
    box.setSelectionRange(was.start, was.end);
    box.focus({ preventScroll: true });
    if (was.backward) pickBackward();
  }, [mobile]);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const log = useRef<HTMLDivElement | null>(null);
  const spacer = useRef<HTMLDivElement | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const stuck = useRef(true);
  const settling = useRef(false);
  const glide = useRef({ at: -GLIDE_MS, to: 0 });
  const [finger] = useState(() => fingerInGlide(glide));
  const [paused, setPaused] = useState(false);
  const [fresh, setFresh] = useState(0);
  const anchor = useRef<Held | null>(null);
  const emotesHeld = useRef<Held | null>(null);
  const lastThread = useRef<unknown>(undefined);
  const away = useRef(false);
  const wantEnd = useRef(false);
  const counted = useRef(0);
  const drawnAs = useRef('');
  const rests = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reads = useRef<ReturnType<typeof setTimeout> | null>(null);
  const owed = useRef(false);
  const linked = useAtomValue(eventsPhaseAtom) === 'open';
  const freed = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spot = useRef<Spot | null>(null);
  const landed = useRef<number | null>(null);
  const wide = useRef(0);
  const sentJump = useRef(new Set<string>());
  const shownThread = useRef<string | undefined>(undefined);
  const jumped = useRef(0);
  const people = dms.map((d) => {
    const now = following?.find((f) => f.name === d.name);
    return now ? { ...d, avatar: now.avatar, verified: now.verified, bio: now.bio, presence: now.presence } : d;
  });
  const dm = active === null ? null : (people.find((d) => d.name === active) ?? null);
  const name = dm?.name;
  const theirAvatar = dm?.avatar ?? null;
  const theirVerified = dm?.verified ?? false;
  useTabTitle(open ? (name ? `@${name}` : 'dms') : null);
  const thread = name ? threads[name] : undefined;
  const lines = thread?.lines ?? [];
  const beyond = !!thread?.missed;
  const came = thread?.came ?? 0;
  const start = thread?.start;
  const shieldVerified = !!thread?.verified;
  const shieldState = useAtomValue(shieldStateAtom);
  const [inUse, setInUse] = useState<{ peer: string; line: DmLine }[]>([]);
  const useLine = useCallback(
    (line: DmLine, on: boolean) => {
      if (name) setInUse((prev) => [...prev.filter((one) => one.line.id !== line.id), ...(on ? [{ peer: name, line }] : [])].slice(-MOST_IN_USE));
    },
    [name]
  );
  const from = lines[0]?.id ?? -Infinity;
  const to = lines.at(-1)?.id ?? Infinity;
  const outside = (id: number) => id < from || id > to;
  const putAway = inUse.filter((one) => one.peer === name && outside(one.line.id) && (!one.line.sealed || shieldState === 'ready')).map((one) => one.line);
  const drawnLines = putAway.length > 0 ? [...lines, ...putAway].sort((a, b) => a.id - b.id) : lines;
  const beside = (line?: DmLine) => (line && !outside(line.id) ? line : undefined);
  const waiting = !thread?.loaded && (lines.length === 0 || !thread?.drawn);
  const olderFailed = waiting && lines.length > 0 && !!thread?.failed;
  const [lowered, setLowered] = useState<string | null>(null);
  const low = name && open && (lowered === name || (waiting && lines.length > 0)) ? name : null;
  if (low !== lowered) setLowered(low);
  const shieldOn = thread?.shield?.on;
  const draft = (name && drafts[name]) || '';
  const attach = dmAttach(name ?? '');
  const pictures = useAtomValue(attach.picturesAtom);
  const video = useAtomValue(attach.videoAtom);
  const voice = useAtomValue(attach.voiceAtom);
  const attachRef = useRef<AttachHandle | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const showAttachError = setAttachError;
  const recorder = useChatRecorder(me, open && name ? dmPlace(name) : null, showAttachError, voice !== null);
  const recording = recorder.phase !== 'idle';
  const mediaOn = useAtomValue(shieldMediaAtom);
  const shieldGate = useAtomValue(shieldDmsAtom);
  const unlockOn = useAtomValue(shieldUnlockOnAtom);
  const prompts = useAtomValue(dmPromptAtom);
  const [nudging, setNudging] = useState<string | null>(null);
  const [nudged, setNudged] = useState<Record<string, boolean>>({});
  const form = useRef<HTMLFormElement | null>(null);
  const noMedia = !!shieldOn && (!mediaOn || plainHere(shieldState));
  const given = useLooseEscape(ref, 'dm', hideDms, () => tipHolds(given()) || (!noMedia && (pictures.length > 0 || !!video || !!voice || recording)));
  useUnlockOnOpen(open && name && shieldOn ? `dm:${name}` : null);
  const sending = !!name && sendingTo.includes(name);
  useEffect(() => {
    if (noMedia && !mediaOn && !sending && attach.dropRefused(NO_MEDIA)) showDmNotice(NO_MEDIA);
  }, [noMedia, mediaOn, sending, attach, pictures, video, voice]);
  const replyTo = (name && replies[name]) || null;
  const answered = replyTo?.sealed ? lines.find((l) => l.id === replyTo.id) : undefined;
  const [opened, setOpened] = useState<Record<string, DmLine>>({});
  if (shieldState !== 'ready' && Object.keys(opened).length > 0) setOpened({});
  if (shieldState === 'ready' && name && answered && opened[name] !== answered) setOpened({ ...opened, [name]: answered });
  const above = name && replyTo && outside(replyTo.id) && opened[name]?.id === replyTo.id ? opened[name] : undefined;
  const replied = answered ?? above ?? replyTo;
  const latest = useRef({ drafts, replies });
  useLayoutEffect(() => {
    latest.current = { drafts, replies };
  }, [drafts, replies]);
  const going = useRef<Out[]>([]);
  const carried = useRef<Out[]>([]);
  const stillShown = useRef<Out[]>([]);
  const backs = useRef<Record<string, BoxedLine>>({});
  const again = useRef<Way | undefined>(undefined);
  const failedHere = useFailedKeys(me, name);
  const boxEmpty = !draft && !replyTo && pictures.length === 0 && !video && !voice;

  const boxOf = useCallback((peer: string): Attached & { text: string; reply: DmLine | null } => {
    const into = dmAttach(peer);
    return { text: latest.current.drafts[peer] ?? '', reply: latest.current.replies[peer] ?? null, pictures: into.pictures(), video: into.video(), voice: into.voice() };
  }, []);

  const fillBox = useCallback((peer: string, box: { text: string; reply: DmLine | null } | null) => {
    const [text, reply] = [box?.text ?? '', box?.reply ?? null];
    latest.current = { drafts: { ...latest.current.drafts, [peer]: text }, replies: { ...latest.current.replies, [peer]: reply } };
    setDrafts((prev) => ({ ...prev, [peer]: text }));
    setReplies((prev) => ({ ...prev, [peer]: reply }));
  }, []);

  const nowGoing = useCallback((outs: Out[]) => {
    going.current = outs;
    setSendingTo(outs.filter((one) => !one.held).map((one) => one.peer));
  }, []);

  const setAside = useCallback(
    (peer: string, to: string, unsent?: Pick<BoxedLine, 'turn' | 'who' | 'after'>) => {
      let box = boxOf(peer);
      const out = fromBox(going.current, peer);
      for (const one of [...carried.current, ...going.current]) if (one.peer === peer) one.peer = to;
      if (peer !== to) nowGoing(going.current);
      if (out?.uploading) {
        out.aside = true;
        out.line = { ...out.line, key: crypto.randomUUID() };
        out.held = dmAttach(peer).carry(out.keys);
        carried.current.push(out);
        nowGoing(going.current.filter((one) => one !== out));
        delete backs.current[peer];
        fillBox(peer, { text: out.replaced ? box.text : typedSince(box.text, out.line.text), reply: box.reply === out.line.reply ? null : box.reply });
        if (!unsent) return;
        box = boxOf(peer);
      }
      if (out && !out.aside) {
        out.aside = true;
        out.line = { ...out.line, key: out.sending?.key ?? crypto.randomUUID(), place: dmPlace(to) };
        out.sending?.drop();
        keepFailed(out.line);
        dmAttach(peer).lift(out.line);
        delete backs.current[peer];
        if (box.text === out.line.text) fillBox(peer, null);
        if (!unsent) return;
        box = boxOf(peer);
        if (box.reply === out.line.reply) box.reply = null;
      }
      const own = backs.current[peer];
      const back = own ?? unsent;
      if (!back || (back === unsent && !box.text && !box.reply && !anyAttached(box))) return;
      const kept = own && dmHeldAs(peer, own.who, box, own.key);
      const key = kept ? takeKey(dmPlace(peer), kept, own.key) : takeKey(dmPlace(peer), dmSign(peer, back.who, box));
      delete backs.current[peer];
      dmAttach(peer).take();
      fillBox(peer, null);
      keepFailed({ ...back, ...box, ...settledAttached(box), key: key ?? crypto.randomUUID(), place: dmPlace(to), after: key ? back.after : null });
    },
    [boxOf, fillBox, nowGoing]
  );

  const moveBox = useCallback(
    (from: string, to: string) => {
      const out = fromBox(going.current, from);
      const uploading = out?.uploading;
      setAside(from, to);
      const box = boxOf(from);
      if (out && !uploading) {
        if (!out.replaced) box.text = typedSince(box.text, out.line.text);
        if (box.reply === out.line.reply) box.reply = null;
      }
      const holds = (one: ReturnType<typeof boxOf>) => one.text !== '' || one.reply !== null || anyAttached(one);
      if (!holds(box)) return;
      if (holds(boxOf(to))) {
        const who = store.get(meAtom);
        if (who) setAside(from, to, { turn: nextTurn(), who });
        return;
      }
      moveDmAttach(from, to);
      fillBox(to, box);
      fillBox(from, null);
    },
    [setAside, boxOf, fillBox]
  );

  useLayoutEffect(() => {
    const unsent = me ? { turn: nextTurn(), who: me } : undefined;
    const letGo = me ? holdNames(() => store.get(meAtom) ?? '') : undefined;
    return () => {
      const { drafts, replies } = latest.current;
      const peers = new Set([...Object.keys(backs.current), ...Object.keys(drafts), ...Object.keys(replies), ...dmAttachPeers()]);
      for (const one of going.current) peers.add(one.peer);
      for (const peer of peers) setAside(peer, peer, unsent);
      letGo?.();
    };
  }, [account, setAside]);

  const { cancel } = recorder;
  useEffect(() => store.sub(accountAtom, cancel), [cancel]);

  useLayoutEffect(
    () =>
      store.sub(dmMovedAtom, () => {
        const moved = store.get(dmMovedAtom);
        if (moved) moveBox(moved.from, moved.to);
      }),
    [moveBox]
  );

  useEffect(() => {
    if (!name || !boxEmpty || recording || sending) return;
    delete backs.current[name];
    if (!failedHere) return;
    const timer = setTimeout(() => {
      const here = dmPlace(name);
      const line = takeFailed((one) => one.who === me && one.place === here) as DmFailed | null;
      if (!line) return;
      if (dmArrived(name, line)) {
        releaseAttached(line);
        return;
      }
      dmAttach(name).put(line);
      fillBox(name, line);
      backs.current[name] = line;
      keepKey(here, dmBackAs(name, line), line.key);
    }, BOX_REST_MS);
    return () => clearTimeout(timer);
  }, [name, me, boxEmpty, recording, sending, failedHere, fillBox]);

  useEffect(() => {
    for (const [peer, back] of Object.entries(backs.current)) {
      if (!me || nameNow(back.who, back.turn) !== me || sendingTo.includes(peer)) continue;
      const [here, box] = [dmPlace(peer), boxOf(peer)];
      const sign = dmSign(peer, back.who, box);
      if (!holdsKey(here, sign, back.key) || !dmArrived(peer, { ...back, ...box, who: me })) continue;
      takeKey(here, sign);
      delete backs.current[peer];
      releaseAttached(dmAttach(peer).take());
      fillBox(peer, null);
    }
  }, [name, me, sendingTo, threads, boxOf, fillBox]);

  const emotes = useEmoteComplete({ value: draft, onChange: setDraft, input, id: 'friend-chat-emotes' });
  const mentions = useMentionComplete({ value: draft, onChange: setDraft, input, id: 'friend-chat-mentions', emotes, ctx: null, first: dm });
  const hits = results && results.name === name ? { ...results, lines: results.lines.filter((l) => l.lock !== 'locked') } : null;
  const search = useChatSearch(
    searchInput,
    (q) => {
      if (name) void searchDm(name, q);
    },
    {
      people:
        me && name
          ? [
              { name: me, avatar: myAvatar },
              { name, avatar: dm?.avatar ?? null }
            ]
          : []
    }
  );
  const [lastAccount, setLastAccount] = useState(account);
  if (account !== lastAccount) {
    setLastAccount(account);
    setSearching(false);
    search.setQuery('');
    setReplies({});
    setOpened({});
  }

  useEffect(() => {
    keepDmBox(box);
  }, [box]);

  useEffect(() => {
    if (!open || mobile) return;
    const fit = () =>
      setBox((b) => {
        if (!b) return b;
        const next = fitted(b);
        return next.x === b.x && next.y === b.y && next.w === b.w && next.h === b.h ? b : next;
      });
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open, mobile]);

  const lastTurns = useRef(turns);
  useEffect(() => {
    if (turns === lastTurns.current) return;
    lastTurns.current = turns;
    if (mobile && open) hideDms();
  }, [turns, mobile, open]);

  useEffect(() => {
    if (!name || !open || mobile) return;
    const focused = document.activeElement;
    if ((focused instanceof Element && focused.closest('#friend-chat-tabs')) || typesElsewhere(ref.current)) return;
    input.current?.focus();
  }, [name, open]);

  useEffect(() => {
    if (!name || !open) return;
    const onShow = () => {
      if (document.visibilityState === 'visible') markRead(name);
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [name, open]);

  const keepSpot = useCallback((el: HTMLElement) => {
    wide.current = el.clientWidth;
    settling.current = false;
    const shown = !!spot.current && showSpot(el, spot.current);
    stuck.current = !away.current && (!shown || el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PX);
    if (stuck.current) el.scrollTop = el.scrollHeight;
    if (!shown) spot.current = null;
    if (stuck.current) caughtUp();
    setPaused(!stuck.current);
    landed.current = el.scrollTop;
    anchor.current = null;
    emotesHeld.current = null;
  }, []);

  useLayoutEffect(() => {
    if (log.current && shownThread.current === name) keepSpot(log.current);
  }, [mobile]);

  useLayoutEffect(() => {
    const pad = spacer.current;
    const end = log.current?.lastElementChild;
    if (!pad || !end) return;
    const tall = end.getBoundingClientRect().bottom - pad.getBoundingClientRect().bottom;
    pad.style.height = `${Math.ceil(tall) - tall}px`;
  }, [thread?.lines, low, waiting]);

  const held = thread?.lines;
  const inPage = useLatest(held);
  const drawn = `${lines[0]?.id}:${lines.at(-1)?.id}:${lines.length}:${came}`;
  useLayoutEffect(() => {
    away.current = beyond;
    const el = log.current;
    const was = anchor.current;
    anchor.current = null;
    if (was || shownThread.current !== name) emotesHeld.current = null;
    if (el && was) {
      el.style.overflowAnchor = 'none';
      if (freed.current) clearTimeout(freed.current);
      freed.current = setTimeout(() => {
        if (!anchor.current) el.style.overflowAnchor = '';
      }, ANCHOR_MS);
    }
    if (!el) {
      shownThread.current = undefined;
      wantEnd.current = false;
      sentJump.current.clear();
      return;
    }
    const turned = shownThread.current !== name;
    const changed = turned || drawn !== drawnAs.current;
    shownThread.current = name;
    drawnAs.current = drawn;
    if (turned) {
      giveRoom(el, 0);
      wantEnd.current = false;
    }
    for (const peer of sentJump.current) if (peer !== name) sentJump.current.delete(peer);
    const sent = changed && sentJump.current.size > 0;
    if (sent) sentJump.current.clear();
    if (beyond) {
      stuck.current = false;
      if (was) holdStill(el, was);
      setFresh(Math.max(0, came - counted.current));
      if (sent) toLatest();
      return;
    }
    const lost = !!was && was.rows.length > 0 && !holdStill(el, was);
    if (!turned && !sent && !wantEnd.current && !lost && !(changed && stuck.current)) {
      if (!stuck.current) setFresh(Math.max(0, came - counted.current));
      return;
    }
    wantEnd.current = false;
    wide.current = el.clientWidth;
    giveRoom(el, 0);
    el.scrollTop = el.scrollHeight;
    stuck.current = true;
    unpause();
  }, [held, came, beyond, name, open]);

  useEffect(() => {
    if (beyond) readOn();
    restSoon();
  }, [held, beyond]);

  useEffect(fillUp, [held, shape]);

  useEffect(() => {
    readOwed();
    document.addEventListener('visibilitychange', readOwed);
    return () => document.removeEventListener('visibilitychange', readOwed);
  }, [linked]);

  useLayoutEffect(() => {
    const el = log.current;
    if (!el || !jump || jump.name !== name || jump.n === jumped.current) return;
    const node = el.querySelector(`[data-id="${jump.id}"]`);
    if (!(node instanceof HTMLElement)) return;
    jumped.current = jump.n;
    giveRoom(el, 0);
    el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - (el.clientHeight - node.offsetHeight) / 2;
    stuck.current = false;
    settling.current = false;
    spot.current = spotIn(el);
    landed.current = null;
    wide.current = el.clientWidth;
    setPaused(true);
  }, [jump, name]);

  useEffect(() => {
    if (searching) searchInput.current?.focus();
  }, [searching]);

  useBottomPin(log, stuck, `${name}:${open}:${mobile}`);
  useEffect(() => finger.lift, [finger, name, open, mobile]);

  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const seen = new ResizeObserver(() => {
      if (el.clientWidth !== wide.current) keepSpot(el);
      fillUp();
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [name, open, mobile, keepSpot]);

  useEffect(
    () =>
      store.sub(dmThreadsAtom, () => {
        const el = log.current;
        const now = store.get(dmThreadsAtom)[store.get(dmActiveAtom) ?? ''];
        if (now === lastThread.current) return;
        lastThread.current = now;
        anchor.current = el && !stuck.current ? (emotesHeld.current ?? heldPlace(el)) : null;
        if (!el || !anchor.current) return;
        el.style.overflowAnchor = 'none';
        restSoon();
      }),
    []
  );

  useEffect(
    () =>
      beforeEmotesGo(() => {
        const el = log.current;
        if (!el || stuck.current || emotesHeld.current) return;
        emotesHeld.current = heldPlace(el);
        el.style.overflowAnchor = 'none';
        restSoon();
        requestAnimationFrame(() => {
          const place = emotesHeld.current;
          emotesHeld.current = null;
          if (!place || log.current !== el || stuck.current) return;
          holdStill(el, place);
          if (anchor.current) anchor.current = heldPlace(el);
        });
      }),
    []
  );

  const reading = open && paused && name ? name : null;
  useEffect(() => {
    store.set(dmReadingAtom, reading);
    return () => store.set(dmReadingAtom, null);
  }, [reading]);

  const touch = useTouchChat();
  const retryFocus = useRetryFocus(input, log, touch);
  const logGap = useCallback(() => {
    const el = log.current;
    return el ? gapIn(el) : null;
  }, []);
  const settled = useSettledPause(paused, logGap, touch);

  useEffect(() => {
    const view = window.visualViewport;
    if (!touch || !view) return;
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = log.current;
        if (!el || settling.current) return;
        if (!stuck.current && gapIn(el) > FOLLOW_PX) return;
        stuck.current = true;
        el.scrollTop = el.scrollHeight;
        unpause();
      });
    };
    view.addEventListener('resize', again);
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener('resize', again);
    };
  }, [touch]);

  useEffect(
    () => () => {
      stop.current?.();
      if (rests.current) clearTimeout(rests.current);
      if (reads.current) clearTimeout(reads.current);
      if (freed.current) clearTimeout(freed.current);
    },
    []
  );

  useEffect(() => {
    if (replyTo) input.current?.focus();
  }, [replyTo]);

  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    []
  );

  const setReply = useCallback(
    (line: DmLine | null) => {
      if (name) setReplies((prev) => ({ ...prev, [name]: line && lockedLine(line) }));
    },
    [name]
  );

  const jumpTo = useCallback(
    async (id: number) => {
      if (!name) return;
      const there = await openDmLine(name, id);
      if (there === null) return;
      if (!there) {
        showDmNotice('that line is not here any more');
        return;
      }
      setFlash(id);
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(null), 1600);
    },
    [name]
  );

  const drop = useFileDrop(open && name && !noMedia ? pickFiles : null);

  if (!open) return null;

  function setDraft(typed: string, edit?: Edit) {
    if (!name) return;
    const text = withoutLanded(typed, edit);
    if (text !== draft) {
      letGoDm(name);
      askAhead(name);
    }
    const out = fromBox(going.current, name);
    if (out) markEdit(out, draft, text, out.line.text, edit);
    setDrafts((prev) => ({ ...prev, [name]: text }));
  }

  function withoutLanded(typed: string, edit?: Edit): string {
    const was = edit?.was ?? draft;
    stillShown.current = was === draft ? [] : stillShown.current.filter((one) => one.peer === name);
    return stillShown.current.reduce((text, out) => {
      markEdit(out, was, text, out.line.text, edit);
      return out.replaced ? text : typedSince(text, out.line.text);
    }, typed);
  }

  function closeSearch() {
    setSearching(false);
    search.setQuery('');
    clearDmResults();
    input.current?.focus();
  }

  function pickFiles(list: FileList | File[] | null) {
    const { pictures: still, videos } = splitFiles(list ? [...list] : []);
    if (fileRef.current) fileRef.current.value = '';
    if (!name || noMedia) return;
    const into = dmAttach(name);
    const [first] = videos;
    const clip = first && !into.video() ? first : null;
    if (first && (into.video() || videos.length > 1)) showAttachError('one video at a time');
    if (clip) into.addVideo(clip);
    const fit = fitPictures(into.pictures().length, still.length, MAX_CHAT_IMAGES);
    if (fit.over) showAttachError(`${MAX_CHAT_IMAGES} pictures at most`);
    into.addPictures(still.slice(0, fit.take));
    if (!clip && fit.take === 0) return;
    input.current?.focus();
  }

  function sendVoice(clip: RecordedClip, pressed = nextTurn()) {
    if (!name || store.get(accountAtom) !== account) return false;
    const peer = dmPeerOf(placeNow(dmPlace(name), pressed));
    dmAttach(peer).addVoice(clip.blob, clip.durationMs, clip.peaks);
    void send(peer, pressed);
    return true;
  }

  function sendAll(e?: FormEvent) {
    e?.preventDefault();
    attachRef.current?.close();
    if (!name) return;
    if (recorder.phase === 'recording') {
      const pressed = nextTurn();
      recorder.stopThen((clip) => sendVoice(clip, pressed));
      return;
    }
    const clip = recorder.phase === 'stopped' ? recorder.clip : null;
    if (clip) {
      dmAttach(name).addVoice(clip.blob, clip.durationMs, clip.peaks);
      recorder.discard();
    }
    void send(name);
  }

  async function send(peer: string, press = nextTurn()) {
    if (isGoing(peer)) return;
    if (!draft.trim() && !dmAttach(peer).any()) return;
    if ([...trimBlankLines(latest.current.drafts[peer] ?? '')].length > MAX_CHARS) {
      showDmNotice('too long');
      return;
    }
    if (composerState.kind === 'blocked' || composerState.kind === 'busy') return;
    if ((await sendBox(peer, again.current, press)) && !typesElsewhere(ref.current)) input.current?.focus();
  }

  const isGoing = (peer: string) => going.current.some((one) => one.peer === peer && !one.held);

  const sendBox = (forThread: string, way?: Way, press = nextTurn()): Promise<boolean> => holdingNames(() => sendHeld(forThread, press, way));

  async function sendHeld(forThread: string, press: number, way?: Way): Promise<boolean> {
    const into = dmAttach(forThread);
    const asked = Date.now();
    const now = boxOf(forThread);
    const line: DmFailed = { ...now, turn: backs.current[forThread]?.turn ?? nextTurn(), who: store.get(meAtom) ?? '', place: dmPlace(forThread), key: '', after: lastDmId(forThread), way: way ?? dmPress(forThread, anyAttached(now)) };
    const out: Out = { peer: forThread, line, sending: null, boxed: true, aside: false, replaced: false, marks: new WeakMap(), keys: new Set(attachedKeys(now)), held: null, uploading: true, press };
    nowGoing([...going.current, out]);
    await into.settle(() => out.held ?? into.pick(out.keys));
    if (!out.aside && store.get(meAtom) !== nameNow(line.who, line.turn)) setAside(forThread, forThread);
    out.uploading = false;
    out.line = { ...out.line, ...(out.held ?? into.pick(out.keys)) };
    const error = attachedError(out.line);
    if (out.held) {
      into.landed(out.held);
      carried.current = carried.current.filter((one) => one !== out);
      await sendCarried(out, error, asked);
      return false;
    }
    if (error) {
      nowGoing(going.current.filter((one) => one !== out));
      if (out.replaced) {
        liftOut(out);
        keepFailed({ ...out.line, key: crypto.randomUUID() });
      }
      showDmNotice(error);
      return true;
    }
    if (!trimBlankLines(out.line.text) && !anyAttached(out.line)) {
      nowGoing(going.current.filter((one) => one !== out));
      return true;
    }
    await deliver(out, asked);
    return true;
  }

  async function sendCarried(out: Out, error: string | null, asked: number) {
    const line = { ...out.line, place: dmPlace(out.peer) };
    const mine = store.get(meAtom) === nameNow(line.who, line.turn);
    if (!mine || error) {
      keepFailed({ ...line, after: null });
      if (mine && error) showDmNotice(error);
      return;
    }
    await deliver({ ...out, line, boxed: false, aside: false }, asked);
  }

  function liftOut({ peer, line }: Out) {
    delete backs.current[peer];
    dmAttach(peer).lift(line);
    setReplies((prev) => (prev[peer] === line.reply ? { ...prev, [peer]: null } : prev));
  }

  async function deliver(out: Out, asked: number) {
    const { peer, line, boxed } = out;
    if (!going.current.includes(out)) nowGoing([...going.current, out]);
    sentJump.current.add(peer);
    const error = await sendDm(peer, line.text, idsOf(line.pictures), line.reply?.id ?? null, line.video?.video?.id ?? null, line.voice?.audio?.id ?? null, sealedParts(line), (what) => (out.sending = boxed && !out.aside ? boxKey(peer, what) : ownKey(out.line.key)), line.way, out.press);
    const emptied = !error && boxed && !out.aside;
    const done = () => {
      nowGoing(going.current.filter((one) => one !== out));
      if (!emptied) return;
      liftOut(out);
      if (!out.replaced) setDrafts((prev) => ({ ...prev, [peer]: typedSince(prev[peer] ?? '', line.text) }));
    };
    if (emptied) flushSync(done);
    else done();
    if (error) sentJump.current.delete(peer);
    if (out.aside) {
      if (error) return;
      takeFailed((one) => one.key === out.line.key);
      releaseAttached(line);
      return;
    }
    if (!error) {
      if (store.get(dmActiveAtom) === peer && input.current && input.current.value !== (latest.current.drafts[peer] ?? '')) stillShown.current = [...stillShown.current, out];
      releaseAttached(line);
      return;
    }
    const key = out.sending?.key ?? (line.key || crypto.randomUUID());
    const now = latest.current.drafts[peer] ?? '';
    if (boxed && (now === line.text || !out.replaced)) {
      backs.current[peer] = { ...line, key };
      if (isPictureRefusal(error)) dmAttach(peer).markPictures(error);
      retryDmNotice(() => tryAgain(key), asked);
      return;
    }
    if (boxed) liftOut(out);
    keepFailed({ ...(isPictureRefusal(error) ? refusedPictures(line, error) : line), key });
    retryDmNotice(() => tryAgain(key), asked);
  }

  function tryAgain(key: string) {
    if (!touch) input.current?.focus();
    const who = store.get(meAtom);
    const aside = store.get(failedLinesAtom).find((one) => one.key === key && one.who === who) as DmFailed | undefined;
    if (aside) {
      sendAside(aside);
      return;
    }
    const peer = Object.keys(backs.current).find((one) => backs.current[one]?.key === key);
    if (!who || !peer || isGoing(peer)) return;
    if (store.get(dmActiveAtom) === peer) {
      again.current = backs.current[peer]?.way;
      form.current?.requestSubmit();
      again.current = undefined;
      return;
    }
    const box = boxOf(peer);
    const refused = attachedError(box);
    if (refused) showDmNotice(refused);
    else if (dmHeldAs(peer, who, box, key)) void sendBox(peer, backs.current[peer]?.way);
  }

  function sendAside(line: DmFailed) {
    const peer = dmPeerOf(line.place);
    if (going.current.some((one) => one.peer === peer)) return;
    const refused = line.pictures.find((p) => p.status === 'error');
    if (refused) {
      showDmNotice(refused.error ?? 'that picture did not go up');
      return;
    }
    takeFailed((one) => one === line);
    void deliver({ peer, line, sending: null, boxed: false, aside: false, replaced: false, marks: new WeakMap(), keys: new Set(), held: null, uploading: false, press: nextTurn() }, Date.now());
  }

  function gapIn(el: HTMLElement) {
    return away.current ? Infinity : el.scrollHeight - el.scrollTop - el.clientHeight;
  }

  function caughtUp() {
    const active = store.get(dmActiveAtom);
    counted.current = (active && store.get(dmThreadsAtom)[active]?.came) || 0;
    setFresh(0);
  }

  function unpause() {
    spot.current = null;
    setPaused(false);
    caughtUp();
  }

  function toLatest() {
    if (!name) return;
    wantEnd.current = true;
    void latestDm(name).then((there) => {
      if (!there) wantEnd.current = false;
    });
  }

  function resume() {
    const el = log.current;
    if (!el) return;
    forgetScroll(el);
    if (away.current) {
      toLatest();
      return;
    }
    const smooth = touch ? smoothOnPhone() : smoothResume(el);
    stuck.current = true;
    settling.current = smooth;
    if (smooth) glide.current = { at: performance.now(), to: el.scrollHeight - el.clientHeight };
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    unpause();
    restSoon();
  }

  function noRoom(el: HTMLElement) {
    const room = roomIn(el);
    takeRoom(el);
    if (anchor.current) anchor.current = shifted(anchor.current, room);
    if (emotesHeld.current) emotesHeld.current = shifted(emotesHeld.current, room);
  }

  function restSoon() {
    if (rests.current) return;
    rests.current = setTimeout(() => {
      rests.current = null;
      const el = log.current;
      const active = store.get(dmActiveAtom);
      if (!el || !active) return;
      if (handOn(el) || settling.current) {
        restSoon();
        return;
      }
      noRoom(el);
      el.style.overflowAnchor = '';
      if (stuck.current && store.get(dmReadingAtom) !== active) settleDm(active);
    }, REST_MS);
  }

  function readOn() {
    const el = log.current;
    const active = store.get(dmActiveAtom);
    const now = active ? store.get(dmThreadsAtom)[active] : undefined;
    if (!el || !active || !now?.loaded || shownThread.current !== active) return;
    if (el.scrollTop - roomIn(el) < OLDER_PX && !now.start)
      void loadOlderDm(active).then((fits) => {
        if (fits === null) readOn();
      });
    else if (now.missed && el.scrollHeight - el.scrollTop - el.clientHeight < NEWER_PX)
      void loadNewerDm(active).then((came) => {
        if (!came) readLater();
      });
  }

  function asleep() {
    return document.visibilityState === 'hidden' || store.get(eventsPhaseAtom) !== 'open';
  }

  function readLater() {
    owed.current = asleep();
    if (owed.current || reads.current) return;
    reads.current = setTimeout(() => {
      reads.current = null;
      owed.current = asleep();
      if (!owed.current) readOn();
    }, NEWER_AGAIN_MS);
  }

  function readOwed() {
    if (!owed.current || asleep()) return;
    owed.current = false;
    readOn();
  }

  function markBack(el: HTMLElement) {
    if (gapIn(el) > 1) el.dataset.back ??= '';
    else delete el.dataset.back;
  }

  function fillUp() {
    const el = log.current;
    if (el) markBack(el);
    const now = store.get(dmThreadsAtom)[store.get(dmActiveAtom) ?? ''];
    if (!el || !now || now.lines !== inPage.current || el.scrollHeight > el.clientHeight || now.lines.length >= WINDOW_LINES) return;
    if (!now.lines.some((l) => l.lock === 'locked' || l.lock === 'pending')) readOn();
  }

  function onScroll(el: HTMLElement) {
    markBack(el);
    if (el.clientWidth !== wide.current) return;
    if (settling.current) {
      if (gapIn(el) <= FOLLOW_PX) settling.current = false;
      return;
    }
    stuck.current = !away.current && stuckAfterScroll(el, stuck.current, FOLLOW_PX);
    if (stuck.current && gapIn(el) > 1 && !userScrolling(el)) el.scrollTop = el.scrollHeight;
    if (el.scrollTop !== landed.current) {
      landed.current = null;
      spot.current = stuck.current ? null : spotIn(el);
      if (stuck.current) unpause();
      else setPaused(true);
    }
    if (el.scrollTop < roomIn(el) + el.clientHeight / 2) noRoom(el);
    readOn();
    restSoon();
  }

  function stopsShort(el: HTMLElement) {
    if (!settling.current) return;
    settling.current = false;
    onScroll(el);
  }

  function press(e: ReactPointerEvent, kind: 'move' | 'resize', sx = 0, sy = 0) {
    const el = ref.current;
    if (e.button !== 0 || stop.current || !el || cantGrab(e)) return;
    if ((e.target as Element).closest('button, input, textarea, a, [contenteditable="true"]')) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    let next: Box | null = null;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      next = kind === 'move' ? moved(rect, dx, dy) : resized(rect, dx, dy, sx, sy);
      el.style.left = `${next.x}px`;
      el.style.top = `${next.y}px`;
      el.style.width = `${next.w}px`;
      el.style.height = `${next.h}px`;
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) stop.current?.();
    };
    stop.current = () => {
      stop.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (next) setBox(next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  const style: CSSProperties | undefined = box ? { left: box.x, top: box.y, width: box.w, height: box.h } : undefined;
  const rail = <Rail dms={people} active={name ?? null} side={side} bare={olderFailed} />;
  const left = MAX_CHARS - [...trimBlankLines(draft)].length;
  const headerButton = mobile ? cn(HEADER_BUTTON, 'flex h-11 w-11 items-center justify-center p-0') : HEADER_BUTTON;
  const headerIcon = mobile ? 20 : 16;
  const inCall = !!name && dmCall?.peer === name && !briefPhase(dmCall.phase);
  const tabbed = Boolean(name) && !mobile;
  const images: AttachImages | undefined = noMedia
    ? undefined
    : {
        pictures,
        video,
        max: MAX_CHAT_IMAGES,
        input: fileRef,
        onRemovePicture: (key) => attach.removePicture(key),
        onRetryPicture: (key) => attach.retryPicture(key),
        onRemoveVideo: () => attach.removeVideo(),
        onRetryVideo: () => attach.retryVideo()
      };
  const voiceNote: AttachVoice | undefined = noMedia
    ? undefined
    : {
        recorder,
        pending: voice,
        onStart: recorder.start,
        onSend: sendVoice,
        onRemove: () => attach.removeVoice(),
        onRetry: () => attach.retryVoice()
      };
  const picked = attachPicked(images, voiceNote);
  const shieldPrompt = dmShieldPrompt({
    shown: shieldGate && shieldState !== 'unsupported' && !!thread?.shield,
    on: !!shieldOn,
    state: shieldState,
    peerKey: !!thread?.keys?.them,
    oneShot: name ? prompts[name] : null
  });

  function promptAction(kind: DmPrompt, peer: string): ComposerAction {
    if (kind === 'setup')
      return {
        label: DM_PROMPT_WORDS.setup.action,
        run: () => {
          clearDmPrompt(peer);
          openShieldSetup();
        }
      };
    if (kind === 'unlock')
      return {
        label: DM_PROMPT_WORDS.unlock.action,
        run: () => {
          clearDmPrompt(peer);
          if (unlockOn) openUnlockSheet();
          else openUserModal('security');
        }
      };
    return {
      label: DM_PROMPT_WORDS.nudge.action,
      busy: nudging === peer,
      disabled: !!nudged[peer],
      run: () => {
        setNudging(peer);
        void nudgeShield(peer).then((ok) => {
          setNudging(null);
          if (!ok) return;
          setNudged((prev) => ({ ...prev, [peer]: true }));
          clearDmPrompt(peer);
        });
      }
    };
  }

  const composerState: ComposerState =
    shieldPrompt && name
      ? {
          kind: shieldPrompt.blocked ? 'blocked' : 'prompt',
          icon: DM_PROMPT_WORDS[shieldPrompt.kind].icon,
          words: DM_PROMPT_WORDS[shieldPrompt.kind].words(name),
          action: promptAction(shieldPrompt.kind, name)
        }
      : READY;
  const composerFlash: ComposerFlash | null = notice ? { kind: 'error', words: notice.words, at: notice.at, retry: notice.retry } : null;
  const sendSquare = cn(INPUT_BUTTON, 'h-8 w-8 shrink-0 px-0 py-0 text-sm', FIELD_BUTTON, FIELD_BUTTON_SQUARE);

  const content = (
    <>
      {side === 'left' && !mobile && rail}
      <div
        id="friend-chat-thread"
        role={tabbed ? 'tabpanel' : undefined}
        aria-labelledby={tabbed && name ? tabId(name) : undefined}
        className={cn('relative flex min-w-0 flex-1 flex-col', mobile && 'min-h-0')}
        {...drop.handlers}
      >
        {(name || !mobile) && (
        <header
          {...(mobile ? sheet.grip : { onPointerDown: (e: ReactPointerEvent) => press(e, 'move'), 'aria-label': 'drag to move' })}
          className={cn(
            'flex cursor-move items-center gap-2 border-b border-primaryStroke px-3 py-2 bubble:border-transparent',
            GRIP,
            mobile && 'h-14 shrink-0 cursor-auto gap-0 border-primaryStroke bubble:border-primaryStroke py-0 pl-0.5 pr-0'
          )}
        >
          {name && dm ? (
            <>
              {mobile && (
                <Tooltip content="back to chats">
                  <button
                    id="friend-chat-back"
                    type="button"
                    aria-label="back to chats"
                    onClick={pickDm}
                    className={cn(headerButton, 'text-textTertiary hover:text-textPrimary')}
                  >
                    <RiArrowLeftSLine aria-hidden size={24} />
                  </button>
                </Tooltip>
              )}
              <span className="flex min-w-0 flex-1">
                {mobile ? (
                  <Link
                    id="friend-chat-profile"
                    to={profilePath(name)}
                    onClick={hideDms}
                    draggable={false}
                    className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-control border border-transparent outline-none focus-visible:border-primaryBlue"
                  >
                    <span id="friend-chat-face" className="relative block shrink-0">
                      <Face name={name} version={dm.avatar} className="h-8 w-8 text-sm" />
                      <PresenceSquare status={dm.presence} className="border-backgroundSecondary" />
                    </span>
                    <span className="truncate font-semibold">{name}</span>
                  </Link>
                ) : (
                  <ProfileLink
                    id="friend-chat-profile"
                    person={dm}
                    className="-mx-2 -my-0.5 inline-flex min-w-0 max-w-[calc(100%+1rem)] items-center rounded-control border border-transparent px-2 py-0.5 outline-none hover:border-primaryStroke focus-visible:border-primaryBlue"
                  >
                    <Who name={name} verified={dm.verified} />
                  </ProfileLink>
                )}
              </span>
              <ShieldToggle name={name} className={headerButton} size={headerIcon} />
              <Tooltip content={inCall ? 'hang up' : 'call'} hideOnPress>
                <button
                  id="friend-chat-call"
                  type="button"
                  aria-label={inCall ? 'hang up' : 'call'}
                  aria-pressed={inCall}
                  disabled={callBusy && !inCall}
                  data-call={inCall ? dmCall?.phase : undefined}
                  onClick={() => (inCall ? endDmCall() : void startDmCall(name))}
                  className={cn(headerButton, 'disabled:opacity-50', inCall ? 'text-decrease' : 'text-textTertiary hover:text-textPrimary')}
                >
                  {inCall ? <RiPhoneFill aria-hidden size={headerIcon} className="rotate-[135deg]" /> : <RiPhoneLine aria-hidden size={headerIcon} />}
                </button>
              </Tooltip>
              <Tooltip content={searching ? 'close the search' : 'search this chat'}>
                <button
                  id="friend-chat-search-open"
                  type="button"
                  aria-pressed={searching}
                  aria-label={searching ? 'close the search' : `search the chat with ${name}`}
                  onClick={() => (searching ? closeSearch() : setSearching(true))}
                  className={cn(headerButton, searching ? 'text-primaryBlue' : 'text-textTertiary hover:text-textPrimary')}
                >
                  <RiSearchLine aria-hidden size={headerIcon} />
                </button>
              </Tooltip>
            </>
          ) : (
            <span id="friend-chat-title" className="min-w-0 flex-1 truncate font-semibold">
              {dms.length === 0 ? 'no chat' : 'new chat'}
            </span>
          )}
          <Tooltip content="hide">
            <button
              id="friend-chat-close"
              type="button"
              aria-label="hide the chat window"
              onClick={mobile ? sheet.leave : hideDms}
              className={cn(headerButton, 'text-textTertiary hover:text-textPrimary')}
            >
              <RiCloseLine aria-hidden size={headerIcon} />
            </button>
          </Tooltip>
        </header>
        )}
        {name ? (
          <>
            {searching && (
              <form id="friend-chat-search-form" onSubmit={search.submit} className="shrink-0 border-b border-primaryStroke px-2.5 py-1.5">
                <div className="flex items-center gap-2">
                  <SearchField
                    id="friend-chat-search"
                    search={search}
                    input={searchInput}
                    label={`search the chat with ${name}`}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) {
                        e.stopPropagation();
                        closeSearch();
                      }
                    }}
                    className="min-w-0 flex-1"
                  />
                  <Button id="friend-chat-search-go" type="submit" size="sm" variant="outline" disabled={!search.query.trim()} className="shrink-0">
                    search
                  </Button>
                </div>
                <SearchFilters id="friend-chat-search-filters" search={search} className="mt-1" />
              </form>
            )}
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div
                id="friend-chat-log"
                ref={log}
                onScroll={(e) => onScroll(e.currentTarget)}
                onWheel={() => {
                  settling.current = false;
                }}
                onTouchStart={(e) => {
                  const el = e.currentTarget;
                  const pulled = () => {
                    settling.current = false;
                  };
                  if (!finger.down(e, el, () => stopsShort(el), pulled)) pulled();
                }}
                onPointerCancel={() => {
                  settling.current = false;
                }}
                onKeyDown={(e) => {
                  if (!paused || !isEndKey(e)) return;
                  e.preventDefault();
                  resume();
                }}
                role="log"
                aria-live="polite"
                data-style={shape}
                className={cn("relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5 text-sm data-[room]:before:mt-[var(--room)] data-[room]:before:shrink-0 data-[room]:before:content-['']", '[@media(hover:hover)_and_(pointer:fine)_and_(min-height:560px)]:data-[back]:overscroll-y-contain', shape === 'log' ? 'gap-1' : 'gap-0.5', low && cn('overflow-y-scroll', shape === 'bubbles' && '[&>[data-id]]:min-h-6 [&>[data-id]]:shrink-0', shape === 'blocks' && 'max-md:[&>:last-child_[data-line-actions]]:top-auto max-md:[&>:last-child_[data-line-actions]]:-bottom-2.5'), hits && 'invisible')}
              >
                {waiting && !thread?.failed && <ChatSkeleton shape={shape} above={lines.length > 0} className={cn(lines.length > 0 && OLDER_ROW)} />}
                {waiting && thread?.failed && (lines.length === 0 ? <ThreadFailed name={name} focus={retryFocus} /> : <OlderFailed name={name} focus={retryFocus} />)}
                {thread?.loaded && lines.length === 0 && <WaveHello name={name} />}
                {low && !waiting && lines.length > 0 && <div ref={spacer} aria-hidden className={cn('mt-auto shrink-0', shape === 'log' ? '-mb-1' : '-mb-0.5')} />}
                {drawnLines.map((line, i, all) => {
                  const mine = line.from === me;
                  const prev = beside(all[i - 1]);
                  const place = placeOf(line.at, prev?.at, prev?.from === line.from && !prev?.call && !prev?.notice);
                  const next = beside(all[i + 1]);
                  if (line.call) return <CallLine key={line.id} line={line} />;
                  if (line.notice) return <NoticeLine key={line.id} line={line} me={me} />;
                  return (
                    <DmRow
                      key={line.id}
                      line={line}
                      peer={name}
                      me={me}
                      shape={shape}
                      myAvatar={myAvatar}
                      dmVerified={theirVerified}
                      dmAvatar={theirAvatar}
                      mine={mine}
                      first={place.first}
                      bucket={place.bucket}
                      last={!next || !!next.call || !!next.notice || placeOf(next.at, line.at, next.from === line.from && !line.call).first}
                      flashed={flash === line.id}
                      shieldVerified={shieldVerified}
                      away={outside(line.id)}
                      onReply={setReply}
                      onJump={jumpTo}
                      onUse={useLine}
                    />
                  );
                })}
                {thread?.keysChanged && <KeysChangedNotice name={name} them={thread.keys?.them ?? null} />}
              </div>
              <ScrollFades target={log} off={!!hits} bottom={touch || !paused} />
              {touch ? (
                <ChatLatestButton id="friend-chat-latest" shown={settled && !hits} count={fresh} onResume={resume} />
              ) : (
                <ChatPausedBar id="friend-chat-latest" paused={paused && !hits} count={fresh} onResume={resume} />
              )}
              {hits && (
                <SearchResults
                  id="friend-chat-results"
                  label={hits.query}
                  count={hits.lines.length}
                  onClose={() => {
                    clearDmResults();
                    searchInput.current?.focus();
                  }}
                  className="absolute inset-0 text-sm"
                >
                  {hits.lines.map((line) => (
                    <SearchHit
                      key={line.id}
                      id={line.id}
                      at={line.at}
                      who={<span className={cn('font-semibold', line.from === me && 'text-primaryBlue')}>{line.from}</span>}
                      text={line.text}
                      images={line.images.length}
                      video={!!line.video}
                      audio={!!line.audio}
                      onClick={() => {
                        clearDmResults();
                        void jumpTo(line.id);
                      }}
                    />
                  ))}
                </SearchResults>
              )}
              <ShieldAsk name={name} />
            </div>
            <form
              ref={form}
              onSubmit={sendAll}
              onPaste={(e) => pasteFiles(e, pickFiles)}
              className={cn('border-t border-primaryStroke p-2 bubble:border-transparent bubble:md:p-[7px]', mobile && cn('shrink-0', COMPOSER_BOTTOM))}
              data-dock={mobile || undefined}
              data-attach-dock=""
            >
              {replyTo && replied && (
                <div
                  id="friend-chat-replying"
                  data-reply-to={replyTo.id}
                  className="mb-1.5 flex items-center gap-2 border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate text-textSecondary">
                    replying to <span className="font-semibold text-textPrimary">{replyTo.from === me ? 'yourself' : replyTo.from}</span>
                    <span className="sr-only">
                      : {quoteWords({ text: replied.text, images: replied.images.length, video: !!replied.video, audio: !!replied.audio })}
                    </span>
                  </span>
                  <Tooltip content="cancel reply">
                    <button
                      type="button"
                      id="friend-chat-reply-cancel"
                      aria-label="cancel reply"
                      className={cn('flex h-6 w-6 shrink-0 items-center justify-center text-textTertiary hover:text-textPrimary', mobile && 'h-11 w-11')}
                      onClick={() => {
                        setReply(null);
                        input.current?.focus();
                      }}
                    >
                      <RiCloseLine aria-hidden size={14} />
                    </button>
                  </Tooltip>
                </div>
              )}
              <AttachPanel
                id="friend-chat-picture"
                images={images}
                voice={voiceNote}
                over={drop.over}
                locked={fieldDisabled(composerState)}
              />
              <ComposerSlot
                id="friend-chat"
                state={composerState}
                flash={composerFlash}
                onFlashClear={clearDmNotice}
                empty={!draft}
                count={left}
                countId="friend-chat-left"
                placeholder="message"
                className={cn('flex items-end gap-2', PILL, 'bubble:has-[[data-composer][data-multi]]:rounded-card')}
                slotClassName={cn(SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
                sendClassName={sendSquare}
                actionClassName={cn(INPUT_BUTTON, 'h-8 shrink-0 py-0 text-sm', FIELD_BUTTON)}
                fieldClassName={FIELD_TAP}
                lead={
                  <>
                    <label htmlFor="friend-chat-text" className="sr-only">
                      message {name}
                    </label>
                    <input
                      ref={fileRef}
                      id="friend-chat-picture-file"
                      type="file"
                      accept={ATTACH_ACCEPT}
                      multiple
                      className="hidden"
                      onChange={(e) => pickFiles(e.target.files)}
                    />
                  </>
                }
                attach={
                  <AttachMenu
                    id="friend-chat-picture"
                    handle={attachRef}
                    iconSize={18}
                    className={cn(SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
                    images={images}
                    voice={voiceNote}
                    composer={input}
                    mood={me ? { me, onPick: (picked) => void sendMascot(name, picked), Grid: MoodGrid } : undefined}
                    error={attachError}
                    onError={setAttachError}
                  />
                }
                lists={
                  <>
                    {emotes.list}
                    {mentions.list}
                  </>
                }
                field={(slot) => (
                  <ChatTextBox
                    ref={input}
                    id="friend-chat-text"
                    value={draft}
                    {...mentions.box}
                    onChange={(e) => {
                      setDraft(e.target.value, e);
                      mentions.box.onSelect(e);
                      clearDmNotice();
                      clearDmPrompt(name);
                    }}
                    onKeyDown={(e) => {
                      if (mentions.box.onKeyDown(e)) return;
                      if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) {
                        if (closesFirst('dm')) return;
                        e.stopPropagation();
                        if (replyTo) setReply(null);
                        else if (picked) e.preventDefault();
                        else hideDms();
                        return;
                      }
                      if (!isSendKey(e)) return;
                      e.preventDefault();
                      if (!e.repeat) e.currentTarget.form?.requestSubmit();
                    }}
                    placeholder={slot.placeholder}
                    disabled={slot.disabled}
                    aria-describedby={slot['aria-describedby']}
                    aria-invalid={slot['aria-invalid']}
                    data-shake={slot['data-shake']}
                    aria-label={`message ${name}`}
                    maxLength={MAX_CHARS + 50}
                    autoComplete="off"
                    className={cn(INPUT, IN_PILL, mobile ? 'min-w-0 flex-1 py-0' : 'min-h-8 text-sm', slot.className)}
                  />
                )}
                send={
                  <Tooltip content="send">
                    <Button
                      id="friend-chat-send"
                      type="submit"
                      aria-label="send"
                      onPointerDown={keepFocus}
                      variant="primary"
                      className={sendSquare}
                      disabled={(!draft.trim() && pictures.length === 0 && !video && !voice && recorder.phase !== 'recording' && recorder.phase !== 'stopped') || left < 0 || sending}
                      aria-busy={sending || undefined}
                    >
                      {sending ? (
                        <span className="relative flex items-center">
                          <RiLoader4Line aria-hidden size={16} className="motion-safe:animate-spin" />
                          <span className="sr-only">sending</span>
                        </span>
                      ) : (
                        <RiArrowUpLine aria-hidden size={18} />
                      )}
                    </Button>
                  </Tooltip>
                }
              />
            </form>
          </>
        ) : mobile ? (
          <ChatList />
        ) : (
          <Picker dms={people} />
        )}
        <DropTarget id="friend-chat-drop" shown={drop.over} className="rounded-panel" />
      </div>
      {side === 'right' && !mobile && rail}
    </>
  );

  const pictured = new Set(lines.filter((line) => line.images.length > 0 || !!line.video).map((line) => line.id));
  const mediaStays = (line: ShownLine) => {
    const id = Number(line.id);
    if (deleted.has(id) || (line.sealed && shieldState !== 'ready')) return false;
    if (id < from) return !start;
    if (id > to) return beyond;
    return pictured.has(id);
  };
  const chat = (
    <MediaPlace name={`${account} ${name}`} stays={mediaStays}>
      {content}
    </MediaPlace>
  );

  const shell = mobile ? (
    <MobileSheet sheet={sheet} label={name ? `chat with ${name}` : 'friend requests and chats'} with={name}>
      {chat}
    </MobileSheet>
  ) : (
    <section
      ref={ref}
      id="friend-chat"
      role="dialog"
      aria-label={name ? `chat with ${name}` : 'chat'}
      data-with={name}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent) && !e.defaultPrevented && !tipHolds(given()) && !picked && !closesFirst('dm') && !document.querySelector('dialog:modal')) {
          e.preventDefault();
          hideDms();
        }
      }}
      style={style}
      className={panelClassName(
        cn('group fixed flex text-base', !box && cn('bottom-6 h-[min(440px,70vh)] w-[max(400px,min(25rem,calc(100vw-348px)))]', side === 'right' ? 'right-[324px]' : 'left-[324px]'))
      )}
    >
      {chat}
      {CORNERS.map((c) => (
        <div
          key={c.id}
          id={`friend-chat-resize-${c.id}`}
          aria-hidden
          onPointerDown={(e) => press(e, 'resize', c.sx, c.sy)}
          className={cn('absolute z-10 h-4 w-4 border-primaryBlue opacity-0 transition-opacity duration-150 group-hover:opacity-100', GRIP, c.className)}
        />
      ))}
    </section>
  );
  return <MediaKeeper>{shell}</MediaKeeper>;
}
