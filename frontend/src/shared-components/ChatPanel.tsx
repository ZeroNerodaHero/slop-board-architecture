import { RiArrowUpLine, RiCloseLine, RiLoader4Line } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import {
  type CSSProperties,
  type FocusEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SyntheticEvent,
  memo,
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react';
import { createPortal } from 'react-dom';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';

import { accountAtom, meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { CHAT_TIER, type ChatLine, type ChatReply, type ChatRoom, chars, chatShown, lineKey, MAX_CHAT_CHARS, MAX_CHAT_IMAGES, serverChat } from '@/infra/atoms/chat-atoms';
import { openProfilePopup } from '@/infra/atoms/profile-popup-atoms';
import { channelUid, roleColorsAtom, roomNameAtom } from '@/infra/atoms/room-atoms';
import { type ChatStyle, chatStyleAtom, profilePopupEnabledAtom } from '@/infra/atoms/settings-atoms';
import { openShieldSetup, openUnlockSheet, shieldStateAtom, shieldUnlockOnAtom } from '@/infra/atoms/shield-state';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { FACE_SIZE } from '@/infra/chat-face';
import type { ChatAudio } from '@/infra/chat-audio';
import { trimBlankLines } from '@/infra/code-text';
import { type ComposerState, fieldDisabled, groupHoldState, loginState, READY } from '@/infra/composer-state';
import { type ChatVideo, type MediaGone, pictureSrc, shownSrc, whyGone } from '@/infra/chat-video';
import { boxStyle, type PictureSize, type PictureSizes } from '@/infra/picture-size';
import { type GoneMark, goneNow, useMediaAccess } from '@/infra/media-access';
import { sealedSensitive } from '@/infra/sealed-urls';
import { pictureItem, pictureKey } from '@/infra/media-gallery';
import { usesRow } from '@/infra/media-row';
import { Badge } from '@/shared-components/Badge';
import { Button } from '@/shared-components/Button';
import { ATTACH_ACCEPT, pasteFiles, splitFiles } from '@/shared-components/ChatAttach';
import { ChatEmbeds } from '@/shared-components/ChatEmbeds';
import { ChatMediaRow } from '@/shared-components/ChatMediaRow';
import { LinkEmbed } from '@/shared-components/LinkEmbed';
import { MediaView } from '@/shared-components/MediaView';
import { ChatLineShape, DeletedMessage, LineActions, type LineMenuItem, placeOf, quoteWords, ReplyQuote } from '@/shared-components/ChatLine';
import { ReactionChips } from '@/shared-components/Reactions';
import { SearchHit, SearchResults } from '@/shared-components/ChatSearch';
import { ChatLatestButton, ChatPausedBar, isEndKey, FOLLOW_PX, smoothOnPhone, smoothResume, useSettledPause } from '@/shared-components/ChatPausedBar';
import { ScrollFades } from '@/shared-components/ScrollFade';
import { beforeTurn, useIsMobile, useTouchChat } from '@/infra/mobile';
import { ChatAudioPlayer } from '@/shared-components/ChatAudioPlayer';
import { ChatVideoPlayer } from '@/shared-components/ChatVideoPlayer';
import { useMediaFlush, useMediaPending, useOpenMedia } from '@/shared-components/media-context';
import { MediaBox, SKELETON } from '@/shared-components/MediaBox';
import { MediaGallery, MediaPlace, type ShownLine } from '@/shared-components/MediaGallery';
import { MediaGoneNote } from '@/shared-components/MediaGoneNote';
import { type AttachHandle, type AttachImages, AttachMenu, type AttachVoice } from '@/shared-components/AttachMenu';
import { AttachPanel } from '@/shared-components/AttachViews';
import { fitPictures } from '@/infra/attach-menu';
import { beforeEmotesGo } from '@/infra/emotes';
import { useEmoteComplete } from '@/shared-components/EmoteComplete';
import { Face } from '@/shared-components/Face';
import { DropTarget, useFileDrop, useOfferDrop } from '@/shared-components/FileDrop';
import { COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, FIELD_TAP, IN_PILL, INPUT, INPUT_BUTTON, PILL } from '@/shared-components/input';
import { ComposerSlot } from '@/shared-components/ComposerSlot';
import { KeepVoices, useKeptVoice } from '@/shared-components/kept-voice';
import { LinkedText } from '@/shared-components/LinkedText';
import { SealedMark } from '@/shared-components/shield/SealedMark';
import { SealedMedia } from '@/shared-components/shield/SealedMedia';
import { SealedPlaceholder } from '@/shared-components/shield/SealedPlaceholder';
import { useMentionComplete } from '@/shared-components/MentionComplete';
import { panelClassName } from '@/shared-components/Panel';
import { PersonCard } from '@/shared-components/PersonCard';
import { usePeek } from '@/shared-components/peek';
import { OAuthMark } from '@/shared-components/OAuthMark';
import { ChatTextBox, type ComposerElement, isSendKey } from '@/shared-components/ChatTextBox';
import { ChatSkeleton } from '@/shared-components/ChatSkeleton';
import { ChatEmpty } from '@/shared-components/ChatEmpty';
import { Tooltip } from '@/shared-components/Tooltip';
import { type RecordedClip, useChatRecorder } from '@/shared-components/useVoiceRecorder';
import { backTo, correct, corrected, keepResized, liftOf, type LineSpot, lineSpotIn, noteCut, offPlace, payResized, placeIn, type Resized, resizedNow, rowOnScreen, shiftToStay, showLineSpot } from '@/infra/keep-place';
import { seenRows } from '@/infra/chat-window';
import { fingerInGlide, forgetScroll, GLIDE_MS, glidesOn, handOn, keepFocus, noteScrollUp, pressing, turning, userScrolling, watchScrollIntent } from '@/infra/keyboard';
import { chatTopicOf, compareIds } from '@/infra/rt/wire';
import { shouldIgnore } from '@/infra/save-shortcut';
import { store } from '@/infra/store';
import { cn } from '@/utils/cn';

const PEEK_MS = 300;

interface ChatPanelProps {
  name: string;
  channel: string;
  onChannel?: (channel: string) => void;
  headerEnd?: ReactNode;
  lineMark?: (line: ChatLine) => ReactNode;
  lineActions?: (line: ChatLine) => ReactNode;
  lineMenu?: (line: ChatLine) => LineMenuItem[];
  embedMod?: (line: ChatLine) => boolean;
  emptyWords?: string;
  className?: string;
}

const SEND_SQUARE = cn('h-8 w-8 shrink-0 px-0 py-0 text-sm tabular-nums max-md:text-[length:max(1rem,16px)]', FIELD_BUTTON, FIELD_BUTTON_SQUARE);

function waitWords(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function useCountdown(until: number): number {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (until <= Date.now()) return () => {};
      const timer = setInterval(() => {
        onChange();
        if (Date.now() >= until) clearInterval(timer);
      }, 250);
      return () => clearInterval(timer);
    },
    [until]
  );
  return useSyncExternalStore(subscribe, () => {
    const left = until - Date.now();
    return left > 0 ? Math.ceil(left / 1000) : 0;
  });
}

function useRoleColors(room: ChatRoom): (name: string) => string | undefined {
  const { server, colors } = useAtomValue(roleColorsAtom);
  const ours = room.server === server;
  return (name) => (ours ? colors.get(name) : undefined);
}

function useSpeakerPress(line: ChatLine) {
  const popup = useAtomValue(profilePopupEnabledAtom);
  const press = (name: HTMLElement) => {
    if (name.ownerDocument === document)
      openProfilePopup({
        name: line.from,
        verified: line.verified,
        oauth_verified: line.oauth_verified,
        avatar: line.avatar,
        has_page: line.has_page
      });
  };
  return { popup, pressable: popup && line.verified, press };
}

function Speaker({ line, room }: { line: ChatLine; room: ChatRoom }) {
  const peek = usePeek(PEEK_MS);
  const { popup, pressable, press } = useSpeakerPress(line);
  const watched = line.verified
    ? {
        onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => peek.show(e, e.currentTarget.closest('#chat')),
        onPointerLeave: (e: SyntheticEvent<HTMLElement>) => peek.leave(e.currentTarget),
        onFocus: (e: FocusEvent<HTMLElement>) => peek.focus(e, e.currentTarget.closest('#chat')),
        onBlur: peek.blur,
        onKeyDown: peek.keyDown
      }
    : {};
  const roleColor = useRoleColors(room);
  const tint = line.verified ? roleColor(line.from) : undefined;
  const color = tint ? undefined : line.verified ? 'text-primaryBlue' : 'text-decrease';
  const style = tint ? { color: tint } : undefined;
  return (
    <>
      {pressable ? (
        <span
          {...watched}
          role="button"
          tabIndex={0}
          aria-haspopup={popup ? 'dialog' : undefined}
          data-from={line.from}
          onClick={(e) => press(e.currentTarget)}
          onKeyDown={(e) => {
            peek.keyDown(e);
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              press(e.currentTarget);
            }
          }}
          className={cn('select-inherit cursor-pointer font-semibold', color)}
          style={style}
        >
          {line.from}
        </span>
      ) : (
        <Tooltip content={line.verified ? null : 'not logged in'}>
          <span {...watched} data-from={line.from} className={cn('font-semibold', color)} style={style}>
            {line.from}
          </span>
        </Tooltip>
      )}
      {line.verified && line.oauth_verified && <OAuthMark size={14} className="ml-1 align-[-2px]" />}
      {line.verified && peek.at && (
        <PersonCard
          id={`chat-peek-${line.from}`}
          person={{ name: line.from, verified: line.verified, oauth_verified: line.oauth_verified, avatar: line.avatar, groups: line.groups }}
          at={peek.at}
          hold={peek.hold}
        />
      )}
    </>
  );
}

function SpeakerFace({ line, shape }: { line: ChatLine; shape: ChatStyle }) {
  const { pressable, press } = useSpeakerPress(line);
  const face = <Face name={line.from} version={line.avatar} className={FACE_SIZE[shape]} />;
  if (!pressable) return face;
  return (
    <span aria-hidden data-face-from={line.from} onClick={(e) => press(e.currentTarget)} className="flex cursor-pointer">
      {face}
    </span>
  );
}

function Marks({ line, mine, small }: { line: ChatLine; mine: boolean; small: boolean }) {
  return (
    <>
      {line.groups.map((group) => (
        <Badge key={group.name} group={group} card size={small ? 'xs' : 'sm'} />
      ))}
      {mine && <span className="rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue">you</span>}
    </>
  );
}

const THUMB_HOVER =
  "relative after:pointer-events-none after:absolute after:inset-0 after:bg-black/25 after:opacity-0 after:transition-opacity after:duration-150 after:content-[''] hover:after:opacity-100 focus-visible:after:opacity-100";

const SINGLE_MAX: PictureSize = [448, 120];
const SINGLE_MAX_SMALL: PictureSize = [256, 80];
const FLUSH_MAX: PictureSize = [240, 320];

export function ChatImages({ ids, sizes, small = false }: { ids: string[]; sizes?: PictureSizes; small?: boolean }) {
  const flush = useMediaFlush();
  const pending = useMediaPending();
  const openMedia = useOpenMedia();
  const [view, setView] = useState<{ at: number; host: HTMLElement } | null>(null);
  const access = useMediaAccess();
  const [gone, setGone] = useState<Record<string, GoneMark>>({});
  const [sensitive, setSensitive] = useState<Record<string, boolean>>(() => Object.fromEntries(ids.filter(sealedSensitive).map((id) => [id, false])));
  const srcOf = (id: string) => (id in sensitive ? shownSrc(pictureSrc(id)) : pictureSrc(id));
  const failed = (id: string) =>
    void whyGone(srcOf(id)).then((w) => {
      if (w === 'sensitive') setSensitive((all) => (id in all ? all : { ...all, [id]: false }));
      else if (w) setGone((all) => ({ ...all, [id]: { why: w, access } }));
    });
  const open = (i: number, el: HTMLElement) => {
    const id = ids[i];
    const shown = Object.keys(sensitive).filter((k) => sensitive[k]);
    if (id !== undefined && openMedia?.(pictureKey(id), shown)) return;
    setView({ at: i, host: el.ownerDocument.body });
  };

  if (ids.length === 0) return null;
  const many = ids.length > 1;
  const viewer =
    view &&
    createPortal(
      <MediaView
        items={ids.map((id) => pictureItem(id, sizes))}
        at={view.at}
        shown={Object.keys(sensitive).filter((k) => sensitive[k])}
        onStep={(by) => setView((cur) => (cur ? { ...cur, at: (cur.at + by + ids.length) % ids.length } : cur))}
        onClose={() => setView(null)}
      />,
      view.host
    );
  const sensitiveCard = (id: string, className: string, style?: CSSProperties) => (
    <span key={id} data-sensitive={id} style={style} className={cn('relative flex flex-col items-center justify-center gap-1 overflow-hidden', SKELETON, className)}>
      <span className="relative rounded-control bg-background/70 px-1 text-xs text-textPrimary">sensitive</span>
      <Button size="sm" className="relative" aria-label="show sensitive picture" onClick={() => setSensitive((all) => ({ ...all, [id]: true }))}>
        show
      </Button>
    </span>
  );
  const goneCard = (id: string, why: MediaGone, className: string, style?: CSSProperties) => (
    <span key={id} style={style} className={cn('relative flex overflow-hidden', className)}>
      <MediaGoneNote why={why} className="m-0 h-full w-full justify-center py-3" />
    </span>
  );
  if (flush) {
    const odd = many && ids.length % 2 === 1;
    const single = many ? undefined : boxStyle({ size: sizes?.[ids[0]!], max: FLUSH_MAX, wide: true });
    return (
      <span data-chat-images={ids.length} data-flush="" className={cn('grid w-[240px] max-w-full gap-0.5', many && 'grid-cols-2')}>
        {ids.map((id, i) => {
          const wide = odd && i === ids.length - 1;
          const cell = cn('relative block w-full overflow-hidden', many && (wide ? 'col-span-2 aspect-[2/1]' : 'aspect-square'));
          const why = goneNow(gone[id], access);
          if (why) return goneCard(id, why, cell, single);
          if (sensitive[id] === false) return sensitiveCard(id, cell, single);
          return (
            <button
              key={id}
              type="button"
              disabled={pending}
              aria-label={many ? `open image ${i + 1} of ${ids.length}` : 'open image'}
              className={cn(THUMB_HOVER, cell, 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue')}
              style={single}
              onClick={(e) => open(i, e.currentTarget)}
            >
              <MediaBox src={srcOf(id)} box="own" shape={sizes?.[id]} className="h-full w-full" onError={() => failed(id)} />
            </button>
          );
        })}
        {viewer}
      </span>
    );
  }
  const first = ids.length <= 2 ? ids.length : Math.ceil(ids.length / 2);
  const rows = [ids.slice(0, first), ids.slice(first)].filter((row) => row.length > 0);
  const single = many ? undefined : boxStyle({ size: sizes?.[ids[0]!], max: small ? SINGLE_MAX_SMALL : SINGLE_MAX });
  return (
    <span className={cn('mt-1 flex max-w-full flex-col gap-1', many && 'w-[28rem] overflow-hidden rounded-card')}>
      {rows.map((row, r) => (
        <span key={r} className={cn('flex gap-1', many && (small ? 'h-16' : 'h-24'))}>
          {row.map((id, j) => {
            const i = r * first + j;
            const slot = many ? 'min-w-0 flex-1' : 'max-w-full rounded-card';
            const why = goneNow(gone[id], access);
            if (why) return goneCard(id, why, slot, single);
            if (sensitive[id] === false) return sensitiveCard(id, slot, single);
            return (
              <button
                key={id}
                type="button"
                disabled={pending}
                aria-label={many ? `open image ${i + 1} of ${ids.length}` : 'open image'}
                className={cn(THUMB_HOVER, 'block overflow-hidden', slot)}
                style={single}
                onClick={(e) => open(i, e.currentTarget)}
              >
                <MediaBox src={srcOf(id)} box="own" shape={sizes?.[id]} className="h-full w-full" onError={() => failed(id)} />
              </button>
            );
          })}
        </span>
      ))}
      {viewer}
    </span>
  );
}

export function ChatMedia({ ids, sizes, video, small = false }: { ids: string[]; sizes?: PictureSizes; video?: ChatVideo | null; small?: boolean }) {
  if (usesRow(ids, video)) return <ChatMediaRow ids={ids} video={video} sizes={sizes} small={small} />;
  return (
    <>
      <ChatImages ids={ids} sizes={sizes} small={small} />
      {video && <ChatVideoPlayer video={video} small={small} />}
    </>
  );
}

interface ChatRowProps {
  line: ChatLine;
  room: ChatRoom;
  shape: ChatStyle;
  mine: boolean;
  me: string | null | undefined;
  first: boolean;
  bucket: boolean;
  last: boolean;
  flashed: boolean;
  replyColor: string | undefined;
  replies: boolean;
  reacts: boolean;
  jumps: boolean;
  lineMark?: (line: ChatLine) => ReactNode;
  lineActions?: (line: ChatLine) => ReactNode;
  lineMenu?: (line: ChatLine) => LineMenuItem[];
  lineSide?: (line: ChatLine) => ReactNode;
  hidesEmbed: boolean;
  deletes: boolean;
  bare?: boolean;
  firstInList?: boolean;
}

function LineQuote({ room, shape, channel, reply, color, onJump }: { room: ChatRoom; shape: ChatStyle; channel?: string; reply: ChatReply; color?: string; onJump?: () => void }) {
  const shown = useAtomValue(room.channelAtom);
  const gone = useAtomValue(room.deletedAtom).has(lineKey(channel ?? shown, reply.id)) || reply.gone;
  const quote = { from: reply.from ?? '', text: reply.text ?? '', avatar: reply.avatar ?? null, images: reply.images ?? 0, video: reply.video, audio: reply.audio, gone };
  return <ReplyQuote shape={shape} quote={quote} color={color} onJump={onJump} />;
}

function LineVoice({ line, audio, room }: { line: ChatLine; audio: ChatAudio; room: ChatRoom }) {
  const keeper = useContext(KeepVoices);
  const [visit] = useState(() => store.get(room.visitAtom));
  const keep = useMemo(() => {
    if (!keeper || line.pending) return undefined;
    const leave = (sound: HTMLAudioElement) => {
      if (store.get(room.visitAtom) === visit) keeper.leave(line, sound);
    };
    return { take: keeper.take, leave };
  }, [keeper, line, room, visit]);
  return <ChatAudioPlayer audio={audio} keep={keep} />;
}

const ChatRow = memo(function ChatRow({
  line,
  room,
  shape,
  mine,
  me,
  first,
  bucket,
  last,
  flashed,
  replyColor,
  replies,
  reacts,
  jumps,
  lineMark,
  lineActions,
  lineMenu,
  lineSide,
  hidesEmbed,
  deletes,
  bare,
  firstInList
}: ChatRowProps) {
  const locked = line.sealed && line.lock !== 'ok' ? (line.lock ?? 'pending') : null;
  const sealedMark = line.sealed && !line.pending ? <SealedMark /> : null;
  const mark = line.pending ? undefined : lineMark?.(line);
  return (
    <ChatLineShape
      shape={shape}
      mine={mine}
      at={line.at}
      name={line.from}
      crowd
      who={
        <>
          <Speaker line={line} room={room} />
          <span className="ml-1 inline-flex items-center gap-1 align-middle">
            <Marks line={line} mine={mine && shape !== 'bubbles'} small={shape === 'bubbles'} />
          </span>
        </>
      }
      face={<SpeakerFace line={line} shape={shape} />}
      faced
      words={
        locked ? (
          <SealedPlaceholder state={locked} group />
        ) : line.text || line.pending === 'failed' ? (
          <>
            {line.text && (
              <span className="whitespace-pre-wrap">
                <LinkedText text={line.text} mentions={line.mentions} />
              </span>
            )}
            {line.pending === 'failed' && (
              <span data-not-sent className="ml-1.5 text-xs text-decrease">
                not sent
              </span>
            )}
          </>
        ) : null
      }
      pending={line.pending}
      media={
        line.images.length > 0 || line.video ? (
          <SealedMedia media={line.sealedMedia} ids={line.video ? [...line.images, line.video.id, line.video.poster] : line.images} shaped>
            <MediaGallery line={line}>
              <ChatMedia ids={line.images} sizes={line.sizes} video={line.video} />
            </MediaGallery>
          </SealedMedia>
        ) : undefined
      }
      pictures={
        line.audio || line.text || line.embed ? (
          <>
            {line.audio && (
              <SealedMedia media={line.sealedMedia} ids={[line.audio.id]}>
                <LineVoice line={line} audio={line.audio} room={room} />
              </SealedMedia>
            )}
            <ChatEmbeds text={line.text} card={line.sealed ? null : line.embed} />
            <SealedMedia
              media={line.sealedMedia}
              ids={line.embed?.image ? [line.embed.image.id] : []}
              fallback={<LinkEmbed embed={line.embed && { ...line.embed, image: undefined }} text={line.text} />}
              shaped
            >
              <LinkEmbed embed={line.embed} text={line.text} onHide={hidesEmbed && !line.pending ? () => room.hideEmbed(line) : undefined} />
            </SealedMedia>
          </>
        ) : undefined
      }
      mark={
        sealedMark && mark ? (
          <>
            {mark}
            {sealedMark}
          </>
        ) : (
          (sealedMark ?? mark)
        )
      }
      actions={
        line.pending ? undefined : (
          <LineActions
            onReact={reacts && me ? (emoji) => room.react(line, emoji) : undefined}
            reactions={line.reactions ?? []}
            me={me}
            reactOff={reacts && !me ? 'log in to react' : undefined}
            onReply={replies ? () => room.setReply(line) : undefined}
            extra={lineActions?.(line)}
            text={line.text}
            onDelete={deletes ? () => room.deleteOwn(line) : undefined}
            menu={deletes ? lineMenu?.(line).filter((item) => item.key !== 'delete') : lineMenu?.(line)}
            emoteGroup={room.server}
          />
        )
      }
      reactions={
        <ReactionChips
          reactions={line.reactions ?? []}
          me={me}
          onReact={reacts && me ? (emoji) => room.react(line, emoji) : undefined}
          onBlocked={reacts ? () => openAuthDialog('login') : undefined}
        />
      }
      quote={
        line.reply && (
          <LineQuote room={room} shape={shape} channel={line.channel} reply={line.reply} color={replyColor} onJump={jumps ? () => void room.jumpToReply(line.reply!.id) : undefined} />
        )
      }
      flash={flashed}
      side={line.pending ? undefined : lineSide?.(line)}
      attrs={{
        'data-id': line.id,
        'data-pending': line.pending,
        'data-reply-to': line.reply?.id,
        'data-verified': line.verified || undefined,
        'data-groups': line.groups.length ? line.groups.map((g) => g.name).join(' ') : undefined,
        'data-mine': mine || undefined,
        'data-sealed': line.sealed ? '1' : undefined
      }}
      first={first}
      bucket={bucket}
      last={last}
      bare={bare}
      firstInList={firstInList}
    />
  );
});

const FIRST_INDEX = 1_000_000;
const OLDER_PX = 900;
const NEWER_PX = 1500;
const NEWER_AGAIN_MS = 3100;
const AIM_MS = 1300;
const OVERWRITES_TURNS = /WebKit/i.test(navigator.userAgent) && !/Chrom|Android/i.test(navigator.userAgent);
const TURN_ROOM_PX = 300;
const LAND_LATE_MS = 2000;
const LOOK_MS = 16;
const STALL_MS = 100;
const CUT_FRAMES = 6;
const CALM_FRAMES = 6;
const REST_MS = 200;
const CENTRE_PX = 40;
const RIDES_PX = 24;
const CHASE_MS = 3000;
const CHASE_LOOKS = 60;
const MOSTLY = 0.9;
const HANDS = ['wheel', 'touchstart', 'pointerdown'] as const;
const TYPING = ['keydown', 'input'] as const;
const ROWS = '[data-testid="virtuoso-item-list"]';

const turnsFree = (el: HTMLElement): boolean => OVERWRITES_TURNS && el.scrollTop >= TURN_ROOM_PX && turning(el);

function turnEnds(el: HTMLElement | null): Promise<void> | null {
  if (!el || !turnsFree(el)) return null;
  const until = performance.now() + LAND_LATE_MS;
  return new Promise((done) => {
    const look = () => (el.isConnected && turnsFree(el) && performance.now() < until ? setTimeout(look, LOOK_MS) : done());
    look();
  });
}

interface RowCtx {
  room: ChatRoom;
  shape: ChatStyle;
  flash: string | null;
  me: string | null | undefined;
  roleColor: (name: string) => string | undefined;
  replies: boolean;
  reacts: boolean;
  jumps: boolean;
  lineMark?: (line: ChatLine) => ReactNode;
  lineActions?: (line: ChatLine) => ReactNode;
  lineMenu?: (line: ChatLine) => LineMenuItem[];
  lineSide?: (line: ChatLine) => ReactNode;
  embedMod?: (line: ChatLine) => boolean;
  bare: boolean;
}

function samePrev(lines: readonly ChatLine[], i: number): boolean {
  const line = lines[i]!;
  const prev = lines[i - 1];
  return prev !== undefined && prev.from === line.from && prev.verified === line.verified;
}

function rowNode(lines: readonly ChatLine[], i: number, ctx: RowCtx): ReactNode {
  const line = lines[i]!;
  const mine = !!ctx.me && line.from === ctx.me && line.verified;
  const place = placeOf(line.at, lines[i - 1]?.at, samePrev(lines, i));
  const next = lines[i + 1];
  return (
    <ChatRow
      key={line.id}
      line={line}
      room={ctx.room}
      shape={ctx.shape}
      mine={mine}
      me={ctx.me}
      first={place.first}
      bucket={place.bucket}
      last={!next || placeOf(next.at, line.at, samePrev(lines, i + 1)).first}
      flashed={ctx.flash === line.id}
      replyColor={line.reply?.verified && line.reply.from ? ctx.roleColor(line.reply.from) : undefined}
      replies={ctx.replies}
      reacts={ctx.reacts}
      jumps={ctx.jumps}
      lineMark={ctx.lineMark}
      lineActions={ctx.lineActions}
      lineMenu={ctx.lineMenu}
      lineSide={ctx.lineSide}
      hidesEmbed={!!ctx.me && !!line.embed && (mine || !!ctx.embedMod?.(line))}
      deletes={!!ctx.me && mine}
      bare={ctx.bare}
      firstInList={ctx.bare ? i === 0 : undefined}
    />
  );
}

function rowTopPad(lines: readonly ChatLine[], i: number, shape: ChatStyle): string {
  if (i === 0) return '0px';
  const line = lines[i]!;
  const place = placeOf(line.at, lines[i - 1]?.at, samePrev(lines, i));
  if (shape === 'log') return '0.25rem';
  if (shape === 'blocks') return place.first || line.reply ? '0.375rem' : '0.125rem';
  if (place.first) return 'calc(1px + 0.25rem)';
  return place.bucket ? 'var(--chat-minute-pad)' : 'var(--chat-run-pad)';
}

function useRowCtx(
  room: ChatRoom,
  extra: Pick<RowCtx, 'replies' | 'reacts' | 'jumps' | 'lineMark' | 'lineActions' | 'lineMenu' | 'lineSide' | 'embedMod' | 'bare'>
): RowCtx {
  const shape = useAtomValue(chatStyleAtom);
  const flash = useAtomValue(room.flashAtom);
  const me = useAtomValue(meAtom);
  const roleColor = useRoleColors(room);
  return { room, shape, flash, me, roleColor, ...extra };
}

function rowAim(el: HTMLElement, id: string, owed = 0): { off: number; gap: number; high: number; seen: boolean } | null {
  const row = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!row) return null;
  const box = el.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  const most = el.scrollHeight - el.clientHeight;
  const off = (at.top + at.bottom - box.top - box.bottom) / 2 - owed;
  const shown = Math.min(at.bottom - owed, box.bottom) - Math.max(at.top - owed, box.top);
  return { off, gap: Math.min(most, most - el.scrollTop - off - owed), high: at.height, seen: shown >= Math.min(at.bottom - at.top, box.bottom - box.top) * MOSTLY };
}

function atEnd(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PX;
}

function heldAway(el: HTMLElement | null): boolean {
  return !!el && pressing(el) && !atEnd(el);
}

function offCentre(el: HTMLElement, id: string): number {
  const item = el.querySelector(`[data-id="${CSS.escape(id)}"]`)?.closest('[data-index]');
  if (!item) return 0;
  const box = el.getBoundingClientRect();
  const at = item.getBoundingClientRect();
  return (at.top + at.bottom - box.top - box.bottom) / 2;
}

function scrolledPast(el: HTMLElement): boolean {
  const last = [...el.querySelectorAll('[data-id]')].at(-1);
  return !!last && last.getBoundingClientRect().bottom <= el.getBoundingClientRect().top;
}

function rowsDrawn(el: HTMLElement): 'none' | 'some' | 'end' {
  if (el.querySelector<HTMLElement>(ROWS)?.style.visibility === 'hidden') return 'none';
  const box = el.getBoundingClientRect();
  const seen = [...el.querySelectorAll('[data-id]')].map((row) => {
    const at = row.getBoundingClientRect();
    return at.top < box.bottom && at.bottom > box.top;
  });
  if (!seen.includes(true)) return 'none';
  return seen.at(-1) && el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PX ? 'end' : 'some';
}

const ChatLog = memo(function ChatLog({
  room,
  lines,
  scrollTick,
  lineMark,
  lineActions,
  lineMenu,
  lineSide,
  embedMod,
  replies = false,
  reacts = false,
  jumps = false
}: {
  room: ChatRoom;
  lines: readonly ChatLine[];
  scrollTick: number;
  lineMark?: (line: ChatLine) => ReactNode;
  lineActions?: (line: ChatLine) => ReactNode;
  lineMenu?: (line: ChatLine) => LineMenuItem[];
  lineSide?: (line: ChatLine) => ReactNode;
  embedMod?: (line: ChatLine) => boolean;
  replies?: boolean;
  reacts?: boolean;
  jumps?: boolean;
}) {
  const ctx = useRowCtx(room, { replies, reacts, jumps, lineMark, lineActions, lineMenu, lineSide, embedMod, bare: true });
  const vref = useRef<VirtuosoHandle | null>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const resizer = useRef<ResizeObserver | null>(null);
  const [back] = useState(() => {
    const spot = room.lineSpot();
    const index = spot ? lines.findIndex((l) => l.id === spot.id) : -1;
    return spot && index >= 0 ? { index, spot } : null;
  });
  const away = useAtomValue(room.pinnedAtom);
  const isAway = useCallback(() => store.get(room.pinnedAtom), [room]);
  const [built, setBuilt] = useState(0);
  const following = useRef(!back && !away);
  const shown = useRef(lines);
  const wide = useRef(0);
  const settled = useRef<number | null>(null);
  const gliding = useRef(false);
  const glideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unhook = useRef<(() => void) | null>(null);
  const aim = useRef<string | null>(null);
  const aimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listAims = useRef(false);
  const landedOn = useRef<string | null>(null);
  const painted = useRef<{ id: string; off: number } | null>(null);
  const endAimed = useRef(-AIM_MS);
  const hand = useRef(false);
  const landing = useRef(back ? -1 : 0);
  const unplace = useRef<(() => void) | null>(null);
  const cameDown = useRef(false);
  const resized = useRef<Resized | null>(null);
  const holding = useRef<{ was: Resized; ends?: () => boolean; stop: () => void } | null>(null);
  const unshift = useRef<{ off: () => number; stop: () => void } | null>(null);
  const unpaid = useRef<(() => number) | null>(null);
  const lastTop = useRef(0);
  const justJoined = useRef(false);
  const toldEarly = useRef(false);
  const snapFrame = useRef(0);
  const restTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const glideFrame = useRef(0);
  const glide = useRef({ at: -GLIDE_MS, to: 0 });
  const touch = useTouchChat();

  const firstId = lines[0]?.id;
  const [pre, setPre] = useState({ firstId, restore: false, cut: false, index: FIRST_INDEX });
  const paused = useAtomValue(room.pausedAtom);
  const [drawn, setDrawn] = useState(lines);
  const [stays, setStays] = useState<string | undefined>(undefined);
  const shift = lines === drawn ? null : shiftToStay(drawn, lines, stays);
  if (lines !== drawn) {
    setDrawn(lines);
    setStays(undefined);
  }
  if (shift !== null) {
    if (shift !== 0 || firstId !== pre.firstId) setPre({ firstId, restore: shift < 0, cut: false, index: pre.index + shift });
  } else if (firstId !== pre.firstId) {
    const firstAt = pre.firstId !== undefined ? lines.findIndex((l) => l.id === pre.firstId) : -1;
    const have = new Set(firstAt < 0 && paused ? lines.map((l) => l.id) : []);
    const gone = Math.max(0, drawn.findIndex((l) => have.has(l.id)));
    const oldIdx = gone > 0 ? lines.findIndex((l) => l.id === drawn[gone]!.id) : firstAt;
    setPre({ firstId, restore: oldIdx > 0, cut: gone > 0 && oldIdx === 0, index: pre.index - Math.max(0, oldIdx) + gone });
  }

  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (!el || el.scrollHeight - el.scrollTop - el.clientHeight > el.clientHeight) {
      endAimed.current = performance.now();
      vref.current?.scrollToIndex({ index: 'LAST', align: 'end' });
    }
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const stopGlide = useCallback(() => {
    gliding.current = false;
    if (glideTimer.current) clearTimeout(glideTimer.current);
    glideTimer.current = null;
  }, []);

  const repin = useCallback(() => {
    if (!following.current || gliding.current) return;
    cancelAnimationFrame(snapFrame.current);
    const pass = (left: number) => {
      const el = scroller.current;
      if (!following.current || gliding.current || (el && userScrolling(el))) return;
      toBottom();
      if (left > 0) snapFrame.current = requestAnimationFrame(() => pass(left - 1));
      else if (el && el.scrollHeight - el.scrollTop - el.clientHeight > 1) el.scrollTop = el.scrollHeight;
    };
    snapFrame.current = requestAnimationFrame(() => pass(4));
    if (restTimer.current) clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => {
      const el = scroller.current;
      if (!el || !following.current || gliding.current || userScrolling(el)) return;
      if (scrolledPast(el)) setBuilt((times) => times + 1);
      else if (el.scrollHeight - el.scrollTop - el.clientHeight > 1) toBottom();
    }, REST_MS);
  }, [toBottom]);

  const endGlide = useCallback(() => {
    cancelAnimationFrame(glideFrame.current);
    let calm = 0;
    let was = 0;
    const look = () => {
      const el = scroller.current;
      if (!el || !following.current || gliding.current || (el.scrollTop < was && userScrolling(el))) return;
      calm = el.scrollTop === was && !userScrolling(el) ? calm + 1 : 0;
      was = el.scrollTop;
      if (calm < CALM_FRAMES) glideFrame.current = requestAnimationFrame(look);
      else if (el.scrollHeight - was - el.clientHeight > 1) toBottom();
    };
    glideFrame.current = requestAnimationFrame(look);
  }, [toBottom]);

  const settle = useCallback(() => {
    const el = scroller.current;
    if (!touch || !el || following.current || gliding.current || landing.current || isAway()) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight > FOLLOW_PX) return;
    following.current = true;
    room.keepSpot(null);
    room.setFollowing(true);
    toBottom();
  }, [touch, room, toBottom, isAway]);

  const loadOlder = useCallback(() => {
    const el = scroller.current;
    const full = !!el && el.scrollHeight - el.clientHeight > el.clientHeight / 2;
    if (!aim.current && !landing.current && !(following.current && full)) void room.loadOlder();
  }, [room]);

  const newerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const again = useRef<() => void>(() => undefined);
  const owed = useRef(false);
  const linked = useAtomValue(room.phaseAtom) === 'open';
  const asleep = useCallback(() => document.visibilityState === 'hidden' || store.get(room.phaseAtom) !== 'open', [room]);
  const readLater = useCallback(() => {
    owed.current = asleep();
    if (owed.current) return;
    newerTimer.current = setTimeout(() => {
      owed.current = asleep();
      if (!owed.current) again.current();
    }, NEWER_AGAIN_MS);
  }, [asleep]);
  const loadNewer = useCallback(() => {
    const el = scroller.current;
    if (newerTimer.current) clearTimeout(newerTimer.current);
    newerTimer.current = null;
    if (!el || !isAway() || aim.current || landing.current || el.scrollHeight - el.scrollTop - el.clientHeight > NEWER_PX) return;
    void room.loadNewer().then((came) => {
      if (!came && isAway() && scroller.current === el) readLater();
    });
  }, [room, isAway, readLater]);
  useEffect(() => {
    again.current = loadNewer;
    return () => {
      if (newerTimer.current) clearTimeout(newerTimer.current);
    };
  }, [loadNewer]);
  useEffect(() => {
    const readOwed = () => {
      if (!owed.current || asleep()) return;
      owed.current = false;
      again.current();
    };
    readOwed();
    document.addEventListener('visibilitychange', readOwed);
    return () => document.removeEventListener('visibilitychange', readOwed);
  }, [linked, asleep]);

  const stopLanding = useCallback(() => {
    cancelAnimationFrame(landing.current);
    landing.current = 0;
    landedOn.current = null;
    painted.current = null;
    unplace.current?.();
    unplace.current = null;
  }, []);

  const noteSpot = useCallback(() => {
    const el = scroller.current;
    const list = el?.querySelector(ROWS);
    if (!el || !list || following.current || landing.current || el.clientWidth !== wide.current) return;
    if (room.lineSpot() && el.scrollTop === settled.current) return;
    settled.current = null;
    const off = holding.current ? offPlace(el, holding.current.was) : null;
    const spot = lineSpotIn(el, list, off ?? 0);
    if (spot) room.keepSpot(spot);
  }, [room]);

  const goBackTo = useCallback(
    (place: LineSpot, drawnAnew: boolean) => {
      const el = scroller.current;
      if (!el) return;
      stopLanding();
      stopGlide();
      forgetScroll(el);
      following.current = false;
      const until = performance.now() + AIM_MS;
      let calm = 0;
      let lost = 0;
      const put = () => !userScrolling(el) && showLineSpot(el, place);
      const list = el.querySelector(ROWS);
      if (drawnAnew && list) {
        const seen = new ResizeObserver(put);
        seen.observe(list);
        unplace.current = () => seen.disconnect();
      }
      const look = () => {
        const was = el.scrollTop;
        if (put()) calm = Math.abs(el.scrollTop - was) < 1 ? calm + 1 : 0;
        else if (++lost % CALM_FRAMES === 0) {
          const index = shown.current.findIndex((l) => l.id === place.id);
          if (index >= 0) vref.current?.scrollToIndex({ index, align: 'start' });
        }
        if (calm < CALM_FRAMES && !userScrolling(el) && performance.now() < until) {
          landing.current = requestAnimationFrame(look);
          return;
        }
        stopLanding();
        const near = !isAway() && el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PX;
        following.current = near;
        room.setFollowing(near);
        if (near) toBottom();
        else if (el.scrollTop < OLDER_PX) loadOlder();
        loadNewer();
        settled.current = el.scrollTop;
      };
      landing.current = requestAnimationFrame(look);
    },
    [room, stopLanding, stopGlide, toBottom, loadOlder, loadNewer, isAway]
  );

  useEffect(() => {
    const view = window.visualViewport;
    if (!touch || !view) return;
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        repin();
        settle();
      });
    };
    view.addEventListener('resize', again);
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener('resize', again);
    };
  }, [touch, repin, settle]);

  const dropListAim = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    listAims.current = false;
    el.scrollTo = () => void el.dispatchEvent(Object.assign(new Event('scroll'), { suppressFlushSync: true }));
    vref.current?.scrollToIndex({ index: 0, align: 'start', offset: el.scrollTop, behavior: 'smooth' });
    Reflect.deleteProperty(el, 'scrollTo');
  }, []);

  const dropAim = useCallback(() => {
    aim.current = null;
    if (listAims.current) dropListAim();
  }, [dropListAim]);

  const letGo = useCallback(() => {
    hand.current = true;
    landedOn.current = null;
    dropAim();
  }, [dropAim]);

  const setScroller = useCallback(
    (el: HTMLElement | null) => {
      scroller.current = el;
      resizer.current?.disconnect();
      unhook.current?.();
      unhook.current = null;
      if (!el) return;
      wide.current = el.clientWidth;
      Object.assign(el, { steps: () => noteCut(el) });
      if (following.current) endAimed.current = performance.now();
      const markBack = () => {
        const most = el.scrollHeight - el.clientHeight;
        if (isAway() || most <= 0 || most - el.scrollTop > 1) el.setAttribute('data-back', '');
        else el.removeAttribute('data-back');
      };
      const turnMarks = (e: WheelEvent) => {
        if (e.deltaY < 0 && el.scrollTop > 0) el.setAttribute('data-back', '');
        else markBack();
      };
      resizer.current = new ResizeObserver((seen) => {
        markBack();
        if (el.clientWidth !== wide.current) {
          wide.current = el.clientWidth;
          const spot = room.lineSpot();
          if (spot) goBackTo(spot, false);
        }
        if (following.current && !gliding.current && !userScrolling(el)) el.scrollTop = el.scrollHeight;
        if (seen.some((s) => s.target === el)) {
          repin();
          settle();
        }
      });
      resizer.current.observe(el);
      const rows = el.querySelector(ROWS);
      if (rows) resizer.current.observe(rows);
      const turnBack = (e: WheelEvent) => {
        if (e.deltaY >= 0 || e.ctrlKey || performance.now() - glide.current.at > GLIDE_MS) return;
        glide.current.at = -GLIDE_MS;
        el.scrollTo({ top: el.scrollTop - 1, behavior: 'instant' });
      };
      const grab = () => {
        cancelAnimationFrame(glideFrame.current);
        if (!gliding.current) return;
        stopGlide();
        following.current = false;
        room.setFollowing(false);
      };
      const finger = fingerInGlide(glide);
      const touched = (e: TouchEvent) =>
        finger.down(
          e,
          el,
          () => {
            grab();
            noteSpot();
          },
          grab
        );
      const pressed = (e: PointerEvent) => {
        if (e.pointerType !== 'touch') grab();
      };
      let stall = { top: -1, at: 0 };
      let freeing: ReturnType<typeof setTimeout> | null = null;
      const unstall = (e: WheelEvent) => {
        if (e.deltaY >= 0 || e.ctrlKey || el.scrollTop <= 0) return;
        const now = performance.now();
        if (el.scrollTop !== stall.top) stall = { top: el.scrollTop, at: now };
        else if (now - stall.at > STALL_MS && !freeing)
          freeing = setTimeout(() => {
            freeing = null;
            if (el.scrollTop === stall.top && el.scrollTop > 0) el.scrollTop -= 1;
          }, STALL_MS);
      };
      let held = true;
      let holdFrame = 0;
      const hold = () => {
        if (holdFrame) return;
        holdFrame = requestAnimationFrame(() => {
          holdFrame = 0;
          const off = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
          const slip = off && held;
          held = !off;
          if (slip && following.current && !gliding.current && !userScrolling(el)) el.scrollTop = el.scrollHeight;
          noteSpot();
        });
      };
      const opens = performance.now();
      const fromEnd = () => el.scrollHeight - el.scrollTop - el.clientHeight;
      let turned = 0;
      let turnedAt = 0;
      let told = 0;
      let rested = 0;
      let paid = false;
      let partly = 0;
      let opening = 0;
      const saveTurn = (e: WheelEvent) => {
        if (e.ctrlKey || e.deltaMode) return;
        if (!paid) e.stopImmediatePropagation();
        turned = Math.max(0, turned - e.deltaY);
        turnedAt = performance.now();
      };
      const stopSaving = () => el.removeEventListener('wheel', saveTurn, { capture: true });
      const watchTurn = () => {
        told = turned;
        rested = fromEnd();
        opening = requestAnimationFrame(topUp);
      };
      const topUp = () => {
        const rose = turned - told;
        const due = Math.min(rose, rose - fromEnd() + rested);
        if (performance.now() - turnedAt > STALL_MS || (rose !== 0 && due <= rose / 2)) return stopSaving();
        if (due > 0) el.scrollTop -= due;
        watchTurn();
      };
      const open = () => {
        const drawn = rowsDrawn(el);
        if (drawn === 'some') partly += 1;
        if (!following.current || landing.current || aim.current) return stopSaving();
        if (drawn !== 'end' && partly < CALM_FRAMES && performance.now() - opens < AIM_MS) {
          opening = requestAnimationFrame(open);
          return;
        }
        if (!turned) return stopSaving();
        paid = true;
        noteScrollUp(el);
        el.scrollTop = el.scrollHeight - el.clientHeight - turned;
        watchTurn();
      };
      if (following.current && OVERWRITES_TURNS) {
        el.addEventListener('wheel', saveTurn, { capture: true, passive: true });
        opening = requestAnimationFrame(open);
      }
      el.addEventListener('wheel', grab, { passive: true });
      el.addEventListener('wheel', turnBack, { passive: true });
      el.addEventListener('wheel', unstall, { passive: true });
      el.addEventListener('wheel', turnMarks, { passive: true });
      el.addEventListener('touchstart', touched, { passive: true });
      el.addEventListener('pointerdown', pressed);
      el.addEventListener('pointercancel', grab);
      el.addEventListener('scroll', hold, { passive: true });
      el.addEventListener('scroll', markBack, { passive: true });
      for (const type of HANDS) el.addEventListener(type, letGo, { passive: true });
      for (const type of TYPING) window.addEventListener(type, letGo, true);
      const unwatch = watchScrollIntent(el, () => following.current);
      if (landing.current < 0 && back) goBackTo(back.spot, true);
      unhook.current = () => {
        unwatch();
        finger.lift();
        el.removeEventListener('scroll', hold);
        el.removeEventListener('scroll', markBack);
        for (const type of HANDS) el.removeEventListener(type, letGo);
        for (const type of TYPING) window.removeEventListener(type, letGo, true);
        cancelAnimationFrame(holdFrame);
        cancelAnimationFrame(opening);
        if (freeing) clearTimeout(freeing);
        el.removeEventListener('wheel', saveTurn, { capture: true });
        el.removeEventListener('wheel', grab);
        el.removeEventListener('wheel', turnBack);
        el.removeEventListener('wheel', unstall);
        el.removeEventListener('wheel', turnMarks);
        el.removeEventListener('touchstart', touched);
        el.removeEventListener('pointerdown', pressed);
        el.removeEventListener('pointercancel', grab);
      };
    },
    [repin, settle, stopGlide, room, goBackTo, noteSpot, letGo, back, isAway]
  );

  const scrollerRef = useCallback((el: HTMLElement | Window | null) => setScroller(el instanceof HTMLElement ? el : null), [setScroller]);

  const aimAgain = useCallback((id: string) => {
    const index = shown.current.findIndex((l) => l.id === id);
    if (index < 0) return;
    listAims.current = true;
    vref.current?.scrollToIndex({ index, align: 'center' });
  }, []);

  const aimAt = useCallback(
    (id: string) => {
      aim.current = id;
      if (aimTimer.current) clearTimeout(aimTimer.current);
      aimTimer.current = setTimeout(() => {
        aim.current = null;
        if (scroller.current && scroller.current.scrollTop < OLDER_PX) loadOlder();
        loadNewer();
      }, AIM_MS);
    },
    [loadOlder, loadNewer]
  );

  const reachEnd = useCallback(() => {
    if (isAway()) return loadNewer();
    if (gliding.current) endGlide();
    stopGlide();
    if (!following.current) room.keepSpot(null);
    following.current = true;
    room.setFollowing(true);
  }, [room, stopGlide, endGlide, isAway, loadNewer]);

  const rests = useCallback(() => {
    const el = scroller.current;
    if (!el || following.current || landing.current || aim.current || isAway() || heldAway(el)) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PX) reachEnd();
  }, [isAway, reachEnd]);

  const owesAway = useCallback(() => {
    const el = scroller.current;
    if (!el || !holding.current) return false;
    return el.scrollHeight - el.scrollTop - el.clientHeight - (offPlace(el, holding.current.was) ?? 0) > FOLLOW_PX;
  }, []);

  const holdResized = useCallback((was: Resized, ends?: () => boolean) => {
    const el = scroller.current;
    const list = el?.querySelector<HTMLElement>(ROWS);
    if (!el || !list) return;
    unshift.current?.stop();
    const running = holding.current;
    running?.stop();
    const byHand = !landedOn.current && (handOn(el) || turning(el));
    if (running && !byHand && !turnsFree(el) && !ends?.()) payResized(el, was);
    const done = () => {
      holding.current = null;
      if (cameDown.current) rests();
    };
    holding.current = { was, ends, stop: keepResized(el, list, was, done, () => turnsFree(el), ends) };
  }, [rests]);

  const land = useCallback(
    (id: string) => {
      stopLanding();
      cameDown.current = false;
      const start = performance.now();
      let found = false;
      let calm = 0;
      let rested = start;
      let was: number | null = null;
      let tall = 0;
      let firm = 0;
      let firstSeen = 0;
      let looks = 0;
      let high = 0;
      hand.current = false;
      const beforePaint = new ResizeObserver(() => {
        beforePaint.disconnect();
        const aimed = scroller.current && rowAim(scroller.current, id);
        painted.current = aimed && { id, off: aimed.off };
      });
      unplace.current = () => beforePaint.disconnect();
      const look = () => {
        const el = scroller.current;
        const owes = el && landedOn.current === id && holding.current ? offPlace(el, holding.current.was) : null;
        const row = el && rowAim(el, id, owes ?? 0);
        const off = row ? (painted.current?.off ?? row.off) : null;
        const held = !!el && pressing(el);
        if (held && row?.seen) letGo();
        const now = performance.now();
        looks += 1;
        const late = now - start >= AIM_MS;
        const undrawn = !!el && !row && !held && !hand.current && shown.current.some((l) => l.id === id);
        const still = off !== null && was !== null ? Math.abs(off - was) < 1 : off === was;
        calm = still ? calm + 1 : 0;
        const slip = owes ?? (row && off !== null && calm >= CALM_FRAMES ? row.off - off : 0);
        if (!still) rested = now;
        was = off;
        firm = el?.scrollHeight === tall ? firm + 1 : 0;
        tall = el?.scrollHeight ?? 0;
        if (row) firstSeen ||= now;
        const growing = !!el && (held || hand.current) && firm < CALM_FRAMES && now - (firstSeen || start) < AIM_MS;
        const grew = row && high ? row.high - high : 0;
        high = row?.high ?? high;
        if (el && grew && !aim.current && !hand.current && !held) el.scrollTop += grew / 2;
        if (!found && !growing && (row || late || hand.current || !el)) {
          found = true;
          const near = !el || (!undrawn && !isAway() && (row && !hand.current ? row.gap <= FOLLOW_PX : atEnd(el)));
          landing.current = 0;
          if (near) {
            aim.current = null;
            if (el && !hand.current) {
              forgetScroll(el);
              if (!held) el.scrollTop = el.scrollHeight;
            }
          }
          following.current = near;
          if (near) room.keepSpot(null);
          else noteSpot();
          room.setFollowing(near);
          if (near) {
            stopLanding();
            const check = setTimeout(() => {
              if (el && !hand.current && !rowAim(el, id)?.seen) repin();
            }, REST_MS);
            unplace.current = () => clearTimeout(check);
            return;
          }
        }
        if (el && !hand.current && !held && row?.seen && (late || calm >= CALM_FRAMES)) {
          const by = offCentre(el, id) - slip;
          if (Math.abs(by) > CENTRE_PX) el.scrollTop += by;
        }
        if (!el || (found && (hand.current || (row?.seen ? late || calm >= CALM_FRAMES : now - start >= CHASE_MS && (!undrawn || looks >= CHASE_LOOKS))))) {
          stopLanding();
          if (el && row?.seen) {
            const was = resizedNow(el, slip, 'top', rowOnScreen(el, id, slip));
            dropAim();
            if (!hand.current) {
              landedOn.current = id;
              holdResized(was);
            }
          }
          if (el && cameDown.current && atEnd(el)) reachEnd();
          else noteSpot();
          return;
        }
        if (!hand.current && !held && !row?.seen && now - rested > REST_MS) {
          if (row) el.scrollTop += row.off;
          else aimAgain(id);
          rested = now;
        }
        const list = el.querySelector(ROWS);
        if (list) beforePaint.observe(list);
        landing.current = requestAnimationFrame(look);
      };
      look();
    },
    [room, stopLanding, noteSpot, repin, reachEnd, aimAgain, letGo, dropAim, holdResized, isAway]
  );

  const onScroll = useCallback(
    (e: SyntheticEvent<HTMLElement>) => {
      const el = e.currentTarget;
      noteCut(el);
      const rose = el.scrollTop < lastTop.current - 1;
      lastTop.current = el.scrollTop;
      if (following.current && !gliding.current && rose && userScrolling(el) && el.scrollHeight - el.scrollTop - el.clientHeight > FOLLOW_PX) {
        following.current = false;
        room.setFollowing(false);
        if (performance.now() - endAimed.current < AIM_MS) dropListAim();
      }
      if (el.scrollTop < OLDER_PX) loadOlder();
      loadNewer();
      if (justJoined.current || (toldEarly.current && !owesAway())) rests();
      noteSpot();
    },
    [room, loadOlder, loadNewer, rests, owesAway, noteSpot, dropListAim]
  );

  useLayoutEffect(() => {
    if (following.current && lines.at(-1)?.id !== shown.current.at(-1)?.id) room.keepSpot(null);
    shown.current = lines;
  }, [lines, room]);

  const dropHeld = useCallback(() => {
    holding.current?.stop();
    holding.current = null;
  }, []);

  useLayoutEffect(() => {
    const was = resized.current;
    resized.current = null;
    if (was && !following.current && !aim.current) holdResized(was);
  }, [lines, holdResized]);

  useLayoutEffect(() => {
    const carried = unpaid.current;
    unpaid.current = null;
    const el = scroller.current;
    const list = el?.querySelector<HTMLElement>(ROWS);
    if (!pre.restore || !el || !list || following.current || aim.current || landing.current) return;
    if (holding.current) return holdResized(holding.current.was, holding.current.ends);
    const edge = el.getBoundingClientRect().top;
    const owed = carried?.() ?? 0;
    const row = rowOnScreen(el, landedOn.current, owed) ?? [...list.querySelectorAll('[data-id]')].find((one) => one.getBoundingClientRect().top >= edge);
    if (!row) return;
    const shown = () => row.getBoundingClientRect().top;
    const at = () => shown() - liftOf(list);
    let was = at() - owed;
    let last = was + owed;
    let owes = owed;
    let top = el.scrollTop;
    const margin = () => parseFloat(list.style.marginTop) || 0;
    const spaceAbove = () => (parseFloat(list.style.paddingTop) || 0) + margin();
    let above = spaceAbove();
    const before = margin();
    const tall = el.scrollHeight;
    const head = list.firstElementChild;
    const numberOf = (one: Element | null) => one?.getAttribute('data-index');
    const number = numberOf(head);
    const landed = () => list.firstElementChild !== head || numberOf(head) !== number;
    const follow = () => {
      if (!row.isConnected || landed()) return;
      const now = at();
      const space = spaceAbove();
      const by = el.scrollTop - top - (space - above);
      if (handOn(el) && Math.abs(now - last + by) < Math.abs(by) / 2) was += now - last;
      last = now;
      top = el.scrollTop;
      above = space;
    };
    const early = (added: number) => {
      if (!row.isConnected || (landed() && handOn(el))) return null;
      const byHand = handOn(el) ? el.scrollTop - top - (spaceAbove() - above) : 0;
      const by = at() - was + byHand;
      const grew = Math.abs(by - owed);
      return grew <= 0.5 || grew < added / 2 ? by : null;
    };
    const goes = () => following.current || !!aim.current || landing.current !== 0;
    let frame = 0;
    let held = false;
    let put = false;
    let paid = () => false;
    const seen = new ResizeObserver(() => {
      if (!landed()) {
        owes = early(margin() - before) ?? 0;
        list.style.transform = Math.abs(owes) > 0.5 ? `translateY(${-owes}px)` : '';
        return;
      }
      drawn.disconnect();
      seen.disconnect();
      cancelAnimationFrame(frame);
      const slip = row.isConnected ? at() - was : 0;
      const place = resizedNow(el, slip + liftOf(list), 'top', rowOnScreen(el, landedOn.current, slip + liftOf(list)));
      const hadSpace = margin();
      const hadPaid = corrected(el);
      paid = () => {
        const byScroll = hadPaid - corrected(el);
        return [byScroll, byScroll + margin() - hadSpace].some((by) => Math.abs(by + slip) < Math.abs(slip) / 4);
      };
      owes = slip;
      held = true;
      list.style.transform = `translateY(${-slip}px)`;
      const holds = (from: Resized) => holdResized(from, () => goes() || handOn(el) || turning(el));
      const pay = () => {
        const drop = goes();
        if (!drop && margin()) {
          frame = requestAnimationFrame(pay);
          return;
        }
        list.style.transform = '';
        owes = 0;
        if (!drop && correct(el, slip)) holds(resizedNow(el, 0, 'top', rowOnScreen(el, landedOn.current)));
      };
      frame = requestAnimationFrame(() => {
        put = true;
        if (Math.abs(slip) > 1 && !paid() && Math.abs((at() - was - slip) / slip) < 0.5) return pay();
        list.style.transform = '';
        owes = 0;
        if (margin() || goes()) return;
        const left = offPlace(el, place) ?? 0;
        if (Math.abs(left) > 0.5) correct(el, left);
        holds(place);
      });
    });
    seen.observe(list);
    const drawn = new MutationObserver(() => {
      if (!landed()) return;
      drawn.disconnect();
      seen.unobserve(list);
      seen.observe(list);
    });
    drawn.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-index'] });
    const giveUp = (left: number) => {
      frame = requestAnimationFrame(() => {
        if (left > 0) return giveUp(left - 1);
        put = true;
        owes = 0;
        drawn.disconnect();
        seen.disconnect();
        list.style.transform = '';
      });
    };
    giveUp(5);
    el.addEventListener('scroll', follow, { capture: true, passive: true });
    const stop = () => {
      unshift.current = null;
      el.removeEventListener('scroll', follow, { capture: true });
      drawn.disconnect();
      seen.disconnect();
      cancelAnimationFrame(frame);
      list.style.transform = '';
    };
    const off = () => {
      if (put || !row.isConnected) return 0;
      follow();
      return shown() - was;
    };
    const own = { off, stop };
    unshift.current = own;
    return () => {
      if (unshift.current !== own) return;
      unpaid.current = () => (held ? (paid() ? 0 : owes) : put ? 0 : (early(el.scrollHeight - tall) ?? owes));
      stop();
    };
  }, [pre, holdResized]);

  const unpainted = useCallback((el: HTMLElement, id: string | null) => {
    const last = painted.current;
    if (!landing.current || !last || last.id !== id || Math.abs(last.off) > RIDES_PX) return 0;
    const row = rowAim(el, last.id);
    return row ? row.off - last.off : 0;
  }, []);

  const landHere = useCallback(
    (el: HTMLElement, id: string, rides = true) => {
      if (!landing.current || hand.current || pressing(el) || !rowAim(el, id)?.seen) return false;
      const by = offCentre(el, id);
      dropAim();
      if (rides && Math.abs(by - unpainted(el, id)) > RIDES_PX) el.scrollTop += by;
      landedOn.current = id;
      return true;
    },
    [dropAim, unpainted]
  );

  const placeNow = useCallback(
    (edge: Resized['edge']): Resized | null => {
      const el = scroller.current;
      if (following.current || aim.current) dropHeld();
      if (!el || following.current || (aim.current && !landHere(el, aim.current))) return null;
      const off = (holding.current ? offPlace(el, holding.current.was) : unshift.current?.off() || unpainted(el, landedOn.current)) ?? 0;
      return resizedNow(el, off, edge, rowOnScreen(el, landedOn.current, off));
    },
    [dropHeld, landHere, unpainted]
  );

  useEffect(() => dropHeld, [dropHeld]);

  useEffect(
    () =>
      store.sub(room.resizedAtom, () => {
        const was = placeNow(store.get(room.resizedAtom).edge);
        const el = scroller.current;
        resized.current = was;
        if (el && was && !holding.current && unpainted(el, landedOn.current)) holdResized(was);
        setStays(resized.current?.place[0]?.id);
      }),
    [room, placeNow, unpainted, holdResized]
  );

  useEffect(
    () =>
      beforeEmotesGo(() => {
        const was = landing.current ? null : placeNow('top');
        if (was) holdResized(was);
      }),
    [placeNow, holdResized]
  );

  useInsertionEffect(() => {
    const el = scroller.current;
    if (!pre.cut || !el || following.current || aim.current) return;
    const list = el.querySelector<HTMLElement>(ROWS);
    if (!list) return;
    const place = placeIn(el);
    let left = CUT_FRAMES;
    let frame = 0;
    const beforePaint = new ResizeObserver(() => {
      if (holding.current) return stop();
      if (!following.current && !aim.current && !handOn(el)) backTo(el, place);
    });
    const watch = () => {
      beforePaint.disconnect();
      if (left-- === 0) return;
      beforePaint.observe(list);
      frame = requestAnimationFrame(watch);
    };
    const stop = () => {
      beforePaint.disconnect();
      cancelAnimationFrame(frame);
    };
    watch();
    return stop;
  }, [pre]);

  const wasAway = useRef(away);
  useEffect(() => {
    const joined = wasAway.current && !away;
    wasAway.current = away;
    if (away || joined) justJoined.current = joined;
    if (!away && !joined) return;
    const frame = requestAnimationFrame(() => {
      if (away) loadNewer();
      else rests();
    });
    return () => cancelAnimationFrame(frame);
  }, [away, lines, loadNewer, rests]);

  useEffect(() => stopLanding, [room, stopLanding]);

  useEffect(() => {
    const is = (hand: (el: HTMLElement) => boolean) => () => !!scroller.current && hand(scroller.current);
    const settles = () => {
      const el = scroller.current;
      if (el && aim.current) landHere(el, aim.current, el.scrollTop === lastTop.current);
    };
    return room.watchList({ handOn: is(handOn), held: is(pressing), glides: is(glidesOn), rests: () => (touch ? null : turnEnds(scroller.current)), seen: (holds) => (aim.current && holds(aim.current) ? { first: aim.current, last: aim.current } : seenRows(scroller.current)), draws: (id) => !!scroller.current?.querySelector(`[data-id="${CSS.escape(id)}"]`), settles, touch });
  }, [room, touch, landHere]);

  const channel = useAtomValue(room.channelAtom);
  useLayoutEffect(() => {
    if (scroller.current) forgetScroll(scroller.current);
    dropHeld();
  }, [channel, dropHeld]);

  useEffect(() => {
    const plan = room.takeScrollPlan();
    const v = vref.current;
    if (!v || !plan) return;
    if (plan === 'bottom' || plan === 'smooth') {
      aim.current = null;
      listAims.current = false;
      room.keepSpot(null);
      stopLanding();
    }
    if (plan === 'bottom') {
      following.current = true;
      requestAnimationFrame(() => {
        if (following.current) toBottom();
      });
    } else if (plan === 'smooth') {
      following.current = true;
      stopGlide();
      gliding.current = true;
      glideTimer.current = setTimeout(() => {
        stopGlide();
        if (!following.current) return;
        toBottom();
        endGlide();
      }, GLIDE_MS);
      const el = scroller.current;
      if (el) forgetScroll(el);
      requestAnimationFrame(() => {
        if (!following.current) return;
        if (!el) return;
        glide.current = { at: performance.now(), to: el.scrollHeight - el.clientHeight };
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      });
    } else {
      const id = plan === 'keep' ? aim.current : plan.id;
      const idx = id ? lines.findIndex((l) => l.id === id) : -1;
      if (id && idx >= 0) {
        stopGlide();
        following.current = false;
        aimAgain(id);
        if (plan !== 'keep') {
          room.keepSpot(null);
          aimAt(id);
          land(id);
        }
      } else if (plan !== 'keep') room.setFollowing(following.current);
    }
  }, [room, lines, scrollTick, toBottom, stopGlide, endGlide, aimAgain, aimAt, land, stopLanding]);

  useEffect(
    () => () => {
      resizer.current?.disconnect();
      unhook.current?.();
      stopGlide();
      stopLanding();
      cancelAnimationFrame(snapFrame.current);
      if (restTimer.current) clearTimeout(restTimer.current);
      cancelAnimationFrame(glideFrame.current);
      if (aimTimer.current) clearTimeout(aimTimer.current);
    },
    [stopGlide, stopLanding]
  );

  return (
    <Virtuoso
      key={built}
      ref={vref}
      scrollerRef={scrollerRef}
      className="[@media(hover:hover)_and_(pointer:fine)_and_(min-height:560px)]:data-[back]:overscroll-y-contain md:bg-backgroundSecondary"
      style={{ height: '100%' }}
      data={lines as ChatLine[]}
      firstItemIndex={pre.index}
      initialTopMostItemIndex={back && built === 0 ? { index: back.index, align: 'start' } : { index: Math.max(0, lines.length - 1), align: 'end' }}
      followOutput={false}
      atBottomThreshold={FOLLOW_PX}
      atBottomStateChange={(atBottom) => {
        cameDown.current = atBottom;
        justJoined.current = false;
        toldEarly.current = false;
        const el = scroller.current;
        if (!atBottom) return repin();
        if (landing.current || heldAway(el) || owesAway()) return;
        if (following.current || isAway() || !el || atEnd(el)) reachEnd();
        else toldEarly.current = true;
      }}
      totalListHeightChanged={repin}
      startReached={loadOlder}
      onScroll={onScroll}
      computeItemKey={(_, line) => line.id}
      increaseViewportBy={{ top: OLDER_PX, bottom: 900 }}
      itemContent={(index, kept) => {
        const near = index - pre.index;
        const i = lines[near]?.id === kept.id ? near : lines.findIndex(({ id }) => id === kept.id);
        if (!lines[i]) return <div className="invisible">{rowNode([kept], 0, ctx)}</div>;
        return <div style={{ paddingTop: rowTopPad(lines, i, ctx.shape) }}>{rowNode(lines, i, ctx)}</div>;
      }}
    />
  );
});

export function ChatPanel({
  name,
  channel,
  onChannel,
  headerEnd,
  lineMark,
  lineActions,
  lineMenu,
  embedMod,
  emptyWords = 'nothing yet. say something.',
  className
}: ChatPanelProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const textRef = useRef<ComposerElement | null>(null);
  const linesRef = useRef<HTMLDivElement | null>(null);
  const sendKeepsFocus = useRef(false);
  const room = serverChat(name);
  const lines = useAtomValue(room.visibleLinesAtom);
  const waiting = useAtomValue(room.waitingAtom);
  const covered = useAtomValue(room.coveredAtom);
  const shape = useAtomValue(chatStyleAtom);
  const phase = useAtomValue(room.phaseAtom);
  const draft = useAtomValue(room.draftAtom);
  const pictures = useAtomValue(room.picturesAtom);
  const video = useAtomValue(room.videoAtom);
  const voice = useAtomValue(room.voiceAtom);
  const sending = useAtomValue(room.sendingAtom);
  const replyTo = useAtomValue(room.replyAtom);
  const replied = replyTo?.sealed ? (lines.find((l) => l.id === replyTo.id) ?? replyTo) : replyTo;
  const replyColor = useRoleColors(room)(replyTo?.verified ? replyTo.from : '');
  const deleted = useAtomValue(room.deletedAtom);
  const notice = useAtomValue(room.noticeAtom);
  const sealHold = useAtomValue(room.sealHoldAtom);
  const unlockOn = useAtomValue(shieldUnlockOnAtom);
  const canSend = useAtomValue(room.canSendAtom);
  const me = useAtomValue(meAtom);
  const account = useAtomValue(accountAtom);
  const results = useAtomValue(room.resultsAtom);
  const resultsFor = useAtomValue(room.resultsForAtom);
  const paused = useAtomValue(room.pausedAtom);
  const pinned = useAtomValue(room.pinnedAtom);
  const frame = useIsMobile() ? 'phone' : 'computer';
  const touch = useTouchChat();
  const linesGap = useCallback(() => {
    const el = linesRef.current?.querySelector<HTMLElement>('[data-virtuoso-scroller]');
    return el ? el.scrollHeight - el.scrollTop - el.clientHeight : null;
  }, []);
  const settled = useSettledPause(paused && !pinned, linesGap, touch);
  const behind = useAtomValue(room.behindAtom);
  const scrollTick = useAtomValue(room.scrollAtom);
  const shake = useAtomValue(room.shakeAtom);
  const wait = useCountdown(useAtomValue(room.waitAtom));
  const awaiting = useAtomValue(room.awaitingAnswerAtom);
  const dockRef = useRef<HTMLElement | null>(null);
  const dockHeight = useRef(0);
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    dock.style.minHeight = awaiting ? `${dockHeight.current}px` : '';
    if (awaiting) return;
    const seen = new ResizeObserver(() => {
      dockHeight.current = dock.offsetHeight;
    });
    seen.observe(dock);
    return () => seen.disconnect();
  }, [awaiting]);
  const emotes = useEmoteComplete({ value: draft, onChange: (next, edit) => room.setDraft(next, { ...edit, was: draft }), input: textRef, id: 'chat-emotes', group: name });
  const mentions = useMentionComplete({
    value: draft,
    onChange: (next, edit) => room.setDraft(next, { ...edit, was: draft }),
    input: textRef,
    id: 'chat-mentions',
    emotes,
    ctx: `chat:${name}/${channel}`,
    first: null,
    lines
  });

  const resume = () => {
    const el = linesRef.current?.querySelector<HTMLElement>('[data-virtuoso-scroller]') ?? null;
    if (el) forgetScroll(el);
    room.resume(touch ? smoothOnPhone() : smoothResume(el));
  };
  const attachRef = useRef<AttachHandle | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const showAttachError = setAttachError;
  const shown = useAtomValue(room.channelAtom);
  const shield = useAtomValue(shieldStateAtom);
  const visit = useAtomValue(room.visitAtom);
  const stays = (line: { id: string; sealed?: unknown }, holds: (now: ChatLine) => boolean) => {
    if (deleted.has(lineKey(shown, line.id)) || (line.sealed && shield !== 'ready')) return false;
    const now = lines.find((one) => one.id === line.id);
    if (now) return holds(now) && (!now.sealed || now.lock === 'ok');
    const said = lines.filter((one) => !one.pending);
    const [first, last] = [said[0], said.at(-1)];
    return !first || !last || compareIds(line.id, first.id) < 0 || compareIds(line.id, last.id) > 0;
  };
  const { keeper, host: keptVoice } = useKeptVoice(`${room.key} ${visit} ${me ?? ''}`, (line) => stays(line, (now) => !!now.audio));
  const mediaStays = (line: ShownLine) => {
    const id = String(line.id);
    if (line.pending) return lines.some((one) => one.id === id);
    return stays({ id, sealed: line.sealed }, (now) => now.images.length > 0 || !!now.video);
  };
  const recorder = useChatRecorder(me, shown ? chatTopicOf(`${room.server}/${shown}`) : null, showAttachError, voice !== null, channelUid(room.server, shown));
  const recording = recorder.phase !== 'idle';
  useEffect(() => {
    room.setRecording(recording || recorder.busy());
    return () => room.setRecording(false);
  }, [room, recording, shown]);

  useEffect(() => room.join(), [room, me]);

  useEffect(() => room.showChannel(channel), [room, channel]);

  const landed = useAtomValue(roomNameAtom) === name;
  useEffect(() => (landed && !store.get(room.waitingAtom) ? chatShown(name, () => linesRef.current) : undefined), [landed, name, room, channel, waiting]);

  const { cancel, stop } = recorder;
  useEffect(() => store.sub(accountAtom, cancel), [cancel]);
  const asking = recorder.phase === 'asking';
  useLayoutEffect(() => beforeTurn(asking ? cancel : stop), [asking, cancel, stop]);

  function sendVoice(clip: RecordedClip) {
    if (store.get(accountAtom) !== account || store.get(room.channelAtom) !== shown) return false;
    room.attach.addVoice(clip.blob, clip.durationMs, clip.peaks);
    void room.send();
    return true;
  }

  function sendAll() {
    attachRef.current?.close();
    if (recorder.phase === 'recording') {
      recorder.stopThen(sendVoice);
      return;
    }
    const clip = recorder.phase === 'stopped' ? recorder.clip : null;
    if (!clip) void room.send();
    else if (sendVoice(clip)) recorder.discard();
  }

  function pickVoice() {
    if (!me) openAuthDialog('login');
    else recorder.start();
  }

  useEffect(() => {
    if (replyTo) textRef.current?.focus();
  }, [replyTo]);

  function pickFiles(list: FileList | File[] | null) {
    const { pictures: still, videos } = splitFiles(list ? [...list] : []);
    if (fileRef.current) fileRef.current.value = '';
    const [first] = videos;
    const clip = first && !video ? first : null;
    if (first && (video || videos.length > 1)) showAttachError('one video at a time');
    if (clip) room.addVideo(clip);
    const fit = fitPictures(pictures.length, still.length, MAX_CHAT_IMAGES);
    if (fit.over) showAttachError(`${MAX_CHAT_IMAGES} pictures at most`);
    room.addPictures(still.slice(0, fit.take));
  }

  const composerState: ComposerState =
    me === null
      ? loginState(() => openAuthDialog('login'))
      : sealHold
        ? groupHoldState(sealHold, { setup: () => openShieldSetup(), unlock: () => (unlockOn ? openUnlockSheet() : openUserModal('security')) })
        : READY;
  const stopped = fieldDisabled(composerState);
  const left = MAX_CHAT_CHARS - chars(trimBlankLines(draft));
  const canUpload = !stopped;
  const takeDropped = (files: File[]) => {
    textRef.current?.focus();
    pickFiles(files);
  };
  const deferred = useOfferDrop(takeDropped, canUpload);
  const drop = useFileDrop(canUpload && !deferred ? takeDropped : null);
  const images: AttachImages = {
    pictures,
    video,
    max: MAX_CHAT_IMAGES,
    input: fileRef,
    onRemovePicture: (key) => room.removePicture(key),
    onRetryPicture: (key) => room.attach.retryPicture(key),
    onMovePicture: (key, to) => room.attach.movePicture(key, to),
    onRemoveVideo: () => room.removeVideo(),
    onRetryVideo: () => room.attach.retryVideo()
  };
  const voiceNote: AttachVoice = {
    recorder,
    pending: voice,
    onStart: pickVoice,
    onSend: sendVoice,
    onRemove: () => room.attach.removeVoice(),
    onRetry: () => room.attach.retryVoice()
  };

  const panel = (
    <aside
      id="chat"
      data-card-beside=""
      data-phase={phase}
      data-room={room.key}
      className={panelClassName(cn('relative flex min-h-[320px] flex-col bubble:border-transparent', className))}
      {...drop.handlers}
      onPaste={canUpload ? (e) => pasteFiles(e, pickFiles) : undefined}
    >
      <header className="flex items-center justify-between gap-3 border-b border-primaryStroke px-3 py-1.5 text-sm bubble:border-transparent max-md:sr-only">
        <span id="channel" className="truncate font-semibold">
          {`#${channel}`}
        </span>
        <span className="flex min-w-0 items-center gap-3">{headerEnd}</span>
      </header>

      <div className={cn('relative flex min-h-0 flex-1 flex-col', covered && 'invisible')}>
        <div className={cn('relative flex min-h-0 flex-1 flex-col', results && 'invisible')}>
          <div
            id="chat-lines"
            ref={linesRef}
            data-channel={shown}
            role="log"
            aria-live="polite"
            data-style={shape}
            onKeyDown={(e) => {
              if (!paused || !isEndKey(e)) return;
              e.preventDefault();
              resume();
            }}
            className={cn(
              'min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1 text-sm [overflow-anchor:none]',
              '[@media(hover:hover)_and_(pointer:fine)]:[&:has(>[data-virtuoso-scroller]:not([data-back]))]:overscroll-y-auto',
              shape === 'bubbles' ? 'leading-tight' : 'leading-snug',
              !waiting && lines.length === 0 && 'flex flex-col'
            )}
          >
            {waiting && <ChatSkeleton shape={shape} />}
            {!waiting && lines.length === 0 && (
              <div className={cn('flex flex-1 flex-col', shape === 'log' ? 'gap-1' : shape === 'bubbles' ? 'gap-px' : 'gap-0.5')}>
                <ChatEmpty>{emptyWords}</ChatEmpty>
              </div>
            )}
            {!waiting && lines.length > 0 && (
              <KeepVoices.Provider value={keeper}>
                <ChatLog
                  key={frame}
                  room={room}
                  lines={lines}
                  scrollTick={scrollTick}
                  lineMark={lineMark}
                  lineActions={lineActions}
                  lineMenu={lineMenu}
                  embedMod={embedMod}
                  replies={!!me}
                  reacts
                  jumps
                />
              </KeepVoices.Provider>
            )}
          </div>
          <ScrollFades target={linesRef} bottom={touch || !paused} />
          {touch ? (
            <ChatLatestButton id="chat-latest" shown={(settled || pinned) && !results} count={behind} onResume={resume} />
          ) : (
            <ChatPausedBar id="chat-latest" paused={paused && !results} count={behind} onResume={resume} />
          )}
        </div>

        {results && (
          <SearchResults id="chat-results" label={resultsFor} count={results.length} onClose={() => room.clearResults()} className="absolute inset-0 text-sm">
            {results.map((line) => {
              const elsewhere = line.channel !== undefined && line.channel !== channel ? line.channel : null;
              return (
                <SearchHit
                  key={line.id}
                  id={line.id}
                  at={line.at}
                  attrs={{ 'data-channel': line.channel }}
                  before={elsewhere !== null && <span className="mr-1.5 text-textTertiary">#{elsewhere}</span>}
                  who={<span className="font-semibold text-primaryBlue">{line.from}</span>}
                  text={line.text}
                  images={line.images.length}
                  video={!!line.video}
                  audio={!!line.audio}
                  onClick={() => {
                    if (elsewhere !== null) onChannel?.(elsewhere);
                    room.clearResults();
                    void room.openLine(line.id, line.channel);
                  }}
                />
              );
            })}
          </SearchResults>
        )}
        {keptVoice}
      </div>

      <footer ref={dockRef} data-dock data-attach-dock="" className={cn('border-t border-primaryStroke p-2 bubble:border-transparent bubble:md:p-[7px]', awaiting && 'flex flex-col justify-end')}>
        <label htmlFor="chat-text" className="sr-only">
          your message
        </label>
        {replyTo && replied && (
          <div
            id="chat-replying"
            data-reply-to={replyTo.id}
            className="mb-1.5 flex items-center gap-2 border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs"
          >
            <span className="min-w-0 flex-1 truncate text-textSecondary">
              replying to{' '}
              {deleted.has(lineKey(channel, replyTo.id)) ? (
                <DeletedMessage />
              ) : (
                <>
                  <span className={cn('font-semibold', !replyColor && 'text-textPrimary')} style={replyColor ? { color: replyColor } : undefined}>
                    {replyTo.from}
                  </span>
                  <span className="sr-only">: {quoteWords({ text: replied.text, images: replied.images.length, video: !!replied.video, audio: !!replied.audio })}</span>
                </>
              )}
            </span>
            <Tooltip content="cancel reply">
              <button
                type="button"
                id="chat-reply-cancel"
                aria-label="cancel reply"
                className="flex h-6 w-6 shrink-0 items-center justify-center text-textTertiary hover:text-textPrimary max-md:h-11 max-md:w-11"
                onClick={() => {
                  room.setReply(null);
                  textRef.current?.focus();
                }}
              >
                <RiCloseLine aria-hidden size={14} />
              </button>
            </Tooltip>
          </div>
        )}
        <AttachPanel
          id="chat-picture"
          images={images}
          voice={voiceNote}
          over={drop.over}
          locked={stopped}
        />
        <ComposerSlot
          id="chat"
          state={composerState}
          flash={notice}
          onFlashClear={() => room.clearNotice()}
          empty={!draft}
          count={left}
          countId="chat-left"
          placeholder="comment"
          className={cn('flex items-end gap-2', PILL, 'bubble:has-[[data-composer][data-multi]]:rounded-card')}
          slotClassName={cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
          sendClassName={SEND_SQUARE}
          actionClassName={cn(INPUT_BUTTON, 'h-8 shrink-0 py-0 text-sm', FIELD_BUTTON)}
          fieldClassName={FIELD_TAP}
          lead={
            <input ref={fileRef} id="chat-picture-file" type="file" accept={ATTACH_ACCEPT} multiple className="hidden" onChange={(e) => pickFiles(e.target.files)} />
          }
          lists={
            <>
              {emotes.list}
              {mentions.list}
            </>
          }
          attach={
            <AttachMenu
              key={frame}
              id="chat-picture"
              handle={attachRef}
              className={cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
              images={images}
              voice={voiceNote}
              composer={textRef}
              group={name}
              error={attachError}
              onError={setAttachError}
            />
          }
          field={(slot) => (
            <ChatTextBox
              ref={textRef}
              id="chat-text"
              value={draft}
              {...mentions.box}
              onChange={(e) => {
                room.setDraft(e.target.value, e);
                mentions.box.onSelect(e);
                room.clearNotice();
              }}
              onKeyDown={(e) => {
                if (mentions.box.onKeyDown(e)) return;
                if (e.key === 'Escape' && replyTo && !shouldIgnore(e.nativeEvent)) {
                  e.preventDefault();
                  e.stopPropagation();
                  room.setReply(null);
                  return;
                }
                if (!isSendKey(e)) return;
                e.preventDefault();
                if (!stopped && !e.repeat) sendAll();
              }}
              disabled={slot.disabled}
              aria-describedby={slot['aria-describedby']}
              aria-invalid={slot['aria-invalid']}
              data-shake={slot['data-shake']}
              placeholder={slot.placeholder}
              aria-label={me ? `comment as ${me}` : 'comment'}
              autoComplete="off"
              emoteGroup={name}
              className={cn(INPUT, 'min-h-8 min-w-0 flex-1 text-sm', IN_PILL, slot.className)}
            />
          )}
          send={
            <Tooltip content={wait > 0 ? `${CHAT_TIER.words}. the next in ${waitWords(wait)}` : 'send'}>
              <Button
                id="chat-send"
                variant={wait > 0 ? 'danger' : 'primary'}
                className={cn(
                  'h-8 shrink-0 py-0 text-sm tabular-nums max-md:text-[length:max(1rem,16px)]',
                  FIELD_BUTTON,
                  wait > 0 ? 'px-4 max-md:min-w-10 bubble:max-md:min-w-8' : cn('w-8 px-0', FIELD_BUTTON_SQUARE)
                )}
                aria-label={wait > 0 ? undefined : 'send'}
                disabled={!canSend || stopped || left < 0}
                aria-busy={sending || undefined}
                data-wait={wait > 0 ? wait : undefined}
                onPointerDown={(e) => {
                  sendKeepsFocus.current = e.pointerType !== 'mouse' && document.activeElement === textRef.current;
                  keepFocus(e);
                }}
                onClick={() => {
                  sendAll();
                  if (sendKeepsFocus.current) textRef.current?.focus();
                  sendKeepsFocus.current = false;
                }}
              >
                {wait > 0 ? (
                  <span key={shake} className="inline-block motion-safe:animate-shake">
                    {waitWords(wait)}
                  </span>
                ) : sending ? (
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
      </footer>
      <DropTarget id="chat-drop" shown={drop.over} />
    </aside>
  );
  return (
    <MediaPlace name={`${room.key} ${visit} ${account}`} stays={mediaStays}>
      {panel}
    </MediaPlace>
  );
}
