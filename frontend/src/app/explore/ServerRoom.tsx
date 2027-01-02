import {
  type RemixiconComponentType,
  RiAddLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiArrowRightUpLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiEmotionLine,
  RiForbidLine,
  RiGroupLine,
  RiHashtag,
  RiInformationLine,
  RiLinksLine,
  RiLockLine,
  RiLogoutBoxRLine,
  RiMenuLine,
  RiNotificationLine,
  RiNotificationOffLine,
  RiPencilLine,
  RiPushpinFill,
  RiPushpinLine,
  RiRobot2Line,
  RiSettings3Line,
  RiShieldStarLine,
  RiShareForwardLine,
  RiTeamLine,
  RiTimeLine,
  RiTimerLine,
  RiUnpinLine,
  RiVolumeUpLine,
  RiUserAddLine
} from '@remixicon/react';
import { useAtom, useAtomValue } from 'jotai';
import { selectAtom } from 'jotai/utils';
import {
  Fragment,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent, type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject
} from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router-dom';
import { asksWithBans, openTab } from '@/app/explore/group-privacy';
import { PinSheet, PinSheetButton } from '@/app/explore/PinSheet';
import { turnKey } from '@/app/explore/useKeptField';
import { VoicePanel } from '@/app/explore/VoicePanel';
import { useVoiceView, VoiceRoom } from '@/app/explore/VoiceRoom';
import {
  api,
  canEditChannel,
  type Channel,
  CHANNEL_CAP,
  type ChannelKind,
  groupBanner,
  type GroupMember,
  type GroupRole,
  groupWords,
  homeChannel,
  isVoice,
  LEFT_WORDS,
  leftOf,
  leftUnwritten,
  messageOf,
  nameBeside,
  refusedForSure,
  type GroupRoom,
  type PinnedLine,
  type SavedChannel,
  TEXT_FULL,
  VOICE_CHANNEL_CAP
} from '@/infra/api';
import { accountAtom, meAtom, onAccountLeft, openAuthDialog, sameAccount } from '@/infra/atoms/auth-atoms';
import { type ChatLine, loadChannelPins, reconnectChat, searchRoom, serverChat } from '@/infra/atoms/chat-atoms';
import { friendsOpenAtom } from '@/infra/atoms/follow-atoms';
import { channelTitle, lookAtBan, lookAtTimeout, presses, shareRefusal, showsAny, type Walk } from '@/infra/atoms/group-presses';
import { leftServer } from '@/infra/atoms/groups-atoms';
import { showIpBan } from '@/infra/atoms/ip-ban-atoms';
import { cropPicture } from '@/infra/atoms/crop-atoms';
import { loadMyEmotes } from '@/infra/emotes';
import type { TakeFiles } from '@/infra/file-drop';
import { type Presence, PRESENCE_WORD, presenceOfAtom, presencesAtom } from '@/infra/atoms/presence-atoms';
import {
  channelRenamesAtom,
  enterRoom,
  followChannelName,
  leaveRoom,
  loadMoreMembers,
  MEMBER_ROW_PX,
  pageFor,
  pinsTickAtom,
  reloadLines,
  reloadRoom,
  roomAsks,
  roomReads,
  roomAtom,
  roomErrorAtom,
  roomGoneAtom,
  roomInDoubtAtom,
  linkReturnsAtom,
  memberNewsAtom,
  missedReadsAtom,
  modNewsAtom,
  revokedInvitesAtom,
  rosterMoreAtom,
  setChannelMuted,
  setPinned
} from '@/infra/atoms/room-atoms';
import { mayStillLand } from '@/infra/own-saves';
import { type ChannelRename, channelAfter, isAbove, isBannedAnew, isUnbanned, markGone, memberGone, type ModNews, nextEnd, type Power, seenOf, timeoutEnd, type Unlisted, wasBanned, wasBannedSince, withTimeoutSeen } from '@/infra/room-changes';
import { roomMembersOpenAtom, textSizeAtom } from '@/infra/atoms/settings-atoms';
import { usePinnedPage } from '@/infra/keyboard';
import { PHONE_SHELL, MOBILE_QUERY, useIsMobile } from '@/infra/mobile';
import { SECTION_SNAP, TOP_VIEW } from '@/infra/page-snap';
import { RENAMED } from '@/infra/page-turns';
import { usesRow } from '@/infra/media-row';
import { cleanName, isValidName } from '@/infra/names';
import { GROUP_BANNER, GROUP_ICON } from '@/infra/picture';
import { cleanInk } from '@/infra/group-ink';
import { groupShareUrl } from '@/infra/group-share';
import { groupPath, groupSlug } from '@/infra/group-slugs';
import { isAt } from '@/infra/same-page';
import { store } from '@/infra/store';
import {
  closeTold,
  byChannel,
  byPart,
  errorLead,
  errorText,
  isReadError,
  frontAtom,
  groupPageUp,
  inPlace,
  aboutsTold,
  type About,
  keysOf,
  lineUnits,
  LONGEST_WAIT_MS,
  lineInSight,
  leftPart,
  nameGroup,
  noticeClosed,
  namesUp,
  NO_NAMES,
  hushed,
  lateParts,
  noticeOf,
  pressedBeside,
  openFirst,
  NOTHING_TOLD,
  type OpenForm,
  type PressError,
  pageErrorOf,
  pageRefusalOf,
  toldNow,
  withNames,
  withTitles,
  settingsNoticeAtom,
  type Refusal,
  tellAfterLeaving,
  tellEnd,
  tellPageError,
  withError,
  withErrorInForm,
  withNotBanned,
  withNoticeUp,
  withFormChanged,
  withoutGone,
  withoutPress,
  withoutLanded,
  pressedOver,
  withoutUnsaved,
  withUnsaved
} from '@/infra/refusal-told';
import { inPartOrder, namedByChannel, namesOf, partsTold, refusalWords, saidAs, type Sent, type Tell, type Titles, undone, type Unsaved, unsavedText, whyAlone, withMore } from '@/infra/unsaved';
import { askAgain } from '@/infra/ask-again';
import { inTurn, pressedNow } from '@/infra/in-turn';
import { Overtaken, surelyNotDone, Unknown } from '@/infra/press';
import { groupTabTitle } from '@/infra/tab-title';
import { clickInput, useUpload } from '@/infra/upload';
import { useTabTitle } from '@/infra/use-tab-title';
import { drawerPlace } from '@/infra/voice-call';
import { Badge } from '@/shared-components/Badge';
import { BoundText } from '@/shared-components/BoundText';
import { Button } from '@/shared-components/Button';
import { type ChatSearch, SearchField, SearchFilters, useChatSearch } from '@/shared-components/ChatSearch';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { groupKeysAtom } from '@/infra/atoms/shield-group-atoms';
import { shouldIgnore } from '@/infra/save-shortcut';
import type { SheetPlace } from '@/infra/sheet-back';
import { Face } from '@/shared-components/Face';
import { type DropSink, DropSinkContext, DropTarget, useFileDrop } from '@/shared-components/FileDrop';
import { RailFace } from '@/shared-components/Friends';
import { GROUP_SWATCHES } from '@/shared-components/GroupColorPick';
import { groupTitle } from '@/shared-components/group-card';
import { GroupMark } from '@/shared-components/GroupMark';
import { BuryWall } from '@/shared-components/bury-wall';
import { GroupModHost, lineModItems, useCardMod } from '@/shared-components/GroupMod';
import { PAGE_DIALOG, SHEET_DIALOG, SheetGrab, focusOnOpen, useSheetBack, useSheetPlace } from '@/shared-components/MobileSheet';
import { BAR_BUTTON, when } from '@/shared-components/ChatLine';
import { ChatImages, ChatMedia, ChatPanel } from '@/shared-components/ChatPanel';
import { ChatAudioPlayer } from '@/shared-components/ChatAudioPlayer';
import { LinkEmbed } from '@/shared-components/LinkEmbed';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { RefusalNotice } from '@/shared-components/RefusalNotice';
import { askIsGone, useJoinAsks } from '@/shared-components/shield/join-asks';
import { PHONE_PANE, PhoneHead, PhoneRail, PhoneTabList } from '@/shared-components/PhoneTabs';
import { PrefixField } from '@/shared-components/PrefixField';
import { ChatVideoPlayer } from '@/shared-components/ChatVideoPlayer';
import { MediaGallery, MediaKeeper } from '@/shared-components/MediaGallery';
import { PageFrame } from '@/shared-components/PageFrame';
import { PersonCard } from '@/shared-components/PersonCard';
import { usePeek } from '@/shared-components/peek';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { PicturePick } from '@/shared-components/PicturePick';
import { PlainPicture } from '@/shared-components/PlainPicture';
import { ProfileLink } from '@/shared-components/ProfileLink';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { ChatSkeleton } from '@/shared-components/ChatSkeleton';
import { SwipeDrawer } from '@/shared-components/SwipeDrawer';
import { useStackPlace } from '@/shared-components/useStackedWindow';
import { FavoriteButton } from '@/shared-components/FavoriteButton';
import { lazyPart } from '@/shared-components/lazy-part';
import { TapReason } from '@/shared-components/TapReason';
import { Tooltip } from '@/shared-components/Tooltip';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { useWindowUp } from '@/shared-components/window-hold';
import { UploadProgress } from '@/shared-components/UploadProgress';
import { useHeardUid, VoiceLevel } from '@/shared-components/VoiceLevel';
import { TypeToConfirm } from '@/shared-components/TypeToConfirm';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';
import {
  ABOUT_CAP,
  POWERS,
  cooldownWords,
  timedOut,
  untilWords,
  reaches,
  ownerRoleOf,
  OwnerMark,
  keptTo,
  ownsPictures,
  type Run,
  channelNameFault,
  MoreRow,
  type ManageTab,
  GroupShareCard,
  RESERVED,
  sendGroupPicture
} from '@/app/explore/room-parts';
import { signPieces } from '@/shared-components/direction-marks';

const ROOM_GRID = `grid ${SECTION_SNAP} items-start gap-2 py-[7px] -mb-10 max-md:mb-0 max-md:gap-0 max-md:py-0`;

const roomColumns = (membersOpen: boolean) =>
  membersOpen
    ? 'lg:grid-cols-[176px_minmax(0,1fr)_224px] xl:grid-cols-[220px_minmax(0,1fr)_224px]'
    : 'lg:grid-cols-[176px_minmax(0,1fr)_56px] xl:grid-cols-[220px_minmax(0,1fr)_56px]';

const pinsWidth = (membersOpen: boolean) => cn('w-[max(20rem,80%)] max-w-[calc(100vw-2rem)] lg:col-start-2 lg:col-end-3', !membersOpen && 'lg:w-[max(20rem,calc(0.8*(100%_-_168px)))]');

const ROOM_HEIGHT =
  'h-[calc(100dvh-var(--title-row,4rem)-var(--banner-h,0px)-14px)] max-md:h-[calc(var(--vvh,100dvh)-var(--title-row,4rem)-var(--banner-h,0px))] min-h-[420px] max-md:min-h-[min(320px,calc(var(--vvh,100dvh)-var(--title-row,4rem)-var(--banner-h,0px)))]';

const ROOM_CHAT_MOBILE =
  'max-md:min-h-0 max-md:border-0 max-md:bg-background max-md:[--chat-fade:var(--background)] max-md:[&>header]:px-3 max-md:[&_#chat-lines]:px-3 max-md:[&>footer]:px-3 max-md:[&>footer]:pb-[max(0.5rem,calc(env(safe-area-inset-bottom)-var(--kbh,0px)))] max-md:[&>footer]:pt-2 max-md:[&>footer]:touch-none max-md:[&>footer_textarea]:touch-pan-y max-md:[&>footer_[data-composer]]:touch-pan-y';

const STACKED_SNAP = 'md:max-lg:snap-start md:max-lg:snap-always md:max-lg:scroll-mt-[7px]';

const ROSTER_HEIGHT =
  'max-h-[calc(100dvh-var(--title-row,4rem)-var(--banner-h,0px)-14px)] lg:h-[calc(100dvh-var(--title-row,4rem)-var(--banner-h,0px)-14px)] lg:min-h-[420px]';

const ICON_BUTTON =
  'flex h-7 w-7 max-md:h-11 max-md:w-11 shrink-0 items-center justify-center rounded-control border border-transparent focus-visible:border-primaryBlue focus-visible:outline-none disabled:cursor-default disabled:opacity-40';

const DRAWER_ICON = 'max-md:h-6 max-md:w-6 relative before:absolute before:inset-x-0 before:-inset-y-2.5';

const BELL_HIDDEN = 'opacity-0 transition-opacity duration-150 focus-visible:opacity-100 group-hover/channel:opacity-100 [@media(hover:none)]:opacity-100';

const MANAGE_POWERS = POWERS.filter((power) => power.key !== 'filter');

function manages(room: GroupRoom): boolean {
  return room.owner || MANAGE_POWERS.some((power) => power.key !== 'emotes' && room.perms[power.key]);
}

function CooldownMark({ item }: { item: Channel }) {
  const seconds = item.cooldown ?? 0;
  if (seconds === 0) return null;
  const said = `cooldown ${cooldownWords(seconds)}`;
  return (
    <Tooltip content={said}>
      <span role="img" aria-label={said} data-cooldown={seconds} className="flex shrink-0 text-textTertiary">
        <RiTimeLine aria-hidden size={14} />
      </span>
    </Tooltip>
  );
}

function KeptMark({ roles, hidden }: { roles: GroupRole[]; hidden?: boolean }) {
  if (roles.length === 0 && !hidden) return null;
  const words = roles.length === 0 ? 'hidden' : `only ${roles.map((role) => role.name).join(', ')}`;
  return (
    <Tooltip content={words}>
      <span role="img" aria-label={words} className="flex shrink-0 text-textTertiary">
        <RiLockLine aria-hidden size={14} />
      </span>
    </Tooltip>
  );
}

function managesChannels(room: GroupRoom): boolean {
  return room.perms.channels || (room.channels ?? []).some((item) => item.can_delete);
}

function togglePin(server: string, channel: string, id: string, on: boolean): void {
  const same = sameAccount();
  setPinned(server, channel, id, on).catch((err: unknown) => {
    if (same()) tellEnd(server, on ? 'pinned' : 'unpinned', 'message', err, (why) => serverChat(server).showNotice(why));
  });
}

function PinMark() {
  return (
    <Tooltip content="pinned">
      <span role="img" aria-label="pinned" data-pinned-mark className="flex text-primaryBlue">
        <RiPushpinFill aria-hidden size={14} />
      </span>
    </Tooltip>
  );
}

function PinAction({ server, channel, line, pinned }: { server: string; channel: string; line: ChatLine; pinned: boolean }) {
  const word = pinned ? 'unpin' : 'pin';
  return (
    <Tooltip content={word}>
      <button
        type="button"
        id="group-msg-pin"
        data-line-action="pin"
        aria-label={word}
        aria-pressed={pinned}
        onClick={() => togglePin(server, channel, line.id, !pinned)}
        className={cn(BAR_BUTTON, 'hover:text-primaryBlue')}
      >
        {pinned ? <RiUnpinLine aria-hidden size={14} /> : <RiPushpinLine aria-hidden size={14} />}
      </button>
    </Tooltip>
  );
}

function useLineHooks(room: GroupRoom | null, server: string, channel: string, me: string | null | undefined) {
  const pins = room?.pins?.[channel];
  const pinPower = !!room?.perms.channels;
  const marks = useMemo(() => {
    const pinnedHere = new Set(pins ?? []);
    return {
      lineMark: (line: ChatLine) => (pinnedHere.has(line.id) ? <PinMark /> : null),
      lineActions: pinPower ? (line: ChatLine) => <PinAction server={server} channel={channel} line={line} pinned={pinnedHere.has(line.id)} /> : undefined
    };
  }, [pins, pinPower, server, channel]);
  const mods = useMemo(() => {
    const items = (line: ChatLine) => lineModItems(room, me, line.channel ?? channel, line);
    return {
      lineMenu: items,
      embedMod: (line: ChatLine) => items(line).some((item) => item.key === 'delete')
    };
  }, [room?.name, room?.perms, room?.roster, room?.owner, me, channel]);
  return { ...marks, ...mods };
}

function ChannelPins({ server, channel, room }: { server: string; channel: string; room: GroupRoom }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PinnedLine[] | null>(null);
  const [error, setError] = useState('');
  const tick = useAtomValue(pinsTickAtom);
  const boxRef = useRef<HTMLSpanElement | null>(null);
  const membersOpen = useAtomValue(roomMembersOpenAtom);
  const count = room.pins?.[channel]?.length ?? 0;
  const canPin = room.perms.channels;
  const words = count === 0 ? 'pinned messages' : `pinned messages: ${count}`;
  const jump = (id: string) => {
    setOpen(false);
    void serverChat(server).jumpToReply(id, channel);
  };

  const where = `${server}/${channel}`;
  const [shownFor, setShownFor] = useState(where);
  if (shownFor !== where) {
    setShownFor(where);
    setOpen(false);
    setList(null);
  }

  useEffect(() => {
    if (!open) return;
    let live = true;
    loadChannelPins(server, channel)
      .then((pins) => {
        if (!live) return;
        setList(pins);
        setError('');
      })
      .catch((err: unknown) => {
        if (live) setError(messageOf(err));
      });
    return () => {
      live = false;
    };
  }, [open, server, channel, tick]);

  useEffect(() => {
    if (!open) return;
    const inDialog = (target: EventTarget | null) => target instanceof Element && target.closest('dialog[open]') !== null;
    const inChat = (target: EventTarget | null) => target instanceof Element && target.closest('#friend-chat') !== null;
    const away = (e: globalThis.PointerEvent) => {
      if (e.target instanceof Node && !boxRef.current?.contains(e.target) && !inDialog(e.target)) setOpen(false);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e) || inDialog(e.target) || inChat(e.target)) return;
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <span ref={boxRef} className="shrink-0">
      <Tooltip content={open ? null : 'pinned messages'}>
        <button
          type="button"
          id="group-pins-open"
          aria-label={words}
          aria-expanded={open}
          aria-controls={open ? 'group-pins' : undefined}
          data-count={count}
          onClick={() => setOpen((was) => !was)}
          className={cn(
            'flex shrink-0 items-center gap-1 whitespace-nowrap rounded-control border px-1.5 py-0.5 text-xs font-semibold tabular-nums transition-colors duration-150 max-md:min-h-11',
            open ? 'border-primaryBlue text-primaryBlue' : 'border-primaryStroke text-textTertiary hover:border-secondaryStroke hover:text-textSecondary'
          )}
        >
          <RiPushpinLine aria-hidden size={14} />
          <span>{count}</span>
        </button>
      </Tooltip>
      {open && (
        <div className="flex justify-end">
          <div
            id="group-pins"
            role="region"
            aria-label="pinned messages"
            className={cn(
              'absolute z-30 mt-1 flex max-h-96 flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary text-sm',
              pinsWidth(membersOpen)
            )}
          >
            <div className="flex items-center justify-between gap-2 border-b border-primaryStroke px-3 py-1.5">
              <span className="font-semibold">pinned messages</span>
              <button
                type="button"
                id="group-pins-close"
                aria-label="close"
                onClick={() => setOpen(false)}
                className="flex h-6 w-6 items-center justify-center text-textTertiary hover:text-textPrimary focus-visible:text-primaryBlue focus-visible:outline-none max-md:h-11 max-md:w-11"
              >
                <RiCloseLine aria-hidden size={16} />
              </button>
            </div>
            {error ? (
              <p id="group-pins-error" className="px-3 py-2 text-decrease">
                {error}
              </p>
            ) : list === null ? (
              <p className="px-3 py-2 text-textTertiary">loading…</p>
            ) : list.length === 0 ? (
              <p id="group-pins-empty" className="px-3 py-2 text-textTertiary">
                nothing pinned yet
              </p>
            ) : (
              <ul id="group-pins-list" className="flex min-h-0 flex-col overflow-y-auto overscroll-contain py-1">
                {list.map((pin) => {
                  const pictures = pin.images ?? [];
                  return (
                    <li
                      key={pin.id}
                      data-id={pin.id}
                      className="relative flex items-start gap-2 px-3 py-1.5 transition-colors duration-150 focus-within:bg-backgroundTertiary hover:bg-backgroundTertiary"
                    >
                      <div className="min-w-0 flex-1">
                        <Tooltip content={pin.pinned_by ? `pinned by ${pin.pinned_by}` : null}>
                          <button
                            type="button"
                            data-pin-open={pin.id}
                            onClick={() => jump(pin.id)}
                            className="select-inherit w-full text-left [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                          >
                            <span className="mr-1.5 text-xs tabular-nums text-textTertiary">{when(pin.at)}</span>
                            <span className="font-semibold text-primaryBlue">{pin.from}</span>
                            {pin.text && (
                              <span className="text-textSecondary">
                                : <BoundText text={pin.text} />
                              </span>
                            )}
                          </button>
                        </Tooltip>
                        <MediaGallery line={{ id: pin.id, from: pin.from, at: pin.at, images: pictures, video: pin.video }}>
                          {usesRow(pictures, pin.video) ? (
                            <div data-pin-pictures={pin.id} data-pin-video={pin.video ? pin.id : undefined} className="relative z-10">
                              <ChatMedia ids={pictures} sizes={pin.sizes} video={pin.video} small />
                            </div>
                          ) : (
                            <>
                              {pictures.length > 0 && (
                                <div data-pin-pictures={pin.id} className="relative z-10">
                                  <ChatImages ids={pictures} sizes={pin.sizes} small />
                                </div>
                              )}
                              {pin.video && (
                                <div data-pin-video={pin.id} className="relative z-10">
                                  <ChatVideoPlayer video={pin.video} small />
                                </div>
                              )}
                            </>
                          )}
                        </MediaGallery>
                        {pin.audio && (
                          <div data-pin-audio={pin.id} className="relative z-10">
                            <ChatAudioPlayer audio={pin.audio} small />
                          </div>
                        )}
                        {pin.embed && (
                          <div data-pin-embed={pin.id} className="relative z-10">
                            <LinkEmbed embed={pin.embed} text={pin.text} />
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Tooltip content="jump to message">
                          <button
                            type="button"
                            data-pin-jump={pin.id}
                            aria-label="jump to message"
                            onClick={() => jump(pin.id)}
                            className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-control border border-primaryStroke text-textTertiary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-11 max-md:w-11"
                          >
                            <RiArrowRightUpLine aria-hidden size={14} />
                          </button>
                        </Tooltip>
                        {canPin && (
                          <Tooltip content="unpin">
                            <button
                              type="button"
                              data-pin-unpin={pin.id}
                              aria-label="unpin"
                              onClick={() => togglePin(server, channel, pin.id, false)}
                              className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-control border border-primaryStroke text-textTertiary hover:border-decrease hover:text-decrease focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-11 max-md:w-11"
                            >
                              <RiUnpinLine aria-hidden size={14} />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </span>
  );
}

function RoomSearch({ search, input, className }: { search: ChatSearch; input: RefObject<HTMLInputElement | null>; className?: string }) {
  return (
    <form id="group-search-form" onSubmit={search.submit} className={cn('group/search relative shrink-0', className)}>
      <SearchField
        id="group-search"
        search={search}
        input={input}
        label="search members and every channel"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) search.setQuery('');
        }}
      />
      <SearchFilters
        id="group-search-filters"
        search={search}
        className="absolute left-0 right-0 top-full z-10 mt-1 hidden rounded-panel border border-primaryStroke bg-backgroundSecondary px-2 py-1 group-focus-within/search:flex"
      />
    </form>
  );
}

function GroupName({ words }: { words: { title: string; tag: string | null } }) {
  return (
    <>
      {words.title}
      {words.tag && <span className="ml-1 font-normal text-textTertiary">#{words.tag}</span>}
    </>
  );
}

function RoomSkeleton() {
  const membersOpen = useAtomValue(roomMembersOpenAtom);
  const mobile = useIsMobile();
  return (
    <Skeleton id="group-loading" label="loading the group">
      {!mobile && (
        <>
          <div className={cn('relative mb-16', TOP_VIEW)}>
            <div className="relative h-36 overflow-hidden rounded-panel border border-primaryStroke">
              <Bone className="absolute inset-0 rounded-none" />
            </div>
            <div className="absolute -bottom-12 left-4 h-24 w-24 overflow-hidden rounded-avatar border-4 border-background">
              <Bone className="h-full rounded-none" />
            </div>
          </div>
          <div className="mb-7 flex flex-col gap-2 pl-4">
            <Bone className="h-6 w-56 max-w-full" />
            <Bone className="h-4 w-80 max-w-full" />
          </div>
        </>
      )}
      <div data-landing="skeleton" className={cn(ROOM_GRID, roomColumns(membersOpen), 'max-md:scroll-mt-[100dvh] max-md:gap-4')}>
        <div className={cn('flex flex-col rounded-panel border border-primaryStroke bg-backgroundSecondary p-1 bubble:border-transparent', STACKED_SNAP)}>
          <div className="flex h-6 items-center px-2">
            <Bone className="h-3 w-24" />
          </div>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex h-7 items-center px-2">
              <Bone className="h-3.5 w-20" />
            </div>
          ))}
        </div>
        <div
          className={cn('flex flex-col gap-3 rounded-panel border border-primaryStroke bg-backgroundSecondary p-3 bubble:border-transparent', ROOM_HEIGHT, STACKED_SNAP)}
        >
          <ChatSkeleton />
          <Bone className="h-10 shrink-0" />
        </div>
        <div
          className={cn(
            'flex flex-col gap-2 rounded-panel border border-primaryStroke bg-backgroundSecondary p-2 bubble:border-transparent',
            ROSTER_HEIGHT,
            STACKED_SNAP,
            !membersOpen && 'lg:hidden'
          )}
        >
          <div className="flex shrink-0 gap-1">
            <Bone className="h-8 min-w-0 flex-1" />
            <Bone className="hidden h-8 w-8 shrink-0 lg:block" />
          </div>
          <div className="flex h-6 shrink-0 items-center">
            <Bone className="h-3 w-20" />
          </div>
          <div className="flex flex-col gap-0.5">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="flex items-center gap-2 p-px">
                <Bone className="h-7 w-7 shrink-0 rounded-avatar" />
                <Bone className={cn('h-3', i === 1 ? 'w-16' : 'w-24')} />
              </div>
            ))}
          </div>
        </div>
        {!membersOpen && (
          <div
            className={cn(
              'hidden w-14 flex-col items-center rounded-panel border border-primaryStroke bg-backgroundSecondary pt-1.5 bubble:border-transparent lg:flex',
              ROSTER_HEIGHT
            )}
          >
            <Bone className="h-[calc(2rem+2px)] w-[calc(2rem+2px)] shrink-0 rounded-control" />
            <div className="my-1 h-4" />
            <div className="flex flex-col gap-1">
              {Array.from({ length: 3 }, (_, i) => (
                <Bone key={i} className="h-[calc(2rem+2px)] w-[calc(2rem+2px)] rounded-avatar" />
              ))}
            </div>
          </div>
        )}
      </div>
    </Skeleton>
  );
}

function GroupMenuButton({ open, onClick }: { open: boolean; onClick?: () => void }) {
  return (
    <Tooltip content={open ? null : 'channels and members'}>
      <button
        id="group-drawer-open"
        type="button"
        aria-label="channels and members"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="group-drawer"
        disabled={!onClick}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          onClick?.();
        }}
        className="-ml-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary focus-visible:border-primaryBlue focus-visible:outline-none"
      >
        <RiMenuLine aria-hidden size={22} />
      </button>
    </Tooltip>
  );
}

export function ServerPage({ server }: { server: string }) {
  const params = useParams<{ server: string; channel?: string }>();
  const me = useAtomValue(meAtom);
  const account = useAtomValue(accountAtom);
  const room = useAtomValue(roomAtom);
  const home = homeChannel(room?.name === server ? room.channels : undefined);
  const channel = params.channel === undefined ? home : cleanName(params.channel);
  const channelOk = isValidName(channel) && !RESERVED.has(channel);
  const ok = isValidName(server) && channelOk;
  const titleId = channel === home ? 'group-title' : 'channel-title';
  const error = useAtomValue(roomErrorAtom);
  const gone = useAtomValue(roomGoneAtom);
  const keys = useAtomValue(groupKeysAtom);
  const told = useAtomValue(channelRenamesAtom);
  const renames = told?.server === server ? told.renames : null;
  const navigate = useNavigate();
  const arrival = useNavigationType();
  const { key: visit, pathname } = useLocation();
  const stillHere = isAt(pathname);
  const followed = useRef<{ visit: string; slug?: string; moving: boolean; last?: ChannelRename }>({ visit, slug: params.server, moving: false });
  const [busy, setBusy] = useState(false);
  const here = useWindowUp();
  const front = useAtomValue(frontAtom);
  const ownError = pageErrorOf(front, server);
  const actionError = ownError?.error ?? '';
  const refusal = pageRefusalOf(front, server);
  const pageNames = useNamesUp(refusal?.unsaved ?? null, refusal?.id, channelTitles(room));
  const refused = refusal && { ...refusal, unsaved: withNames(refusal.unsaved, pageNames) };
  const setActionError = (text: string) => {
    if (here.current) tellPageError(server, text);
  };
  useEffect(() => () => tellPageError(server, ''), [server]);
  const tellError = (text: string) => {
    if (store.get(accountAtom) === account) setActionError(text);
  };
  const tellUnsaved = (next: Unsaved) => {
    if (store.get(accountAtom) === account) tellAfterLeaving(server, next);
  };
  const iconUp = useUpload();
  const bannerUp = useUpload();
  const clearIcon = iconUp.clear;
  const clearBanner = bannerUp.clear;
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const leaveUp = useWindowUp(leaving);
  const [managing, setManaging] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [search, setSearch] = useSearchParams();
  const askedManage = search.has('manage');
  const roomHere = room?.name === server ? room : null;
  const [manageTaken, setManageTaken] = useState(false);
  const [adding, setAdding] = useState<ChannelKind | null>(null);
  const [editing, setEditing] = useState<Channel | null>(null);
  const channelPlace = useSheetPlace(adding !== null || editing !== null);
  if (!room && (adding || editing)) {
    setAdding(null);
    setEditing(null);
  }
  const mobile = useIsMobile();
  usePinnedPage(mobile);
  const largeText = useAtomValue(textSizeAtom) > 100;
  const [drawer, setDrawer] = useState(false);
  useStackPlace('group', drawer);
  const openDrawer = () => {
    store.set(friendsOpenAtom, false);
    setDrawer(true);
  };
  useEffect(() => {
    if (!mobile || !drawer) return;
    store.set(friendsOpenAtom, false);
    return store.sub(friendsOpenAtom, () => store.get(friendsOpenAtom) && setDrawer(false));
  }, [mobile, drawer]);
  const voiceView = useVoiceView(room);
  useTabTitle(
    ok && !gone ? groupTabTitle(roomHere?.tab_title, groupTitle({ name: server, title: roomHere?.title }), voiceView.view ?? channel, voiceView.view !== null) : null
  );
  const openVoice = (name: string) => {
    voiceView.open(name);
    setDrawer(false);
  };
  const [pinSheet, setPinSheet] = useState(false);
  const pinPlace = useSheetPlace(pinSheet);
  const membersOpen = useAtomValue(roomMembersOpenAtom);
  const channels = (room?.channels ?? []).filter((item) => !isVoice(item));
  const found = channel === home || channels.some((item) => item.name === channel) || !!renames?.some(({ from }) => from === channel);
  const [dropSink, setDropSink] = useState<{ take: TakeFiles } | null>(null);
  const offerDrop = useCallback<DropSink>((take) => setDropSink(take ? { take } : null), []);
  const groupDrop = useFileDrop(dropSink ? dropSink.take : null);
  const lineHooks = useLineHooks(room, server, channel, me);
  const chatShown = room !== null && voiceView.view === null;
  useLayoutEffect(() => {
    if (chatShown) return () => serverChat(server).keepSpot(null);
  }, [server, chatShown]);

  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        clearIcon();
        clearBanner();
      }),
    [clearIcon, clearBanner]
  );

  const shown = ok && !gone && room !== null;
  const title = roomHere && groupTitle(roomHere);
  useLayoutEffect(() => (shown ? groupPageUp(server) : undefined), [shown, server]);
  useLayoutEffect(() => {
    if (title) nameGroup(server, title);
  }, [server, title]);

  useEffect(() => {
    if (!ok || me === undefined) return;
    enterRoom(server);
    return () => leaveRoom();
  }, [ok, server, account]);

  useLayoutEffect(() => {
    const { visit: was, slug, moving, last } = followed.current;
    if (moving && visit === was) return;
    const redirected = arrival === 'REPLACE' && params.server !== slug;
    const pressed = visit !== was && !moving && !redirected && arrival !== 'POP';
    followed.current = { visit, slug: params.server, moving: false, last: pressed ? renames?.at(-1) : last };
    if (!renames || !stillHere) return;
    const { last: done } = followed.current;
    const ahead = done ? renames.slice(renames.indexOf(done) + 1) : renames;
    const voice = search.get('voice');
    const text = params.channel === undefined ? channel : channelAfter(channel, ahead);
    const call = voice && channelAfter(voice, ahead);
    if (text === channel && call === voice) return store.set(channelRenamesAtom, null);
    followed.current = { visit, slug: params.server, moving: true, last: renames.at(-1) };
    const next = new URLSearchParams(text === channel ? search : undefined);
    if (call) next.set('voice', call);
    if (text === channel) setSearch(next, { replace: true });
    else navigate({ pathname: text === home ? groupPath(server) : groupPath(server, text), search: next.toString() }, { replace: true, state: RENAMED });
  }, [renames, channel, search, stillHere, visit]);

  const [manageUp, setManageUp] = useState(false);
  const manageStays = managing && (found || manageUp);
  if (manageUp !== manageStays) setManageUp(manageStays);

  const missing = room !== null && !found;
  const wasMissing = useRef(false);
  useEffect(() => {
    if (wasMissing.current && !missing) reloadLines();
    wasMissing.current = missing;
  }, [missing]);

  const drawerAt = drawerPlace(channel, voiceView.view);
  const [drawerWas, setDrawerWas] = useState(drawerAt);
  if (drawerWas !== drawerAt) {
    setDrawerWas(drawerAt);
    setDrawer(false);
    setPinSheet(false);
  }

  const [pinView, setPinView] = useState(voiceView.view);
  if (pinView !== voiceView.view) {
    setPinView(voiceView.view);
    setPinSheet(false);
  }

  if (askedManage !== manageTaken && (roomHere || !askedManage)) {
    setManageTaken(askedManage);
    if (askedManage && roomHere && (roomHere.owner || MANAGE_POWERS.some((item) => roomHere.perms[item.key]) || managesChannels(roomHere) || roomHere.shield?.keeper))
      setManaging(true);
  }

  useEffect(() => {
    if (!manageTaken) return;
    setSearch(
      (next) => {
        next.delete('manage');
        return next;
      },
      { replace: true }
    );
  }, [manageTaken, setSearch]);

  if (!ok) {
    return (
      <PageFrame title={channelOk ? 'no such group' : 'no such channel'}>
        <p className="text-textSecondary">{channelOk ? 'that is not a group.' : 'that is not a channel.'}</p>
      </PageFrame>
    );
  }

  if (gone) {
    return (
      <PageFrame title={server} titleId={titleId}>
        <p id="group-gone" className="text-textSecondary">
          this group was deleted.{' '}
          <Link to="/groups" className="text-primaryBlue hover:underline">
            back to groups
          </Link>
        </p>
      </PageFrame>
    );
  }

  if (!room) {
    return (
      <PageFrame wide fluid shell mobileStart={mobile && !error && <GroupMenuButton open={false} />} title={server || 'group'} titleId={titleId}>
        {error ? <p className="text-textSecondary">{error === 'no such group' ? 'no such group.' : error}</p> : <RoomSkeleton />}
      </PageFrame>
    );
  }

  async function join() {
    setBusy(true);
    setActionError('');
    const same = sameAccount();
    try {
      await presses.join(server);
      reconnectChat();
      void loadMyEmotes();
      await reloadRoom();
    } catch (err) {
      if (same() && !showIpBan(err, server)) tellEnd(server, 'joined', undefined, err);
    } finally {
      setBusy(false);
    }
  }

  async function cancelJoin() {
    setBusy(true);
    setActionError('');
    const same = sameAccount();
    try {
      await presses.cancelJoin(server);
      await reloadRoom();
    } catch (err) {
      if (same()) tellEnd(server, 'cancelled', undefined, err);
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    const lastOne = (room?.members ?? 0) <= 1;
    setBusy(true);
    setLeaveError('');
    const same = sameAccount();
    try {
      await presses.leave(server);
      reconnectChat();
      void loadMyEmotes();
      if (!same()) return;
      leftServer(server);
      if (lastOne && here.current) {
        navigate('/groups');
        return;
      }
      await reloadRoom();
      setLeaving(false);
    } catch (err) {
      if (!same()) return;
      if (leaveUp.current && !(err instanceof Overtaken)) setLeaveError(surelyNotDone(err) ? messageOf(err) : refusalWords(undone('left', undefined, err, 'leave'), false).text);
      else tellEnd(server, 'left', undefined, err);
    } finally {
      setBusy(false);
    }
  }

  async function pick(file: File, kind: 'icon' | 'banner') {
    const jpeg = await cropPicture(file, kind === 'icon' ? GROUP_ICON : GROUP_BANNER);
    if (!jpeg) return;
    await sendGroupPicture(kind === 'icon' ? iconUp : bannerUp, server, kind, jpeg);
  }

  const words = groupWords(room);
  const color = room.color || '#5865f2';
  const banner = groupBanner(server, room.banner, 'wide');
  const mine = room.mine;
  const noChannel = !found;
  const power = room.owner || MANAGE_POWERS.some((item) => room.perms[item.key]);
  const awaitingKeys = keys?.group === server && keys.state === 'awaiting';
  const canManage = power || managesChannels(room) || !!room.shield?.keeper;
  const lastMember = mine && room.members <= 1;
  const canPicture = ownsPictures(room);
  const onAddVoice = room.perms.channels && mine ? () => setAdding('voice') : undefined;
  const voiceFull = (room.channels ?? []).filter(isVoice).length >= VOICE_CHANNEL_CAP;
  const membersWords = room.members === 1 ? '1 member' : `${room.members} members`;
  const canShare = mine || room.public !== false;
  const cluster = [mine && me ? 'favorite' : null, canShare ? 'share' : null, canManage ? 'manage' : null, mine ? 'leave' : null].filter((item) => item !== null);
  const drawerIcon = (item: string) => mobile && cn(DRAWER_ICON, cluster[0] === item && 'before:-left-2.5', cluster[cluster.length - 1] === item && 'before:-right-2.5');
  const iconSize = mobile ? 18 : 16;

  const groupHead = (
    <>
      <div className={cn('relative', mobile ? 'mb-14' : 'mb-16', TOP_VIEW)}>
        <div id="group-banner" className="group/banner relative h-36 overflow-hidden rounded-panel border border-primaryStroke" style={{ backgroundColor: color }}>
          <UploadProgress kind="bucket" round="panel" state={bannerUp.state} onRetry={() => clickInput('group-banner-pick')} className="h-full">
            {banner ? (
              <PlainPicture src={banner.src} srcSet={banner.srcSet} sizes="max(100vw, 36rem)" className="h-full w-full object-cover" />
            ) : (
              <BuryWall color={color} seed={server} className="block h-full w-full" />
            )}
            {canPicture && (
              <PicturePick
                id="group-banner-pick"
                label={room.banner === null ? 'add a banner' : 'change banner'}
                reveal="group-hover/banner:opacity-100"
                shape="panel"
                className="inset-0"
                onPick={(file) => void pick(file, 'banner')}
              />
            )}
          </UploadProgress>
        </div>
        <div className="absolute -bottom-12 left-4 flex items-end gap-4">
          <UploadProgress kind="ring" state={iconUp.state} onRetry={() => clickInput('group-icon-pick')} className="group/icon flex">
            <GroupMark id="group-icon" name={server} color={color} icon={room.icon} className="h-24 w-24 rounded-avatar border-4 border-background text-3xl" />
            {canPicture && (
              <PicturePick
                id="group-icon-pick"
                label={room.icon === null ? 'add a picture' : 'change picture'}
                reveal="group-hover/icon:opacity-100"
                shape="avatar"
                className="inset-1"
                onPick={(file) => void pick(file, 'icon')}
              />
            )}
          </UploadProgress>
        </div>
      </div>
      <div className={cn('flex justify-between pl-4', mobile ? 'flex-nowrap items-center gap-2 pr-3' : 'mb-7 flex-wrap items-start gap-3')}>
        <div className={cn('min-w-0', mobile && 'flex-1')}>
          <h2 className={cn('flex flex-wrap items-center gap-2 text-xl font-semibold', mobile && 'min-w-0 gap-y-0.5')}>
            {mobile ? <span className="min-w-0 max-w-full truncate">{words.title}</span> : words.title}
            {words.tag && <span className={cn('text-base font-normal text-textTertiary', mobile && 'shrink-0')}>#{words.tag}</span>}
            {room.owner && <OwnerMark name={ownerRoleOf(room)} size={18} />}
            {room.public === false && (
              <span className={cn('rounded-control bg-primaryStroke px-1.5 py-0.5 text-xs uppercase text-textSecondary', mobile && 'shrink-0')}>private</span>
            )}
            {awaitingKeys && (
              <span id="group-awaiting-keys" className={cn('rounded-control bg-primaryStroke px-1.5 py-0.5 text-xs text-textSecondary', mobile && 'shrink-0')}>
                awaiting keys
              </span>
            )}
            <Tooltip content={membersWords}>
              <span
                id="group-members-count"
                role="img"
                aria-label={membersWords}
                className={cn('flex items-center gap-1 text-sm font-normal text-textTertiary', mobile && 'shrink-0')}
              >
                {room.members}
                <RiGroupLine aria-hidden size={16} />
              </span>
            </Tooltip>
          </h2>
          {!mobile && room.about && (
            <p id="group-about-line" className="mt-2 max-w-xl text-textSecondary">
              {signPieces(room.about)}
            </p>
          )}
        </div>
        <div className={cn('flex items-center', mobile ? 'shrink-0 gap-0' : 'flex-wrap gap-2')}>
          {mine && me && (
            <FavoriteButton
              id="group-favorite"
              group={server}
              favorite={!!room.favorite}
              size={iconSize}
              className={cn(ICON_BUTTON, 'hover:border-primaryStroke', !room.favorite && 'text-textSecondary hover:text-textPrimary', drawerIcon('favorite'))}
            />
          )}
          {canShare && (
            <Tooltip content="share group">
              <button
                id="group-share-open"
                type="button"
                aria-label="share group"
                className={cn(
                  ICON_BUTTON,
                  'text-textSecondary transition-transform duration-100 hover:border-primaryStroke hover:text-textPrimary active:scale-[0.97] motion-reduce:active:scale-100',
                  drawerIcon('share')
                )}
                onClick={() => setSharing(true)}
              >
                <RiShareForwardLine aria-hidden size={iconSize} />
              </button>
            </Tooltip>
          )}
          {canManage && (
            <Tooltip content="manage">
              <button
                id="group-manage-open"
                type="button"
                aria-label="manage"
                className={cn(ICON_BUTTON, 'text-textSecondary hover:border-primaryStroke hover:text-textPrimary', drawerIcon('manage'))}
                onPointerDown={() => loadManageBody().catch(() => undefined)}
                onClick={() => setManaging(true)}
              >
                <RiSettings3Line aria-hidden size={iconSize} />
              </button>
            </Tooltip>
          )}
          {!mine && me && !room.join?.pending && (
            <Button id="group-join" variant="primary" className="px-3 py-1.5 text-sm max-md:min-h-11" disabled={busy} onClick={() => void join()}>
              {room.join ? 'ask to join' : 'join'}
            </Button>
          )}
          {!mine && me && room.join?.pending && (
            <span id="group-join-pending" className="flex items-center gap-2">
              <span className="text-sm text-textSecondary">request sent</span>
              <Button id="group-join-cancel" size="sm" disabled={busy} onClick={() => void cancelJoin()}>
                cancel
              </Button>
            </span>
          )}
          {!mine && me === null && (
            <Button id="group-login" variant="primary" className="px-3 py-1.5 text-sm max-md:min-h-11" onClick={() => openAuthDialog('login')}>
              log in to join
            </Button>
          )}
          {mine && (
            <Tooltip content={lastMember ? 'leave and delete' : 'leave'}>
              <button
                id="room-leave"
                type="button"
                aria-label={lastMember ? 'leave and delete' : 'leave'}
                className={cn(ICON_BUTTON, 'text-decrease hover:border-decrease', drawerIcon('leave'))}
                disabled={busy}
                onClick={() => setLeaving(true)}
              >
                <RiLogoutBoxRLine aria-hidden size={iconSize} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>
      {mobile && room.about && (
        <p id="group-about-line" className="-mt-1 px-4 text-textSecondary">
          {signPieces(room.about)}
        </p>
      )}
    </>
  );
  const channelList = (
    <ChannelList
      server={server}
      channel={channel}
      room={room}
      me={me ?? null}
      boxed={!mobile}
      onAdd={() => setAdding('text')}
      onEdit={setEditing}
      onError={tellError}
    />
  );
  const mobileTitle = (
    <span className="flex min-w-0 items-center gap-2.5 py-1">
      <GroupMark name={server} color={color} icon={room.icon} className={cn('h-9 w-9 shrink-0 rounded-control text-sm', largeText && 'max-[359px]:hidden')} />
      <span className="flex min-w-0 flex-col">
        <span className="-my-1 truncate py-1 text-sm font-normal leading-4 text-textSecondary">{words.title}</span>
        {voiceView.view ? (
          <span className="flex min-w-0 items-center gap-1.5 text-lg leading-5">
            <RiVolumeUpLine aria-label="voice" size={16} className="shrink-0" />
            <span className="-my-1 truncate py-1">{voiceView.view}</span>
          </span>
        ) : (
          <span className="-my-1 truncate py-1 text-lg leading-5">#&nbsp;{channel}</span>
        )}
      </span>
    </span>
  );
  const page = (
    <PageFrame
      wide
      fluid
      shell
      fill={mobile}
      titleId={titleId}
      mobileStart={mobile && !noChannel && <GroupMenuButton open={drawer} onClick={openDrawer} />}
      mobileTitle={noChannel ? undefined : mobileTitle}
      mobileEnd={
        noChannel ? undefined : !voiceView.view && <PinSheetButton count={room.pins?.[channel]?.length ?? 0} open={pinSheet} onClick={() => setPinSheet((open) => !open)} />
      }
      bleed={!noChannel}
      title={
        <span className="flex min-w-0 items-center gap-3">
          <GroupMark name={server} color={color} icon={room.icon} className="h-8 w-8 shrink-0 rounded-control text-sm" />
          <span className="truncate">
            {channel === home ? (
              <GroupName words={words} />
            ) : (
              <>
                <Link to={groupPath(server)} className="hover:text-primaryBlue">
                  <GroupName words={words} />
                </Link>
                <span className="text-textTertiary"> / {channel}</span>
              </>
            )}
          </span>
          <Badge group={{ name: server, badge: room.badge, color, icon: room.icon }} className="shrink-0" />
        </span>
      }
    >
      {noChannel ? (
        <p className="text-textSecondary">
          no such channel.{' '}
          <Link to={groupPath(server)} className="text-primaryBlue hover:underline">
            back to #{home}
          </Link>
        </p>
      ) : (
        <Fragment key="room">
          <DropSinkContext.Provider value={offerDrop}>
            <div id="group-drop" className="contents" {...groupDrop.handlers}>
              {!mobile && groupHead}
              <div
                id="group-room"
                data-landing="room"
                className={cn('relative', ROOM_GRID, roomColumns(membersOpen), mobile && 'flex min-h-0 flex-1 flex-col items-stretch')}
              >
                {!mobile && (
                  <div className={cn('flex min-w-0 flex-col gap-3', STACKED_SNAP)}>
                    {channelList}
                    <VoicePanel room={room} onAdd={onAddVoice} addFull={voiceFull} onEdit={setEditing} onOpen={openVoice} />
                  </div>
                )}
                <div className={cn('min-w-0', mobile ? 'flex min-h-0 flex-1 flex-col' : ROOM_HEIGHT, STACKED_SNAP)}>
                  {voiceView.view ? (
                    <VoiceRoom key={mobile ? 'phone' : 'computer'} room={room} channel={voiceView.view} className={cn('h-full', mobile && 'min-h-0 flex-1')} />
                  ) : (
                    <ChatPanel
                      name={server}
                      channel={channel}
                      onChannel={(to) => navigate(to === home ? groupPath(server) : groupPath(server, to))}
                      headerEnd={mobile ? undefined : <ChannelPins server={server} channel={channel} room={room} />}
                      lineMark={lineHooks.lineMark}
                      lineActions={lineHooks.lineActions}
                      lineMenu={lineHooks.lineMenu}
                      embedMod={lineHooks.embedMod}
                      emptyWords={room.public !== false || mine || room.admin ? undefined : 'members only. join to read.'}
                      className={cn('h-full', mobile ? 'min-h-0 flex-1' : 'static', ROOM_CHAT_MOBILE)}
                    />
                  )}
                </div>
                {!mobile && (
                  <div className={cn('flex min-w-0 flex-col', ROSTER_HEIGHT, STACKED_SNAP)}>
                    <Roster room={room} fill />
                  </div>
                )}
                <DropTarget id="group-drop-target" shown={groupDrop.over} className="rounded-panel" />
              </div>
            </div>
          </DropSinkContext.Provider>
          {mobile && !voiceView.view && (
            <PinSheet
              server={server}
              channel={channel}
              open={pinSheet}
              place={pinPlace}
              onOpenChange={setPinSheet}
              canPin={room.perms.channels}
              onUnpin={(id) => togglePin(server, channel, id, false)}
            />
          )}
          {mobile && (
            <SwipeDrawer id="group-drawer" stack="group" side="left" open={drawer} onOpenChange={setDrawer} label={`${words.title}: channels and members`}>
              {(shown) => (
                <>
                  <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pb-3">
                    {groupHead}
                    <div className="mx-3 mt-1 flex flex-col gap-2 rounded-panel border border-primaryStroke bg-backgroundSecondary px-3 py-2.5 bubble:border-transparent">
                      {channelList}
                    </div>
                    <VoicePanel room={room} onAdd={onAddVoice} addFull={voiceFull} onEdit={setEditing} onOpen={openVoice} flat shown={shown} />
                    <Roster room={room} flat onSearch={() => setDrawer(false)} />
                  </div>
                </>
              )}
            </SwipeDrawer>
          )}
        </Fragment>
      )}
    </PageFrame>
  );
  return (
    <MediaKeeper>
      <div className={mobile ? PHONE_SHELL : 'contents'}>{page}</div>
      {!noChannel && mine && leaving && (
        <ConfirmDialog
          id="room-leave-confirm"
          title={`leave ${words.title}?`}
          heroIcon={RiLogoutBoxRLine}
          heroDanger={lastMember}
          message={lastMember ? "you're the last one, so it's deleted." : room.public === false ? "it's private. rejoining needs its link." : 'you can rejoin later.'}
          no="keep"
          yes={lastMember ? 'leave and delete' : 'leave'}
          stayOpen
          busy={busy}
          error={leaveError}
          onYes={() => void leave()}
          onNo={() => {
            setLeaving(false);
            setLeaveError('');
          }}
        />
      )}
      <TextNotice id="group-action-error" text={actionError} key={ownError?.id} onClose={() => ownError && closeTold(ownError.id)} />
      {refused && <RefusalNotice key={refused.id} refusal={refused} />}
      {!noChannel && <GroupModHost server={server} />}
      {sharing && canShare && <GroupShareDialog server={server} room={room} onClose={() => setSharing(false)} />}
      {adding && (
        <ChannelDialog server={server} channels={room.channels ?? []} kind={adding} place={channelPlace} onClose={() => setAdding(null)} onUnsaved={tellUnsaved} />
      )}
      {editing && (
        <ChannelDialog
          server={server}
          channels={room.channels ?? []}
          editing={editing}
          place={channelPlace}
          onClose={() => setEditing(null)}
          onUnsaved={tellUnsaved}
        />
      )}
      {manageStays && (
        <ManageDialog
          server={server}
          channel={channel}
          room={room}
          me={me ?? null}
          onClose={() => setManaging(false)}
          onUnsaved={tellUnsaved}
          onDeleted={() => here.current && store.get(accountAtom) === account && navigate('/groups')}
        />
      )}
    </MediaKeeper>
  );
}

function ChannelList({
  server,
  channel,
  room,
  me,
  boxed,
  onAdd,
  onEdit,
  onError
}: {
  server: string;
  channel: string;
  room: GroupRoom;
  me: string | null;
  boxed: boolean;
  onAdd: () => void;
  onEdit: (channel: Channel) => void;
  onError: (error: string) => void;
}) {
  const channels = room.channels ?? [];
  const textChannels = channels.filter((item) => !isVoice(item));
  const voiceView = useVoiceView(room).view;
  const muted = room.muted ?? [];
  const canAdd = room.perms.channels && room.mine;
  const canMute = room.mine && me !== null;
  const full = textChannels.length >= CHANNEL_CAP;
  const row = boxed ? 'text-sm leading-7' : 'py-1';

  async function mute(item: string, on: boolean) {
    const same = sameAccount();
    onError('');
    try {
      await setChannelMuted(server, item, on);
    } catch (err) {
      if (same()) tellEnd(server, on ? 'muted' : 'unmuted', `#${item}`, err, onError);
    }
  }

  return (
    <nav aria-label="channels" className={cn(boxed && 'rounded-panel border border-primaryStroke bg-backgroundSecondary p-1 bubble:border-transparent')}>
      <h3 className={cn('text-xs font-semibold text-textTertiary', boxed ? 'flex h-6 items-center px-2' : 'sr-only')}>channels</h3>
      <ul id="group-channels" className={cn('flex flex-col', !boxed && 'gap-0.5')}>
        {textChannels.map((item) => {
          const here = item.name === channel && !voiceView;
          const isMuted = muted.includes(item.name);
          return (
            <li
              key={item.name}
              data-muted={isMuted || undefined}
              className={cn('group/channel flex items-center rounded-control', here ? 'bg-primaryStroke/40' : 'hover:bg-primaryStroke/20')}
            >
              {here ? (
                <span aria-current="page" className={cn('min-w-0 flex-1 truncate px-2 font-semibold max-md:py-2.5', row)}>
                  #{item.name}
                </span>
              ) : (
                <Link
                  id={`group-channel-${item.name}`}
                  to={item.home ? groupPath(server) : groupPath(server, item.name)}
                  className={cn('min-w-0 flex-1 truncate px-2 text-textSecondary group-hover/channel:text-textPrimary max-md:py-2.5', row)}
                >
                  #{item.name}
                </Link>
              )}
              <KeptMark roles={keptTo(room, item.name)} hidden={item.hidden} />
              <CooldownMark item={item} />
              {canEditChannel(item) && (
                <Tooltip content="edit">
                  <button
                    id={`channel-edit-${item.name}`}
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`edit #${item.name}`}
                    className={cn(ICON_BUTTON, 'text-textTertiary hover:text-textPrimary', BELL_HIDDEN, !canMute && 'mr-0.5')}
                    onClick={() => onEdit(item)}
                  >
                    <RiPencilLine aria-hidden size={16} />
                  </button>
                </Tooltip>
              )}
              {canMute && (
                <Tooltip content={isMuted ? 'unmute' : 'mute'}>
                  <button
                    id={`channel-mute-${item.name}`}
                    type="button"
                    aria-pressed={isMuted}
                    aria-label={isMuted ? `unmute #${item.name}` : `mute #${item.name}`}
                    className={cn(ICON_BUTTON, 'mr-0.5 text-textTertiary hover:text-textPrimary', !isMuted && BELL_HIDDEN)}
                    onClick={() => void mute(item.name, !isMuted)}
                  >
                    {isMuted ? <RiNotificationOffLine aria-hidden size={16} /> : <RiNotificationLine aria-hidden size={16} />}
                  </button>
                </Tooltip>
              )}
            </li>
          );
        })}
      </ul>
      {canAdd && (
        <TapReason id="group-channel-add-why" why={full ? TEXT_FULL : null}>
          <button
            id="group-channel-add"
            type="button"
            aria-haspopup={full ? undefined : 'dialog'}
            aria-disabled={full || undefined}
            aria-describedby={full ? 'group-channel-add-why' : undefined}
            onClick={() => {
              if (!full) onAdd();
            }}
            className={cn(
              'flex w-full items-center gap-1 rounded-control px-2 text-left text-textTertiary max-md:min-h-11',
              full ? 'cursor-not-allowed opacity-50' : 'hover:bg-primaryStroke/20 hover:text-textPrimary',
              boxed ? row : 'mt-0.5 py-1'
            )}
          >
            <RiAddLine aria-hidden size={14} />
            add channel
          </button>
        </TapReason>
      )}
    </nav>
  );
}

type Typing = { name: number; about: number };

const shownOf = (item?: Channel) => {
  const words = { name: item?.name ?? '', about: item?.about ?? '' };
  return { ...words, seen: { name: seenOf(item, 'name'), about: seenOf(item, 'about') }, seenIn: words, opened: words as Partial<typeof words> };
};

const withSeen = ({ seen, seenIn }: ReturnType<typeof shownOf>, from: ReturnType<typeof shownOf>, field: keyof Typing) => ({ seen: { ...seen, [field]: from.seen[field] }, seenIn: { ...seenIn, [field]: from.seenIn[field] } });

const withField = (now: ReturnType<typeof shownOf>, from: typeof now, field: keyof Typing) => ({ ...now, [field]: from[field], opened: { ...now.opened, [field]: from[field] }, ...withSeen(now, from, field) });

const fieldsNotSaved = (sent: string[], err: unknown): string[] => (leftUnwritten(err) ? (leftOf(err) ?? sent) : sent);

const partsNotSaved = (channel: string, title: string, err: unknown, sent: Sent): Unsaved =>
  (err instanceof Unknown ? [] : sent.left).map((field) => undone('saved', `${channel} ${field}`, err, undefined, { [channel]: title }, { ...sent, left: [field] })).reduce<Unsaved | null>(withMore, null) ??
  undone('saved', channel, err, undefined, { [channel]: title }, sent);

function ChannelDialog({
  server,
  channels,
  kind = 'text',
  editing,
  place,
  onClose,
  onUnsaved
}: {
  server: string;
  channels: Channel[];
  kind?: ChannelKind;
  editing?: Channel;
  place: RefObject<SheetPlace>;
  onClose: () => void;
  onUnsaved: (next: Unsaved) => void;
}) {
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);
  const [name, setName] = useState(editing?.name ?? '');
  const [about, setAbout] = useState(editing?.about ?? '');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const here = useWindowUp();
  const [base, setBase] = useState(() => shownOf(editing));
  const [refused, setRefused] = useState<{ typed: Typing; asked: number } | null>(null);
  const [typed, setTyped] = useState<Typing>({ name: 0, about: 0 });
  const [isTold, setTold] = useState(false);
  const [hasSentName, setSentName] = useState(false);
  const [hasSentAbout, setSentAbout] = useState(false);
  const inField = useRef<keyof Typing | null>(null);
  const [held, setHeld] = useState<Partial<Record<keyof Typing, string>> | null>(null);
  useLayoutEffect(() => {
    if (!held) return;
    const at = inField.current;
    const words = at ? held[at] : undefined;
    if (!at || words === undefined) setHeld(null);
    else if (Object.keys(held).length > 1) setHeld({ [at]: words });
  }, [held]);
  const clean = cleanName(name);
  const own = editing?.uid ? channels.find((item) => item.uid === editing.uid) : undefined;
  const fault = channelNameFault(clean, editing ? channels.filter((item) => item !== own && item.name !== base.name && item.name !== editing.name) : channels);
  const isNameBack = !hasSentName && clean === base.opened.name;
  const nameOwed = () => editing !== undefined && ((clean !== base.name && !isNameBack) || (typed.name > 0 && ((hasSentName && own !== undefined && own.name !== clean) || mayStillLand([server, editing.uid ?? base.name], 'name', clean))));
  const renamed = nameOwed();
  const isAboutSent = () => hasSentAbout || mayStillLand([server, editing?.uid ?? base.name], 'about', about.trim());
  const reworded = editing !== undefined && about.trim() !== base.about && (about.trim() !== base.opened.about || isAboutSent());
  const ok = clean !== '' && (!editing || renamed || reworded || isTold);
  const voice = editing ? isVoice(editing) : kind === 'voice';
  const id = editing ? 'channel-edit' : voice ? 'voice-make' : 'channel-make';
  const submitRef = useSaveShortcut({ dirty: renamed || reworded || isTold, busy: sending, enabled: editing !== undefined, press: false, save: saveEdit });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    focusOnOpen(dialog, `#${id}-name`);
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const close = () => dialogRef.current?.close();
  useSheetBack(close, true, false, place);

  const show = (field: keyof Typing, value: string) => (field === 'name' ? setName : setAbout)(value);
  const shownIn = (field: keyof Typing) => held?.[field] ?? { name, about }[field];
  const inBox = (field: keyof Typing) => ({
    value: shownIn(field),
    onFocus: () => {
      inField.current = field;
    },
    onBlur: (e: FocusEvent<HTMLInputElement>) => {
      if (document.activeElement === e.currentTarget) return;
      inField.current = null;
      if (held) setHeld(null);
    }
  });
  const type = (field: keyof Typing, value: string) => {
    if (held?.[field] !== undefined) setBase((now) => ({ ...now, opened: { ...now.opened, [field]: held[field] } }));
    if (held) setHeld(null);
    show(field, value);
    setTold(false);
    setTyped((now) => ({ ...now, [field]: now[field] + 1 }));
  };
  const settle = (fields: (keyof Typing)[], at: Typing) => setTyped((now) => fields.reduce((next, field) => (now[field] === at[field] ? { ...next, [field]: 0 } : next), now));

  if (refused && own && roomReads() > refused.asked) {
    const stored = shownOf(own);
    const fills = (['name', 'about'] as const).filter((field) => typed[field] === 0 || typed[field] === refused.typed[field]);
    settle(fills, typed);
    setBase(fills.reduce((next, field) => withField(next, stored, field), { ...stored, seen: base.seen, seenIn: base.seenIn, opened: base.opened }));
    for (const field of fills) show(field, stored[field]);
    if (held) setHeld(null);
    setRefused(null);
  } else if (own) {
    const stored = shownOf(own);
    const mine = { name: clean, about: about.trim() };
    const isPutBack = {
      name: typed.name > 0 && ((clean === base.name && !hasSentName) || (!renamed && isNameBack)),
      about: typed.about > 0 && !reworded && !isAboutSent()
    };
    const behind = (['name', 'about'] as const).filter((field) => (typed[field] === 0 || isPutBack[field]) && !(stored.seen[field]! < base.seen[field]!) && (base[field] !== stored[field] || base.seen[field] !== stored.seen[field] || (isPutBack[field] && mine[field] !== stored[field])));
    const same = (['name', 'about'] as const).filter((field) => typed[field] > 0 && stored[field] === base.seenIn[field] && stored.seen[field]! > (base.seen[field] ?? Infinity));
    if (behind.length + same.length > 0) setBase(same.reduce((next, field) => ({ ...next, ...withSeen(next, stored, field) }), behind.reduce((next, field) => withField(next, stored, field), base)));
    const over = (['name', 'about'] as const).filter((field) => typed[field] > 0 && !sending && !refused && ![base[field], stored[field]].includes(mine[field]) && (base[field] !== stored[field] || base.seen[field] !== stored.seen[field]) && !(stored.seen[field]! < base.seen[field]!));
    if (over.length > 0) setBase((now) => ({ ...over.reduce((next, field) => withField(next, stored, field), now), opened: now.opened }));
    const putBack = behind.filter((field) => isPutBack[field] && mine[field] !== stored[field]);
    for (const field of behind)
      if (base[field] !== stored[field] || putBack.includes(field)) {
        setHeld((now) => ({ ...now, [field]: shownIn(field) }));
        show(field, stored[field]);
      }
    if (putBack.length > 0) {
      settle(putBack, typed);
      if (refused) setRefused({ ...refused, typed: putBack.reduce((next, field) => ({ ...next, [field]: -1 }), refused.typed) });
    }
  }

  function showStored() {
    setRefused({ typed, asked: roomAsks() });
    void reloadRoom();
  }

  async function saveEdit(): Promise<boolean> {
    if (!editing || !ok || sending) return false;
    if (held) setHeld(null);
    if (fault) {
      setStatus(fault);
      return false;
    }
    if (editing.uid && !own) {
      setStatus('not saved: no such channel');
      return false;
    }
    const isRenamed = nameOwed();
    if (!isRenamed && !reworded) {
      if (isTold) close();
      if (isTold || !own || own.name === clean) return true;
      settle(['name'], typed);
      setRefused(null);
      setTold(true);
      setStatus(`channel name not saved: ${LEFT_WORDS}`);
      return false;
    }
    setSending(true);
    setStatus('');
    setRefused(null);
    if (isRenamed) setSentName(true);
    if (reworded) setSentAbout(true);
    const now = { uid: editing.uid, name: own?.name ?? base.name };
    const edit = { ...(isRenamed && { name: clean }), ...(reworded && { about: about.trim() }) };
    const hadWords = showsAny(server, now, edit);
    const called = followChannelName(server, now.name, now.uid);
    const same = sameAccount();
    const end = { saved: null as SavedChannel | null, errors: [] as unknown[] };
    const pressed = pressedNow(base.seen);
    const tries: Promise<unknown>[] = [];
    let isStored = () => {};
    const stored = new Promise<void>((done) => (isStored = done));
    const sent = inTurn(
      turnKey(server, `channel window ${crypto.randomUUID()}`),
      async (_, turn) => {
        if (!same()) return;
        turn.leaving?.cut();
        const sentAgain = new Promise<void>((done) => turn.cut.addEventListener('abort', () => done(), { once: true }));
        const ends = presses.editChannel(server, now, base, edit, turn, hadWords).then(
          (saved) => {
            end.saved ??= saved;
            isStored();
          },
          (err: unknown) => !turn.cut.aborted && end.errors.push(err)
        );
        tries.push(ends);
        await Promise.race([ends, sentAgain]);
        if (!end.saved && !turn.cut.aborted) await Promise.all(tries);
      },
      true,
      { pressed }
    );
    await Promise.race([sent, stored]);
    called.stop();
    const named = (err: unknown) => `${voice ? '' : '#'}${called.here() ?? nameBeside(err) ?? called.last()}`;
    const isOver = (field: keyof Typing) => end.saved !== null || end.errors.some(leftUnwritten) || (end.errors.every(refusedForSure) && !mayStillLand([server, editing.uid ?? base.name], field, ''));
    if (isRenamed && isOver('name')) setSentName(false);
    if (reworded && isOver('about')) setSentAbout(false);
    if (!end.saved && here.current && end.errors.some(leftUnwritten)) {
      setBase((now) => ({ ...now, opened: { ...now.opened, ...(isRenamed && { name: undefined }), ...(reworded && { about: undefined }) } }));
      showStored();
    }
    if (end.saved) {
      const saved = shownOf({ ...end.saved, name: clean, about: about.trim() });
      const fields = [...(isRenamed ? ['name' as const] : []), ...(reworded ? ['about' as const] : [])];
      setBase((now) => fields.reduce((next, field) => withField(next, saved, field), now));
      settle(fields, typed);
    } else
      for (const err of end.errors) {
        const title = named(err);
        const channel = here.current ? title : (now.uid ?? title);
        const told = err instanceof Unknown ? new Unknown(`save ${channel}`, new Error(err.why)) : err;
        if (here.current) setStatus(messageOf(told));
        else if (same() && !(err instanceof Overtaken)) onUnsaved(partsNotSaved(channel, title, told, { n: pressed.n, fields: Object.keys(edit), left: fieldsNotSaved(Object.keys(edit), err) }));
      }
    setSending(false);
    return end.saved !== null;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ok || sending) return;
    if (fault) {
      setStatus(fault);
      return;
    }
    if (editing) {
      if (await saveEdit()) close();
      return;
    }
    setSending(true);
    setStatus('');
    try {
      const made = await presses.createChannel(server, clean, kind, about.trim());
      if (!here.current) return;
      close();
      if (!isVoice(made)) navigate(groupPath(server, made.name));
    } catch (err) {
      if (here.current) setStatus(messageOf(err));
      else if (!(err instanceof Overtaken)) onUnsaved(undone('added', 'channel', err));
      setSending(false);
    }
  }

  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget;
  };
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) close();
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      id={id}
      data-sheet=""
      aria-labelledby={`${id}-title`}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        'm-auto w-[min(460px,calc(100vw-3rem))] md:rounded-panel border border-primaryStroke bg-backgroundSecondary px-6 py-4 text-base text-textPrimary backdrop:bg-black/60',
        SHEET_DIALOG
      )}
    >
      <SheetGrab onDismiss={close} />
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <div>
          <h2 id={`${id}-title`} className="break-words border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight">
            {editing ? `edit ${voice ? '' : '#'}${base.name}` : voice ? 'add a voice channel' : 'add a channel'}
          </h2>
        </div>
        <div className="flex flex-col gap-2">
          <PrefixField
            id={`${id}-name`}
            prefix="name"
            lead={voice ? <RiVolumeUpLine size={14} className="block" /> : '#'}
            {...inBox('name')}
            onChange={(e) =>
              type(
                'name',
                e.target.value
                  .toLowerCase()
                  .replace(/[^a-z0-9_-]/g, '')
                  .slice(0, 32)
              )
            }
            maxLength={32}
            placeholder="letters, digits, _ and -"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <PrefixField
            id={`${id}-about`}
            prefix="about"
            {...inBox('about')}
            onChange={(e) => type('about', e.target.value)}
            maxLength={ABOUT_CAP}
            placeholder="optional"
            autoComplete="off"
          />
        </div>
        <TextNotice id={`${id}-status`} text={status} onClose={() => setStatus('')} />
        <div className="flex items-center justify-end gap-3">
          <button type="button" className="text-sm text-textTertiary" onClick={close}>
            cancel
          </button>
          <Button
            ref={submitRef}
            id={`${id}-submit`}
            type="submit"
            variant="primary"
            className="relative px-4 py-2 before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']"
            disabled={!ok || sending}
          >
            {editing ? (sending ? 'saving…' : 'save') : sending ? 'adding…' : 'add'}
          </Button>
        </div>
      </form>
    </dialog>,
    document.body
  );
}

const PEEK_MS = 200;

function MemberPeek({ member, presence, column, children }: { member: GroupMember; presence: Presence; column: string; children: ReactNode }) {
  const peek = usePeek(PEEK_MS);
  const actions = useCardMod(member.name, peek.close);
  const heard = useHeardUid(member.name);
  return (
    <li
      data-member={member.name}
      data-owner={member.owner || undefined}
      data-presence={presence}
      className="flex"
      onPointerEnter={(e) => peek.show(e, e.currentTarget.closest(column))}
      onPointerLeave={(e) => peek.leave(e.currentTarget)}
      onFocus={(e) => peek.focus(e, e.currentTarget.closest(column))}
      onBlur={peek.blur}
      onKeyDown={peek.keyDown}
    >
      {children}
      {peek.at && (
        <PersonCard
          id={`roster-peek-${member.name}`}
          person={{ name: member.name, verified: true, avatar: member.avatar ?? null, presence }}
          at={peek.at}
          actions={actions}
          follow
          below={heard && <VoiceLevel id={`roster-peek-${member.name}-level`} name={member.name} uid={heard} pin={peek.hold.pin} />}
          hold={peek.hold}
        />
      )}
    </li>
  );
}

const Member = memo(function Member({ member, ownerRole, flat }: { member: GroupMember; ownerRole: string; flat: boolean }) {
  const presence = useAtomValue(presenceOfAtom(member.name));
  return (
    <MemberPeek member={member} presence={presence} column="#group-roster">
      <ProfileLink
        person={{ name: member.name, verified: true, avatar: member.avatar ?? null, has_page: member.has_page }}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-control border border-transparent outline-none hover:border-primaryStroke focus-visible:border-primaryBlue max-md:min-h-11',
          !flat && 'p-px'
        )}
      >
        <span className="relative flex shrink-0">
          <Face name={member.name} version={member.avatar ?? null} className={cn('shrink-0', flat ? 'h-8 w-8' : 'h-7 w-7 text-sm')} />
          <PresenceSquare status={presence} className="border-backgroundSecondary" />
          <span className="sr-only">{PRESENCE_WORD[presence]}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2">
            <span className="truncate text-sm font-semibold">{member.name}</span>
            {member.owner && <OwnerMark name={ownerRole} />}
            {timedOut(member) && (
              <Tooltip content={`timed out until ${untilWords(member.timeout ?? 0)}`}>
                <span role="img" aria-label={`timed out until ${untilWords(member.timeout ?? 0)}`} data-timed-out className="flex shrink-0 text-textTertiary">
                  <RiTimeLine aria-hidden size={14} />
                </span>
              </Tooltip>
            )}
          </span>
          {member.roles.length > 0 && (
            <span className="flex flex-wrap gap-x-2 text-xs">
              {member.roles.map((role) => (
                <span key={role.id} style={{ color: role.color }}>
                  {role.name}
                </span>
              ))}
            </span>
          )}
        </span>
      </ProfileLink>
    </MemberPeek>
  );
});

function rosterQuery(query: string): string {
  return query
    .split(/\s+/)
    .map((word) => word.replace(/^from:/i, ''))
    .filter((word) => word && !/^(has|before|after|channel|in):/i.test(word))
    .join(' ')
    .toLowerCase();
}

const ROSTER_SEARCH_MS = 250;

function useRosterSearch(server: string, q: string, box: RefObject<HTMLElement | null>) {
  const [found, setFound] = useState<{ q: string; hits: GroupMember[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const asked = useRef('');
  useEffect(() => {
    asked.current = q;
    if (!q) return;
    const timer = setTimeout(() => {
      api
        .groupMembersPage(server, { limit: pageFor(MEMBER_ROW_PX, box.current?.clientHeight), q })
        .then((page) => {
          if (asked.current === q) setFound({ q, hits: page.members, next: page.next });
        })
        .catch(() => undefined);
    }, ROSTER_SEARCH_MS);
    return () => clearTimeout(timer);
  }, [server, q, box]);
  const now = found && found.q === q ? found : null;
  const more = (height: number) => {
    if (!now?.next || busy) return;
    setBusy(true);
    setFailed(false);
    api
      .groupMembersPage(server, { limit: pageFor(MEMBER_ROW_PX, height), after: now.next, q })
      .then((page) => {
        if (asked.current !== q) return;
        const have = new Set(now.hits.map((m) => m.name));
        setFound({ q, hits: [...now.hits, ...page.members.filter((m) => !have.has(m.name))], next: page.next });
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return { hits: now?.hits ?? null, next: now?.next ?? null, busy, failed, more };
}

const ROSTER_FILL = 'max-h-none min-h-0 flex-1 lg:h-auto lg:min-h-0';

const samePresences = (a: ReadonlyMap<string, Presence>, b: ReadonlyMap<string, Presence>): boolean => {
  if (a.size !== b.size) return false;
  for (const [name, presence] of a) if (b.get(name) !== presence) return false;
  return true;
};

function useMemberPresences(members: GroupMember[]): ReadonlyMap<string, Presence> {
  const key = members.map((member) => member.name).join(',');
  const selector = useMemo(() => {
    const names = key ? key.split(',') : [];
    return (map: ReadonlyMap<string, Presence>) => {
      const sub = new Map<string, Presence>();
      for (const name of names) sub.set(name, map.get(name) ?? 'offline');
      return sub;
    };
  }, [key]);
  return useAtomValue(useMemo(() => selectAtom(presencesAtom, selector, samePresences), [selector]));
}

function Roster({ room, flat = false, fill = false, onSearch }: { room: GroupRoom; flat?: boolean; fill?: boolean; onSearch?: () => void }) {
  const members = room.roster ?? [];
  const presences = useMemberPresences(members);
  const input = useRef<HTMLInputElement | null>(null);
  const [membersOpen, setMembersOpen] = useAtom(roomMembersOpenAtom);
  const folded = !flat && !membersOpen;
  const hideRef = useRef<HTMLButtonElement | null>(null);
  const showRef = useRef<HTMLButtonElement | null>(null);
  const focusNext = useRef<RefObject<HTMLElement | null> | null>(null);
  useEffect(() => {
    focusNext.current?.current?.focus();
    focusNext.current = null;
  }, [membersOpen]);
  const setOpen = (open: boolean, focus: RefObject<HTMLElement | null>) => {
    focusNext.current = focus;
    setMembersOpen(open);
  };
  const ask = (query: string) => {
    void searchRoom(query);
    if (query.trim()) onSearch?.();
  };
  const search = useChatSearch(input, ask, {
    people: members.map((member) => ({ name: member.name, avatar: member.avatar ?? null })),
    channels: (room.channels ?? []).map((item) => item.name)
  });
  const q = rosterQuery(search.query);
  const listRef = useRef<HTMLUListElement | null>(null);
  const more = useAtomValue(rosterMoreAtom);
  const partial = !!room.roster_next;
  const found = useRosterSearch(room.name, partial ? q : '', listRef);
  const matched = q ? members.filter((member) => member.name.toLowerCase().includes(q) || member.roles.some((role) => role.name.toLowerCase().includes(q))) : members;
  const shown = found.hits ?? matched;
  const pending = partial && !!q && found.hits === null;
  const moreRow = q
    ? found.next && <MoreRow id="group-members-more" root={flat ? undefined : listRef} at={found.next} busy={found.busy} failed={found.failed} onMore={found.more} />
    : room.roster_next && (
        <MoreRow
          id="group-members-more"
          root={flat ? undefined : listRef}
          at={room.roster_next}
          busy={more === 'busy'}
          failed={more === 'failed'}
          onMore={(height) => void loadMoreMembers(height)}
        />
      );
  const row = (member: GroupMember) => <Member key={member.name} member={member} ownerRole={ownerRoleOf(room)} flat={flat} />;
  const isAway = (member: GroupMember) => (presences.get(member.name) ?? 'offline') === 'offline';
  const here = shown.filter((member) => !isAway(member));
  const away = shown.filter(isAway);
  const heading = (
    <h3 className={cn('flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-textTertiary', flat && 'sr-only')}>
      members <span className="font-normal">{room.members}</span>
    </h3>
  );

  return (
    <>
      <aside
        id="group-roster"
        aria-label="members"
        className={cn(
          'flex flex-col rounded-panel border border-primaryStroke bg-backgroundSecondary text-sm bubble:border-transparent',
          flat ? 'mx-3 gap-2 px-3 py-2.5' : cn('gap-2 p-2', ROSTER_HEIGHT, STACKED_SNAP, fill && ROSTER_FILL),
          folded && 'lg:hidden'
        )}
      >
        {flat ? (
          <>
            <RoomSearch search={search} input={input} />
            {heading}
          </>
        ) : (
          <>
            <div className="flex shrink-0 gap-1">
              <RoomSearch search={search} input={input} className="min-w-0 flex-1" />
              <Tooltip content="hide members">
                <button
                  ref={hideRef}
                  id="group-members-hide"
                  type="button"
                  aria-label="hide members"
                  aria-expanded
                  aria-controls="group-roster"
                  onClick={() => setOpen(false, showRef)}
                  className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-background text-textSecondary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none lg:flex"
                >
                  <RiArrowRightSLine aria-hidden size={16} />
                </button>
              </Tooltip>
            </div>
            <div className="flex h-6 shrink-0 items-center pl-0.5">{heading}</div>
          </>
        )}
        {!room.roster && (
          <p id="group-members-private" className="text-textTertiary">
            this group is private: who is in it is for its members.
          </p>
        )}
        {q && !pending && shown.length === 0 && (
          <p id="group-members-nobody" className="text-textTertiary">
            nobody by that name.
          </p>
        )}
        {flat ? (
          <>
            <ul id="group-members" className="flex flex-col gap-1 pb-1">
              {here.map(row)}
            </ul>
            {away.length > 0 && (
              <>
                <h4 className="flex items-center gap-1 border-t border-primaryStroke pt-3 bubble:border-transparent text-xs font-semibold text-textTertiary">
                  offline <span className="font-normal">{away.length}</span>
                </h4>
                <ul id="group-members-offline" className="flex flex-col gap-1 pb-1">
                  {away.map(row)}
                </ul>
              </>
            )}
            {moreRow && <ul className="flex flex-col">{moreRow}</ul>}
          </>
        ) : (
          <ul
            ref={listRef}
            id="group-members"
            className="flex min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {shown.map(row)}
            {moreRow}
          </ul>
        )}
      </aside>
      {folded && <MembersStrip room={room} showRef={showRef} onShow={() => setOpen(true, hideRef)} fill={fill} />}
    </>
  );
}

function MembersStrip({ room, showRef, onShow, fill = false }: { room: GroupRoom; showRef: RefObject<HTMLButtonElement | null>; onShow: () => void; fill?: boolean }) {
  const members = room.roster ?? [];
  const presences = useMemberPresences(members);
  const more = useAtomValue(rosterMoreAtom);
  const listRef = useRef<HTMLUListElement | null>(null);
  return (
    <aside
      id="group-members-strip"
      aria-label="members"
      className={cn(
        'hidden w-14 flex-col rounded-panel border border-primaryStroke bg-backgroundSecondary bubble:border-transparent lg:flex',
        ROSTER_HEIGHT,
        fill && ROSTER_FILL
      )}
    >
      <div className="flex shrink-0 justify-center pt-1.5">
        <Tooltip content="show members" at="left">
          <button
            ref={showRef}
            id="group-members-show"
            type="button"
            aria-label="show members"
            aria-expanded={false}
            aria-controls="group-roster"
            onClick={onShow}
            className="flex h-[calc(2rem+2px)] w-[calc(2rem+2px)] items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
          >
            <RiArrowLeftSLine aria-hidden size={16} />
          </button>
        </Tooltip>
      </div>
      <Tooltip content={`${room.members} ${room.members === 1 ? 'member' : 'members'}`} at="left">
        <p className="my-1 inline-flex h-4 shrink-0 items-center justify-center gap-1 text-xs font-semibold tabular-nums text-textTertiary">
          <RiGroupLine aria-hidden size={14} />
          {compactCount(room.members)}
          <span className="sr-only">&nbsp;{room.members === 1 ? 'member' : 'members'}</span>
        </p>
      </Tooltip>
      <ul
        ref={listRef}
        className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto overscroll-contain px-2.5 pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {members.map((member) => {
          const presence = presences.get(member.name) ?? 'offline';
          return (
            <MemberPeek key={member.name} member={member} presence={presence} column="#group-members-strip">
              <ProfileLink
                person={{ name: member.name, verified: true, avatar: member.avatar ?? null, has_page: member.has_page }}
                label={`${member.name} · ${PRESENCE_WORD[presence]}`}
                className="flex rounded-control border border-transparent outline-none hover:border-primaryStroke focus-visible:border-primaryBlue"
              >
                <RailFace name={member.name} avatar={member.avatar ?? null} presence={presence} quiet />
              </ProfileLink>
            </MemberPeek>
          );
        })}
        {room.roster_next && (
          <MoreRow root={listRef} at={room.roster_next} busy={more === 'busy'} failed={more === 'failed'} onMore={(height) => void loadMoreMembers(height)} compact />
        )}
      </ul>
    </aside>
  );
}

const MANAGE_TABS: {
  id: ManageTab;
  label: string;
  group: string;
  icon: RemixiconComponentType;
  shown: (room: GroupRoom) => boolean;
}[] = [
  {
    id: 'about',
    label: 'about',
    group: 'group',
    icon: RiInformationLine,
    shown: (room) => room.perms.appearance
  },
  {
    id: 'channels',
    label: 'channels',
    group: 'group',
    icon: RiHashtag,
    shown: managesChannels
  },
  {
    id: 'roles',
    label: 'roles',
    group: 'group',
    icon: RiShieldStarLine,
    shown: (room) => room.perms.roles
  },
  {
    id: 'emotes',
    label: 'emotes',
    group: 'group',
    icon: RiEmotionLine,
    shown: (room) => room.perms.emotes === true
  },
  {
    id: 'members',
    label: 'members',
    group: 'group',
    icon: RiGroupLine,
    shown: (room) => manages(room)
  },
  {
    id: 'requests',
    label: 'requests',
    group: 'group',
    icon: RiUserAddLine,
    shown: (room) => (room.shield ? room.shield.keeper : room.perms.ban && !asksWithBans(room))
  },
  {
    id: 'invites',
    label: 'invites',
    group: 'group',
    icon: RiLinksLine,
    shown: (room) => !!room.shield?.keeper
  },
  {
    id: 'timeouts',
    label: 'timeouts',
    group: 'mod',
    icon: RiTimerLine,
    shown: (room) => room.perms.kick
  },
  {
    id: 'bans',
    label: 'bans',
    group: 'mod',
    icon: RiForbidLine,
    shown: (room) => room.perms.ban
  },
  {
    id: 'automod',
    label: 'filter',
    group: 'mod',
    icon: RiRobot2Line,
    shown: (room) => room.perms.kick || room.perms.ban
  }
];

const PHONE_FIRST: ReadonlySet<ManageTab> = new Set(['about', 'channels', 'roles', 'emotes']);

const RAIL_GROUP = 'px-3 pb-1 pt-4 text-xs font-semibold text-textTertiary first:pt-0';

const RAIL_ROW = 'w-[min(calc(13rem-1px),calc(100%+0.5rem))]';

const RAIL_TAB = cn(
  'flex shrink-0 items-center gap-2.5 whitespace-nowrap px-3 py-2 text-left font-semibold leading-tight transition-colors duration-150',
  'w-full border-l-2 bubble:rounded-control bubble:border-transparent',
  'focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue'
);

const RAIL_TAB_ON = 'border-primaryBlue bg-backgroundTertiary text-textPrimary';

const RAIL_TAB_OFF = 'border-transparent text-textSecondary hover:bg-backgroundTertiary/60 hover:text-textPrimary';

const RAIL_STEP: Record<string, number | undefined> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1
};

const loadManageBody = () => import('@/app/explore/ManageSections');

const ManageBody = lazyPart(() => loadManageBody().then((m) => ({ default: m.ManageBody })));

function ManageBodySkeleton() {
  return (
    <Skeleton id="group-manage-loading" className="flex flex-col gap-6">
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex flex-col gap-2">
          <Bone className="h-3 w-24" />
          <Bone className="h-10 w-full" />
        </div>
      ))}
    </Skeleton>
  );
}

const channelTitles = (room: GroupRoom | null | undefined): Titles => Object.fromEntries((room?.channels ?? []).flatMap((item) => (item.uid ? [[item.uid, channelTitle(item.name, item)]] : [])));

function useNamesUp(drawn: Unsaved | null, id: number | undefined, titles: Titles): Titles {
  const [up, setUp] = useState({ id, names: NO_NAMES });
  const names = namesUp(up.id === id ? up.names : NO_NAMES, drawn, titles);
  if (names !== up.names || id !== up.id) setUp({ id, names });
  return names;
}

function wordsOf(told: Unsaved | null, alone: boolean): { text: string; what?: string } {
  if (told === null) return { text: '' };
  const unsaved = inPartOrder(told);
  if (unsaved.named) return refusalWords(unsaved, false);
  if (alone && unsaved.alone && unsaved.whys.length > 0) return { text: unsaved.whys.join(', ') };
  return partsTold(unsaved) ?? { text: unsavedText(unsaved), what: namesOf(unsaved.whats) };
}

function saidOf(one: PressError | Unsaved, alone = false): { key: string; text: string } {
  if ('why' in one) return { key: one.mayLand ? `delete ${one.channel}` : `error ${one.channel ?? one.press ?? ''}`, text: one.why };
  const { text, what } = wordsOf(one, alone);
  return { key: `part ${keysOf(one).join(' ')}`, text: what ? `${what} ${text}` : text };
}

const isOfRole = (error: PressError | null, part: Unsaved | undefined): boolean => error?.about?.role !== undefined && error.about.member === undefined && part?.role === error.about.role;

const drawn = (said: readonly { key: string; text: string; parts: string; isRead?: boolean }[]) =>
  said.flatMap(({ key, text, parts, isRead }) => [...(parts ? [<span key={`before ${key}`}>{parts}</span>] : []), <span key={key} aria-live={isRead ? 'off' : undefined}>{text}</span>]);

const FORM_LINE = 'flow-root text-sm text-decrease before:invisible before:float-left before:-mr-[100%] before:w-full before:content-[attr(data-room)]';

interface Look extends Walk {
  is: 'owed' | 'out' | 'missed';
  news: ModNews;
}

const lookOwed = (news: ModNews): Look => ({ is: 'owed', at: null, news });

function buttonGone(room: GroupRoom, { power, inRow, role, member, unlisted }: About): boolean {
  if (power === undefined) return false;
  const perms = room.roles.find(({ id }) => id === role)?.perms;
  const name = (member ?? unlisted)?.name;
  return !room.perms[power] || (perms !== undefined && !reaches(room, perms)) || (inRow === true && name !== undefined && isAbove(room, name));
}

const asksBans = ({ isBan, unban }: About): boolean => isBan === true || unban !== undefined;

const powerToLook = ({ unlisted }: About): Power => (unlisted?.until === undefined ? 'ban' : 'kick');

function ManageDialog({
  server,
  channel,
  room,
  me,
  onClose,
  onUnsaved,
  onDeleted
}: {
  server: string;
  channel: string;
  room: GroupRoom;
  me: string | null;
  onClose: () => void;
  onUnsaved: (unsaved: Unsaved) => void;
  onDeleted: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);
  const here = useWindowUp();
  const [told, setTold] = useState(NOTHING_TOLD);
  const [clock, setClock] = useState(Date.now);
  const revoked = useAtomValue(revokedInvitesAtom);
  const memberNews = useAtomValue(memberNewsAtom);
  const modNews = useAtomValue(modNewsAtom);
  const inDoubt = useAtomValue(roomInDoubtAtom);
  const [lookedUp, setLookedUp] = useState<ReadonlySet<About | Unlisted>>(new Set());
  const isLookedUp = (about: About) => lookedUp.has(about.unlisted ?? about);
  const linkReturns = useAtomValue(linkReturnsAtom);
  const missedReads = useAtomValue(missedReadsAtom);
  const lookedAt = useRef(linkReturns);
  const readsSeen = useRef(new WeakMap<Unlisted, number>());
  const returnsSeen = useRef(new WeakMap<Unlisted, number>());
  const looks = useRef(new Map<About, Look>());
  const [lookTurn, setLookTurn] = useState(0);
  const lookedTurn = useRef(0);
  const [lookAgain] = useState(() =>
    askAgain(
      () => setLookTurn((n) => n + 1),
      () => true
    )
  );
  const line = useRef<HTMLParagraphElement | null>(null);
  const formLine = useRef<HTMLParagraphElement | null>(null);
  const form = useRef<OpenForm | null>(null);
  const pressCount = useRef(0);
  const [openForm, setOpenForm] = useState<OpenForm | null>(null);
  const [picked, setPicked] = useState<ManageTab | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [roleHead, setRoleHead] = useState<HTMLDivElement | null>(null);
  const words = groupWords(room);
  const tabs = MANAGE_TABS.filter((item) => item.shown(room));
  const tab = openTab(picked, tabs);
  const phone = useIsMobile();
  const [place, setPlace] = useState<'list' | 'tab' | 'direct'>(phone ? 'list' : 'direct');
  if (!phone && place !== 'direct') setPlace('direct');
  const listed = phone && place === 'list' && tab !== null;
  const withBans = asksWithBans(room);
  const asksTab = withBans ? 'bans' : 'requests';
  const answers = tabs.some((item) => item.id === asksTab);
  const asks = useJoinAsks(server, !answers ? null : room.shield ? 'all' : 'banned', !listed && tab === asksTab, withBans);
  const left = withoutGone(told, (channel) => !room.channels || room.channels.some((item) => (item.uid ?? channelTitle(item.name, item)) === channel), (about) => {
    const { role, member, invite, ask, unban, mark, isBan, unlisted, news } = about;
    return (role !== undefined && !room.roles.some(({ id }) => id === role)) ||    (member !== undefined && memberGone(room, member, memberNews) && (!isBan || (room.perms.ban && (wasBanned(member.name, memberNews) || (news !== undefined && isBannedAnew(news, modNews, member.name)))) || isLookedUp(about))) ||
    (unban !== undefined && (isUnbanned(room, unban, memberNews) || isLookedUp(about))) ||
    (member !== undefined && mark !== undefined && markGone(room, member.name, mark, memberNews, clock)) || (invite !== undefined && (revoked.has(invite.code) || (invite.expires_at ?? Infinity) <= clock)) ||
    buttonGone(room, about) || (unlisted !== undefined && (timeoutEnd(unlisted, modNews) <= clock || (room.perms.ban && wasBannedSince(unlisted, modNews)) || isLookedUp(about))) ||
    (ask !== undefined && asks.list?.some(({ name }) => name === ask) === false);
  });
  if (left !== told) setTold(left);
  const wasListed = useRef(listed);
  const phoneTabs = useMemo(
    () => MANAGE_TABS.filter((item) => item.shown(room)).map((item) => ({ ...item, group: PHONE_FIRST.has(item.id) ? 'group' : 'people' })),
    [room]
  );
  const danger = room.owner ? { id: 'room-delete-ask', label: 'delete group', onClick: () => setDeleting(true) } : undefined;
  const shownTab = useRef(tab);
  useLayoutEffect(() => {
    shownTab.current = tab;
  }, [tab]);
  const [errorTab, setErrorTab] = useState(tab);
  if (errorTab !== tab) {
    setErrorTab(tab);
    setTold(leftPart);
  }

  useEffect(() => {
    const owed = looks.current;
    const abouts = aboutsTold(told);
    for (const [about, look] of owed) {
      const isHers = room.perms[powerToLook(about)];
      if (!abouts.includes(about)) owed.delete(about);
      else if (look.is !== 'owed' && about.unban !== undefined && isHers && isBannedAnew(look.news, modNews, about.unban)) owed.set(about, lookOwed(modNews));
      else if (look.is === 'missed' && lookedTurn.current !== lookTurn) {
        if (isHers) owed.set(about, { ...look, is: 'owed' });
        else owed.delete(about);
      }
    }
    if (lookedAt.current !== linkReturns) abouts.filter(asksBans).forEach((about) => owed.set(about, lookOwed(modNews)));
    for (const about of abouts) {
      const { unlisted } = about;
      if (!unlisted || (readsSeen.current.get(unlisted) ?? unlisted.reads) === missedReads) continue;
      readsSeen.current.set(unlisted, missedReads);
      if (!asksBans(about) && returnsSeen.current.get(unlisted) !== linkReturns) owed.set(about, lookOwed(modNews));
    }
    lookedAt.current = linkReturns;
    lookedTurn.current = lookTurn;
    if (owed.size === 0) lookAgain.stop();
    if (inDoubt) return;
    for (const [about, { is, at }] of owed) {
      const { member, unban, unlisted } = about;
      const name = unban ?? (member && memberGone(room, member, memberNews) ? member.name : unlisted?.name);
      if (is !== 'owed' || name === undefined) continue;
      const look: Look = { is: 'out', at, news: modNews };
      owed.set(about, look);
      if (unlisted) returnsSeen.current.set(unlisted, linkReturns);
      const power = powerToLook(about);
      const isHers = () => store.get(roomAtom)?.perms[power] === true;
      const goesOn = () => owed.get(about) === look && isHers();
      const startsAgain = () => goesOn() && unban !== undefined && isBannedAnew(look.news, store.get(modNewsAtom), unban);
      const ends = () => {
        if (owed.get(about) === look) owed.delete(about);
        if (owed.size === 0) lookAgain.stop();
      };
      const again = (err: unknown) => {
        if (startsAgain()) return;
        if (goesOn() && lookAgain.missed(err)) owed.set(about, { ...look, is: 'missed' });
        else ends();
      };
      const settles = (over: boolean) => {
        if (over) setLookedUp((now) => new Set(now).add(unlisted ?? about));
        else if (about.isBan) setTold((now) => withNotBanned(now, about));
      };
      if (power === 'kick')
        lookAtTimeout(server, name, look, goesOn).then((seen) => {
          if (seen === 'not known') return again(null);
          if (goesOn()) store.set(modNewsAtom, withTimeoutSeen(look.news, store.get(modNewsAtom), name, seen === 'none' ? null : seen.until));
          ends();
        }, again);
      else
        lookAtBan(server, name, look, goesOn).then((seen) => {
          if (startsAgain()) return;
          if (seen === 'not known') return again(null);
          if (goesOn()) settles(unban !== undefined ? seen === 'none' : seen !== 'none' || unlisted === undefined);
          ends();
        }, again);
    }
  }, [inDoubt, linkReturns, missedReads, lookTurn, lookAgain, told, room, memberNews, modNews, server]);

  useEffect(() => {
    const owed = looks.current;
    return () => {
      owed.clear();
      lookAgain.stop();
    };
  }, [lookAgain]);

  const ends = Math.min(nextEnd(room, clock), ...aboutsTold(told).map(({ invite, unlisted }) => invite?.expires_at ?? (unlisted ? timeoutEnd(unlisted, modNews) : Infinity)));
  useEffect(() => {
    if (ends === Infinity) return;
    const over = setTimeout(() => setClock(Date.now()), Math.min(Math.max(ends - Date.now(), 0), LONGEST_WAIT_MS));
    return () => clearTimeout(over);
  }, [ends, clock]);

  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('#group-manage-title')?.focus();
    return () => {
      if (!dialog.open) return;
      dialog.close();
      onCloseRef.current();
    };
  }, []);

  useLayoutEffect(() => {
    if (wasListed.current === listed) return;
    wasListed.current = listed;
    dialogRef.current?.querySelector<HTMLElement>(listed ? `#manage-tab-${tab}` : '#group-manage-title')?.focus({ preventScroll: true });
  }, [listed, tab]);

  const close = () => dialogRef.current?.close();
  const openList = () => setPlace('list');
  useSheetBack(close);
  useSheetBack(openList, place === 'tab');

  const tell: Tell = (next) => {
    if (next === null) {
      const open = form.current;
      return setTold((now) => hushed(now, open));
    }
    const open = form.current;
    const sights = { line: lineInSight(line.current), form: lineInSight(formLine.current, line.current?.parentElement) };
    if (next.over) return setTold((now) => (next.whats.length === 0 ? pressedOver(now, next, open, sights) : withoutUnsaved(now, next, phone)));
    if (next.inSettings && !here.current) return;
    if (!here.current || next.page) return onUnsaved(namedByChannel(next));
    const alone = next.alone && shownTab.current === tab;
    setTold((now) => withUnsaved(now, { ...next, alone }, open, sights));
  };
  const heardOf = (kind: keyof Refusal) => () => setTold((now) => (now.up && now.up !== told.up ? now : noticeClosed(now, kind, phone)));
  const goneOf = (kind: keyof Refusal) => () => {
    const heldBack = window.matchMedia(MOBILE_QUERY).matches && store.get(frontAtom) !== null;
    if (!heldBack) heardOf(kind)();
  };

  const stillTold = withoutLanded(told, phone);
  if (stillTold !== told) setTold(stillTold);
  const titles = channelTitles(room);
  const waits = useAtomValue(frontAtom) !== null && phone;
  const titled = withTitles(told, titles);
  const withUp = waits ? titled : withNoticeUp(titled, phone);
  if (withUp !== told) setTold(withUp);
  const notice: ReturnType<typeof noticeOf> = waits ? NOTHING_TOLD.line : noticeOf(withUp, phone);
  const named = toldNow(told, titles);
  const shown = inPlace(named, openForm);
  const units = lineUnits(shown);
  const isAlone = units.length === 1 && units[0]?.error === null && units[0].parts.length === 1;
  const lineSaid = units.flatMap(({ error, parts }, unit) =>
    [...(error ? [{ ...saidOf(units.length > 1 || parts.length > 0 || error.about?.ask !== undefined ? byPart(error) : error.channel !== openForm?.key ? byChannel(error) : error), isRead: isReadError(shown, error) }] : []), ...parts.map((part) => saidOf(part, isAlone))].map((said, i) => ({ ...said, parts: i === 0 ? (unit > 0 ? '; ' : '') : i === 1 && (error?.channel !== undefined || isOfRole(error, parts[0])) ? ', ' : '; ' }))
  );
  const formSaid = [shown.errorInForm?.error, shown.form?.unsaved].flatMap((one) => (one ? [saidOf(one, true)] : [])).map((said, i) => ({ ...said, parts: i > 0 ? ', ' : '' }));
  const hasFormText = formSaid.length > 0;
  const isInFormAlone = hasFormText && lineSaid.length === 0;
  const keepForm = useCallback((next: OpenForm | null) => {
    const was = form.current;
    form.current = next;
    setOpenForm(next);
    setTold((now) => withFormChanged(now, was, next));
  }, []);
  const lineIn = (longest: string) => (
    <p ref={formLine} id={isInFormAlone ? 'group-manage-error' : hasFormText ? 'group-manage-form-error' : undefined} aria-live={(shown.form ?? shown.errorInForm)?.quiet ? 'off' : 'polite'} data-room={longest} className={FORM_LINE}>
      {drawn(formSaid)}
    </p>
  );
  const unsavedUp = notice.error ? null : openFirst(notice.unsaved, told.toldOver ?? null);
  const names = useNamesUp(unsavedUp, told.turn, titles);
  const noticeUp = phone && (notice.error ?? notice.unsaved) !== null;
  useLayoutEffect(() => {
    store.set(settingsNoticeAtom, noticeUp);
    return () => store.set(settingsNoticeAtom, false);
  }, [noticeUp]);
  const inNotice = wordsOf(unsavedUp && withNames(unsavedUp, names), false);
  const noticeId = phone ? 'group-manage-error' : 'group-manage-notice';

  const run: Run = async (work, doing = 'saved', what, afterClose, { press = `${doing} ${what ?? ''}`, thing = what, named = `${thing} not ${doing}`, asks, isTried, returns = store.get(linkReturnsAtom), about } = {}) => {
    const same = sameAccount();
    const tried = isTried ? asks?.replaceAll(': ', ':\u00a0') : undefined;
    const pressed = (pressCount.current += 1);
    const [own = press] = Object.keys(afterClose?.(new Error()).of ?? {});
    const member = room.roster?.find(({ name }) => name === about?.member);
    const hadMark = member !== undefined && about?.mark !== undefined && !markGone(room, member.name, about.mark, memberNews, clock);
    const wasUnbanned = about?.unban !== undefined && isUnbanned(room, about.unban, memberNews);
    const aboutOf = ({ until, ...pressedOnIt }: NonNullable<typeof about>, err: unknown): About => {
      const isRefused = surelyNotDone(err);
      const isUnlisted = member === undefined && pressedOnIt.member !== undefined && (pressedOnIt.isBan || until !== undefined);
      return {
        ...pressedOnIt,
        member,
        ...(!hadMark && { mark: undefined }),
        ...(!isRefused && { power: undefined }),
        ...(wasUnbanned && { unban: undefined }),
        ...(phone && askIsGone(err) && { ask: undefined }),
        ...(pressedOnIt.isBan && { isBan: !isRefused, news: modNews }),
        ...(isUnlisted && { unlisted: { name: pressedOnIt.member!, until, news: modNews, reads: missedReads } })
      };
    };
    if (!work) return setTold((now) => withoutPress(now, own));
    setTold((now) => pressedBeside(now, form.current, own));
    try {
      await work();
    } catch (err) {
      if (!same() || err instanceof Overtaken) return;
      const said = err instanceof Unknown ? (asks ?? err.tries) : isTried && asks ? asks : named;
      if (here.current) {
        const [[channel, title] = []] = Object.entries(afterClose?.(err).of ?? {});
        const error = { what: err instanceof Unknown ? null : (tried ?? `not ${doing}`), why: messageOf(err), press: own, reason: whyAlone(err), ...(about && { about: aboutOf(about, err) }), ...(!channel && { named: said }), ...(channel && { channel, title, mayLand: !surelyNotDone(err), pressed }) };
        const open = form.current;
        if (error.about && asksBans(error.about) && returns !== store.get(linkReturnsAtom)) looks.current.set(error.about, lookOwed(modNews));
        if (about?.invite || about?.until !== undefined) setClock(Date.now());
        const isOfForm = open !== null && open.key === channel;
        const inSight = isOfForm ? lineInSight(formLine.current, line.current?.parentElement) : lineInSight(line.current);
        setTold((now) => (isOfForm ? withErrorInForm(now, error, open, inSight) : withError(now, error, open, inSight)));
      } else onUnsaved(afterClose ? afterClose(err) : saidAs(undone(doing, what, tried && !(err instanceof Unknown) ? new Unknown(tried, err) : err), said, whyAlone(err)));
    }
  };

  function pick(next: ManageTab) {
    setPicked(next);
    setTold((now) => (next === tab ? pressedBeside(now, form.current) : leftPart(now)));
    if (place === 'list') setPlace('tab');
  }

  function rove(e: KeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const i = buttons.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    const step = RAIL_STEP[e.key];
    const next = step !== undefined ? (i + step + buttons.length) % buttons.length : e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : -1;
    const target = tabs[next];
    const button = buttons[next];
    if (next < 0 || !target || !button) return;
    e.preventDefault();
    pick(target.id);
    button.focus();
  }

  return (
    <dialog
      ref={dialogRef}
      id="group-manage"
      aria-labelledby="group-manage-title"
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close();
      }}
      onClose={(event) => {
        if (event.target !== event.currentTarget) return;
        for (const late of lateParts(named)) onUnsaved(late);
        onClose();
      }}
      className={cn(
        'm-auto h-[min(680px,calc(100dvh-3rem))] w-[min(880px,calc(100vw-3rem))] overflow-hidden md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-0 text-base text-textPrimary',
        'flex-col open:flex md:flex-row backdrop:bg-black/60',
        PAGE_DIALOG
      )}
    >
      {phone && (
        <PhoneHead
          id="group-manage"
          mark={<RiTeamLine aria-hidden size={20} />}
          title={words.title}
          tag={words.tag ? `#${words.tag}` : undefined}
          open={listed ? null : (tabs.find((item) => item.id === tab)?.label ?? null)}
          onBack={openList}
          onClose={close}
        />
      )}
      <div className="flex min-h-0 min-w-0 flex-1 md:contents">
        {!phone ? (
          <div className="flex w-52 shrink-0 flex-col border-r border-primaryStroke bg-background bubble:m-2 bubble:mr-0 bubble:rounded-panel bubble:border-transparent">
            <div className="flex items-center gap-3 border-b border-primaryStroke px-3 py-3 bubble:border-transparent">
              <GroupMark name={server} color={room.color || '#5865f2'} icon={room.icon} className="h-9 w-9 rounded-control text-base" />
              <span className="min-w-0">
                <span className="block truncate font-semibold leading-tight">{words.title}</span>
                <span className="block text-xs text-textTertiary">{words.tag ? `#${words.tag}` : 'manage'}</span>
              </span>
            </div>
            <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
              <div id="manage-tabs" role="tablist" aria-orientation="vertical" aria-label="sections" onKeyDown={rove} className={cn(RAIL_ROW, 'flex flex-col p-2')}>
                {tabs.map((item, i) => {
                  const on = item.id === tab;
                  const before = tabs[i - 1];
                  const newGroup = before === undefined || before.group !== item.group;
                  const Icon = item.icon;
                  return (
                    <Fragment key={item.id}>
                      {newGroup && (
                        <span aria-hidden className={RAIL_GROUP}>
                          {item.group}
                        </span>
                      )}
                      <button
                        id={`manage-tab-${item.id}`}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        aria-controls={on ? `manage-panel-${item.id}` : undefined}
                        tabIndex={on ? 0 : -1}
                        onClick={() => pick(item.id)}
                        className={cn(RAIL_TAB, on ? RAIL_TAB_ON : RAIL_TAB_OFF)}
                      >
                        <Icon aria-hidden size={18} />
                        {item.label}
                      </button>
                    </Fragment>
                  );
                })}
              </div>
              {danger && (
                <div className={cn(RAIL_ROW, 'mt-auto flex shrink-0 items-center border-t border-primaryStroke p-2 bubble:border-transparent')}>
                  <button id={danger.id} type="button" onClick={danger.onClick} className={cn(RAIL_TAB, 'border-transparent text-decrease hover:bg-decrease/10')}>
                    <RiDeleteBinLine aria-hidden size={18} />
                    {danger.label}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : listed || tab === null ? null : (
          <PhoneRail id="manage-tabs" prefix="manage-tab-" panel="manage-panel-" tabs={phoneTabs} tab={tab} danger={danger} onPick={pick} />
        )}
        {listed ? (
          <PhoneTabList prefix="manage-tab-" tabs={phoneTabs} danger={danger} onPick={pick} />
        ) : (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {!phone && (
              <button
                id="group-manage-close"
                type="button"
                aria-label="close"
                aria-keyshortcuts="Escape"
                onClick={close}
                className="absolute right-4 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors duration-150 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue"
              >
                <RiCloseLine aria-hidden size={20} />
              </button>
            )}
            <div
              key={tab ?? 'none'}
              id={tab ? `manage-panel-${tab}` : undefined}
              role={tab ? 'tabpanel' : undefined}
              aria-labelledby={tab ? `manage-tab-${tab}` : undefined}
              data-bar-in-padding={phone ? undefined : ''}
              className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', phone ? PHONE_PANE : 'px-8 py-5 [scrollbar-gutter:stable]', tab === 'requests' && 'flex flex-col')}
            >
              {!phone && <span aria-hidden data-kept-bar />}
              <div ref={setRoleHead} className="max-md:[&:not(:empty)]:pb-4" />
              {!phone && (
                <>
                  <h2
                    id="group-manage-title"
                    tabIndex={-1}
                    className="min-w-0 border-l-4 border-primaryBlue pl-3 pr-12 text-xl font-semibold leading-tight outline-none [div:not(:empty)+&]:sr-only"
                  >
                    {tabs.find((item) => item.id === tab)?.label ?? 'manage'} <span className="font-normal text-textTertiary">· {words.title}</span>
                  </h2>
                  <p ref={line} id={isInFormAlone ? undefined : 'group-manage-error'} aria-live={shown.quiet ? 'off' : 'polite'} className="min-h-[1.5em] pt-3 text-sm text-decrease">
                    {drawn(lineSaid)}
                  </p>
                </>
              )}
              <div className={cn('text-sm md:pt-1', tab === 'requests' && 'flex grow flex-col')}>
                {tab === null ? (
                  <p className="text-textSecondary">you have no powers here now.</p>
                ) : (
                  <Suspense fallback={<ManageBodySkeleton />}>
                    <ManageBody tab={tab} server={server} channel={channel} room={room} me={me} run={run} tell={tell} head={roleHead} keepForm={keepForm} lineIn={phone ? null : lineIn} asks={asks} />
                  </Suspense>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <TextNotice key={`error ${told.turn ?? 0}`} id={noticeId} text={errorText(notice.error)} lead={errorLead(notice.error, notice.isNamed)} onGone={goneOf('error')} onClose={heardOf('error')} />
      {!notice.error && <TextNotice key={`unsaved ${told.turn ?? 0}`} id={noticeId} text={inNotice.text} what={inNotice.what} onGone={goneOf('unsaved')} onClose={heardOf('unsaved')} />}
      {room.owner && deleting && (
        <TypeToConfirm
          id="room-delete"
          title="delete this group?"
          message="the group goes for everyone."
          yes="delete"
          onYes={() => {
            setDeleting(false);
            void run(async () => {
              await presses.deleteGroup(server);
              onDeleted();
            }, 'deleted', 'group');
          }}
          onNo={() => setDeleting(false)}
        />
      )}
    </dialog>
  );
}

const SHARE_CARD_BOX = 'aspect-[1200/630] w-full';

function GroupShareDialog({ server, room, onClose }: { server: string; room: GroupRoom; onClose: () => void }) {
  const invites = room.public === false && !!room.shield;
  const [invite, setInvite] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!invites) return;
    let live = true;
    presses
      .shareInvite(server)
      .then((made) => {
        if (live) setInvite(new URL(made.url, window.location.origin).href);
      })
      .catch((err: unknown) => {
        if (live) setError(shareRefusal(err));
      });
    return () => {
      live = false;
    };
  }, [invites, server]);
  const url = invites ? invite : groupShareUrl(window.location.origin, groupSlug(server));
  return (
    <>
      <ConfirmDialog id="group-share-dialog" title="share group" closable alone yes="done" onYes={onClose} onNo={onClose}>
        {url ? (
          <GroupShareCard
            id="group-share-dialog-copy"
            previewId="group-share-dialog-preview"
            server={server}
            room={room}
            url={url}
            color={room.color || GROUP_SWATCHES[0].hex}
            ink={cleanInk(room.text_color)}
            about={room.about}
            className={SHARE_CARD_BOX}
          />
        ) : (
          <Skeleton id="group-share-dialog-loading" className={SHARE_CARD_BOX}>
            <Bone className="h-full w-full rounded-card" />
          </Skeleton>
        )}
      </ConfirmDialog>
      <TextNotice id="group-share-error" text={error} onClose={onClose} />
    </>
  );
}
