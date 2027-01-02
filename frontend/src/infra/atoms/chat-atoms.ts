import { atom, type Atom, type PrimitiveAtom } from 'jotai';

import { api, channelChanged, type GroupBadge, type GroupLines, linesInTime, messageOf, type PinnedLine, statusOf, textInPieces } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { accountAtom, idOfThisLogin, mayRecover, meAtom, onNobody, openAuthDialog, signOutIfGone, surelyNobody, untilViewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { shieldLocksAtom, shieldStateAtom } from '@/infra/atoms/shield-state';
import type { LineSpot } from '@/infra/keep-place';
import { chatErrorAction } from '@/infra/session-check';
import { encodeEmotes, tokensAsTyped } from '@/infra/emotes';
import { writerChanged } from '@/infra/page-account';
import { anyAttached, attachedKeys, type Attached, attachError, Attachments, idsOf, isPictureRefusal, MAX_CHAT_IMAGES, refusedPictures, releaseAttached, type Sealing, settledAttached, sizesOfPictures, wordsOf } from '@/infra/chat-attach';
import type { ChatAudio } from '@/infra/chat-audio';
import { saidAs } from '@/infra/chat-said';
import { HAND_LINES, LEFT_LINES, linesToKeep, MOST_LINES, olderToDrop, type Seen, WINDOW_LINES } from '@/infra/chat-window';
import { trimBlankLines } from '@/infra/code-text';
import type { ChatVideo } from '@/infra/chat-video';
import { kept, looked, press } from '@/infra/press';
import { tellEnd } from '@/infra/refusal-told';
import { acquireTopic, listenTopic, onRtFrame, onRtPhase, onRtResume, pressTopic, rtAsk, rtFill, rtFresh, rtHolds, rtIdentify } from '@/infra/rt/client';
import { rtPerfAnswer, rtPerfBegin, rtPerfMark, rtPerfSay } from '@/infra/rt/perf';
import type { Release } from '@/infra/rt/refs';
import { type Answer, type Ask, channelOf, chatTopicOf, compareIds, isLineId, type RtFrame, type Subbed } from '@/infra/rt/wire';
import { store } from '@/infra/store';
import { noticeVpn, VPN_WORDS } from '@/infra/vpn';
import { whileHidden } from '@/infra/while-hidden';
import { fromWire } from '@/infra/chat-wire';
import { clampWords, type ComposerFlash, FLASH_MS as NOTICE_MS, type SealHold } from '@/infra/composer-state';
import { forgetPictures } from '@/infra/forget-pictures';
import { type Change, type Late, LateChanges } from '@/infra/late-changes';
import { type Lines, linesCovered } from '@/infra/lines-covered';
import { lastLogin } from '@/infra/login-mark';
import { type LinkEmbed, linkEmbedOf } from '@/infra/link-embed';
import { lockedLine, type SealedState } from '@/infra/shield/dm-logic';
import { BOX_REST_MS, type BoxedLine, type Edit, type FailedLine, failedLinesAtom, holdingNames, holdNames, keepFailed, leftVoicesAtom, markEdit, type Marked, moveFailed, nameNow, nextTurn, placeKept, takeFailed, typedSince, voiceWaits } from '@/infra/failed-lines';
import { boxCloses, boxOpens, closedWordsSent, readBoxes, type TypedWords } from '@/infra/reload-words';
import { holdsKey, keepKey, letGo, newKey, ownKey, type SendKey, takeKey } from '@/infra/send-key';
import { CHANNEL_COOLDOWN, isWriter, movedWait, NO_WAITS, type SendWaits, type ServerWaits, settledWaits, waitIn, withWait, type Writer } from '@/infra/send-waits';
import type { SealedMedia } from '@/infra/shield/inner';
import type { PictureSizes } from '@/infra/picture-size';
import { applyReaction, chipSpace, type Reaction, reacted, redoReaction } from '@/shared-components/reaction-list';

export interface ChatLine {
  id: string;
  from: string;
  text: string;
  verified: boolean;
  groups: GroupBadge[];
  avatar: number | null;
  oauth_verified?: boolean;
  has_page?: boolean;
  at: number;
  image?: string | null;
  images: string[];
  sizes?: PictureSizes;
  video?: ChatVideo | null;
  audio?: ChatAudio;
  channel?: string;
  reply?: ChatReply;
  mentions?: string[];
  reactions?: Reaction[];
  embed?: LinkEmbed | null;
  pending?: 'sending' | 'failed';
  sealed?: unknown;
  fromId?: string;
  lock?: SealedState;
  sealedMedia?: SealedMedia;
  embedHidden?: boolean;
  quotes?: string;
}

export interface SealedPage {
  lines: ChatLine[];
  next: string | null;
}

type Mark = Pick<ChatLine, 'id' | 'at' | 'sealed'>;

export interface SealHooks {
  send: (channel: string, text: string, reply: ChatLine | null, taken: Attached, key: string, as: string) => Promise<string | null>;
  older: (channel: string, before: string) => Promise<SealedPage>;
  newest: (channel: string) => Promise<SealedPage>;
  newer: (channel: string, after: string) => Promise<ChatLine[]>;
  around: (channel: string, id: string) => Promise<SealedPage>;
  open: (lines: ChatLine[]) => void;
  gone?: (channel: string, id: string) => void;
  react: (channel: string, line: ChatLine, emoji: string, on: boolean, as: string) => void;
  sealing: () => Sealing | null;
  renew: (channel: string) => void;
}

export interface ChatReply {
  id: string;
  from?: string;
  text?: string;
  gone?: boolean;
  verified?: boolean;
  avatar?: number | null;
  images?: number;
  video?: boolean;
  audio?: boolean;
}

export type ChatPhase = 'off' | 'connecting' | 'open' | 'closed';

export const MAX_CHAT_CHARS = 1500;
export { MAX_CHAT_IMAGES };
const FAILED_SHOWN_MS = 6000;
const HELD_BACK_MS = 500;
const JOIN_FIRST = 'join the group first';
const NO_SUCH_LINE = 'no such line';
const UNANSWERED = new Set(['no answer', 'chat is down']);
const RETRY_SEND_MS = 5000;
const OLDER_PAGE = 50;
const NEWEST_PAGE = 100;
const FIRST_SEALED = 's0';
const FIT_MS = 100;
const MINE_KEPT = 200;
const SAID_AWAY = 10;
const OLDER_RETRY_MS = 3000;
const LEAVE_MS = 100;
const FOLLOW_REST_MS = 500;
const FOLLOW_SPREAD_MS = 2000;

let asks = 0;

export interface AskedAt {
  order: number;
  held: Map<string, Set<string>>;
}

interface Asked extends AskedAt {
  late: Late<ChatLine>;
  tag?: string | null;
}

interface Seam {
  last: string;
  after: number;
}

interface Fresh extends Asked {
  pages: Record<string, ChatLine[]>;
  first: boolean;
}

interface ChatPage {
  lines: ChatLine[];
  keptFrom?: string;
}

interface Doubts {
  ids: string[];
  short: boolean;
  first: boolean;
  missed: string[];
}

function chatPath(room: string): string {
  return room
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

const justAfter = (id: string) => id.replace(/\d+$/, (seq) => String(Number(seq) + 1));
const latestPath = (name: string) => `/chat/${chatPath(name)}/before`;

const EVERY_CHANNEL = '*';
export const chatChannelAtom = atom('');
export const chatShownAtom = atom('');

let shownLines: Lines | undefined;

export function chatShown(server: string, lines?: Lines): () => void {
  shownLines = lines;
  store.set(chatShownAtom, server);
  return () => {
    if (shownLines !== lines) return;
    shownLines = undefined;
    store.set(chatShownAtom, '');
  };
}

export const chatCovered = () => shownLines !== undefined && linesCovered(shownLines, store.get(chatChannelAtom));

export const CHAT_TIER = { burst: 3, window: 10_000, words: '3 lines in 10 seconds' };

const NOTICE_WORDS: Record<string, string> = {
  cooldown: 'your role has a cooldown between lines',
  [CHANNEL_COOLDOWN]: 'this channel has a cooldown between lines',
  'timed out': 'you are timed out here',
  'no such line': 'that line is gone, reply not sent',
  'subscribe to the topic first': JOIN_FIRST,
  'you are banned from this chat': 'you are banned from this chat'
};
const REACT_WORDS: Record<string, string> = {
  'no such line': 'that line is gone',
  'timed out': 'you are timed out here',
  'you are banned from this chat': 'you are banned from this chat',
  'too many reactions': 'that line is full of reactions'
};
const FLASH_MS = 1600;

type ScrollPlan = 'bottom' | 'smooth' | 'keep' | { id: string } | null;

type Wire = {
  type?: string;
  error?: string;
  code?: string;
  wait?: number;
  emoji?: string;
  who?: string;
  on?: boolean;
  react?: string;
} & Partial<ChatLine>;

type Box = { text: string; reply: ChatLine | null } & Attached;
interface ChannelBook {
  uidOf: (server: string, channel: string) => string | undefined;
  nameNow: (server: string, uid: string) => Promise<string | undefined>;
}

let book: ChannelBook | null = null;

export function keepChannelBook(kept: ChannelBook) {
  book = kept;
}

type InFlight = { key: string; sending: SendKey } & Omit<BoxedLine, 'key'> & Box;

interface Pressed extends Marked {
  who: string;
  asking: boolean;
  channel: string;
  uid?: string;
  turn: number;
  text: string;
  reply: ChatLine | null;
  keys: ReadonlySet<string>;
  key: string | null;
  after: string | null;
  seal: SealHooks | null;
  held: Attached | null;
  topic: Release | null;
  uploading: boolean;
  edited: boolean;
  due: boolean;
}

interface Parked extends Pick<Pressed, 'who' | 'channel' | 'uid' | 'turn' | 'text' | 'reply'> {
  held: Attached;
}

interface RtHold {
  topic: string;
  release: Release;
  offs: (() => void)[];
  synced: boolean;
}

export interface ShownList {
  handOn: () => boolean;
  held: () => boolean;
  glides: () => boolean;
  seen: (holds: (id: string) => boolean) => Seen | null;
  draws?: (id: string) => boolean;
  rests?: () => Promise<void> | null;
  settles?: () => void;
  touch: boolean;
}

const NO_LIST: ShownList = { handOn: () => false, held: () => false, glides: () => false, seen: () => null, touch: false };

const EVICTED_WORDS = 'too many chats open. close one';

export function chars(text: string): number {
  return [...text].length;
}

const rooms = new Map<string, ChatRoom>();
readBoxes({ owner: idOfThisLogin, typed: () => [...rooms.values()].flatMap((room) => room.typedWords()) });
const mineIn = new Map<string, Set<string>>();

function mineOf(key: string): Set<string> {
  let mine = mineIn.get(key);
  if (!mine) mineIn.set(key, (mine = new Set()));
  return mine;
}

function pressChat(topic: string) {
  if (rtHolds(topic)) return;
  rtPerfBegin(topic, 'press');
  pressTopic(topic);
}

export function warmServerChat(server: string) {
  pressChat(chatTopicOf(`${server}/${EVERY_CHANNEL}`));
}

let shownServer: string | null = null;

function chatRoomKey(server: string): string {
  return `${server}/${EVERY_CHANNEL}`;
}

function coversAll(pages: Record<string, ChatLine[]>, held: Map<string, Set<string>>): boolean {
  return [...held].every(([name, ids]) => {
    const first = pages[name]?.[0]?.id;
    return [...ids].every((id) => first !== undefined && compareIds(id, first) >= 0);
  });
}

export function linesAskedNow(server: string): AskedAt {
  return { order: ++asks, held: findServerChat(server)?.heldNow() ?? new Map() };
}

export function serverChat(server: string): ChatRoom {
  const key = chatRoomKey(server);
  let room = rooms.get(key);
  if (!room) {
    room = new ChatRoom(key, server);
    rooms.set(key, room);
  }
  return room;
}

export const lineKey = (channel: string, id: string) => `${channel}/${id}`;

const shutLine = (line: ChatLine): ChatLine => {
  const shut = lockedLine(line);
  return shut !== line && line.reply ? { ...shut, quotes: line.reply.id } : shut;
};

const spaceOf = ({ lock, embed, reactions }: ChatLine) => `${lock} ${!!embed} ${chipSpace(reactions)}`;

const shutLines = (lines: ChatLine[]) => (lines.some((l) => shutLine(l) !== l) ? lines.map(shutLine) : lines);

type Owed = 'room' | 'lines';

export class ChatRoom {
  readonly key: string;
  readonly server: string;

  readonly phaseAtom: PrimitiveAtom<ChatPhase> = atom<ChatPhase>('off');
  readonly linesAtom: PrimitiveAtom<ChatLine[]> = atom<ChatLine[]>([]);
  readonly loadedAtom: PrimitiveAtom<boolean> = atom(false);
  private readonly awaitedAtom: PrimitiveAtom<ReadonlyMap<string, number>> = atom<ReadonlyMap<string, number>>(new Map());
  readonly waitingAtom: Atom<boolean> = atom(
    (get) => (!get(this.loadedAtom) || get(this.awaitedAtom).has(get(this.channelAtom))) && get(this.linesAtom).length === 0
  );
  readonly owedAtom: PrimitiveAtom<ReadonlySet<Owed>> = atom<ReadonlySet<Owed>>(new Set<Owed>());
  private readonly openedAtom: PrimitiveAtom<ReadonlySet<string>> = atom<ReadonlySet<string>>(new Set<string>());
  private readonly closedAtom: PrimitiveAtom<ReadonlySet<string>> = atom<ReadonlySet<string>>(new Set<string>());
  private readonly countingAtom: PrimitiveAtom<boolean> = atom(false);
  readonly coveredAtom: Atom<boolean> = atom((get) => {
    if (get(this.owedAtom).size === 0) return false;
    const channel = get(this.channelAtom);
    return get(viewerUnsureAtom) || get(this.closedAtom).has(channel) || (get(this.countingAtom) && !get(this.openedAtom).has(channel));
  });
  readonly draftAtom: PrimitiveAtom<string> = atom('');
  readonly attach: Attachments = new Attachments(
    () => 'group',
    (text) => this.showNotice(text),
    () => this.seal?.sealing() ?? null
  );
  seal: SealHooks | null = null;
  openToAll: boolean | null = null;
  private outsider: string | null = null;
  private wasTyped: TypedWords[] = [];
  readonly sealHoldAtom: PrimitiveAtom<SealHold | null> = atom<SealHold | null>(null);
  readonly sealedAtom: PrimitiveAtom<boolean> = atom(false);
  private sealNext = new Map<string, string | null>();
  readonly picturesAtom = this.attach.picturesAtom;
  readonly videoAtom = this.attach.videoAtom;
  readonly voiceAtom = this.attach.voiceAtom;
  readonly readyIdsAtom = this.attach.readyIdsAtom;
  readonly sendingAtom: PrimitiveAtom<boolean> = atom(false);
  readonly noticeAtom: PrimitiveAtom<ComposerFlash | null> = atom<ComposerFlash | null>(null);
  private readonly waitsAtom: PrimitiveAtom<SendWaits> = atom<SendWaits>(NO_WAITS);
  readonly waitAtom: Atom<number> = atom((get) => waitIn(get(this.waitsAtom), this.placeOf(get(this.channelAtom)), get(meAtom)));
  readonly shakeAtom: PrimitiveAtom<number> = atom(0);
  readonly resultsAtom: PrimitiveAtom<ChatLine[] | null> = atom<ChatLine[] | null>(null);
  readonly resultsForAtom: PrimitiveAtom<string> = atom('');
  readonly pinnedAtom: PrimitiveAtom<boolean> = atom(false);
  readonly behindAtom: PrimitiveAtom<number> = atom(0);
  readonly pausedAtom: PrimitiveAtom<boolean> = atom(false);
  readonly scrollAtom: PrimitiveAtom<number> = atom(0);
  readonly pendingAtom: PrimitiveAtom<ChatLine[]> = atom<ChatLine[]>([]);
  private readonly heldBackAtom: PrimitiveAtom<ReadonlySet<string>> = atom<ReadonlySet<string>>(new Set<string>());
  readonly awaitingAnswerAtom: Atom<boolean> = atom((get) => get(this.heldBackAtom).size > 0);
  readonly channelAtom: PrimitiveAtom<string> = atom('');
  readonly visitAtom = atom(0);
  readonly replyAtom: PrimitiveAtom<ChatLine | null> = atom<ChatLine | null>(null);
  readonly deletedAtom: PrimitiveAtom<ReadonlySet<string>> = atom<ReadonlySet<string>>(new Set<string>());
  private readonly deleting = new Map<string, string>();
  readonly flashAtom: PrimitiveAtom<string | null> = atom<string | null>(null);
  readonly resizedAtom: PrimitiveAtom<{ edge: 'top' | 'bottom' }> = atom<{ edge: 'top' | 'bottom' }>({ edge: 'top' });
  readonly late = new LateChanges<ChatLine>();

  readonly visibleLinesAtom: Atom<ChatLine[]>;
  private readonly emptyAtom: Atom<boolean>;
  readonly canSendAtom: Atom<boolean>;

  private joins = new Set<symbol>();
  private me: string | null | undefined = null;
  private account = 0;
  private rt: RtHold | null = null;
  private leaving: ReturnType<typeof setTimeout> | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private bucket: { tokens: number; at: number };
  private inFlight: InFlight[] = [];
  private sent = 0;
  private acked = new Map<string, string>();
  private readonly mine: Set<string>;
  private back: BoxedLine | null = null;
  private since = 0;
  private sealedOut = new Set<InFlight>();
  private moving = new Set<InFlight>();
  private pressed: Pressed | null = null;
  private stillShown: (Marked & { text: string })[] = [];
  private carried: Pressed[] = [];
  private parked: Parked[] = [];
  private releaseNames: (() => void) | null = null;
  private resters = new Set<() => void>();
  private recording = false;
  private resting: ReturnType<typeof setTimeout> | null = null;
  private unwatch: (() => void) | null = null;
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private wasOpen = false;
  private uncheckedTo = 0;
  private unchecked: GroupLines | undefined;
  private landed = 0;
  private filed = new Map<string, number>();
  private freshAsk = 0;
  private freshTo = 0;
  private owedFrom = 0;
  private readonly later = whileHidden(() => void this.catchUp());
  private readonly freshAgain = askAgain(
    () => void this.fillGap(),
    () => store.get(this.phaseAtom) === 'open' && store.get(this.loadedAtom)
  );

  private readonly newestAgain = askAgain(
    () => void this.loadNewest(this.channel),
    () => store.get(this.phaseAtom) === 'open' && this.unheld.has(this.channel)
  );

  private followed = false;
  private followCheck: ReturnType<typeof setTimeout> | null = null;

  private doubts = new Map<string, Doubts>();
  private doubtRun = {};
  private readonly hiding = new Set<Change<ChatLine>>();
  private readonly doubtAgain = askAgain(
    () => void this.checkDoubts(),
    () => store.get(this.phaseAtom) === 'open'
  );

  private scrollPlan: ScrollPlan = null;
  private following = true;
  private spot: LineSpot | null = null;
  private olderBusy = false;
  private olderEdge: { id?: string } = {};
  private checks = 0;
  private noMoreOlder = false;
  private olderRetryAt = 0;
  private newerBusy = false;
  private newerEdge: { id?: string } = {};
  private newerRetryAt = 0;
  private grew: 'older' | 'newer' = 'newer';
  private fitting: ReturnType<typeof setTimeout> | null = null;
  private list: ShownList = NO_LIST;
  private pinned = false;
  private newest: Mark | null = null;
  private newestPlain: string | undefined;
  private goesDown = false;
  private saidAway: ChatLine[] = [];
  private hears = new Set<{ channel: string; lines: ChatLine[] }>();
  private newestAsks = new Map<string, { work: Promise<boolean> }>();
  private unheld = new Set<string>();
  private life = {};
  private unread = new Set<string>();
  private readTo: Mark | null = null;

  private tails = new Map<string, ChatLine[]>();
  private seams = new Map<string, Seam>();
  private uids = new Map<string, string>();
  private putAway = new Set<string>();
  private shut = false;
  private channel = '';
  private searching: { q: string } | null = null;

  constructor(key: string, server: string) {
    this.key = key;
    this.server = server;
    this.mine = mineOf(key);
    this.bucket = { tokens: CHAT_TIER.burst, at: Date.now() };
    const lines = this.linesAtom;
    const pending = this.pendingAtom;
    const heldBack = this.heldBackAtom;
    const away = this.pinnedAtom;
    const shownChannel = this.channelAtom;
    this.visibleLinesAtom = atom((get) => {
      const shown = get(lines);
      const here = get(shownChannel);
      if (get(away)) return shown;
      const unseen = get(heldBack);
      const mine = get(pending).filter((line) => (line.channel ?? this.channel) === here && !unseen.has(line.id));
      return mine.length > 0 ? [...shown, ...mine] : shown;
    });
    const draft = this.draftAtom;
    const attached = this.attach.anyAtom;
    const sending = this.sendingAtom;
    const reply = this.replyAtom;
    this.emptyAtom = atom((get) => !get(draft) && !get(attached) && !get(reply));
    const phase = this.phaseAtom;
    const sealed = this.sealedAtom;
    this.canSendAtom = atom((get) => {
      const length = chars(trimBlankLines(get(draft)));
      return !get(sending) && (get(phase) === 'open' || get(sealed)) && !!get(meAtom) && length <= MAX_CHAT_CHARS && (length > 0 || get(attached));
    });
  }

  join(): () => void {
    const token = Symbol(this.key);
    this.joins.add(token);
    if (!rooms.has(this.key)) rooms.set(this.key, this);
    this.wasTyped = boxOpens(this.key) ?? this.wasTyped;
    if (this.leaving) clearTimeout(this.leaving);
    this.leaving = null;
    this.unwatch ??= this.watchBox();
    this.open();
    this.takeIn();
    this.refill();
    return () => this.leave(token);
  }

  private watchBox(): () => void {
    const offs = [
      store.sub(this.emptyAtom, () => {
        if (!store.get(this.emptyAtom)) return;
        this.back = null;
        this.refillSoon();
      }),
      store.sub(leftVoicesAtom, () => {
        if (!this.voiceWaits()) this.refillSoon();
      }),
      store.sub(shieldStateAtom, () => this.takeParked())
    ];
    return () => offs.forEach((off) => off());
  }

  private voiceWaits(): boolean {
    return voiceWaits(store.get(meAtom) ?? '', this.placeOf(this.channel));
  }

  private leave(token: symbol) {
    if (!this.joins.delete(token) || this.joins.size > 0 || this.leaving) return;
    this.searching = null;
    this.leaving = setTimeout(() => {
      this.leaving = null;
      if (this.joins.size === 0) this.close();
    }, LEAVE_MS);
  }

  open() {
    const me = store.get(meAtom);
    if (this.rt && (me === undefined || me === this.me)) return;
    if ((this.pressed ?? this.back)?.who !== me && !this.onlyRenamed()) this.unbox();
    this.hangUp();
    this.bucket = { tokens: CHAT_TIER.burst, at: Date.now() };
    this.connect();
  }

  private onlyRenamed(): boolean {
    return typeof this.me === 'string' && this.account === store.get(accountAtom) && !this.pressed && !this.back;
  }

  reconnect() {
    if (this.joins.size === 0) return;
    const reached = this.hangUp(store.get(meAtom) === this.me);
    this.bucket = { tokens: CHAT_TIER.burst, at: Date.now() };
    this.connect();
    if (reached) void this.fillGap();
  }

  pickUp() {
    if (this.rt) this.followChannel();
    else this.reconnect();
  }

  private hangUp(keepPlace = false, error: string | null = null): boolean {
    this.dropRt();
    this.later.drop();
    this.settle('lines');
    const reached = new Set(this.acked.values());
    this.acked.clear();
    for (const sent of this.inFlight.splice(0)) {
      if (!reached.has(sent.key)) {
        this.restore(sent, error);
        continue;
      }
      releaseAttached(sent);
      this.dropPending(sent.key);
    }
    if (!keepPlace) {
      const { pinned, channel } = this;
      if (pinned) this.seams.delete(channel);
      this.life = {};
      this.newestAsks.clear();
      this.newestAgain.stop();
      this.resetHistory();
      if (pinned && this.seal) {
        this.swapLines([]);
        this.sealNext.delete(channel);
        this.seal.renew(channel);
      }
    }
    this.markSeams();
    this.hideResults();
    store.set(this.phaseAtom, 'off');
    return reached.size > 0;
  }

  private close() {
    boxCloses(this.key, this.typedWords());
    this.unbox();
    this.park();
    this.unpark();
    if (this.outside()) this.dropParked();
    this.openToAll = null;
    this.outsider = null;
    this.wasTyped = [];
    for (const out of this.carried) out.topic ??= acquireTopic(this.every);
    this.hangUp();
    this.unwatch?.();
    this.unwatch = null;
    if (this.resting) clearTimeout(this.resting);
    this.swapLines([]);
    for (const tail of this.tails.values()) forgetPictures(tail);
    if (this.deleting.size === 0) store.set(this.deletedAtom, new Set<string>());
    this.readTo = null;
    store.set(this.loadedAtom, false);
    store.set(this.awaitedAtom, new Map());
    store.set(this.draftAtom, '');
    this.attach.clear();
    store.set(this.sendingAtom, false);
    store.set(this.replyAtom, null);
    store.set(this.flashAtom, null);
    this.clearNotice();
    store.set(this.waitsAtom, NO_WAITS);
    store.set(this.pendingAtom, []);
    store.set(this.heldBackAtom, new Set<string>());
    this.me = null;
    this.tails = new Map();
    this.seams.clear();
    this.filed.clear();
    this.uids.clear();
    this.sealNext.clear();
    this.unheld.clear();
    this.wasOpen = false;
    store.set(this.openedAtom, new Set<string>());
    this.settle('room');
    this.followed = false;
    this.uncheckedTo = 0;
    this.unchecked = undefined;
    this.dropDoubts();
    this.channel = '';
    store.set(this.channelAtom, '');
    if (shownServer === this.key) {
      shownServer = null;
      store.set(chatChannelAtom, '');
    }
    this.forgetEmpty();
  }

  private holdOwnNames(on: boolean) {
    const release = this.releaseNames;
    this.releaseNames = on ? holdNames() : null;
    release?.();
  }

  private forgetEmpty() {
    if (this.me === null && this.parked.length === 0) this.holdOwnNames(false);
    if (this.joins.size === 0 && !this.leaving && this.carried.length === 0 && this.parked.length === 0 && rooms.get(this.key) === this) rooms.delete(this.key);
  }

  private withoutLifted(typed: string, edit?: Edit): string {
    const was = edit?.was ?? store.get(this.draftAtom);
    if (was === store.get(this.draftAtom)) this.stillShown = [];
    return this.stillShown.reduce((text, out) => {
      markEdit(out, was, text, out.text, edit);
      return out.replaced ? text : typedSince(text, out.text);
    }, typed);
  }

  setDraft(raw: string, edit?: Edit) {
    const text = [...this.withoutLifted(raw, edit)].slice(0, MAX_CHAT_CHARS + 50).join('');
    const was = store.get(this.draftAtom);
    if (text !== was) {
      letGo(this.key);
      if (this.pressed) {
        this.pressed.edited = true;
        markEdit(this.pressed, was, text, this.pressed.text, edit);
      }
    }
    store.set(this.draftAtom, text);
  }

  setRecording(on: boolean) {
    if (on === this.recording) return;
    this.recording = on;
    if (!on) this.refillSoon();
  }

  addPictures(files: File[]) {
    this.attach.addPictures(files);
  }

  removePicture(key: string) {
    this.attach.removePicture(key);
  }

  addVideo(file: File, many = false) {
    this.attach.addVideo(file, many);
  }

  removeVideo() {
    this.attach.removeVideo();
  }

  setReply(line: ChatLine | null) {
    store.set(this.replyAtom, line && lockedLine(line));
  }

  async jumpToReply(id: string, inChannel?: string) {
    if (!(await this.openLine(id, inChannel, 'that line is not here any more'))) return;
    store.set(this.flashAtom, id);
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      if (store.get(this.flashAtom) === id) store.set(this.flashAtom, null);
    }, FLASH_MS);
  }

  react(line: ChatLine, emoji: string) {
    const me = store.get(meAtom);
    if (!me) {
      openAuthDialog('login');
      return;
    }
    const on = !(line.reactions ?? []).some((r) => r.emoji === emoji && reacted(r, me));
    if (line.sealed && this.seal) {
      this.seal.react(line.channel ?? this.channel, line, emoji, on, me);
      return;
    }
    if (!this.rt || store.get(this.phaseAtom) !== 'open') {
      this.showNotice('chat is down, try again');
      return;
    }
    const topic = chatTopicOf(`${this.server}/${line.channel ?? this.channel}`);
    const same = this.accountStays();
    void rtAsk({ type: 'react', topic, id: line.id, emoji, on, as: me }).then((answer) => {
      if (answer.type !== 'nack' || !same()) return;
      writerChanged(answer);
      this.showNotice(REACT_WORDS[answer.error] ?? answer.error);
    });
  }

  private hear(channel: string | null, change: (lines: ChatLine[]) => ChatLine[]) {
    this.late.hear((lines, place) => (channel === null || channel === place ? change(lines) : lines));
  }

  applyReact(channel: string | null, id: string, emoji: string, who: string, on: boolean) {
    const next = (line: ChatLine): ChatLine => ({ ...line, reactions: applyReaction(line.reactions, emoji, who, on, store.get(meAtom)) });
    this.hear(channel, (lines) => withLine(lines, id, (line) => ({ ...line, reactions: redoReaction(line.reactions, emoji, who, on, store.get(meAtom)) })));
    this.patchLine(channel, id, next);
  }

  hearLine(channel: string | null, id: string, next: (line: ChatLine) => ChatLine) {
    this.hear(channel, (lines) => withLine(lines, id, next));
    this.patchLine(channel, id, next);
  }

  patchLine(channel: string | null, id: string, next: (line: ChatLine) => ChatLine) {
    this.resizes(channel, (line) => line.id === id && spaceOf(line) !== spaceOf(next(line)));
    const touch = (lines: ChatLine[]) => withLine(lines, id, next);
    if (channel !== null && channel !== this.channel) {
      const tail = this.tails.get(channel);
      if (tail) this.tails.set(channel, touch(tail));
    } else {
      const lines = store.get(this.linesAtom);
      const out = touch(lines);
      if (out !== lines) store.set(this.linesAtom, out);
    }
    const results = store.get(this.resultsAtom);
    const hit = (l: ChatLine) => l.id === id && (channel === null || l.channel === undefined || l.channel === channel);
    if (results?.some(hit))
      store.set(
        this.resultsAtom,
        results.map((l) => (hit(l) ? next(l) : l))
      );
  }

  private resizes(channel: string | null, changes: (line: ChatLine) => boolean) {
    const drawn = (line: ChatLine) => this.list.draws?.(line.id) ?? true;
    if ((channel === null || channel === this.channel) && store.get(this.linesAtom).some((line) => changes(line) && drawn(line))) this.notePlace('top');
  }

  private notePlace(edge: 'top' | 'bottom') {
    store.set(this.resizedAtom, { edge });
  }

  setEmbed(id: string, embed: LinkEmbed | null, channel: string | null = null) {
    this.hearLine(channel, id, (line) => ({ ...line, embed }));
  }

  nameNowOf(channel: string): () => string {
    const uid = this.uids.get(channel);
    return () => (uid && [...this.uids].find(([, one]) => one === uid)?.[0]) || channel;
  }

  hideEmbed(line: ChatLine) {
    const same = this.accountStays();
    const channel = line.channel ?? this.channel;
    const now = this.nameNowOf(channel);
    const { seal } = this;
    const was = line.embed ?? null;
    const hide: Change<ChatLine> = (lines, place) => (place === now() ? withLine(lines, line.id, (one) => ({ ...one, embed: null })) : lines);
    this.hiding.add(hide);
    this.setEmbed(line.id, null, channel);
    const sent = press<object | null>({
      at: [this.server, 'preview', channel, line.id],
      doing: 'hidden',
      tries: 'hide link preview',
      send: () => api.hideGroupEmbed(this.server, channel, line.id),
      look: () => this.lineNow(now(), line.id, seal).then((held) => kept(!held || (held.sealed ? !!held.embedHidden : !held.embed)))
    }).finally(() => this.hiding.delete(hide));
    sent.catch((err: unknown) => {
      if (!same()) return;
      if (this.openNow(line) === line) this.setEmbed(line.id, was, now());
      tellEnd(this.server, 'hidden', 'link preview', err, (why) => this.showNotice(why));
    });
  }

  private openNow(line: ChatLine): ChatLine {
    return store.get(shieldStateAtom) === 'ready' ? line : shutLine(line);
  }

  relock() {
    store.set(this.linesAtom, shutLines(store.get(this.linesAtom)));
    const results = store.get(this.resultsAtom);
    if (results) store.set(this.resultsAtom, shutLines(results));
    for (const [key, tail] of this.tails) this.tails.set(key, shutLines(tail));
  }

  private accountStays(): () => boolean {
    const account = store.get(accountAtom);
    return () => store.get(accountAtom) === account;
  }

  askDelete(channel: string, id: string): Promise<object | null> {
    const now = this.nameNowOf(channel);
    const { seal } = this;
    return press<object | null>({
      at: [this.server, 'message', channel, id],
      doing: 'deleted',
      tries: 'delete message',
      send: () =>
        api.deleteGroupMessage(this.server, channel, id).catch((err: unknown) => {
          if (statusOf(err) === 404 && messageOf(err) === NO_SUCH_LINE) return null;
          throw err;
        }),
      look: () => this.lineNow(now(), id, seal).then((held) => kept(!held))
    }).then((done) => {
      if (isSealedId(id)) seal?.gone?.(now(), id);
      return done;
    });
  }

  deleteOwn(line: ChatLine) {
    const same = this.accountStays();
    const channel = line.channel ?? this.channel;
    const lines = store.get(this.linesAtom);
    const at = lines.findIndex((l) => l.id === line.id);
    const cut = this.pinned;
    const results = store.get(this.resultsAtom);
    const hit = results?.findIndex((l) => l.id === line.id) ?? -1;
    this.takeOff(line.id, channel);
    this.markDeleted(channel, [line.id]);
    this.deleting.set(line.id, channel);
    const done = () => {
      const place = this.deleting.get(line.id);
      if (place !== undefined) this.removeLine(line.id, place);
    };
    this.askDelete(channel, line.id).then(done, (err: unknown) => {
      const place = this.deleting.get(line.id);
      if (place === undefined) return;
      this.deleting.delete(line.id);
      this.unmarkDeleted(line.id);
      if (!same()) return;
      if (at >= 0) this.putBack(place, line, lines.slice(at + 1), cut);
      const found = store.get(this.resultsAtom);
      if (found && hit >= 0 && !found.some((l) => l.id === line.id)) store.set(this.resultsAtom, [...found.slice(0, hit), this.openNow(line), ...found.slice(hit)]);
      tellEnd(this.server, 'deleted', 'message', err, (why) => this.showNotice(`not deleted: ${why}`));
    });
  }

  private putBack(channel: string, line: ChatLine, after: ChatLine[], cut: boolean) {
    const here = channel === this.channel;
    const now = here ? store.get(this.linesAtom) : this.tails.get(channel);
    if (!now || this.unheld.has(channel) || now.some((l) => l.id === line.id)) return;
    const newer = now.findIndex((l) => lineOrder(line, l) < 0);
    if (newer < 0 && here && this.pinned) return;
    if (newer === 0) {
      const deleted = store.get(this.deletedAtom);
      const next = after.find((l) => !deleted.has(lineKey(channel, l.id)));
      if (next ? next.id !== now[0]!.id : cut || now.length >= LEFT_LINES) {
        if (here) this.noMoreOlder = false;
        return;
      }
    }
    const to = newer < 0 ? now.length : newer;
    const back = this.openNow(line.channel === undefined ? line : { ...line, channel });
    const next = [...now.slice(0, to), back, ...now.slice(to)];
    if (here) {
      this.notePlace('bottom');
      store.set(this.linesAtom, next);
    } else this.tails.set(channel, this.trim(channel, next, LEFT_LINES));
  }

  removeLine(id: string, channel: string | null = null) {
    this.deleting.delete(id);
    this.markDeleted(channel ?? this.channel, [id]);
    this.loseLine(id, channel);
  }

  markDeleted(channel: string, ids: string[]) {
    const known = store.get(this.deletedAtom);
    const keys = ids.map((id) => lineKey(channel, id)).filter((key) => !known.has(key));
    if (keys.length > 0) store.set(this.deletedAtom, new Set([...known, ...keys]));
  }

  private unmarkDeleted(id: string) {
    store.set(this.deletedAtom, new Set([...store.get(this.deletedAtom)].filter((key) => !key.endsWith(`/${id}`))));
  }

  private markQuotes(channel: string, page: ChatLine[]) {
    this.markDeleted(channel, page.flatMap(({ reply }) => (reply?.gone ? [reply.id] : [])));
  }

  private loseLine(id: string, channel: string | null) {
    this.hear(channel, (lines) => withoutLine(lines, id));
    this.takeOff(id, channel);
  }

  private takeOff(id: string, channel: string | null) {
    const drop = (lines: ChatLine[]) => withoutLine(lines, id);
    if (channel !== null && channel !== this.channel) {
      const tail = this.tails.get(channel);
      if (tail) this.tails.set(channel, drop(tail));
    } else {
      const lines = store.get(this.linesAtom);
      const next = drop(lines);
      if (this.olderEdge.id === id && oldestOf(lines) === id) this.olderEdge.id = oldestOf(next);
      if (this.newerEdge.id === id && lines.at(-1)?.id === id) this.newerEdge.id = next.at(-1)?.id;
      if (next !== lines) {
        this.notePlace('bottom');
        store.set(this.linesAtom, next);
      }
    }
    const results = store.get(this.resultsAtom);
    if (results?.some((l) => l.id === id && (channel === null || l.channel === undefined || l.channel === channel))) {
      store.set(
        this.resultsAtom,
        results.filter((l) => !(l.id === id && (channel === null || l.channel === undefined || l.channel === channel)))
      );
    }
  }

  showNotice(text: string, ms = NOTICE_MS, retry?: () => void, place?: string) {
    const words = clampWords(wordsOf(text));
    if (!words) {
      this.clearNotice();
      return;
    }
    this.flashNotice({ kind: 'error', words, at: Date.now(), ...(retry ? { retry } : {}), ...(place ? { place } : {}) }, ms);
  }

  confirm(text: string) {
    const words = clampWords(text);
    if (words) this.flashNotice({ kind: 'confirm', words, at: Date.now() }, NOTICE_MS);
  }

  private leaveNotice() {
    const notice = store.get(this.noticeAtom);
    if (notice?.kind === 'error' && notice.place !== undefined && notice.place !== this.placeOf(this.channel)) this.clearNotice();
  }

  clearNotice() {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    if (store.get(this.noticeAtom)) store.set(this.noticeAtom, null);
  }

  private flashNotice(flash: ComposerFlash, ms: number) {
    store.set(this.noticeAtom, flash);
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      store.set(this.noticeAtom, null);
    }, ms);
  }

  async send(whenOpen = false) {
    if (store.get(this.sendingAtom)) return;
    if (!store.get(this.draftAtom).trim() && !this.attach.any()) return;
    if (this.outside()) return this.showNotice(JOIN_FIRST);
    return holdingNames(() => this.sendNow(whenOpen));
  }

  private async sendNow(whenOpen: boolean) {
    const again = this.pressed !== null;
    const out = this.press();
    let sealed: (() => Promise<void>) | void;
    try {
      sealed = await this.sendPressed(out, whenOpen || again);
    } finally {
      if (this.pressed === out) this.pressed = null;
      this.carried = this.carried.filter((one) => one !== out);
      if (out.held) this.attach.landed(out.held);
      out.topic?.();
      this.refillSoon();
    }
    await sealed?.();
  }

  private press(): Pressed {
    if (this.pressed) this.keepPressedKey(this.pressed);
    const box = this.box();
    const me = store.get(meAtom);
    const who = (me === undefined ? this.me : me) ?? '';
    return (this.pressed = {
      who,
      asking: me === undefined,
      channel: this.channel,
      uid: book?.uidOf(this.server, this.channel),
      turn: this.back?.turn ?? nextTurn(),
      text: box.text,
      reply: box.reply,
      keys: new Set(attachedKeys(box)),
      key: takeKey(this.key, signOf(who, this.placeOf(this.channel), box)),
      after: this.back?.after ?? null,
      seal: this.seal,
      held: null,
      topic: null,
      uploading: true,
      edited: false,
      replaced: false,
      marks: new WeakMap(),
      due: false
    });
  }

  private pressedBox({ text, reply, keys, held }: Pressed): Box {
    const { pictures, video, voice } = held ?? this.attach.pick(keys);
    return { text, reply, pictures, video, voice };
  }

  private keepPressedKey(out: Pressed) {
    if (out.key && !out.edited) keepKey(this.key, signOf(out.who, this.placeOf(out.channel), this.pressedBox(out)), out.key);
  }

  private async sendPressed(out: Pressed, whenOpen: boolean): Promise<(() => Promise<void>) | void> {
    store.set(this.sendingAtom, true);
    try {
      await this.attach.settle(() => this.pressedBox(out));
    } finally {
      out.uploading = false;
      if (this.pressed === out) store.set(this.sendingAtom, false);
    }
    if (whenOpen || out.held) await this.opened();
    for (;;) {
      if (!out.held && this.pressed !== out) return;
      const me = store.get(meAtom);
      if (out.who && me !== out.who && !(out.asking && me === undefined)) return this.setAside(out);
      const box = this.pressedBox(out);
      if (this.outside()) return this.notSent(out, JOIN_FIRST);
      const error = attachError(box);
      if (error) return this.notSent(out, error);
      if (!trimBlankLines(box.text) && !anyAttached(box)) return;
      const long = chars(trimBlankLines(box.text)) > MAX_CHAT_CHARS;
      const seal = this.seal ?? out.seal;
      if (seal) {
        if (store.get(this.sealHoldAtom) || !out.channel) return this.notSent(out);
        if (long) return this.notSent(out, 'too long');
        return this.takeSealed(seal, out, box);
      }
      if (!trimBlankLines(box.text) && idsOf(box.pictures).length === 0 && !box.video?.video && !box.voice?.audio) return;
      if (!this.live()) return this.notSent(out, 'chat is down, try again', () => void this.send(true));
      if (long) return this.notSent(out, 'too long');
      if (!out.channel) return this.notSent(out);
      const held = waitIn(store.get(this.waitsAtom), this.placeOf(out.channel), me) - Date.now();
      const wait = held > 0 ? held : this.takeToken();
      if (wait <= 0) return this.post(out, box);
      if (!out.held) {
        this.notSent(out);
        return held > 0 ? this.shake() : this.refuse(out, 'slow down', this.placeOf(out.channel), wait);
      }
      if (wait > CHAT_TIER.window) return this.notSent(out, 'slow down');
      out.due = true;
      await this.rest(wait);
    }
  }

  private rest(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.resters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.resters.add(done);
    });
  }

  private live(): boolean {
    return this.joins.size > 0 ? this.rt !== null && store.get(this.phaseAtom) === 'open' : rtHolds(this.every);
  }

  private opened(): Promise<void> {
    if (this.live()) return Promise.resolve();
    if (!this.rt && this.joins.size > 0) this.connect();
    return new Promise((resolve) => {
      const done = () => {
        for (const off of offs) off();
        clearTimeout(give);
        resolve();
      };
      const look = () => {
        if (this.live()) done();
      };
      const offs = [store.sub(this.phaseAtom, look), onRtFrame(look)];
      const give = setTimeout(done, RETRY_SEND_MS);
    });
  }

  private notSent(out: Pressed, words?: string, retry?: () => void) {
    const inBox = !out.held && !out.replaced && store.get(this.replyAtom)?.id === out.reply?.id;
    if (inBox) {
      this.keepPressedKey(out);
      this.dropPosted();
    } else this.setAside(out);
    if (words) this.showNotice(words, NOTICE_MS, inBox ? retry : undefined);
  }

  private setAside(out: Pressed) {
    const box = this.pressedBox(out);
    if (!out.held) this.liftPressed(out);
    keepFailed({ ...box, ...settledAttached(box), who: out.who, place: this.placeOf(out.channel), uid: out.uid, turn: out.turn, key: out.key ?? crypto.randomUUID(), after: out.key ? out.after : null });
  }

  private liftPressed(out: Pressed) {
    this.back = null;
    this.attach.lift(this.attach.pick(out.keys));
    if (store.get(this.replyAtom)?.id === out.reply?.id) store.set(this.replyAtom, null);
    if (out.replaced) return;
    this.stillShown = [...this.stillShown, { text: out.text, replaced: false, marks: out.marks }];
    store.set(this.draftAtom, typedSince(store.get(this.draftAtom), out.text));
  }

  private carry(out: Pressed) {
    out.held = this.attach.carry(out.keys);
    this.liftPressed(out);
    this.pressed = null;
    this.carried.push(out);
    if (out.uploading) store.set(this.sendingAtom, false);
  }

  private takeIn() {
    if (this.pressed || this.recording || this.voiceWaits() || store.get(this.sendingAtom) || !store.get(this.emptyAtom)) return;
    const me = store.get(meAtom);
    const out = this.carried.find((one) => one.who === me && one.channel === this.channel && !one.due);
    if (!out?.held) return;
    this.carried = this.carried.filter((one) => one !== out);
    this.attach.put(out.held);
    store.set(this.draftAtom, out.text);
    store.set(this.replyAtom, out.reply);
    out.keys = new Set(attachedKeys(out.held));
    out.held = null;
    out.topic?.();
    out.topic = null;
    out.replaced = false;
    this.pressed = out;
    if (out.key && !out.edited) this.back = { turn: out.turn, who: out.who, place: this.placeOf(out.channel), uid: out.uid, key: out.key, after: out.after };
    if (out.uploading) store.set(this.sendingAtom, true);
  }

  private post(out: Pressed, box: Box) {
    const text = trimBlankLines(box.text);
    const { pictures, reply } = box;
    const images = idsOf(pictures);
    const video = box.video?.video ?? null;
    const audio = box.voice?.audio;
    const words = encodeEmotes(text, this.server);
    const say: Record<string, unknown> = images.length ? { type: 'say', text: words, image: images[0], images } : { type: 'say', text: words };
    if (video) say.video = video.id;
    if (audio) say.audio = audio.id;
    if (reply) say.reply = reply.id;
    if (out.uid) say.uid = out.uid;
    const key = `pending-${++this.sent}`;
    const topic = this.placeOf(out.channel);
    rtPerfSay(key, undefined, topic);
    const sent = this.takeBox(key, out, box);
    const { sending } = sent;
    let left = !this.rt;
    const release = out.topic;
    out.topic = null;
    const ask = { ...say, type: 'say' as const, topic, key: sending.key, as: sent.who };
    const answered = (answer: Answer) => {
      release?.();
      rtPerfAnswer(key, answer.type === 'ack');
      if (answer.type === 'ack') {
        this.confirmed(sent);
        if (typeof answer.id === 'string' && !this.inFlight.includes(sent)) this.mine.add(answer.id);
        if (left) releaseAttached(sent);
        else if (!this.inFlight.includes(sent)) this.reached(sending.key);
        else if (typeof answer.id === 'string') this.onAck(key, answer.id, typeof answer.text === 'string' ? answer.text : null, answer.again === true);
        return;
      }
      const at = this.inFlight.findIndex((one) => one.key === key);
      const [lost] = at >= 0 ? this.inFlight.splice(at, 1) : left ? [sent] : [];
      if (noticeVpn(answer)) {
        this.keepForVpn(lost);
        return;
      }
      writerChanged(answer);
      if (!lost && answer.error === 'no answer') return;
      if (lost) this.restore(lost, answer.error);
      if (sent.place !== this.placeOf(this.channel) && chatErrorAction(answer.error) === 'hang-up') this.showNotice(answer.error);
      else this.onError(answer.error, answer.wait, typeof this.me === 'string' ? this.me : null, sent);
    };
    void holdingNames(() =>
      rtAsk(ask).then(async (answer) => {
        if (!out.uid || !channelChanged(answer) || !(left || this.inFlight.includes(sent))) return answered(answer);
        const after = await this.followSent(sent, ask, out.uid, answer);
        left = after.left;
        answered(after.answer);
      })
    );
    if (left) return;
    const line: ChatLine = {
      id: key,
      from: sent.who,
      text: words,
      verified: Boolean(sent.who),
      groups: [],
      avatar: null,
      at: Date.now(),
      image: images[0] ?? null,
      images,
      sizes: sizesOfPictures(pictures),
      video,
      audio,
      reply: reply ? quoteOf(reply) : undefined,
      channel: out.channel,
      pending: 'sending'
    };
    store.set(this.heldBackAtom, new Set(store.get(this.heldBackAtom)).add(key));
    store.set(this.pendingAtom, [...store.get(this.pendingAtom), line]);
    this.inFlight.push(sent);
    setTimeout(() => this.drawPending(key), HELD_BACK_MS);
  }

  private async followSent(sent: InFlight, ask: Ask, uid: string, refused: Answer): Promise<{ answer: Answer; left: boolean }> {
    this.inFlight = this.inFlight.filter((one) => one !== sent);
    this.moving.add(sent);
    const release = acquireTopic(this.every);
    try {
      const name = await book?.nameNow(this.server, uid);
      if (name) await this.opened();
      const left = !this.rt || this.me !== sent.who;
      this.moving.delete(sent);
      if (left) this.dropPending(sent.key);
      else this.inFlight.push(sent);
      if (!name) return { answer: refused, left };
      sent.place = this.placeOf(name);
      return { answer: await rtAsk({ ...ask, topic: sent.place }), left };
    } finally {
      release();
    }
  }

  private get every(): string {
    return this.placeOf(EVERY_CHANNEL);
  }

  private placeOf(channel: string): string {
    return chatTopicOf(`${this.server}/${channel}`);
  }

  private box(): Box {
    return { text: store.get(this.draftAtom), reply: store.get(this.replyAtom), pictures: this.attach.pictures(), video: this.attach.video(), voice: this.attach.voice() };
  }

  askAccess() {
    this.wasTyped = this.typedWords();
    this.openToAll = null;
    this.outsider = null;
  }

  typedWords(): TypedWords[] {
    const by = idOfThisLogin();
    const me = store.get(meAtom);
    if (!by || !me || this.me !== me || this.openToAll === false || this.seal) return [];
    const typed = [...this.parked, { who: me, channel: this.channel, text: store.get(this.draftAtom) }];
    const now = typed.filter((one) => one.who === me && one.channel && one.text.trim()).map((one) => ({ by, place: this.placeOf(one.channel), text: one.text, uid: this.uids.get(one.channel) }));
    const waiting = store.get(failedLinesAtom).filter((line) => line.who === me);
    const kept = (from: Pick<TypedWords, 'place' | 'text'>[]) => this.wasTyped.filter((was) => was.by === by && from.some((one) => one.place === was.place && one.text === was.text));
    return [...kept(waiting), ...(this.openToAll ? now : kept(now))];
  }

  private emptyBox() {
    this.back = null;
    this.attach.take();
    store.set(this.draftAtom, '');
    store.set(this.replyAtom, null);
  }

  private takeBox(key: string, out: Pressed, box: Box): InFlight {
    const who = out.who || (store.get(meAtom) ?? '');
    const place = this.placeOf(out.channel);
    const last = this.lastHeard(out.channel);
    const sign = signOf(who, place, box);
    const sent = { ...box, text: trimBlankLines(box.text), key, who, place, uid: out.uid, turn: out.turn, after: store.get(this.loadedAtom) ? (last ?? '0-0') : null, sending: out.key ? ownKey(out.key) : newKey(this.key, sign) };
    if (out.held) closedWordsSent(this.key, place, out.text);
    else this.liftPressed(out);
    return sent;
  }

  private takeSealed(seal: SealHooks, out: Pressed, box: Box): () => Promise<void> {
    const sent = this.takeBox('', out, box);
    const shown = !out.held;
    this.sealedOut.add(sent);
    if (shown) store.set(this.sendingAtom, true);
    return () => this.sendSealed(seal, out.channel, sent, shown);
  }

  private async sendSealed(seal: SealHooks, channel: string, sent: InFlight, shown: boolean) {
    try {
      const error = await seal.send(channel, sent.text, sent.reply, sent, sent.sending.key, sent.who);
      if (!error) {
        this.confirmed(sent);
        releaseAttached(sent);
        if (channel === this.channel) this.backToLatest();
        return;
      }
      this.giveBack({ ...sent, after: null }, null);
      if (error !== VPN_WORDS) this.showNotice(error);
    } finally {
      this.sealedOut.delete(sent);
      if (shown) store.set(this.sendingAtom, false);
    }
  }

  addSealed(channel: string, line: ChatLine) {
    if (channel === this.channel) this.appendLine(line);
    else this.shelfAppend(channel, line);
  }

  putSealed(channel: string, lines: ChatLine[], next?: string | null) {
    if (channel === this.channel && this.pinned) {
      this.noteNewest(lines.at(-1));
      return;
    }
    const plainGone = next !== undefined && next !== null;
    if (next !== undefined) this.sealNext.set(channel, next);
    const fold = (have: ChatLine[], cap: number) => this.merge(channel, plainGone ? have.filter((l) => l.sealed) : have, lines, cap);
    if (channel !== this.channel) this.tails.set(channel, fold(this.tails.get(channel) ?? [], LEFT_LINES));
    else this.showMerged(fold(store.get(this.linesAtom), this.shownCap()));
  }

  private shownCap(): number {
    return this.following ? WINDOW_LINES : Infinity;
  }

  private merge(channel: string, have: ChatLine[], more: ChatLine[], cap: number): ChatLine[] {
    return more.length === 0 ? have : this.trim(channel, mergeLines(have, more), cap);
  }

  private trim(channel: string, lines: ChatLine[], cap: number): ChatLine[] {
    const cut = lines.length - cap;
    if (cut <= 0) return lines;
    const [gone, kept] = [lines.slice(0, cut), lines.slice(cut)];
    const oldest = kept.find((l) => l.sealed);
    if (this.seal && oldest && gone.some((l) => l.sealed)) this.sealNext.set(channel, oldest.id);
    forgetPictures(gone);
    return kept;
  }

  private swapLines(next: ChatLine[]) {
    const kept = new Set(next.map((line) => line.id));
    forgetPictures(store.get(this.linesAtom).filter((line) => !kept.has(line.id)));
    store.set(this.linesAtom, next);
  }

  watchList(list: ShownList): () => void {
    this.list = list;
    return () => {
      if (this.list === list) this.list = NO_LIST;
    };
  }

  private seen(): Seen | null {
    const { scrollPlan: plan } = this;
    const holds = (id: string) => store.get(this.linesAtom).some((line) => line.id === id);
    if (plan && typeof plan === 'object' && holds(plan.id)) return { first: plan.id, last: plan.id };
    return this.list.seen(holds) ?? (this.spot ? { first: this.spot.id, last: this.spot.id } : null);
  }

  private dropOldest() {
    const lines = store.get(this.linesAtom);
    const cut = this.following ? lines.length - WINDOW_LINES : olderToDrop(lines, this.seen());
    if (cut <= 0) return;
    this.list.settles?.();
    this.noMoreOlder = false;
    store.set(this.linesAtom, this.trim(this.channel, lines, lines.length - cut));
  }

  private dropNewest() {
    const lines = store.get(this.linesAtom);
    const keep = linesToKeep(lines, this.seen());
    if (this.following || keep >= lines.length) return;
    if (!this.pinned) this.pin(lines);
    this.swapLines(lines.slice(0, keep));
  }

  private fitSoon() {
    if (this.fitting || store.get(this.linesAtom).length <= WINDOW_LINES) return;
    this.fitting = setTimeout(() => {
      this.fitting = null;
      this.fit();
    }, FIT_MS);
  }

  private hasRoom(most: number): boolean {
    return store.get(this.linesAtom).length + OLDER_PAGE <= most;
  }

  private inHand(): boolean {
    return this.list.handOn() || (this.list.touch && this.list.glides());
  }

  private mostUnderHand(): number {
    return this.list.touch && this.inHand() ? HAND_LINES : MOST_LINES;
  }

  private roomAbove(): boolean {
    if (!this.hasRoom(MOST_LINES)) this.fit();
    if (!this.hasRoom(MOST_LINES)) this.dropNewest();
    return this.hasRoom(MOST_LINES);
  }

  private roomBelow(): boolean {
    if (!this.hasRoom(MOST_LINES)) {
      this.grew = 'newer';
      this.fit();
    }
    return this.hasRoom(this.mostUnderHand());
  }

  private fit() {
    const many = () => store.get(this.linesAtom).length;
    const hand = this.inHand();
    const most = this.mostUnderHand();
    const waits = hand && (this.hasRoom(most) || (this.list.touch && this.list.held()));
    if (this.grew === 'older') this.dropNewest();
    if (!waits && (this.grew === 'newer' || this.following || many() > MOST_LINES)) this.dropOldest();
    if (many() > most) this.dropNewest();
    if (hand) this.fitSoon();
  }

  private showMerged(lines: ChatLine[]) {
    if (lines[0]?.id !== store.get(this.linesAtom)[0]?.id) this.noMoreOlder = false;
    store.set(this.linesAtom, lines);
    this.fitSoon();
  }

  private takeToken(): number {
    const { burst, window } = CHAT_TIER;
    const now = Date.now();
    const b = this.bucket;
    b.tokens = Math.min(burst, b.tokens + ((now - b.at) * burst) / window);
    b.at = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - b.tokens) * window) / burst);
  }

  private refuse(writer: Writer, error: string, place: string, wait: number) {
    store.set(this.waitsAtom, withWait(store.get(this.waitsAtom), writer, error, place, Date.now() + wait));
    if (error !== CHANNEL_COOLDOWN || place === this.placeOf(this.channel)) this.shake();
  }

  private shake() {
    store.set(this.shakeAtom, store.get(this.shakeAtom) + 1);
  }

  waitsSeen(): SendWaits {
    return store.get(this.waitsAtom);
  }

  settleWaits(server: Omit<ServerWaits, 'places'>, channels: { name: string; cooldown?: number }[], seen = this.waitsSeen()) {
    const waits = store.get(this.waitsAtom);
    if (!isWriter(waits, store.get(meAtom))) return;
    const places = new Map(channels.map(({ name, cooldown = 0 }) => [this.placeOf(name), cooldown]));
    const next = settledWaits(waits, seen, { ...server, places });
    if (next === waits) return;
    store.set(this.waitsAtom, next);
    for (const done of this.resters) done();
  }

  private connect() {
    const known = store.get(meAtom);
    if (known === undefined) {
      store.set(this.phaseAtom, 'off');
      return;
    }
    const topic = this.every;
    if (this.me !== known) {
      if (!this.onlyRenamed()) this.unbox();
      if (this.account !== store.get(accountAtom)) this.relock();
      this.unpark();
      this.unchecked = undefined;
      this.dropDoubts();
      this.hiding.clear();
      this.since = nextTurn();
      const pending = store.get(this.pendingAtom);
      if (pending.length > 0) store.set(this.pendingAtom, pending.filter((line) => line.from === (known ?? '')));
    }
    if (!isWriter(store.get(this.waitsAtom), known)) store.set(this.waitsAtom, NO_WAITS);
    this.me = known;
    this.account = store.get(accountAtom);
    this.holdOwnNames(known !== null);
    store.set(this.phaseAtom, 'connecting');
    rtPerfBegin(topic, 'mount');
    const rt: RtHold = { topic, release: acquireTopic(topic), offs: [], synced: false };
    this.rt = rt;
    rt.offs.push(
      listenTopic(topic, (frame) => {
        if (this.rt === rt) this.onRt(frame);
      }),
      onRtFrame((frame) => {
        if (this.rt === rt && frame.type === 'subbed') this.onRtSubbed(rt, frame as unknown as Subbed);
      }),
      onRtPhase((phase) => {
        if (this.rt !== rt || phase === 'open') return;
        rt.synced = false;
        store.set(this.openedAtom, new Set<string>());
        store.set(this.countingAtom, false);
        this.dropFollowCheck();
        this.markSeams();
        if (store.get(this.phaseAtom) === 'open') store.set(this.phaseAtom, 'closed');
      }),
      onRtResume((away) => {
        if (this.rt !== rt || store.get(this.phaseAtom) !== 'open') return;
        store.set(this.openedAtom, new Set<string>());
        this.markSeams();
        if (!store.get(this.loadedAtom)) this.uncheckedTo = asks;
        if (!this.putOffCounting()) void this.refreshReactions();
        if (away) this.rtSync();
      })
    );
    if (rtHolds(topic)) this.rtOpened(rt);
  }

  private onAck(key: string, id: string, censored: string | null, again: boolean) {
    const at = this.inFlight.findIndex((p) => p.key === key);
    if (at < 0) return;
    if (censored !== null) this.censorPending(at, censored);
    this.noteMine(id);
    const seen = store.get(this.linesAtom).some((line) => line.id === id) || [...this.tails.values()].some((lines) => lines.some((line) => line.id === id));
    if (!seen && !again) {
      this.acked.set(id, key);
      this.drawPending(key);
      return;
    }
    const echoed = this.inFlight.splice(at, 1)[0]!;
    releaseAttached(echoed);
    this.dropPending(echoed.key);
    this.dropPosted();
    if (!seen) void this.fillGap();
  }

  private noteMine(id: string) {
    this.mine.add(id);
    for (const old of this.mine) {
      if (this.mine.size <= MINE_KEPT) return;
      this.mine.delete(old);
    }
  }

  private settleAcked(page: ChatLine[]) {
    for (const { id } of page) {
      const key = this.acked.get(id);
      if (key === undefined) continue;
      this.acked.delete(id);
      const at = this.inFlight.findIndex((p) => p.key === key);
      if (at < 0) continue;
      releaseAttached(this.inFlight.splice(at, 1)[0]!);
      this.dropPending(key);
    }
  }

  private onWire(msg: Wire, tagged: string | null) {
    if (msg.type === 'message' && msg.id) {
      const ackedKey = this.acked.get(msg.id);
      this.acked.delete(msg.id);
      let sent = ackedKey === undefined ? -1 : this.inFlight.findIndex((p) => p.key === ackedKey);
      if (sent < 0 && !this.mine.has(msg.id))
        sent = this.inFlight.findIndex((p) => p.who === msg.from && (tagged === null || p.place === this.placeOf(tagged)) && saidAs(p, msg));
      if (sent >= 0) {
        const echoed = this.inFlight.splice(sent, 1)[0]!;
        this.confirmed(echoed);
        releaseAttached(echoed);
        this.dropPending(echoed.key);
        this.noteMine(msg.id);
      }
      const line = fromWire(msg as ChatLine);
      if (tagged !== null && tagged !== this.channel) this.shelfAppend(tagged, line);
      else {
        this.appendLine(line);
        if (sent >= 0) this.backToLatest();
        this.dropPosted();
      }
    } else if (msg.type === 'react' && typeof msg.id === 'string' && typeof msg.emoji === 'string' && typeof msg.who === 'string') {
      this.applyReact(tagged, msg.id, msg.emoji, msg.who, msg.on === true);
    } else if (msg.type === 'delete' && typeof msg.id === 'string') {
      this.removeLine(msg.id, tagged);
    } else if (msg.type === 'embed' && typeof msg.id === 'string') {
      this.setEmbed(msg.id, linkEmbedOf(msg.embed), tagged);
    } else if (msg.type === 'error' && noticeVpn(msg)) {
      this.keepForVpn(this.inFlight.shift());
    } else if (msg.type === 'error' && msg.error && typeof msg.react === 'string') {
      this.showNotice(REACT_WORDS[msg.error] ?? msg.error);
    } else if (msg.type === 'error' && msg.error) {
      this.onError(msg.error, msg.wait, typeof this.me === 'string' ? this.me : null);
    }
  }

  private dropRt() {
    const rt = this.rt;
    this.rt = null;
    this.freshAgain.stop();
    this.dropFollowCheck();
    if (!rt) return;
    for (const off of rt.offs.splice(0)) off();
    rt.release();
  }

  private onRtSubbed(rt: RtHold, frame: Subbed) {
    if ((frame.topics ?? []).includes(rt.topic)) {
      const owed = this.followed && store.get(this.phaseAtom) === 'open';
      this.followed = false;
      this.rtOpened(rt, this.wasOpen);
      if (owed) this.checkFollowed();
      return;
    }
    const refused = (frame.refused ?? []).find((r) => r.topic === rt.topic);
    if (refused) {
      if (refused.error === 'slow down') return;
      rt.synced = false;
      store.set(this.phaseAtom, 'closed');
      if (chatErrorAction(refused.error) === 'hang-up') {
        store.set(this.openedAtom, new Set<string>());
        this.onlyOpen([]);
      }
      this.onError(refused.error, undefined, typeof this.me === 'string' ? this.me : null);
      return;
    }
    if ((frame.evicted ?? []).includes(rt.topic) && store.get(this.phaseAtom) !== 'closed') {
      rt.synced = false;
      store.set(this.phaseAtom, 'closed');
      this.showNotice(EVICTED_WORDS, 8000);
    }
  }

  private rtOpened(rt: RtHold, back = false) {
    rtPerfMark(rt.topic, 'subbed');
    if (store.get(this.phaseAtom) !== 'open') {
      store.set(this.phaseAtom, 'open');
      this.markSeams();
      const loaded = store.get(this.loadedAtom);
      if (!loaded) this.uncheckedTo = asks;
      if ((this.wasOpen || loaded) && !(back && this.putOffCounting())) void this.refreshReactions();
      this.wasOpen = true;
    }
    if (rt.synced) return;
    rt.synced = true;
    this.rtSync();
  }

  private rtSync() {
    if (this.rt && store.get(this.phaseAtom) === 'open') this.sendSince();
  }

  private onRt(frame: RtFrame) {
    const topic = typeof frame.topic === 'string' ? frame.topic : '';
    if (frame.type === 'gap') {
      this.markSeam(channelOf(topic));
      if (!this.putOff()) void this.fillGap();
      return;
    }
    if (frame.type === 'count' && !frame.kept) this.hearOpen(channelOf(topic));
    if (this.shut && frame.type === 'message') return;
    if (frame.type === 'message' && this.rt) rtPerfMark(this.rt.topic, 'first-line');
    const msg: Record<string, unknown> = { ...frame };
    delete msg.topic;
    this.onWire(msg as Wire, channelOf(topic));
  }

  private async freshPages(): Promise<Fresh | null> {
    const link = this.rt;
    const me = store.get(meAtom);
    const passed = () => !link || this.rt !== link || store.get(meAtom) !== me;
    let seen = this.unchecked;
    const first = !this.wasOpen && seen !== undefined;
    this.unchecked = undefined;
    for (;;) {
      const again = this.freshAgain.missing();
      const asked = this.ask();
      const login = lastLogin();
      this.freshAsk = asked.order;
      this.freshAgain.asking();
      try {
        const { pages } = await api.groupMessages(this.server, undefined, again, () => !passed(), seen && coversAll(seen.pages, asked.held) ? seen : undefined);
        const outgrown = pages === seen?.pages && !coversAll(pages, this.heldNow());
        seen = undefined;
        if (!pages) throw new Error('no answer');
        if (passed()) return null;
        if (store.get(this.owedAtom).has('lines') && login !== lastLogin()) throw new Error('login changed');
        if (outgrown) continue;
        if (asked.late.crossed() && !this.outdone(asked.order)) continue;
        if (asked.order === this.freshAsk) this.freshAgain.stop();
        this.freshTo = Math.max(this.freshTo, asked.order);
        for (const [name, page] of Object.entries(pages)) if (Array.isArray(page)) this.markQuotes(name, page);
        return asked.late.crossed() ? null : { pages, first, ...asked };
      } catch (err) {
        if (!passed() && !mayRecover(err)) this.freshTo = Math.max(this.freshTo, asked.order);
        if (!passed() && asked.order === this.freshAsk && (this.outdone(asked.order) || !this.freshAgain.missed(err))) this.freshAgain.stop();
        return null;
      } finally {
        asked.late.close();
      }
    }
  }

  ask(): Asked {
    return { order: ++asks, late: this.late.open(this.hiding), held: this.heldNow() };
  }

  heldNow(): Map<string, Set<string>> {
    return new Map([...this.tails.keys(), this.channel].map((name) => [name, this.heldIn(name)]));
  }

  private lands(order: number) {
    this.landed = Math.max(this.landed, order);
    this.knownSince(order);
  }

  private knownSince(order: number) {
    const awaited = store.get(this.awaitedAtom);
    if (awaited.size > 0) store.set(this.awaitedAtom, new Map([...awaited].filter(([, after]) => after >= order)));
  }

  private filedAfter(channel: string, order: number): boolean {
    return (this.filed.get(channel) ?? 0) > order;
  }

  private outdone(order: number): boolean {
    return order < this.landed && [...this.tails.keys(), this.channel].every((name) => this.filedAfter(name, order) || !this.heardIn(name));
  }

  private files(channel: string, page: ChatLine[], order: number) {
    if (page.length > 0) this.joined(channel, page.at(-1), order);
  }

  private joined(channel: string, end: ChatLine | undefined, order: number) {
    this.filed.set(channel, order);
    const seam = this.seams.get(channel);
    if (!seam) return;
    if (order > seam.after && store.get(this.phaseAtom) === 'open') this.seams.delete(channel);
    else if (end && compareIds(end.id, seam.last) > 0) this.seams.set(channel, { ...seam, last: end.id });
  }

  awaitChannels(names: string[]) {
    if (names.length > 0) store.set(this.awaitedAtom, new Map([...store.get(this.awaitedAtom), ...names.map((name) => [name, asks] as const)]));
  }

  awaitPutAway() {
    this.awaitChannels([...this.putAway]);
  }

  private renameAwaited(from: string, to: string | null) {
    const awaited = new Map(store.get(this.awaitedAtom));
    const after = awaited.get(from);
    if (after === undefined) return;
    awaited.delete(from);
    if (to !== null) awaited.set(to, after);
    store.set(this.awaitedAtom, awaited);
  }

  private heldIn(channel: string): Set<string> {
    return new Set(this.tailOf(channel).filter((line) => !line.sealed).map((line) => line.id));
  }

  private markSeam(channel: string | null) {
    if (channel === null) return;
    const last = this.seams.get(channel)?.last ?? this.lastHeard(channel);
    if (last !== undefined) this.seams.set(channel, { last, after: asks });
  }

  private markSeams() {
    if (this.wasOpen) for (const channel of [...this.tails.keys(), this.channel]) this.markSeam(channel);
  }

  private dropDeleted(channel: string, page: ChatLine[], asked: (AskedAt & Partial<Pick<Fresh, 'first'>>) | undefined) {
    const held = asked?.held.get(channel);
    if (!held || this.sealNext.get(channel)) return;
    const first = page[0]?.id;
    const there = new Set(page.map((line) => line.id));
    const missing = [...held].filter((id) => !there.has(id));
    const within = (id: string) => first !== undefined && compareIds(id, first) >= 0;
    this.dropLines(channel, missing.filter(within));
    const ids = [...this.heldIn(channel)].filter((id) => !there.has(id) && !within(id));
    this.doubts.delete(channel);
    if (ids.length === 0) return;
    this.doubts.set(channel, { ids, short: page.length < NEWEST_PAGE, first: asked?.first === true, missed: [] });
  }

  private doubtOlder(older: ChatLine[]) {
    const known = this.doubts.get(this.channel);
    this.doubts.set(this.channel, { first: false, missed: [], ...known, ids: [...(known?.ids ?? []), ...older.map((line) => line.id)], short: true });
    this.startDoubts();
  }

  private dropLines(channel: string, gone: string[]) {
    for (const id of gone) this.loseLine(id, channel);
  }

  private dropDoubts() {
    this.doubts.clear();
    this.doubtRun = {};
    this.doubtAgain.stop();
  }

  private nextDoubt(but: Set<string>): { channel: string; newest: string } | null {
    for (const [channel, { ids, short, first }] of this.doubts) {
      const now = channel === this.channel ? short || this.pinned || !this.following : short && first;
      if (but.has(channel) || !now) continue;
      const held = this.heldIn(channel);
      const left = ids.filter((id) => held.has(id));
      if (left.length > 0) return { channel, newest: left.reduce((a, b) => (compareIds(a, b) > 0 ? a : b)) };
      this.doubts.delete(channel);
    }
    return null;
  }

  private startDoubts() {
    if (this.nextDoubt(new Set())) void this.checkDoubts();
  }

  private async checkDoubts() {
    const run = (this.doubtRun = {});
    const wanted = () => this.doubtRun === run;
    const failed = new Set<string>();
    let miss: unknown;
    for (let next = this.nextDoubt(failed); next; next = this.nextDoubt(failed)) {
      const { channel, newest } = next;
      const doubts = this.doubts.get(channel);
      const same = this.accountStays();
      const late = this.late.open(this.hiding);
      this.doubtAgain.asking();
      try {
        const page = await chatPage(`/chat/${chatPath(`${this.server}/${channel}`)}/before?id=${encodeURIComponent(justAfter(newest))}`, wanted);
        if (!wanted()) return;
        if (!same() || this.doubts.get(channel) !== doubts) continue;
        this.wearFresh(channel, page.lines, late);
        this.settleDoubts(channel, page);
      } catch (err) {
        if (!wanted()) return;
        failed.add(channel);
        miss = err;
      } finally {
        late.close();
      }
    }
    if (failed.size === 0 || !this.doubtAgain.missed(miss)) this.doubtAgain.stop();
  }

  private settleDoubts(channel: string, { lines, keptFrom }: ChatPage) {
    this.markQuotes(channel, lines);
    const doubts = this.doubts.get(channel);
    if (!doubts) return;
    const there = new Set(lines.map((line) => line.id));
    const first = lines[0]?.id;
    const oldest = lines.length < OLDER_PAGE ? undefined : first;
    const from = first !== undefined && (keptFrom === undefined || compareIds(first, keptFrom) < 0) ? first : keptFrom;
    const sure = (id: string) => from !== undefined && compareIds(id, from) >= 0;
    const reached = (id: string) => oldest === undefined || compareIds(id, oldest) >= 0;
    const missed = doubts.ids.filter((id) => reached(id) && sure(id) && !there.has(id));
    const gone = missed.filter((id) => doubts.missed.includes(id));
    this.dropLines(channel, gone);
    const ids = doubts.ids.filter((id) => !gone.includes(id) && (reached(id) ? missed.includes(id) : keptFrom === undefined || sure(id)));
    if (ids.length > 0) this.doubts.set(channel, { ...doubts, ids, missed });
    else this.doubts.delete(channel);
  }

  private async fillGap() {
    const fresh = await this.freshPages();
    if (fresh) this.seedChannels(fresh.pages, fresh);
    this.caughtUp();
  }

  owe(what: Owed) {
    store.set(this.owedAtom, new Set([...store.get(this.owedAtom), what]));
  }

  settle(what: Owed) {
    const owed = store.get(this.owedAtom);
    if (!owed.has(what)) return;
    store.set(this.owedAtom, new Set([...owed].filter((one) => one !== what)));
    if (owed.size > 1) return;
    store.set(this.closedAtom, new Set<string>());
    store.set(this.countingAtom, false);
  }

  private putOff(): boolean {
    if (!store.get(this.loadedAtom) || !this.later.putOff()) return false;
    this.owedFrom = asks;
    this.owe('lines');
    return true;
  }

  private putOffCounting(): boolean {
    const off = this.putOff();
    store.set(this.countingAtom, off);
    return off;
  }

  private async catchUp() {
    const link = this.rt;
    await untilViewerSure();
    if (link && this.rt === link && this.account === store.get(accountAtom)) void this.refreshReactions();
  }

  private caughtUp() {
    if (this.freshTo <= this.owedFrom) return;
    this.later.drop();
    this.settle('lines');
  }

  private hearOpen(channel: string | null) {
    const opened = store.get(this.openedAtom);
    if (channel === null) return;
    if (!opened.has(channel)) store.set(this.openedAtom, new Set([...opened, channel]));
    const closed = store.get(this.closedAtom);
    if (closed.has(channel)) store.set(this.closedAtom, new Set([...closed].filter((one) => one !== channel)));
  }

  onlyOpen(names: string[]) {
    if (store.get(this.owedAtom).size === 0) return;
    const known = new Set([...names, ...store.get(this.openedAtom)]);
    store.set(this.closedAtom, new Set([...this.tails.keys(), this.channel].filter((channel) => !known.has(channel))));
  }

  private onError(error: string, wait: number | undefined, me: string | null, sent?: InFlight) {
    const action = chatErrorAction(error);
    const refused = action === 'recheck';
    const gone = action === 'hang-up';
    const here = this.placeOf(this.channel);
    const about = sent ?? this.inFlight[0] ?? { who: me ?? '', turn: nextTurn(), place: here };
    const only = error === CHANNEL_COOLDOWN ? about.place : undefined;
    if (only === undefined || only === here) this.showNotice(NOTICE_WORDS[error] ?? error, refused || gone ? 8000 : 3000, undefined, only);
    const viewer = store.get(meAtom);
    const mine = isWriter(about, viewer === undefined ? this.me : viewer);
    if (mine && error === 'slow down') {
      const ms = typeof wait === 'number' && wait > 0 ? wait : CHAT_TIER.window / CHAT_TIER.burst;
      this.bucket = {
        tokens: Math.max(0, 1 - (ms * CHAT_TIER.burst) / CHAT_TIER.window),
        at: Date.now()
      };
      this.refuse(about, error, about.place, ms);
    }
    if (error in NOTICE_WORDS && typeof wait === 'number' && wait > 0 && mine) this.refuse(about, error, about.place, wait);
    if (
      !sent &&
      /slow down|cooldown|timed out|banned|chat is (busy|down)|no such line|image rejected|never checked|picture/.test(
        error
      )
    ) {
      const lost = this.inFlight.shift();
      if (lost) this.restore(lost, error);
    }
    if (gone) this.hangUp(false, error);
    if (refused && me)
      void signOutIfGone().then((ended) => {
        if (!ended && store.get(meAtom) === me) rtIdentify();
      });
  }

  private censorPending(at: number, text: string) {
    const sent = this.inFlight[at]!;
    this.inFlight[at] = { ...sent, text: tokensAsTyped(text) };
    store.set(this.pendingAtom, store.get(this.pendingAtom).map((line) => (line.id === sent.key ? { ...line, text } : line)));
  }

  private showPending(key: string): boolean {
    const heldBack = new Set(store.get(this.heldBackAtom));
    if (!heldBack.delete(key)) return false;
    store.set(this.heldBackAtom, heldBack);
    return true;
  }

  private drawPending(key: string) {
    if (!this.showPending(key)) return;
    const line = store.get(this.pendingAtom).find((one) => one.id === key);
    if (line && (line.channel ?? this.channel) === this.channel) this.backToLatest();
  }

  private dropPending(key: string) {
    const pending = store.get(this.pendingAtom);
    if (pending.some((line) => line.id === key))
      store.set(
        this.pendingAtom,
        pending.filter((line) => line.id !== key)
      );
    this.showPending(key);
  }

  private failPending(key: string) {
    this.drawPending(key);
    store.set(
      this.pendingAtom,
      store.get(this.pendingAtom).map((line) => (line.id === key ? { ...line, pending: 'failed' as const } : line))
    );
    setTimeout(() => this.dropPending(key), FAILED_SHOWN_MS);
  }

  private keepForVpn(lost: InFlight | undefined) {
    if (!lost) return;
    this.dropPending(lost.key);
    this.giveBack(lost, null);
  }

  private restore(lost: InFlight, error: string | null) {
    if (error === null || UNANSWERED.has(error)) this.failPending(lost.key);
    else this.dropPending(lost.key);
    this.giveBack(lost, error);
  }

  private giveBack(lost: InFlight, error: string | null) {
    const { sending, ...line } = error && isPictureRefusal(error) ? refusedPictures(lost, error) : lost;
    sending.drop();
    keepFailed({ ...line, key: sending.key, reply: error === 'no such line' ? null : line.reply });
    rooms.get(this.key)?.refill();
  }

  private refillSoon() {
    if (this.resting) clearTimeout(this.resting);
    this.resting = setTimeout(() => this.refill(), BOX_REST_MS);
  }

  private refill() {
    if (this.pressed || this.recording || !this.channel || this.joins.size === 0 || !store.get(this.emptyAtom)) return;
    const me = store.get(meAtom);
    if (this.takeParked() || this.voiceWaits()) return;
    const here = this.placeOf(this.channel);
    const line = takeFailed((one) => one.who === me && one.place === here);
    if (!line) return;
    if (this.arrived(line)) {
      releaseAttached(line);
      this.refill();
      return;
    }
    store.set(this.draftAtom, line.text);
    store.set(this.replyAtom, line.reply as ChatLine | null);
    this.attach.put(line);
    this.back = line;
    keepKey(this.key, signOf(line.who, line.place, this.box()), line.key);
  }

  private takeParked(): boolean {
    if (this.pressed || this.recording || !this.channel || this.joins.size === 0 || !store.get(this.emptyAtom)) return false;
    if (this.seal && store.get(shieldStateAtom) !== 'ready') return false;
    const me = store.get(meAtom);
    const own = this.parked.find((one) => one.who === me && one.channel === this.channel);
    if (!own) return false;
    this.parked = this.parked.filter((one) => one !== own);
    this.attach.put(own.held);
    store.set(this.draftAtom, own.text);
    store.set(this.replyAtom, own.reply);
    return true;
  }

  private unbox() {
    if (this.pressed) this.carry(this.pressed);
    const place = this.placeOf(this.channel);
    const left = typeof this.me === 'string' && this.me !== store.get(meAtom) && !store.get(this.emptyAtom);
    const back = this.back ?? (left ? { turn: this.since, who: this.me ?? '', place, uid: this.uids.get(this.channel), after: null } : null);
    if (!back) return;
    const box = this.box();
    const key = takeKey(this.key, signOf(back.who, back.place, box));
    this.emptyBox();
    keepFailed({ ...back, ...box, ...settledAttached(box), key: key ?? crypto.randomUUID(), after: key ? back.after : null });
  }

  private confirmed(sent: InFlight) {
    sent.sending.sent(rooms.get(this.key)?.back?.key);
  }

  private reached(key: string) {
    const waiting = takeFailed((one) => one.key === key);
    if (waiting) releaseAttached(waiting);
    const room = rooms.get(this.key);
    if (room?.dropBack(key) || waiting) void room?.fillGap();
  }

  private dropBack(key: string): boolean {
    const back = this.back;
    if (back?.key !== key) return false;
    const box = this.box();
    if (takeKey(this.key, signOf(back.who, back.place, box)) !== key) return false;
    this.emptyBox();
    releaseAttached(box);
    return true;
  }

  private dropPosted() {
    const back = this.back;
    if (!back) return;
    const box = this.box();
    if (!holdsKey(this.key, signOf(back.who, back.place, box), back.key)) return;
    if (this.arrived({ ...back, ...box, text: trimBlankLines(box.text) })) this.dropBack(back.key);
  }

  private arrived(line: FailedLine): boolean {
    const { after } = line;
    if (!after || this.inFlight.some((one) => one.place === line.place && one.text === line.text)) return false;
    const posted = [...this.tailOf(this.channel), ...this.saidAway].find((said) => !said.sealed && said.from === line.who && !this.mine.has(said.id) && compareIds(said.id, after) > 0 && saidAs(line, said));
    if (posted) this.noteMine(posted.id);
    return posted !== undefined;
  }

  private park() {
    const who = this.me;
    if (!this.channel || typeof who !== 'string' || store.get(this.emptyAtom)) return;
    const { text, reply, ...attached } = this.box();
    const uid = this.uids.get(this.channel);
    const held = this.attach.carry(new Set(attachedKeys(attached)));
    this.emptyBox();
    this.parked.push({ who, channel: this.channel, uid, turn: nextTurn(), text, reply, held });
    if (!uid && this.uids.size > 0) this.dropParked((one) => one.channel === this.channel);
  }

  private isMine({ who, turn }: Parked): boolean {
    const me = store.get(meAtom);
    return !!me && nameNow(who, turn) === me;
  }

  private unpark() {
    const me = store.get(meAtom) ?? '';
    for (const one of this.parked.splice(0)) {
      if (this.isMine(one)) {
        this.parked.push({ ...one, who: me, turn: nextTurn() });
        continue;
      }
      const { who, channel, uid, turn, text, reply, held } = one;
      this.attach.drop(held);
      keepFailed({ text, reply, ...settledAttached(held), who, place: this.placeOf(channel), uid, turn, key: crypto.randomUUID(), after: null });
    }
  }

  private dropParked(which: (one: Parked) => boolean = () => true) {
    const gone = this.parked.filter(which);
    if (gone.length === 0) return;
    this.parked = this.parked.filter((one) => !gone.includes(one));
    for (const { held } of gone) {
      this.attach.drop(held);
      releaseAttached(held);
    }
    this.forgetEmpty();
  }

  dropOthers() {
    if (this.joins.size === 0 && !this.leaving) this.dropParked((one) => !this.isMine(one));
  }

  leftGroup() {
    this.maySay(false);
    this.dropParked((one) => this.isMine(one));
  }

  showChannel(next: string) {
    shownServer = this.key;
    store.set(chatChannelAtom, next);
    if (next === this.channel) return;
    this.unbox();
    this.park();
    this.recording = false;
    const left = this.channel;
    const away = this.pinned;
    if (left) this.leaveLines();
    this.newestAgain.stop();
    this.channel = next;
    store.set(this.channelAtom, next);
    this.newVisit();
    store.set(this.replyAtom, null);
    store.set(this.flashAtom, null);
    this.leaveNotice();
    this.resetHistory();
    this.scrollPlan = 'bottom';
    store.set(this.linesAtom, this.tails.get(next) ?? []);
    this.tails.delete(next);
    for (const [name, tail] of this.tails) if (tail.length > LEFT_LINES) this.tails.set(name, this.trim(name, tail, LEFT_LINES));
    if (left && away) void this.loadNewest(left);
    if (this.unheld.has(next)) {
      this.awaitChannels([next]);
      void this.loadNewest(next);
    }
    this.takeIn();
    this.refill();
    if (this.doubts.has(next)) this.startDoubts();
  }

  private newVisit() {
    store.set(this.visitAtom, store.get(this.visitAtom) + 1);
  }

  private leaveLines() {
    const lines = store.get(this.linesAtom);
    if (!this.pinned) {
      this.tails.set(this.channel, this.trim(this.channel, lines, LEFT_LINES));
      return;
    }
    forgetPictures(lines);
    this.tails.delete(this.channel);
    this.sealNext.delete(this.channel);
    this.unheld.add(this.channel);
  }

  seedChannels(pages: Record<string, ChatLine[]>, asked?: Asked & Partial<Pick<Fresh, 'first'>>) {
    const named = Object.entries(pages);
    const order = asked?.order ?? ++asks;
    if (named.length > 0) this.lands(order);
    else this.knownSince(order);
    for (const [name, raw] of named) {
      if (this.filedAfter(name, order) || this.sealedUnheld(name)) continue;
      const fresh = Array.isArray(raw) && !this.sealNext.get(name) ? raw.map(fromWire) : [];
      const tail = this.tailOf(name);
      const shown = asked ? asked.late.redo(fresh, name) : fresh;
      const first = fresh[0]?.id;
      const last = this.seams.get(name)?.last ?? this.lastHeard(name);
      const apart = first !== undefined && last !== undefined && compareIds(first, last) > 0;
      const near = apart ? tail.filter((line) => line.sealed || compareIds(line.id, first) >= 0) : tail;
      this.files(name, fresh, order);
      if (fresh.length > 0) this.unheld.delete(name);
      if (name !== this.channel) this.tails.set(name, this.merge(name, near, shown, this.channel ? LEFT_LINES : NEWEST_PAGE));
      else if (this.pinned) {
        if (asked) this.wearFresh(name, fresh, asked.late);
        this.comeAway(shown);
      } else if (apart && !this.following) {
        this.pin(shown);
        store.set(
          this.linesAtom,
          tail.filter((line) => line.sealed || compareIds(line.id, last) <= 0)
        );
      } else {
        if (this.following) this.scrollPlan = 'bottom';
        this.showMerged(this.merge(name, near, shown, this.shownCap()));
      }
      if (name === this.channel) this.countNewer(shown);
      this.settleAcked(shown);
      this.dropDeleted(name, fresh, asked);
    }
    this.startDoubts();
    store.set(this.loadedAtom, true);
    this.dropPosted();
    this.sendSince();
    const checked = order > this.uncheckedTo && store.get(this.phaseAtom) === 'open';
    this.unchecked = !checked && asked?.tag ? { pages, tag: asked.tag } : undefined;
    if (order > this.uncheckedTo || order !== this.landed) return;
    this.uncheckedTo = 0;
    if (store.get(this.phaseAtom) === 'open') void this.refreshReactions();
  }

  private pin(tail: ChatLine[]) {
    this.newest = null;
    this.newestPlain = undefined;
    this.noteNewest(tail.findLast((line) => !line.sealed));
    this.noteNewest(tail.at(-1));
    this.pinned = true;
    store.set(this.pinnedAtom, true);
    store.set(this.pausedAtom, true);
  }

  private unpin() {
    this.pinned = false;
    this.newest = null;
    this.newestPlain = undefined;
    this.goesDown = false;
    this.saidAway = [];
    store.set(this.pinnedAtom, false);
  }

  private comeAway(lines: ChatLine[]) {
    this.noteNewest(lines.at(-1));
    this.saidAway = [...this.saidAway, ...lines.filter((line) => line.from === this.me)].slice(-SAID_AWAY);
  }

  private noteNewest(line: ChatLine | undefined) {
    if (!line) return;
    if (!line.sealed && (this.newestPlain === undefined || compareIds(line.id, this.newestPlain) > 0)) this.newestPlain = line.id;
    if (!this.newest || lineOrder(line, this.newest) > 0) this.newest = markOf(line);
  }

  followChannel() {
    if (!this.rt) return;
    this.dropFollowCheck();
    this.followed = true;
    rtFresh(this.rt.topic);
  }

  private checkFollowed() {
    this.dropFollowCheck();
    this.followCheck = setTimeout(() => {
      this.followCheck = null;
      void this.fillGap();
    }, FOLLOW_REST_MS + Math.random() * FOLLOW_SPREAD_MS);
  }

  private dropFollowCheck() {
    if (this.followCheck) clearTimeout(this.followCheck);
    this.followCheck = null;
  }

  dropChannel(name: string) {
    this.dropParked((one) => one.channel === name);
    this.tails.delete(name);
    this.unheld.delete(name);
    this.newestAsks.delete(name);
    if (name === this.channel) this.goesDown = false;
    this.seams.delete(name);
    this.doubts.delete(name);
    this.filed.set(name, ++asks);
    this.renameAwaited(name, null);
    store.set(this.waitsAtom, movedWait(store.get(this.waitsAtom), this.placeOf(name), null));
  }

  maySay(on: boolean) {
    this.outsider = on ? null : (store.get(meAtom) ?? null);
  }

  private outside(): boolean {
    return this.outsider !== null && this.outsider === store.get(meAtom);
  }

  mayRead(on: boolean) {
    this.shut = !on;
  }

  keepOnly(names: string[]) {
    for (const name of new Set([...this.tails.keys(), this.channel])) {
      if (names.includes(name)) continue;
      this.renameAwaited(name, null);
      if (this.tailOf(name).length === 0 && (name !== this.channel || store.get(this.linesAtom).length === 0)) continue;
      this.putAway.add(name);
      this.emptyChannel(name);
    }
  }

  putKept(channels: { name: string; uid?: string }[], maySay: boolean) {
    const nameOf = (uid?: string) => channels.find((one) => uid && one.uid === uid)?.name;
    for (const out of this.carried) out.channel = nameOf(out.uid) ?? out.channel;
    const there = (one: Parked) => (one.uid ? nameOf(one.uid) : channels.find(({ name }) => name === one.channel)?.name);
    this.dropParked((one) => this.isMine(one) && (!maySay || !there(one)));
    for (const one of this.parked) one.channel = there(one) ?? one.channel;
    placeKept((uid) => {
      const name = nameOf(uid);
      return name && this.placeOf(name);
    });
  }

  emptyChannel(name: string, uid?: string) {
    this.dropChannel(name);
    this.hear(name, () => []);
    if (uid) this.uids.set(name, uid);
    else this.uids.delete(name);
    this.sealNext.delete(name);
    if (name === this.channel) {
      this.newVisit();
      this.resetHistory();
      this.hideResults();
      this.scrollPlan = 'bottom';
      store.set(this.linesAtom, []);
      store.set(this.replyAtom, null);
      store.set(this.flashAtom, null);
    }
    this.seal?.renew(name);
  }

  emptyRemade(channels: { name: string; uid?: string }[]): string[] {
    const remade = channels.filter(({ name, uid }) => uid && this.uids.has(name) && this.uids.get(name) !== uid);
    for (const { name } of remade) this.emptyChannel(name);
    for (const { name, uid } of channels) if (uid) this.uids.set(name, uid);
    return remade.map(({ name }) => name);
  }

  moveChannelLines(from: string, to: string) {
    if (from === to) return;
    const uid = this.uids.get(from);
    this.uids.delete(from);
    if (uid) this.uids.set(to, uid);
    else this.uids.delete(to);
    const tail = this.tails.get(from);
    this.tails.delete(from);
    const renamed = (lines: ChatLine[]) => (lines.some((l) => l.channel === from) ? lines.map((l) => (l.channel === from ? { ...l, channel: to } : l)) : lines);
    if (tail) this.tails.set(to, renamed(tail));
    const moved = (key: string) => (key.startsWith(lineKey(from, '')) ? lineKey(to, key.slice(from.length + 1)) : key);
    store.set(this.deletedAtom, new Set([...store.get(this.deletedAtom)].map(moved)));
    for (const [id, place] of this.deleting) if (place === from) this.deleting.set(id, to);
    this.unheld.delete(to);
    if (this.unheld.delete(from)) this.unheld.add(to);
    store.set(this.linesAtom, renamed(store.get(this.linesAtom)));
    store.set(this.pendingAtom, renamed(store.get(this.pendingAtom)));
    const results = store.get(this.resultsAtom);
    if (results) store.set(this.resultsAtom, renamed(results));
    const [was, place] = [this.placeOf(from), this.placeOf(to)];
    moveFailed(was, place);
    store.set(this.waitsAtom, movedWait(store.get(this.waitsAtom), was, place));
    for (const sent of [...this.inFlight, ...this.sealedOut, ...this.moving]) if (sent.place === was) sent.place = place;
    for (const out of [...this.carried, ...this.parked, this.pressed]) if (out?.channel === from) out.channel = to;
    if (this.back?.place === was) {
      const key = takeKey(this.key, signOf(this.back.who, was, this.box()));
      this.back = { ...this.back, place };
      if (key) keepKey(this.key, signOf(this.back.who, place, this.box()), key);
    }
    if (this.searching) this.searching.q = withChannelRenamed(this.searching.q, from, to);
    const seam = this.seams.get(from);
    this.seams.delete(from);
    if (seam) this.seams.set(to, seam);
    const doubts = this.doubts.get(from);
    this.doubts.delete(from);
    this.doubts.delete(to);
    if (doubts) this.doubts.set(to, doubts);
    const next = this.sealNext.get(from);
    this.sealNext.delete(from);
    if (next === undefined) this.sealNext.delete(to);
    else this.sealNext.set(to, next);
    for (const name of [from, to]) this.seal?.renew(name);
    const filed = this.filed.get(from);
    this.filed.delete(from);
    if (filed === undefined) this.filed.delete(to);
    else this.filed.set(to, filed);
    this.renameAwaited(from, to);
    if (this.channel === from) {
      this.channel = to;
      store.set(this.channelAtom, to);
      if (shownServer === this.key) store.set(chatChannelAtom, to);
    }
    const asked = [from, to].filter((name) => this.newestAsks.delete(name)).length > 0;
    if (asked && (this.unheld.has(to) || (this.channel === to && this.goesDown))) void this.loadNewest(to);
  }

  private tailOf(channel: string): ChatLine[] {
    return channel === this.channel ? store.get(this.linesAtom) : (this.tails.get(channel) ?? []);
  }

  private lastHeard(channel: string): string | undefined {
    return channel === this.channel && this.pinned ? this.newestPlain : this.tailOf(channel).findLast((line) => !line.sealed)?.id;
  }

  private async refreshReactions() {
    this.checks++;
    const asked = await this.freshPages();
    if (asked) this.takeFresh(asked);
    this.caughtUp();
  }

  private takeFresh(asked: Fresh) {
    this.lands(asked.order);
    const loaded = store.get(this.loadedAtom);
    const unheard: Record<string, ChatLine[]> = {};
    for (const [channel, raw] of Object.entries(asked.pages)) {
      if (!Array.isArray(raw) || this.filedAfter(channel, asked.order)) continue;
      if (!loaded || this.unheld.has(channel) || this.lacks(channel, raw)) unheard[channel] = raw;
      else this.files(channel, raw, asked.order);
      this.wearFresh(channel, raw.map(fromWire), asked.late);
      this.dropDeleted(channel, raw, asked);
    }
    if (!loaded || Object.keys(unheard).length > 0) this.seedChannels(unheard, asked);
    else this.startDoubts();
  }

  private sealedUnheld(channel: string): boolean {
    if (!this.seal || !this.unheld.has(channel)) return false;
    if (channel === this.channel) void this.loadNewest(channel);
    return true;
  }

  private wearFresh(channel: string, page: ChatLine[], late: Late<ChatLine>) {
    const fresh = new Map(late.redo(page, channel).map(({ id, reactions, embed }) => [id, { reactions, embed }]));
    const wear = (lines: ChatLine[]) => lines.map((line) => (fresh.has(line.id) ? { ...line, ...fresh.get(line.id) } : line));
    if (channel === this.channel) {
      const look = ({ reactions = [], embed = null }: Pick<ChatLine, 'reactions' | 'embed'>) => JSON.stringify([reactions, embed]);
      this.resizes(channel, (line) => fresh.has(line.id) && look(line) !== look(fresh.get(line.id)!));
      store.set(this.linesAtom, wear(store.get(this.linesAtom)));
      return;
    }
    const tail = this.tails.get(channel);
    if (tail) this.tails.set(channel, wear(tail));
  }

  private lacks(channel: string, page: ChatLine[]): boolean {
    if (channel === this.channel && this.pinned) return page.some(({ id }) => this.newestPlain === undefined || compareIds(id, this.newestPlain) > 0);
    const tail = this.tailOf(channel);
    const first = tail.find((line) => !line.sealed)?.id;
    const have = new Set(tail.map((line) => line.id));
    return page.some((line) => (first === undefined || compareIds(line.id, first) > 0) && !have.has(line.id));
  }

  private heardIn(channel: string): boolean {
    return this.lastHeard(channel) !== undefined;
  }

  private shelfAppend(name: string, line: ChatLine) {
    const tail = this.tails.get(name) ?? [];
    if (tail.some((have) => have.id === line.id)) return;
    if (isLate(tail, line)) {
      this.tails.set(name, putInOrder(tail, line));
      return;
    }
    this.tails.set(name, this.trim(name, [...tail, line], LEFT_LINES));
  }

  private sendSince() {
    const since: Record<string, string> = {};
    for (const name of new Set([...this.tails.keys(), this.channel])) {
      const last = name && this.lastHeard(name);
      if (last) since[name] = last;
    }
    if (Object.keys(since).length === 0 || !this.rt || store.get(this.phaseAtom) !== 'open') return;
    rtFill(Object.fromEntries(Object.entries(since).map(([channel, id]) => [chatTopicOf(`${this.server}/${channel}`), id])));
  }

  reface(name: string, avatar: number | null) {
    const wear = (lines: ChatLine[]) => lines.map((line) => (line.from === name && line.verified ? { ...line, avatar } : line));
    store.set(this.linesAtom, wear(store.get(this.linesAtom)));
    const results = store.get(this.resultsAtom);
    if (results) store.set(this.resultsAtom, wear(results));
    for (const [key, tail] of this.tails) this.tails.set(key, wear(tail));
  }

  private httpRoom(): string | null {
    return this.channel ? `${this.server}/${this.channel}` : null;
  }

  private resetHistory() {
    this.spot = null;
    this.unpin();
    this.noMoreOlder = false;
    this.olderRetryAt = 0;
    this.olderBusy = false;
    this.newerRetryAt = 0;
    this.newerBusy = false;
    this.newerEdge = {};
    this.grew = 'newer';
    if (this.fitting) clearTimeout(this.fitting);
    this.fitting = null;
    this.countNone();
    this.follow(true);
  }

  private hold() {
    const held = this.following;
    const last = store.get(this.linesAtom).at(-1);
    if (held) this.readTo = last ? markOf(last) : null;
    this.following = false;
    if (held && this.doubts.has(this.channel)) this.startDoubts();
  }

  private count(lines: ChatLine[]) {
    for (const line of lines) this.unread.add(line.id);
    store.set(this.behindAtom, this.unread.size);
  }

  private countNewer(lines: ChatLine[]) {
    const { readTo } = this;
    if (readTo && (this.pinned || !this.following)) this.count(lines.filter((line) => lineOrder(line, readTo) > 0));
  }

  private countNone() {
    this.unread.clear();
    store.set(this.behindAtom, 0);
  }

  private follow(on: boolean) {
    if (on) this.following = true;
    else this.hold();
    store.set(this.pausedAtom, this.pinned || !on);
    if (on && !this.pinned) this.countNone();
  }

  setFollowing(on: boolean) {
    if (on && this.pinned) return;
    this.follow(on);
    if (on) this.fitSoon();
  }

  lineSpot(): LineSpot | null {
    return this.spot;
  }

  keepSpot(spot: LineSpot | null) {
    this.spot = spot;
  }

  resume(smooth: boolean) {
    if (this.pinned) {
      this.backToLatest();
      return;
    }
    this.follow(true);
    this.scrollPlan = smooth ? 'smooth' : 'bottom';
    store.set(this.scrollAtom, store.get(this.scrollAtom) + 1);
  }

  takeScrollPlan(): ScrollPlan {
    const plan = this.scrollPlan;
    this.scrollPlan = null;
    return plan;
  }

  private planKeep() {
    this.list.settles?.();
    if (this.scrollPlan === null || (typeof this.scrollPlan === 'string' && !this.following)) this.scrollPlan = 'keep';
  }

  fillShort() {
    void this.loadOlder();
  }

  async loadOlder() {
    const name = this.httpRoom();
    const all = store.get(this.linesAtom);
    if (!name || all.length === 0 || this.olderBusy || this.newerBusy || this.noMoreOlder || Date.now() < this.olderRetryAt) return;
    if (this.unheld.has(this.channel) || !this.roomAbove()) return;
    const cursor = this.sealNext.get(this.channel);
    this.olderBusy = true;
    const edge = (this.olderEdge = { id: oldestOf(all) });
    const same = this.accountStays();
    const late = this.late.open();
    try {
      if (cursor && this.seal) {
        const page = await this.seal.older(this.channel, cursor);
        await this.list.rests?.();
        if (!same() || this.httpRoom() !== name || this.sealNext.get(this.channel) !== cursor) return;
        this.sealNext.set(this.channel, page.next);
        this.putAbove(late.redo(page.lines, this.channel));
        this.seal?.open(page.lines);
        return;
      }
      const { checks } = this;
      const lines = await chatGet(edge.id ? `/chat/${chatPath(name)}/before?id=${encodeURIComponent(edge.id)}` : latestPath(name));
      await this.list.rests?.();
      if (!same() || this.httpRoom() !== name) return;
      if (oldestOf(store.get(this.linesAtom)) !== edge.id || this.sealNext.get(this.channel)) return;
      const have = new Set(store.get(this.linesAtom).map((l) => l.id));
      const more = lines.filter((l) => !have.has(l.id));
      if (more.length < OLDER_PAGE) this.noMoreOlder = true;
      const older = late.redo(more, this.channel);
      if (older.length === 0) return;
      this.putAbove(older);
      if (this.checks !== checks) this.doubtOlder(older);
    } catch (err) {
      if (!same()) return;
      this.olderRetryAt = Date.now() + OLDER_RETRY_MS;
      this.showNotice(err instanceof Error ? messageOf(err) : 'could not load older lines');
    } finally {
      late.close();
      this.olderBusy = false;
    }
  }

  private putAbove(older: ChatLine[]) {
    this.planKeep();
    this.grew = 'older';
    store.set(this.linesAtom, mergeLines(older, store.get(this.linesAtom)));
    this.fitSoon();
  }

  async loadNewer(): Promise<boolean> {
    const name = this.httpRoom();
    const { channel } = this;
    if (!name || !this.pinned || this.goesDown || this.olderBusy || this.newerBusy || Date.now() < this.newerRetryAt) return false;
    if (store.get(this.linesAtom).length === 0) {
      this.goesDown = true;
      return this.loadNewest(channel);
    }
    if (!this.roomBelow()) return false;
    this.newerBusy = true;
    const end = store.get(this.linesAtom).at(-1)!;
    const edge = (this.newerEdge = { id: end.id });
    const same = this.accountStays();
    const late = this.late.open();
    const heard = this.hearLines(channel);
    const order = ++asks;
    const { checks, newest } = this;
    try {
      const page = await this.pageAfter(name, end);
      const held = store.get(this.linesAtom);
      if (!same() || this.httpRoom() !== name || !this.pinned || this.goesDown || held.at(-1)?.id !== edge.id) return false;
      const last = page.lines.at(-1);
      const joined = page.short || (!!last && !!newest && !this.seams.has(channel) && lineOrder(last, newest) >= 0);
      const more = late.redo(joined ? mergeLines(page.lines, heard.lines) : page.lines, channel);
      this.planKeep();
      this.grew = 'newer';
      if (joined) {
        this.unpin();
        if (!last?.sealed) this.joined(channel, last, order);
      }
      if (more.length > 0) store.set(this.linesAtom, mergeLines(held, more));
      this.countNewer(more);
      this.settleAcked(more);
      this.markQuotes(channel, more);
      this.openSealed(more);
      if (this.checks !== checks && more.length > 0) this.doubtOlder(more);
      this.fitSoon();
      return true;
    } catch (err) {
      if (!same() || this.httpRoom() !== name) return false;
      this.newerRetryAt = Date.now() + OLDER_RETRY_MS;
      this.showNotice(err instanceof Error ? messageOf(err) : 'could not load newer lines');
      return false;
    } finally {
      late.close();
      this.hears.delete(heard);
      this.newerBusy = false;
    }
  }

  private hearLines(channel: string): { channel: string; lines: ChatLine[] } {
    const heard = { channel, lines: [] };
    this.hears.add(heard);
    return heard;
  }

  private keepHeard(lines: ChatLine[]) {
    for (const heard of this.hears) if (heard.channel === this.channel) heard.lines.push(...lines);
  }

  private openSealed(lines: ChatLine[]) {
    const shut = lines.filter((line) => line.sealed && line.lock !== 'ok');
    if (shut.length > 0) this.seal?.open(shut);
  }

  private async pageAfter(name: string, { id, sealed }: ChatLine): Promise<{ lines: ChatLine[]; short: boolean }> {
    const { seal, channel } = this;
    const lines = sealed ? [] : await chatGet(`/chat/${chatPath(name)}/after?id=${encodeURIComponent(id)}`);
    if (!seal || lines.length >= OLDER_PAGE) return { lines, short: lines.length < OLDER_PAGE };
    const more = await seal.newer(channel, sealed ? id : FIRST_SEALED);
    return { lines: [...lines, ...more], short: more.length < OLDER_PAGE };
  }

  private async newestPage(channel: string): Promise<{ lines: ChatLine[]; plain: ChatLine[]; next: string | null }> {
    const sealed = this.seal ? await this.seal.newest(channel) : null;
    if (sealed?.next) return { lines: sealed.lines, plain: [], next: sealed.next };
    const plain = await chatGet(latestPath(`${this.server}/${channel}`));
    return { lines: [...plain, ...(sealed?.lines ?? [])], plain, next: null };
  }

  private loadNewest(channel: string): Promise<boolean> {
    const going = this.newestAsks.get(channel);
    if (going) return going.work;
    const ask = { work: Promise.resolve(false) };
    const latest = () => this.newestAsks.get(channel) === ask;
    this.newestAsks.set(channel, ask);
    ask.work = this.askNewest(channel, latest).finally(() => {
      if (latest()) this.newestAsks.delete(channel);
    });
    return ask.work;
  }

  private async askNewest(channel: string, latest: () => boolean): Promise<boolean> {
    const { life, checks } = this;
    const same = this.accountStays();
    const wanted = () => same() && this.life === life && latest() && (channel === this.channel ? this.goesDown || (!this.pinned && this.unheld.has(channel)) : this.unheld.has(channel));
    const late = this.late.open();
    const heard = this.hearLines(channel);
    const order = ++asks;
    if (channel === this.channel) this.newestAgain.asking();
    try {
      const { lines, plain, next } = await this.newestPage(channel);
      if (!wanted()) return false;
      if (this.filedAfter(channel, order) || this.checks !== checks) return await this.askNewest(channel, latest);
      const page = late.redo(mergeLines(lines, heard.lines), channel);
      if (this.seal) this.sealNext.set(channel, next);
      this.unheld.delete(channel);
      if (channel === this.channel) this.newestAgain.stop();
      this.landNewest(channel, page);
      this.renameAwaited(channel, null);
      this.files(channel, plain, order);
      this.markQuotes(channel, plain);
      this.settleAcked(page);
      this.dropPosted();
      this.openSealed(page);
      return true;
    } catch (err) {
      if (!wanted() || channel !== this.channel) return false;
      const { goesDown } = this;
      this.goesDown = false;
      if (goesDown) this.showNotice(err instanceof Error ? messageOf(err) : 'could not load the newest lines');
      else if (!this.seal) void this.fillGap();
      else {
        this.renameAwaited(channel, null);
        if (!this.newestAgain.missed(err)) this.newestAgain.stop();
      }
      return false;
    } finally {
      late.close();
      this.hears.delete(heard);
    }
  }

  private landNewest(channel: string, page: ChatLine[]) {
    if (channel !== this.channel) {
      this.tails.set(channel, this.merge(channel, this.tails.get(channel) ?? [], page, LEFT_LINES));
      return;
    }
    if (!this.goesDown) {
      if (this.following) this.scrollPlan = 'bottom';
      this.showMerged(this.merge(channel, store.get(this.linesAtom), page, this.shownCap()));
      return;
    }
    this.unpin();
    this.noMoreOlder = false;
    this.countNone();
    this.follow(true);
    this.scrollPlan = 'bottom';
    this.swapLines(this.trim(channel, page, WINDOW_LINES));
  }

  async search(raw: string) {
    const q = raw.trim();
    if (!q) return;
    const asked = { q };
    const account = store.get(accountAtom);
    const wanted = () => this.searching === asked && store.get(accountAtom) === account;
    this.searching = asked;
    let crossed = true;
    while (crossed && wanted()) crossed = await this.askSearch(asked.q, wanted);
  }

  private async askSearch(q: string, wanted: () => boolean): Promise<boolean> {
    const name = this.httpRoom();
    if (!name) return false;
    const late = this.late.open();
    try {
      const lines = await chatGet(`/chat/${chatPath(name)}/search?q=${encodeURIComponent(q)}`, wanted);
      if (!wanted()) return false;
      if (late.crossed()) return true;
      store.set(this.resultsAtom, lines.flatMap((line) => late.redo([line], line.channel ?? this.channel)));
      store.set(this.resultsForAtom, q);
    } catch (err) {
      if (!wanted()) return false;
      if (late.crossed()) return true;
      store.set(this.resultsAtom, null);
      this.showNotice(err instanceof Error ? messageOf(err) : 'search failed');
    } finally {
      late.close();
    }
    return false;
  }

  clearResults() {
    this.searching = null;
    this.hideResults();
  }

  private hideResults() {
    store.set(this.resultsAtom, null);
    store.set(this.resultsForAtom, '');
  }

  private async pageAround(channel: string, id: string, seal = this.seal): Promise<SealedPage> {
    if (seal && isSealedId(id)) return seal.around(channel, id);
    return { lines: await chatGet(`/chat/${chatPath(`${this.server}/${channel}`)}/around/${encodeURIComponent(id)}`), next: null };
  }

  async lineNow(channel: string, id: string, seal: SealHooks | null): Promise<ChatLine | null> {
    if (!this.deleting.has(id) && store.get(this.deletedAtom).has(lineKey(channel, id))) return null;
    try {
      const { lines } = await looked(() => this.pageAround(channel, id, seal));
      return lines.find((l) => l.id === id) ?? null;
    } catch (err) {
      if (messageOf(err) === NO_SUCH_LINE) return null;
      throw err;
    }
  }

  async openLine(id: string, inChannel?: string, missing?: string): Promise<boolean> {
    if (inChannel !== undefined && inChannel !== this.channel) this.showChannel(inChannel);
    const name = this.httpRoom();
    if (!name) return false;
    if (store.get(this.linesAtom).some((l) => l.id === id)) {
      this.hold();
      this.scrollPlan = { id };
      store.set(this.scrollAtom, store.get(this.scrollAtom) + 1);
      return true;
    }
    const same = this.accountStays();
    const late = this.late.open();
    try {
      const page = await this.pageAround(this.channel, id);
      if (!same() || this.httpRoom() !== name) return false;
      const lines = late.redo(page.lines, this.channel);
      if (!lines.some((l) => l.id === id)) {
        this.showNotice(missing ?? 'could not open that line');
        return false;
      }
      this.goesDown = false;
      if (this.unheld.delete(this.channel)) this.keepHeard(store.get(this.linesAtom));
      this.follow(false);
      if (!this.pinned) this.pin(store.get(this.linesAtom));
      this.noMoreOlder = false;
      if (this.seal) this.sealNext.set(this.channel, page.next);
      this.scrollPlan = { id };
      this.swapLines(lines);
      this.openSealed(lines);
      return true;
    } catch (err) {
      if (!same()) return false;
      this.showNotice(missing ?? (err instanceof Error ? messageOf(err) : 'could not open that line'));
      return false;
    } finally {
      late.close();
    }
  }

  backToLatest() {
    if (this.pinned) {
      this.goesDown = true;
      void this.loadNewest(this.channel);
      return;
    }
    this.noMoreOlder = false;
    this.follow(true);
    this.scrollPlan = 'bottom';
    store.set(this.scrollAtom, store.get(this.scrollAtom) + 1);
  }

  private appendLine(line: ChatLine) {
    const lines = store.get(this.linesAtom);
    if (lines.some((have) => have.id === line.id)) return;
    if (isLate(lines, line)) {
      store.set(this.linesAtom, putInOrder(lines, line));
      this.countNewer([line]);
      return;
    }
    if (this.pinned) {
      this.keepHeard([line]);
      const known = this.newest !== null && lineOrder(line, this.newest) <= 0;
      this.comeAway([line]);
      if (known) this.countNewer([line]);
      else this.count([line]);
      return;
    }
    const all = [...lines, line];
    const next = this.following ? this.trim(this.channel, all, this.list.handOn() ? Math.max(MOST_LINES, lines.length) : WINDOW_LINES) : all;
    if (next.length <= lines.length) this.noMoreOlder = false;
    store.set(this.linesAtom, next);
    if (this.following) return this.fitSoon();
    this.count([line]);
    if (next.length <= MOST_LINES) return;
    this.grew = 'newer';
    this.fit();
  }
}

export function reconnectChat() {
  rtIdentify();
  for (const room of rooms.values()) room.reconnect();
}

export function refaceLines(name: string, avatar: number | null) {
  for (const room of rooms.values()) room.reface(name, avatar);
}

store.sub(shieldLocksAtom, () => {
  for (const room of rooms.values()) room.relock();
});

const dropLeftBoxes = () => {
  if (store.get(meAtom) || surelyNobody()) for (const room of rooms.values()) room.dropOthers();
};
store.sub(accountAtom, dropLeftBoxes);
onNobody(dropLeftBoxes);

export function findServerChat(server: string): ChatRoom | undefined {
  return rooms.get(chatRoomKey(server));
}

export async function searchRoom(raw: string) {
  if (shownServer) await rooms.get(shownServer)?.search(raw);
}

export { fromWire } from '@/infra/chat-wire';

export async function loadChannelPins(server: string, channel: string): Promise<PinnedLine[]> {
  const { pins } = await api.channelPins(server, channel);
  return pins.map(fromWire);
}

function signOf(who: string, place: string, { text, pictures, video, voice, reply }: Box): unknown[] {
  return [who, place, trimBlankLines(text), pictures.map((one) => one.sealed ?? one.id), video && (video.sealed ?? video.video?.id), voice && (voice.sealed ?? voice.audio?.id), reply?.id];
}

const isSealedId = (id: string) => /^s\d+$/.test(id);
const markOf = ({ id, at, sealed }: ChatLine): Mark => ({ id, at, sealed: sealed ? true : undefined });

function lineOrder(a: Mark, b: Mark): number {
  return a.sealed || b.sealed ? a.at - b.at || (a.sealed ? 1 : 0) - (b.sealed ? 1 : 0) : compareIds(a.id, b.id);
}

function oldestOf(lines: ChatLine[]): string | undefined {
  return lines.find((line) => !line.sealed)?.id;
}

function withLine(lines: ChatLine[], id: string, next: (line: ChatLine) => ChatLine): ChatLine[] {
  const at = lines.findIndex((l) => l.id === id);
  const line = lines[at];
  if (!line) return lines;
  const out = lines.slice();
  out[at] = next(line);
  return out;
}

function withoutLine(lines: ChatLine[], id: string): ChatLine[] {
  return lines.some((l) => l.id === id) ? lines.filter((l) => l.id !== id) : lines;
}

function isLate(have: ChatLine[], line: ChatLine): boolean {
  const last = have.at(-1);
  return last !== undefined && !line.sealed && !last.sealed && lineOrder(line, last) < 0;
}

function putInOrder(have: ChatLine[], line: ChatLine): ChatLine[] {
  const at = have.findIndex((one) => lineOrder(line, one) < 0);
  return at > 0 ? [...have.slice(0, at), line, ...have.slice(at)] : have;
}

function mergeLines(have: ChatLine[], more: ChatLine[]): ChatLine[] {
  const byId = new Map<string, ChatLine>();
  for (const line of have) byId.set(line.id, line);
  for (const line of more) byId.set(line.id, line);
  return [...byId.values()].sort(lineOrder);
}

function withChannelRenamed(q: string, from: string, to: string): string {
  return q.replace(/(?<!\S)((?:channel|in):#?)(\S+)/gi, (word, key: string, name: string) => (name.toLowerCase() === from.toLowerCase() ? key + to : word));
}

async function chatGet(path: string, wanted?: () => boolean): Promise<ChatLine[]> {
  return (await chatPage(path, wanted)).lines;
}

function chatPage(path: string, wanted?: () => boolean): Promise<ChatPage> {
  return linesInTime(({ signal, heard }) => pageOf(fetch(path, { cache: 'no-store', signal }), heard), wanted);
}

async function pageOf(response: Promise<Response>, heard: () => void): Promise<ChatPage> {
  const res = await response;
  let data: { lines?: ChatLine[]; kept_from?: unknown; error?: string } | null = null;
  try {
    data = JSON.parse(await textInPieces(res, heard));
  } catch (err) {
    if (res.ok) throw err instanceof SyntaxError ? new Error('no answer') : err;
  }
  if (!res.ok) throw new Error(data?.error || `http ${res.status}`);
  if (!data?.lines) throw new Error('no answer');
  return { lines: data.lines.map(fromWire), keptFrom: isLineId(data.kept_from) ? data.kept_from : undefined };
}

function quoteOf(line: ChatLine): ChatReply {
  return {
    id: line.id,
    from: line.from,
    text: [...line.text].slice(0, 120).join(''),
    verified: line.verified,
    avatar: line.avatar,
    images: line.images.length,
    video: Boolean(line.video),
    audio: Boolean(line.audio)
  };
}
