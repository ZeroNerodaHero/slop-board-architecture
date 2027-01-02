import {
  RiAddLine,
  RiArrowLeftLine,
  RiArrowRightSLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiEyeOffLine,
  RiForbidLine,
  RiGlobalLine,
  RiInformationLine,
  RiLockLine,
  RiLogoutBoxRLine,
  RiPaletteLine,
  RiSearchLine,
  RiShieldCheckLine,
  RiTimeLine,
  RiTimerLine,
  RiUserUnfollowLine,
  RiVipCrownLine,
  RiVolumeUpLine
} from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AutomodSection } from '@/app/explore/AutomodSection';
import { closeFirst, NOTHING_TOLD, tell, withoutAbout, withoutNotice } from '@/app/explore/emote-notices';
import { EmotesSection } from '@/app/explore/EmotesSection';
import { clockShape, clockWords, dayWords, secondsLeft, withFirst } from '@/app/explore/mod-lists';
import { CARD_ACTION, clearOnEscape, ListBox, ModCard, ModField, nameMatch, useClock, useModEvents, usePaged, useSlashFocus } from '@/app/explore/ModLists';
import { focusNowhere, KeepRowFocus } from '@/app/explore/KeepRowFocus';
import { readAgain, roomFollowed, roomNow, turnKey, useBox, useKeptField, useLastPress } from '@/app/explore/useKeptField';
import { type Drill, drillIn, drillOut } from '@/app/explore/role-drill';
import { asksWithBans, NSFW_TIP, nsfwLock, privacyToggle } from '@/app/explore/group-privacy';
import {
  api,
  canEditChannel,
  type Channel,
  aboutTheChannel,
  CHANNEL_CAP,
  type ChannelKind,
  type GroupBan,
  groupBanner,
  type GroupRole,
  type GroupTimeout,
  homeChannel,
  isVoice,
  messageOf,
  type GroupRoom,
  type Page,
  type PageAsk,
  isOutOfRange,
  refusedForSure,
  roleGone,
  type RolePart,
  type RolePerms,
  LEFT_WORDS,
  leftUnwritten,
  type SavedRole,
  type SaveTurn,
  type SeersChange,
  TEXT_FULL,
  VOICE_CHANNEL_CAP,
  VOICE_FULL,
  statusOf
} from '@/infra/api';
import { AltChip } from '@/shared-components/FlagChip';
import { NO_ANSWER } from '@/infra/ask-beside';
import { onAccountLeft, sameAccount } from '@/infra/atoms/auth-atoms';
import { cropPicture } from '@/infra/atoms/crop-atoms';
import { channelTitle, presses } from '@/infra/atoms/group-presses';
import { loadMoreMembers, editChannel, followChannelName, hearChannelName, missedReadsAtom, roomAtom, rosterMoreAtom, savedInRoom, setChannelRoles, timeoutsTickAtom, timesNameHeard } from '@/infra/atoms/room-atoms';
import { findMembers, type MemberOrder, orderOf } from '@/infra/member-list';
import { cleanName, isValidName } from '@/infra/names';
import { GROUP_BANNER, GROUP_ICON } from '@/infra/picture';
import { rowPressedTwice, spendPress } from '@/infra/double-press';
import type { GroupChange } from '@/infra/frames';
import { cleanInk } from '@/infra/group-ink';
import { allHeld, inTurn, pressedNow, pressedOn, type Turn } from '@/infra/in-turn';
import { MOBILE_QUERY } from '@/infra/mobile';
import { groupShareUrl } from '@/infra/group-share';
import { groupPath, groupSlug, learnSlugs } from '@/infra/group-slugs';
import { GROUP_NAME_CAP, TICKER_CAP, cleanTicker, renameWait } from '@/infra/group-rename';
import { forgetDoubt, isOwnShown, isOwnWord, mayStillCome, mayStillLand, ownPress, stillWaits, unlessCut, unlessOvertaken } from '@/infra/own-saves';
import { Overtaken, Unknown } from '@/infra/press';
import { DOUBLE_MS } from '@/infra/press-guard';
import { type OpenForm } from '@/infra/refusal-told';
import { banField, type ChannelField, seenOf } from '@/infra/room-changes';
import { samePage } from '@/infra/same-page';
import { store } from '@/infra/store';
import { UNREACHED } from '@/infra/unreached';
import { namedByChannel, type Part, partsText, type Press, type SavesEnd, fieldsOut, saveInTurn, savesOut, type Tell, type Titles, undone, type Unsaved, whyAlone, withoutPart } from '@/infra/unsaved';
import { TAB_TITLE_CAP } from '@/infra/tab-title';
import { type Alike, alikeWords } from '@/infra/typed-value';
import { clickInput, useUpload } from '@/infra/upload';
import { Badge } from '@/shared-components/Badge';
import { Button, PRESS } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { useLateError } from '@/shared-components/late-error';
import { GroupShieldSection } from '@/shared-components/shield/GroupShieldSection';
import { InvitesSection } from '@/shared-components/shield/InvitesSection';
import type { JoinAsks } from '@/shared-components/shield/join-asks';
import { BannedAsks, JoinRequests } from '@/shared-components/shield/JoinRequests';
import { Face } from '@/shared-components/Face';
import { GROUP_SWATCHES, GroupColorPick, GroupTextPick } from '@/shared-components/GroupColorPick';
import { groupTitle } from '@/shared-components/group-card';
import { GroupMark } from '@/shared-components/GroupMark';
import { BuryWall } from '@/shared-components/bury-wall';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { INPUT } from '@/shared-components/input';
import { PicturePick } from '@/shared-components/PicturePick';
import { PlainPicture } from '@/shared-components/PlainPicture';
import { DragHandle, movedTo, useReorder } from '@/shared-components/Reorderable';
import { SearchInput } from '@/shared-components/SearchInput';
import { Segmented, type SegmentedOption } from '@/shared-components/Segmented';
import { SaveTip } from '@/shared-components/SaveTip';
import { TapReason } from '@/shared-components/TapReason';
import { RenameClock } from '@/shared-components/RenameClock';
import { TIP_CARD, Tooltip, type TooltipAt } from '@/shared-components/Tooltip';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { UploadProgress } from '@/shared-components/UploadProgress';
import { LabeledSwitch } from '@/shared-components/LabeledSwitch';
import { VisibilityToggle } from '@/shared-components/VisibilityToggle';
import { SECTION_TITLE, Section } from '@/shared-components/user-modal/parts';
import { useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';
import {
  ABOUT_CAP,
  POWERS,
  reaches,
  cooldownWords,
  timedOut,
  untilWords,
  ownerRoleOf,
  OwnerMark,
  keptTo,
  ownsPictures,
  type Run,
  channelNameFault,
  shortNameFault,
  MoreRow,
  type ManageTab,
  GroupShareCard,
  sendGroupPicture
} from '@/app/explore/room-parts';

const COLORS = ['#5865f2', '#f85149', '#3fb950', '#f2cc60', '#bc8cff', '#ff9f43', '#39d2c0', '#ff6bcb'] as const;

const ROLE_CAP = 20;

const ORDERS: readonly SegmentedOption<MemberOrder>[] = [
  { value: 'name', label: 'name' },
  { value: 'newest', label: 'newest' },
  { value: 'oldest', label: 'oldest' }
];

function powerTip(power: (typeof POWERS)[number]): string {
  return `${power.label}: ${power.description}`;
}

const OWNER_POWERS = 'owner has every power';
const STRONGER = "it carries a power you don't hold";
const BESIDE_RAIL = 'max-w-[min(18rem,calc(100vw-5.5rem))] [overflow-wrap:anywhere]';
const FROM_LEFT: TooltipAt[] = ['top', 'bottom'];

function PowerIcons({ perms, color }: { perms: RolePerms; color?: string }) {
  return (
    <span data-tip-over className="flex shrink-0 items-center gap-1.5">
      {POWERS.map((power) => {
        const on = perms[power.key];
        return (
          <Tooltip key={power.key} content={powerTip(power)}>
            <span
              role="img"
              aria-label={on ? power.label : `no ${power.label}`}
              className={cn('flex', on ? !color && 'text-textSecondary' : 'text-textTertiary/40')}
              style={on && color ? { color } : undefined}
            >
              <power.Icon aria-hidden size={15} />
            </span>
          </Tooltip>
        );
      })}
    </span>
  );
}

function PowerTile({
  power,
  id,
  on,
  mine = true,
  locked = false,
  onToggle,
  className
}: {
  power: (typeof POWERS)[number];
  id: string;
  on: boolean;
  mine?: boolean;
  locked?: boolean;
  onToggle?: () => void;
  className?: string;
}) {
  const still = locked || !mine;
  const why = mine ? (locked ? OWNER_POWERS : null) : `${power.label}: not yours to give`;
  return (
    <TapReason why={why} tip={mine ? powerTip(power) : undefined} tapAt={FROM_LEFT} className="max-w-72 whitespace-normal" tapClassName={BESIDE_RAIL}>
      <button
        id={id}
        type="button"
        aria-pressed={on}
        aria-disabled={still || undefined}
        aria-description={mine ? power.description : `${power.description}, not yours to give`}
        onClick={() => !still && onToggle?.()}
        className={cn(
          'flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-card border px-1 transition-[background-color,border-color,transform] duration-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primaryBlue',
          on ? 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue' : 'border-primaryStroke text-textTertiary',
          still ? 'cursor-default' : cn('active:scale-[0.97] motion-reduce:active:scale-100', !on && 'hover:bg-primaryStroke/25'),
          !mine && 'opacity-40',
          className
        )}
      >
        <power.Icon aria-hidden size={18} className="shrink-0" />
        <span className={cn('max-w-full truncate text-[13px] font-semibold leading-[15px]', on ? 'text-primaryBlue' : 'text-textSecondary')}>{power.label}</span>
      </button>
    </TapReason>
  );
}

const TILE_SPAN = POWERS.map((power) => (power.key === 'filter' ? 'col-span-6' : 'col-span-2 md:col-span-1'));

function roleInk(color: string): string {
  return color.toLowerCase() === '#f2cc60' ? `light-dark(color-mix(in srgb, ${color} 58%, black), ${color})` : color;
}

const NO_PERMS: RolePerms = {
  appearance: false,
  roles: false,
  channels: false,
  kick: false,
  ban: false,
  emotes: false,
  filter: false
};

const COOLDOWNS = [0, 5, 15, 30, 60, 300];

const TIMEOUTS: { key: string; label: string }[] = [
  { key: '60', label: '1 minute' },
  { key: '600', label: '10 minutes' },
  { key: '3600', label: 'an hour' },
  { key: '86400', label: 'a day' }
];

const EXTENDS: { key: string; label: string }[] = [
  { key: '600', label: '10 more minutes' },
  { key: '3600', label: 'an hour more' },
  { key: '86400', label: 'a day more' }
];

const TIMEOUT_MAX_SECS = 7 * 86400;

const NAME_MENU =
  'select-inherit block max-w-full rounded-control text-left hover:underline focus-visible:underline slim:after:absolute slim:after:inset-x-0 slim:after:-inset-y-2';

interface MenuItem {
  key: string;
  label: string;
  color?: string;
}

function HoverMenu({
  label,
  items,
  onPick,
  className,
  children
}: {
  label: string;
  items: MenuItem[];
  onPick: (key: string) => void;
  className: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const plus = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLUListElement | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusFirst = useRef(false);
  const shownAt = useRef(0);

  const show = () => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = null;
    if (!open) shownAt.current = performance.now();
    setHost(plus.current?.closest<HTMLElement>('dialog:modal') ?? document.body);
    setOpen(true);
  };
  const hide = () => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = setTimeout(() => setOpen(false), 150);
  };
  const close = () => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = null;
    setOpen(false);
  };
  const leave = (e: ReactPointerEvent) => {
    if (e.pointerType !== 'touch') hide();
  };

  useEffect(
    () => () => {
      if (closing.current) clearTimeout(closing.current);
    },
    []
  );

  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !el) return;
    const place = () => {
      const a = plus.current?.getBoundingClientRect();
      if (!a) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      el.style.left = `${Math.max(4, Math.min(a.left, document.documentElement.clientWidth - w - 4))}px`;
      el.style.top = `${a.bottom + h <= document.documentElement.clientHeight - 4 ? a.bottom : Math.max(4, a.top - h)}px`;
    };
    place();
    if (focusFirst.current) {
      focusFirst.current = false;
      el.querySelector<HTMLButtonElement>('button')?.focus();
    }
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  if (items.length === 0) return null;

  function walk(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      plus.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }

  return (
    <>
      <button
        ref={plus}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') show();
        }}
        onPointerLeave={leave}
        onMouseDown={(e) => {
          if (menu.current?.contains(document.activeElement)) e.preventDefault();
        }}
        onClick={() => {
          if (open && performance.now() - shownAt.current > 500) {
            if (menu.current?.contains(document.activeElement)) plus.current?.focus({ preventScroll: true });
            return close();
          }
          focusFirst.current = true;
          show();
        }}
        className={className}
      >
        {children}
      </button>
      {open &&
        host &&
        createPortal(
          <ul
            ref={menu}
            role="menu"
            aria-label={label}
            onPointerEnter={show}
            onPointerLeave={leave}
            onMouseDown={(e) => e.preventDefault()}
            onKeyDown={walk}
            onBlur={(e) => {
              const to = e.relatedTarget;
              if (to instanceof Node && (menu.current?.contains(to) || plus.current === to)) return;
              close();
            }}
            className="fixed left-0 top-0 z-[70] flex min-w-32 flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary py-1 text-sm soft:px-1 bubble:px-1"
          >
            <li role="none" className="px-3 pb-1 pt-0.5 text-xs text-textTertiary">
              {label}
            </li>
            {items.map((item) => (
              <li key={item.key} role="none">
                <button
                  role="menuitem"
                  type="button"
                  data-pick={item.key}
                  className={cn(
                    'flex w-full items-center rounded-control px-3 py-1 text-left hover:bg-primaryStroke/20 focus-visible:bg-primaryStroke/20 focus-visible:outline-none',
                    item.color ? 'font-semibold' : 'text-textPrimary'
                  )}
                  style={item.color ? { color: item.color } : undefined}
                  onClick={() => {
                    close();
                    onPick(item.key);
                  }}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>,
          host
        )}
    </>
  );
}

interface ManageProps {
  server: string;
  room: GroupRoom;
  run: Run;
}

type FieldProps = Omit<ManageProps, 'run'> & { tell: Tell };

interface FormLineProps {
  keepForm: (form: OpenForm | null) => void;
  lineIn: ((longest: string) => ReactNode) | null;
}

interface GroupColors {
  color: string;
  ink: string | null;
}

interface ColorDraft extends GroupColors {
  changed: boolean;
  pick: (next: Partial<GroupColors>) => void;
  save: () => void;
}

const colorsOf = (room: GroupRoom): GroupColors => ({ color: room.color || GROUP_SWATCHES[0].hex, ink: cleanInk(room.text_color) });

const alikeColors: Alike<GroupColors> = (a, b) => a.color.toLowerCase() === b.color.toLowerCase() && a.ink === b.ink;

function saveOwn<T extends object>(server: string, what: 'about' | 'tab_title' | 'color' | 'title' | 'badge', saving: Promise<T>): Promise<T> {
  const isOwn = (change: GroupChange, done: T) => change.what === what && Object.entries(done).every(([part, value]) => (change as Record<string, unknown>)[part] === value);
  return savedInRoom(server, saving, isOwn, (done) => ({ what, ...done }) as unknown as GroupChange);
}

function useColorDraft({ server, room, tell }: FieldProps): ColorDraft {
  const { value, changed, type, save } = useKeptField({
    what: 'color',
    field: 'color',
    takesOver: true,
    room,
    read: colorsOf,
    alike: alikeColors,
    tell,
    send: ({ color, ink }, turn) => saveOwn(server, 'color', api.saveGroupColor(server, color, ink, turn))
  });
  return { ...value, changed, pick: (next) => type({ ...value, ...next }), save };
}

function ProfileSections({ server, room, run, tell, about }: ManageProps & FieldProps & { about: string }) {
  const draft = useColorDraft({ server, room, tell });
  return (
    <>
      <PicturesSection server={server} room={room} run={run} draft={draft} about={about} pictures={ownsPictures(room)} />
      <ColorSection server={server} room={room} draft={draft} />
    </>
  );
}

function PicturesSection({ server, room, run, draft, about, pictures }: ManageProps & { draft: ColorDraft; about: string; pictures: boolean }) {
  const color = room.color || '#5865f2';
  const banner = groupBanner(server, room.banner, 'wide');
  const iconUp = useUpload();
  const bannerUp = useUpload();
  const late = useLateError(run);

  async function pick(file: File, kind: 'icon' | 'banner') {
    const jpeg = await cropPicture(file, kind === 'icon' ? GROUP_ICON : GROUP_BANNER);
    if (!jpeg) return;
    await sendGroupPicture(kind === 'icon' ? iconUp : bannerUp, server, kind, jpeg, late('saved', kind === 'icon' ? 'picture' : 'banner', { asks: kind === 'icon' ? 'save picture' : 'save banner' }));
  }

  return (
    <section id="manage-pictures" className="flex flex-wrap items-start gap-4 py-6 first:pt-0 last:pb-0 slim:py-4 slim:first:pt-0 slim:last:pb-0">
      {pictures && (
        <div className="flex flex-col gap-2">
          <h3 className={SECTION_TITLE}>group image</h3>
          <UploadProgress kind="ring" state={iconUp.state} onRetry={() => clickInput('manage-icon-pick')} className="group/icon flex">
            <GroupMark id="manage-icon" name={server} color={color} icon={room.icon} className="h-24 w-24 rounded-avatar border border-primaryStroke text-3xl" />
            <PicturePick
              id="manage-icon-pick"
              label={room.icon === null ? 'add a picture' : 'change picture'}
              reveal="group-hover/icon:opacity-100"
              shape="avatar"
              className="inset-0"
              onPick={(file) => void pick(file, 'icon')}
            />
          </UploadProgress>
        </div>
      )}
      {pictures && (
        <div className="flex min-w-48 flex-1 flex-col gap-2 slim:min-w-40">
          <h3 className={SECTION_TITLE}>group banner</h3>
          <div id="manage-banner" className="group/banner relative h-24 overflow-hidden rounded-card border border-primaryStroke" style={{ backgroundColor: color }}>
            <UploadProgress kind="bucket" state={bannerUp.state} onRetry={() => clickInput('manage-banner-pick')} className="h-full">
              {banner ? (
                <PlainPicture src={banner.src} srcSet={banner.srcSet} sizes="max(100vw, 24rem)" className="h-full w-full object-cover" />
              ) : (
                <BuryWall color={color} seed={server} className="block h-full w-full" />
              )}
              <PicturePick
                id="manage-banner-pick"
                label={room.banner === null ? 'add a banner' : 'change banner'}
                reveal="group-hover/banner:opacity-100"
                shape="card"
                className="inset-0"
                onPick={(file) => void pick(file, 'banner')}
              />
            </UploadProgress>
          </div>
        </div>
      )}
      <div id="manage-share" className="flex flex-col gap-2 max-md:basis-full">
        <h3 className={SECTION_TITLE}>share</h3>
        <GroupShareCard
          id="group-share-copy"
          previewId="group-share-preview"
          server={server}
          room={room}
          url={groupShareUrl(window.location.origin, groupSlug(server))}
          color={draft.color}
          ink={draft.ink}
          about={about}
          className="aspect-[1200/630] h-24 max-md:h-auto max-md:w-full"
        />
      </div>
    </section>
  );
}

const TEXT_SAVE =
  'text-sm font-semibold text-primaryBlue transition-transform duration-100 slim:relative slim:self-stretch slim:after:absolute slim:after:-inset-x-1 slim:after:-inset-y-0.5';

const COLOR_ROW_LABEL = 'w-20 shrink-0 text-sm text-textSecondary max-md:w-full slim:-mb-1.5';

function ColorSection({ server, room, draft }: Omit<ManageProps, 'run'> & { draft: ColorDraft }) {
  const { color, ink, changed, save } = draft;
  const saveRef = useSaveShortcut({ dirty: changed, save });
  return (
    <Section id="manage-color" title="color">
      <div className="flex items-center gap-3">
        <GroupMark
          id="manage-color-mark"
          name={server}
          color={color}
          icon={room.icon}
          ink={ink}
          className="h-12 w-12 shrink-0 rounded-avatar border border-primaryStroke text-lg"
        />
        <Badge group={{ name: server, badge: room.badge, color, text_color: ink }} preview size="md" />
      </div>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) save();
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5 slim:gap-y-4">
          <span className={COLOR_ROW_LABEL}>primary</span>
          <GroupColorPick id="group-color" value={color} onChange={(hex) => draft.pick({ color: hex })} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 slim:gap-y-4">
          <span className={COLOR_ROW_LABEL}>secondary</span>
          <GroupTextPick id="group-text-color" value={ink} background={color} onChange={(hex) => draft.pick({ ink: hex })} />
        </div>
        <div className="flex justify-end">
          <SaveTip>
            <Button ref={saveRef} id="group-color-save" size="sm" variant="outline" type="submit" disabled={!changed}>
              save
            </Button>
          </SaveTip>
        </div>
      </form>
    </Section>
  );
}

async function renameGroup(server: string, name: string, turn: SaveTurn): Promise<void> {
  const done = await saveOwn(server, 'title', api.saveGroupName(server, name, turn));
  if ((roomFollowed(server)?.slug ?? done.slug) === done.slug) learnSlugs([{ name: server, slug: done.slug }]);
}

const hasWords = (words: string): boolean => words.trim() !== '';

const titleOf = (room: GroupRoom): string => groupTitle({ name: room.name, title: room.title });

function NameSection({ server, room, tell }: FieldProps) {
  const saved = titleOf(room);
  const [now] = useState(() => Date.now());
  const field = useKeptField({ what: 'name', field: 'title', named: 'group name', room, read: titleOf, alike: alikeWords, tell, fits: hasWords, send: (name, turn) => renameGroup(server, name.trim(), turn) });
  const wait = renameWait(room.renamed_at, Math.max(now, (room.renamed_at ?? 0) * 1000));
  const saveRef = useSaveShortcut({ dirty: field.changed, enabled: wait === 0, save: () => field.save() });
  return (
    <Section id="manage-name" title="name">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (wait === 0 && field.changed) field.save();
        }}
      >
        <input
          id="group-name"
          value={wait > 0 ? saved : field.value}
          onChange={(e) => field.type(e.target.value)}
          onFocus={field.hold}
          onBlur={field.leave}
          maxLength={GROUP_NAME_CAP}
          disabled={wait > 0}
          aria-label="name"
          className={cn(INPUT, 'min-w-0 flex-1')}
        />
        {wait > 0 ? (
          <RenameClock id="group-name-wait" seconds={wait} className="self-center" />
        ) : (
          <SaveTip>
            <button ref={saveRef} id="group-name-save" type="submit" className={cn(TEXT_SAVE, PRESS)}>
              save
            </button>
          </SaveTip>
        )}
      </form>
    </Section>
  );
}

async function rebadgeGroup(server: string, badge: string, turn: SaveTurn): Promise<void> {
  await saveOwn(server, 'badge', api.setGroupBadge(server, badge, turn));
}

const badgeOf = (room: GroupRoom): string => room.badge;

function BadgeSection({ server, room, tell }: FieldProps) {
  const saved = badgeOf(room);
  const [now] = useState(() => Date.now());
  const field = useKeptField({ what: 'badge', field: 'badge', room, read: badgeOf, alike: alikeWords, tell, fits: hasWords, send: (badge, turn) => rebadgeGroup(server, badge, turn) });
  const wait = renameWait(room.badge_changed_at, Math.max(now, (room.badge_changed_at ?? 0) * 1000));
  const dirty = field.value !== '' && field.changed;
  const shown = wait > 0 ? saved : field.value;
  const saveRef = useSaveShortcut({ dirty, enabled: wait === 0, save: () => field.save() });
  return (
    <Section id="manage-badge" title="badge">
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (wait === 0 && dirty) field.save();
        }}
      >
        <input
          id="group-badge"
          value={shown}
          onChange={(e) => field.type(cleanTicker(e.target.value))}
          onFocus={field.hold}
          onBlur={field.leave}
          maxLength={TICKER_CAP}
          disabled={wait > 0}
          placeholder="ticker"
          aria-label="badge"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          className={cn(INPUT, 'min-w-0 flex-1 font-mono tabular-nums')}
        />
        <Badge
          id="group-badge-preview"
          group={{ name: server, badge: shown || saved, color: room.color || GROUP_SWATCHES[0].hex, text_color: cleanInk(room.text_color), icon: room.icon }}
          preview
          size="md"
          className="shrink-0"
        />
        {wait > 0 ? (
          <RenameClock id="group-badge-wait" seconds={wait} what="badge" className="self-center" />
        ) : (
          <SaveTip>
            <button ref={saveRef} id="group-badge-save" type="submit" className={cn(TEXT_SAVE, PRESS)}>
              save
            </button>
          </SaveTip>
        )}
      </form>
    </Section>
  );
}

const aboutOf = (room: GroupRoom): string => room.about;

function useAboutField({ server, room, tell }: FieldProps) {
  return useKeptField({
    what: 'about',
    field: 'about',
    takesOver: true,
    room,
    read: aboutOf,
    alike: alikeWords,
    tell,
    send: (about, turn) => saveOwn(server, 'about', api.saveGroupAbout(server, about.trim(), turn))
  });
}

function AboutSection({ field }: { field: ReturnType<typeof useAboutField> }) {
  const saveRef = useSaveShortcut({ dirty: field.changed, save: () => field.save() });
  return (
    <Section title="about">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          field.save();
        }}
      >
        <input
          id="group-about"
          value={field.value}
          onChange={(e) => field.type(e.target.value)}
          onFocus={field.hold}
          onBlur={field.leave}
          maxLength={200}
          aria-label="about"
          className={cn(INPUT, 'min-w-0 flex-1')}
        />
        <SaveTip>
          <button ref={saveRef} type="submit" className={cn(TEXT_SAVE, PRESS)}>
            save
          </button>
        </SaveTip>
      </form>
    </Section>
  );
}

const tabTitleOf = (room: GroupRoom): string => room.tab_title ?? '';

function TabTitleSection({ server, room, tell }: FieldProps) {
  const field = useKeptField({
    what: 'tab title',
    field: 'tab_title',
    takesOver: true,
    room,
    read: tabTitleOf,
    alike: alikeWords,
    tell,
    send: (title, turn) => saveOwn(server, 'tab_title', api.saveGroupTabTitle(server, title.trim(), turn))
  });
  const saveRef = useSaveShortcut({ dirty: field.changed, save: () => field.save() });
  return (
    <Section id="manage-tab-title" title="tab title">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          field.save();
        }}
      >
        <input
          id="group-tab-title"
          value={field.value}
          onChange={(e) => field.type(e.target.value)}
          onFocus={field.hold}
          onBlur={field.leave}
          maxLength={TAB_TITLE_CAP}
          placeholder="default"
          aria-label="tab title"
          className={cn(INPUT, 'min-w-0 flex-1')}
        />
        <SaveTip>
          <button ref={saveRef} type="submit" className={cn(TEXT_SAVE, PRESS)}>
            save
          </button>
        </SaveTip>
      </form>
    </Section>
  );
}

const NSFW_ON = { text: 'nsfw', Icon: RiEyeOffLine };

const NSFW_OFF = { text: 'no nsfw', Icon: RiShieldCheckLine };

function PrivacySection({ server, room, run }: ManageProps) {
  const privacy = privacyToggle(room);
  const nsfw = room.adult === true;
  const why = nsfwLock(room);
  const showNsfw = room.owner || room.admin;
  return (
    <section id="manage-privacy" className="flex flex-col gap-4 py-6 first:pt-0 last:pb-0 slim:gap-3 slim:py-4 slim:first:pt-0 slim:last:pb-0">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor="room-private" className="text-sm font-semibold text-textPrimary">
          server privacy
        </label>
        <VisibilityToggle
          isPublic={privacy.isPublic}
          disabled={privacy.disabled}
          ids={['room-public', 'room-private']}
          onChange={(next) => void run(() => presses.setPublic(server, next), 'saved', 'privacy')}
        />
      </div>
      <GroupShieldSection server={server} room={room} run={run} />
      {showNsfw && (
        <div>
          <div id="manage-nsfw" className="flex min-h-[34px] items-center justify-between gap-4 max-md:min-h-10 slim:min-h-9">
            <span className="flex items-center gap-1.5">
              <label htmlFor="group-adult" className="text-sm font-semibold text-textPrimary">
                nsfw
              </label>
              <NsfwTip />
            </span>
            <span className="flex items-center gap-3">
              {room.admin && room.adult_locked && (
                <Button id="group-adult-unlock" size="sm" variant="secondary" onClick={() => void run(() => presses.liftAdultLock(server), 'saved', 'nsfw lock')}>
                  lift lock
                </Button>
              )}
              <LabeledSwitch
                id="group-adult"
                label="nsfw"
                checked={nsfw}
                on={NSFW_ON}
                off={NSFW_OFF}
                disabled={why !== null}
                onChange={(next) => void run(() => presses.setAdult(server, next), 'saved', 'nsfw')}
              />
            </span>
          </div>
          {why && (
            <p id="group-adult-why" className="mt-1 text-xs text-textTertiary">
              {why}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function NsfwTip() {
  const button = useRef<HTMLButtonElement | null>(null);
  const touch = useRef(false);
  const [tapped, setTapped] = useState(false);

  useEffect(() => {
    if (!tapped) return;
    const away = (e: globalThis.PointerEvent) => {
      if (e.target instanceof Node && button.current?.contains(e.target)) return;
      setTapped(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [tapped]);

  return (
    <Tooltip content={NSFW_TIP} id="group-nsfw-tip" open={tapped} className="max-w-72 whitespace-normal">
      <button
        ref={button}
        id="group-nsfw-info"
        type="button"
        aria-label="what nsfw does"
        aria-describedby="group-nsfw-tip"
        onPointerDown={(e) => {
          touch.current = e.pointerType === 'touch';
        }}
        onClick={() => {
          if (touch.current) setTapped((open) => !open);
        }}
        onBlur={() => setTapped(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setTapped(false);
        }}
        className="-m-1 inline-flex rounded-control p-1 slim:relative slim:after:absolute slim:after:-inset-2.5 text-textTertiary transition-[color,transform] duration-150 hover:text-textPrimary focus-visible:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
      >
        <RiInformationLine aria-hidden size={16} />
      </button>
    </Tooltip>
  );
}

const MEMBER_ACT =
  'slim:relative slim:after:absolute slim:after:-inset-x-[3px] slim:after:-inset-y-[7px] inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-primaryStroke text-textTertiary transition-[color,border-color,transform] duration-100 hover:border-secondaryStroke hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100';

function MembersSection({ server, room, me, run }: ManageProps & { me: string | null }) {
  const [handing, setHanding] = useState<string | null>(null);
  const members = room.roster ?? [];
  const more = useAtomValue(rosterMoreAtom);
  const roleName = (id: string) => room.roles.find((role) => role.id === id)?.name ?? 'role';
  const owners = members.filter((member) => member.owner).length;
  const order = orderOf(room.member_order);
  const [query, setQuery] = useState('');
  const shown = findMembers(members, query);
  const permsOf = (id: string) => room.roles.find((role) => role.id === id)?.perms ?? NO_PERMS;

  return (
    <section id="manage-members-section" className="flex flex-col gap-2">
      <div id="manage-members-tools" className="flex items-center gap-2 slim:flex-wrap">
        <SearchInput
          id="manage-members-search"
          label="search members"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={clearOnEscape(query, () => setQuery(''))}
          onClear={() => setQuery('')}
          maxLength={32}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="flex-1 slim:basis-24"
        />
        {room.perms.appearance && room.member_order !== undefined && (
          <Segmented
            id="member-order"
            label="sort members"
            options={ORDERS}
            value={order}
            onChange={(next) => void run(() => presses.setMemberOrder(server, next), 'saved', 'member order')}
            className="h-8 shrink-0 max-md:h-10 slim:grow"
          />
        )}
      </div>
      <ul id="manage-members" className="flex flex-col gap-2">
        {shown.map((member) => {
          const touch = room.perms.roles && (!member.owner || room.owner);
          const offer = touch ? room.roles.filter((role) => !member.roles.some((held) => held.id === role.id) && reaches(room, role.perms)) : [];
          const removable = member.name !== me && (!member.owner || (room.owner && owners > 1));
          const handable = room.owner && !member.owner && member.name !== me;
          const quiet = timedOut(member);
          const kickable = room.perms.kick && removable;
          const bannable = room.perms.ban && removable;
          const unowned = room.owner && member.owner && removable;
          const acts = kickable || bannable || unowned || handable;
          const second = member.roles.length > 0 || offer.length > 0;
          return (
            <li
              key={member.name}
              data-member={member.name}
              data-owner={member.owner || undefined}
              className="flex flex-col gap-2 rounded-card border border-primaryStroke p-3 slim:gap-3.5"
            >
              <div className="flex items-center gap-2 slim:flex-wrap slim:gap-y-3">
                <Face name={member.name} version={member.avatar ?? null} className="h-8 w-8 shrink-0" />
                <div className="flex min-w-0 flex-1 items-center gap-2 slim:basis-[4.5rem]">
                  <span className="truncate font-medium">{member.name}</span>
                  {member.owner && <OwnerMark name={ownerRoleOf(room)} words size={12} />}
                  {member.possible_alt && <AltChip id={`member-alt-${member.name}`} />}
                </div>
                {acts && (
                  <div data-acts className="flex shrink-0 items-center gap-1 slim:ml-auto">
                    {kickable &&
                      (quiet ? (
                        <Tooltip content={`lift timeout · until ${untilWords(member.timeout ?? 0)}`}>
                          <button
                            id={`timeout-lift-${member.name}`}
                            type="button"
                            data-timed-out
                            aria-label={`lift ${member.name}'s timeout`}
                            className={cn(MEMBER_ACT, 'border-decrease/50 text-decrease hover:border-decrease hover:text-decrease')}
                            onClick={() => void run(() => presses.liftTimeout(server, member.name), 'saved', `timeout of ${member.name}`, undefined, { press: `lift timeout of ${member.name}`, named: `timeout of ${member.name} not lifted`, about: { member: member.name, mark: 'timeout', power: 'kick', inRow: true } })}
                          >
                            <RiTimerLine aria-hidden size={16} />
                          </button>
                        </Tooltip>
                      ) : (
                        <Tooltip content="time out">
                          <HoverMenu
                            label={`time ${member.name} out`}
                            items={TIMEOUTS}
                            onPick={(seconds) => void run(() => presses.timeout(server, member.name, Number(seconds)), 'saved', `timeout of ${member.name}`, undefined, { press: `set timeout of ${member.name}`, named: `timeout of ${member.name} not set`, about: { member: member.name, mark: { timeoutWas: member.timeout ?? null }, power: 'kick', inRow: true } })}
                            className={MEMBER_ACT}
                          >
                            <RiTimerLine aria-hidden size={16} />
                          </HoverMenu>
                        </Tooltip>
                      ))}
                    {kickable && (
                      <Tooltip content="kick">
                        <button
                          type="button"
                          aria-label={`kick ${member.name}`}
                          className={MEMBER_ACT}
                          onClick={(e) => !rowPressedTwice(e.nativeEvent) && void run(() => presses.kick(server, member.name), 'kicked', member.name, undefined, { about: { member: member.name, power: 'kick', inRow: true } })}
                        >
                          <RiLogoutBoxRLine aria-hidden size={16} />
                        </button>
                      </Tooltip>
                    )}
                    {bannable && (
                      <Tooltip content="ban">
                        <button
                          type="button"
                          aria-label={`ban ${member.name}`}
                          className={cn(MEMBER_ACT, 'text-decrease hover:border-decrease hover:text-decrease')}
                          onClick={(e) => !rowPressedTwice(e.nativeEvent) && void run(() => presses.ban(server, member.name, ''), 'banned', member.name, undefined, { about: { member: member.name, power: 'ban', inRow: true, isBan: true } })}
                        >
                          <RiForbidLine aria-hidden size={16} />
                        </button>
                      </Tooltip>
                    )}
                    {unowned && (
                      <Tooltip content="remove owner">
                        <button
                          type="button"
                          aria-label={`remove ${member.name} as owner`}
                          className={MEMBER_ACT}
                          onClick={(e) => !rowPressedTwice(e.nativeEvent) && void run(() => presses.revokeOwner(server, member.name), 'saved', 'owners', undefined, { press: `remove owner ${member.name}`, named: `${member.name} not removed as owner`, about: { member: member.name, mark: 'owner' } })}
                        >
                          <RiUserUnfollowLine aria-hidden size={16} />
                        </button>
                      </Tooltip>
                    )}
                    {handable && (
                      <Tooltip content="transfer ownership">
                        <button
                          id={`transfer-owner-${member.name}`}
                          type="button"
                          aria-label={`transfer ownership to ${member.name}`}
                          className={MEMBER_ACT}
                          onClick={() => setHanding(member.name)}
                        >
                          <RiVipCrownLine aria-hidden size={16} />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                )}
              </div>
              {second && (
                <div data-roles className="flex flex-wrap items-center gap-1.5 pl-10 slim:gap-y-4">
                  {member.roles.map((role) => (
                    <span
                      key={role.id}
                      data-held={role.name}
                      className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-control border border-primaryStroke px-2 text-xs font-medium text-textPrimary"
                    >
                      {role.color && <span aria-hidden className="h-2 w-2 shrink-0 rounded-cell" style={{ backgroundColor: role.color }} />}
                      <span className="truncate">{role.name}</span>
                      {touch && reaches(room, permsOf(role.id)) && (
                        <Tooltip content="remove role">
                          <button
                            type="button"
                            data-icon14
                            className="-mr-1 inline-flex h-4 w-4 slim:relative slim:after:absolute slim:after:-inset-x-1 slim:after:-inset-y-3 shrink-0 items-center justify-center rounded-control text-textTertiary transition-[color,transform] duration-100 hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                            aria-label={`take ${role.name} from ${member.name}`}
                            onClick={(e) => !rowPressedTwice(e.nativeEvent) && void run(() => presses.holdRole(server, role.id, member.name, false), 'saved', `roles of ${member.name}`, undefined, { press: `take ${role.id} from ${member.name}`, named: `${role.name} not taken off ${member.name}`, asks: `take role ${role.name} from ${member.name}`, about: { role: role.id, member: member.name, mark: { role: role.id }, power: 'roles', inRow: true } })}
                          >
                            <RiCloseLine aria-hidden size={12} />
                          </button>
                        </Tooltip>
                      )}
                    </span>
                  ))}
                  {offer.length > 0 && (
                    <Tooltip content="add role">
                      <HoverMenu
                        label={`give ${member.name} a role`}
                        items={offer.map((role) => ({ key: role.id, label: role.name, color: role.color }))}
                        onPick={(id) => void run(() => presses.holdRole(server, id, member.name, true), 'saved', `roles of ${member.name}`, undefined, { press: `give ${id} to ${member.name}`, named: `${roleName(id)} not given to ${member.name}`, asks: `give role ${roleName(id)} to ${member.name}`, about: { role: id, member: member.name, mark: { lacksRole: id }, power: 'roles', inRow: true } })}
                        className={cn(MEMBER_ACT, 'h-6 w-6 slim:after:-inset-y-[9px]')}
                      >
                        <RiAddLine aria-hidden size={14} />
                      </HoverMenu>
                    </Tooltip>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {room.roster_next && (
          <MoreRow id="manage-members-more" at={room.roster_next} busy={more === 'busy'} failed={more === 'failed'} onMore={(height) => void loadMoreMembers(height)} />
        )}
      </ul>
      {handing && (
        <ConfirmDialog
          id={`transfer-owner-${handing}-confirm`}
          title={`transfer ownership to ${handing}?`}
          heroIcon={RiVipCrownLine}
          heroDanger
          message={`you stop being ${ownerRoleOf(room)}. only they can undo.`}
          yes="yes, transfer"
          onYes={() => {
            const name = handing;
            setHanding(null);
            void run(() => presses.transfer(server, name), 'transferred', 'group', undefined, { about: { member: name, mark: 'plain' } });
          }}
          onNo={() => setHanding(null)}
        />
      )}
    </section>
  );
}

function extendedSeconds(until: number, add: string): number {
  return Math.min(TIMEOUT_MAX_SECS, Math.max(0, until - Math.floor(Date.now() / 1000)) + Number(add));
}

const timeoutKey = (t: GroupTimeout) => t.name;

const banKey = (b: GroupBan) => b.name;

function opensOnDelete(open: () => void) {
  return (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    e.preventDefault();
    open();
  };
}

function TimeoutsSection({ server, run }: ManageProps) {
  const tick = useAtomValue(timeoutsTickAtom);
  const late = useLateError(run);
  const [q, setQ] = useState('');
  const [told, setTold] = useState(NOTHING_TOLD);
  const [front] = told.notices;
  const lifted = useRef(new Set<string>());
  const field = useRef<HTMLInputElement | null>(null);
  const list = usePaged<GroupTimeout, Page<GroupTimeout>>((ask) => api.groupTimeouts(server, ask), q, timeoutKey, `${server}:${tick}`);
  const now = useClock(1000, (list.items?.length ?? 0) > 0);
  useSlashFocus(() => field.current);

  useModEvents((event) => {
    if (event.what !== 'timeout') return;
    if (event.until === null) {
      lifted.current.add(event.who);
      setTold((was) => withoutAbout(was, (about) => about === event.who));
      return list.put((rows) => rows.filter((t) => t.name !== event.who));
    }
    lifted.current.delete(event.who);
    const until = event.until;
    if (list.holds(event.who)) return list.put((rows) => rows.map((t) => (t.name === event.who ? { ...t, until } : t)));
    if (list.asked && !nameMatch(event.who, list.asked)) return;
    const fresh: GroupTimeout = { name: event.who, avatar: null, until, reason: '', by: null, member: true, created_at: Math.floor(Date.now() / 1000) };
    list.put((rows) => withFirst(rows, fresh, timeoutKey));
  });

  function fails(name: string, tries: string, err: unknown) {
    if (lifted.current.has(name)) return;
    const notice = `${tries} timeout ${name}: ${whyAlone(err)}`;
    setTold((now) => tell(now, { about: name, line: notice, notice, unseen: true }, true));
  }

  async function lift(item: GroupTimeout) {
    lifted.current.delete(item.name);
    const toldLate = late('lifted', `timeout of ${item.name}`, { press: `lift timeout of ${item.name}`, about: { member: item.name, mark: 'timeout', until: item.until, power: 'kick', inRow: true } });
    try {
      await presses.liftTimeout(server, item.name);
      list.put((rows) => rows.filter((t) => t.name !== item.name));
    } catch (err) {
      if (!toldLate(err)) fails(item.name, 'lift', err);
    }
  }

  function extend(item: GroupTimeout, add: string) {
    lifted.current.delete(item.name);
    const toldLate = late('extended', `timeout of ${item.name}`, { about: { member: item.name, mark: 'timeout', until: item.until, power: 'kick' } });
    presses.timeout(server, item.name, extendedSeconds(item.until, add), { reason: item.reason, was: item.until, add: Number(add) }).catch((err: unknown) => {
      if (!toldLate(err)) fails(item.name, 'extend', err);
    });
  }

  const running = (list.items ?? []).filter((item) => item.until * 1000 > now);
  const gone = (list.items?.length ?? 0) - running.length;
  const isOver = (name: string) => {
    const item = list.items?.find((one) => one.name === name);
    return item ? item.until * 1000 <= now : list.items !== null && !list.hasMore && (!list.asked || nameMatch(name, list.asked) !== undefined);
  };
  const left = withoutAbout(told, isOver);
  if (left !== told) setTold(left);

  return (
    <div className="flex flex-col gap-2.5">
      <SearchInput
        ref={field}
        id="timeouts-search"
        label="search timeouts"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={clearOnEscape(q, () => setQ(''))}
        onClear={() => setQ('')}
        autoComplete="off"
        spellCheck={false}
        maxLength={32}
      />
      <ListBox
        id="group-timeouts"
        label="timed out"
        count={list.count === null ? '—' : String(Math.max(0, list.count - (list.asked ? 0 : gone)))}
        kind="cards"
        loading={list.items === null && !list.failed}
        empty={
          list.failed && list.items === null
            ? { icon: <RiErrorWarningLine aria-hidden size={22} />, text: "couldn't load" }
            : running.length === 0
              ? list.asked
                ? { icon: <RiSearchLine aria-hidden size={22} />, text: 'no matches' }
                : { icon: <RiTimerLine aria-hidden size={22} />, text: 'nobody is timed out' }
              : null
        }
        query={list.asked}
        more={list.more}
        hasMore={list.hasMore}
        onMore={list.loadMore}
      >
        {running.map((item) => {
          const secs = secondsLeft(item.until, now);
          const more = secs < TIMEOUT_MAX_SECS ? EXTENDS : [];
          return (
            <ModCard
              key={item.name}
              id={`timeout-${item.name}`}
              name={item.name}
              avatar={item.avatar}
              q={list.asked}
              line={
                <>
                  <span className="inline-grid tabular-nums text-decrease">
                    <span aria-hidden className="invisible col-start-1 row-start-1">
                      {clockShape(secs)} left
                    </span>
                    <span className="col-start-1 row-start-1">{clockWords(secs)} left</span>
                  </span>
                  {item.by && ` · ${item.by}`}
                  {!item.member && ' · left group'}
                </>
              }
              head={
                item.member && more.length > 0
                  ? (marked) => (
                      <Tooltip content="extend">
                        <HoverMenu label={`extend ${item.name}`} items={more} onPick={(add) => extend(item, add)} className={NAME_MENU}>
                          {marked}
                        </HoverMenu>
                      </Tooltip>
                    )
                  : undefined
              }
            >
              <Tooltip content="lift">
                <Button
                  id={`timeouts-lift-${item.name}`}
                  size="sm"
                  variant="secondary"
                  aria-label={`lift ${item.name}`}
                  onClick={(e) => !rowPressedTwice(e.nativeEvent) && void lift(item)}
                  className={CARD_ACTION}
                >
                  lift
                </Button>
              </Tooltip>
            </ModCard>
          );
        })}
      </ListBox>
      {front && <TextNotice id="timeouts-error-dialog" key={front.id} text={front.notice} onGone={() => setTold((now) => withoutNotice(now, front.id))} onClose={() => setTold((now) => closeFirst(now, true))} />}
    </div>
  );
}

interface BanError {
  text: string;
  who: string;
  ends: 'banned' | 'unbanned';
}

function BansSection({ server, room, run, asks }: ManageProps & { asks: JoinAsks }) {
  const late = useLateError(run);
  const [name, nameNow, setName] = useBox('');
  const [again, setAgain] = useState(0);
  const missedReads = useAtomValue(missedReadsAtom);
  const [reason, setReason] = useState('');
  const [banning, setBanning] = useState<string | null>(null);
  const asked = useRef<string | null>(null);
  const [unbanning, setUnbanning] = useState<GroupBan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<BanError | null>(null);
  const heard = useRef(new Map<string, 'banned' | 'unbanned'>());
  const field = useRef<HTMLInputElement | null>(null);
  const read = useRef({ after: -1, out: false });
  const list = usePaged<GroupBan, Page<GroupBan>>(readBans, name, banKey, `${server} ${again} ${missedReads}`);
  const now = useClock(60_000, true);
  useSlashFocus(() => field.current);

  const shows = (who: string) => !list.asked || nameMatch(who, list.asked) !== undefined;

  async function readBans(ask: PageAsk): Promise<Page<GroupBan>> {
    if (ask.cursor) return api.groupBans(server, ask);
    const mine = { after: roomNow(room).save_seq ?? -1, out: true };
    read.current = mine;
    try {
      return await api.groupBans(server, { ...ask, limit: Math.max(ask.limit ?? 0, list.items?.length ?? 0) });
    } catch (err) {
      mine.after = -1;
      throw err;
    } finally {
      mine.out = false;
    }
  }

  useModEvents((event) => {
    if (event.what === 'timeout') return;
    if (event.what === 'late' ? event.at > read.current.after : read.current.out) setAgain((n) => n + 1);
    if (event.what === 'late') return;
    const { who: whose, what } = event;
    heard.current.set(whose, what);
    setError((was) => (was?.who === whose && was.ends === what ? null : was));
    if (event.what === 'unbanned') return list.put((rows) => rows.filter((b) => b.name !== event.who));
    if (!shows(event.who)) return;
    const fresh: GroupBan = { name: event.who, avatar: null, reason: event.reason, banned_at: Math.floor(Date.now() / 1000), by: null };
    list.put((rows) => withFirst(rows, { ...(rows.find((b) => b.name === event.who) ?? fresh), reason: event.reason, banned_at: fresh.banned_at }, banKey));
  });

  const who = name.trim().toLowerCase();
  const listed = list.asked === name.trim() && (list.items ?? []).some((b) => b.name === who);

  function ban() {
    if (!who || listed || asked.current === who) return;
    asked.current = who;
    heard.current.delete(who);
    const toldLate = late('banned', who, { about: { member: who, isBan: true, power: 'ban' } });
    const same = sameAccount();
    const why = reason.trim();
    void inTurn(
      turnKey(server, 'ban'),
      async (_, turn) => {
        if (same()) turn.leaving?.cut();
        setBanning(who);
        try {
          if (!same()) return;
          await presses.ban(server, who, why, turn);
          if (nameNow.current === name) {
            list.put((rows) => withFirst(rows, { name: who, avatar: null, reason: why, banned_at: Math.floor(Date.now() / 1000), by: null }, banKey));
            setName('');
          } else setAgain((n) => n + 1);
          setReason((now) => (now === reason ? '' : now));
        } catch (err) {
          if (!turn.cut.aborted && !toldLate(err)) fails(who, 'banned', err);
        } finally {
          if (!turn.cut.aborted) {
            if (asked.current === who) asked.current = null;
            setBanning(null);
          }
        }
      },
      true,
      { seen: () => seenOf(roomNow(room), banField(who)) }
    );
  }

  function fails(whose: string, ends: BanError['ends'], err: unknown) {
    if (heard.current.get(whose) !== ends) setError({ text: messageOf(err), who: whose, ends });
  }

  async function unban(item: GroupBan) {
    heard.current.delete(item.name);
    const toldLate = late('unbanned', item.name, { about: { unban: item.name, power: 'ban' } });
    setBusy(true);
    try {
      await presses.unban(server, item.name);
      list.put((rows) => rows.filter((b) => b.name !== item.name));
    } catch (err) {
      if (!toldLate(err)) fails(item.name, 'unbanned', err);
    } finally {
      setBusy(false);
      setUnbanning((now) => (now?.name === item.name ? null : now));
    }
  }

  const rows = list.items ?? [];
  const isListed = rows.some((b) => b.name === error?.who);
  if (error && (error.ends === 'banned' ? isListed : !isListed && list.items !== null && !list.hasMore && shows(error.who))) setError(null);

  return (
    <div className="flex flex-col gap-2.5">
      {asksWithBans(room) && <BannedAsks server={server} asks={asks} run={run} />}
      <form
        className="flex gap-2 max-sm:grid max-sm:grid-cols-[1fr_1fr_auto] slim:flex slim:flex-wrap"
        onSubmit={(e) => {
          e.preventDefault();
          ban();
        }}
      >
        <ModField
          ref={field}
          id="ban-name"
          label="ban a name"
          search
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={clearOnEscape(name, () => setName(''))}
          placeholder="username"
          maxLength={32}
          className="flex-1 slim:basis-28"
        />
        <ModField
          id="ban-reason"
          label="ban reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={clearOnEscape(reason, () => setReason(''))}
          placeholder="reason"
          maxLength={ABOUT_CAP}
          className="flex-1 slim:basis-28"
        />
        <Button id="ban-submit" type="submit" size="sm" variant="danger" disabled={!who || listed || banning === who} className="w-16 shrink-0 slim:ml-auto">
          ban
        </Button>
      </form>
      <ListBox
        id="group-bans"
        label="banned"
        count={list.count === null ? '—' : String(list.count)}
        kind="cards"
        loading={list.items === null && !list.failed}
        empty={
          list.failed && list.items === null
            ? { icon: <RiErrorWarningLine aria-hidden size={22} />, text: "couldn't load" }
            : rows.length === 0
              ? list.asked
                ? { icon: <RiSearchLine aria-hidden size={22} />, text: 'no matches' }
                : { icon: <RiForbidLine aria-hidden size={22} />, text: 'nobody is banned' }
              : null
        }
        query={list.asked}
        more={list.more}
        hasMore={list.hasMore}
        onMore={list.loadMore}
      >
        {rows.map((item) => (
          <ModCard
            key={item.name}
            id={`ban-${item.name}`}
            name={item.name}
            avatar={item.avatar}
            q={list.asked}
            head={
              item.possible_alt
                ? (marked) => (
                    <>
                      {marked}
                      <AltChip id={`ban-alt-${item.name}`} className="ml-1.5" />
                    </>
                  )
                : undefined
            }
            line={`${item.reason || 'no reason'} · ${dayWords(item.banned_at, now)}`}
          >
            <Tooltip content="unban">
              <Button
                id={`bans-unban-${item.name}`}
                size="sm"
                variant="secondary"
                aria-label={`unban ${item.name}`}
                onClick={() => setUnbanning(item)}
                onKeyDown={opensOnDelete(() => setUnbanning(item))}
                className={CARD_ACTION}
              >
                unban
              </Button>
            </Tooltip>
          </ModCard>
        ))}
      </ListBox>
      {unbanning && (
        <ConfirmDialog
          id="unban-confirm"
          title={`unban ${unbanning.name}?`}
          yes="unban"
          closable
          stayOpen
          busy={busy}
          onYes={() => void unban(unbanning)}
          onNo={() => setUnbanning(null)}
        />
      )}
      <TextNotice id="bans-error-dialog" text={error?.text ?? ''} onClose={() => setError(null)} />
    </div>
  );
}

interface Instead {
  seers?: { refused: string[]; sent: ChannelOwed['seers'] };
  cooldown?: { refused: number; sent: number | undefined };
}

type PickEnd = 'stored' | 'refused' | 'over her own';

interface LitOver {
  offs: string[];
  cleared: number | undefined;
  presses: number;
  seen: string[];
  given?: string[];
}

interface ChannelDraft {
  opening: number;
  from: string;
  stood?: boolean;
  refused?: ChannelField[];
  uid?: string;
  name: string;
  roles: string[];
  closed?: boolean;
  hidSince?: boolean;
  offOver?: boolean;
  opened?: boolean;
  unhides?: boolean;
  forAll?: boolean;
  litOver?: LitOver;
  heardAll?: boolean;
  asked?: boolean;
  landed?: boolean;
  askedAt?: number;
  gave?: { name: string; cooldown: number; why: unknown };
  hid?: boolean;
  cooldown: number;
  was: { roles: string[]; cooldown: number; hidden?: boolean; theirs?: boolean };
  against?: { seers: string; cooldown: number };
  offFrom?: string;
  sight?: SeersSight;
  tried: Tried;
  picked?: { seers?: true | 'shown'; cooldown?: true };
  rests?: string[];
  lent?: string[];
  given?: string[];
  touched?: string[];
  emptied?: boolean | 'by the page';
  stillAdds?: string[];
  heardAdds?: string[];
  overOut?: boolean;
  beside?: string[];
  isSent?: boolean;
  aside?: boolean;
  cleared?: number;
  savedAll?: number;
  tapped?: boolean;
  sentOver?: string[];
  pressedRoles?: string[];
  pressedOff?: string[];
  pressedAll?: true;
  timesAll?: number;
  lastPick?: SeersPick;
  endedOver?: string[];
  overEnded?: true;
  overHide?: boolean;
  openedByOther?: true;
  readIn?: { by: string[]; roles: string[] };
  givenOff?: string[];
  heardOut?: string[];
  onPage?: string[];
  givenSince?: string[];
  onceOn?: string[];
  followed?: number;
  addsIn?: Record<string, string[]>;
  instead?: Instead;
  lostPick?: boolean;
  asksAgain?: boolean;
  isBarred?: boolean;
  barredAdds?: string[];
  asksWho?: boolean;
  byThem?: string[];
  atOpen?: string[];
  gift?: string[];
  answers?: string[];
  onList?: string[];
  wasShut?: boolean;
  takenByThem?: string[];
  leftList?: string[];
  gaveBack?: string[];
  heardOwn?: number;
  behindOwn?: boolean;
  carriedIn?: string[];
  ownName?: string;
  onItsWay?: { name?: true; seers?: Pick<ChannelDraft, 'roles' | 'opened'>; cooldown?: true; isPast?: true };
  gone?: { word: string; rest: string; why: unknown; closes?: boolean };
  fresh?: boolean;
  typed?: boolean;
  nameTouched?: 'at rest' | 'over a save';
  staysOn?: boolean;
  nameShown?: string;
  isRefused?: boolean;
  closesAfter?: boolean;
  saved?: boolean;
  cooldownPick?: number;
  tappedWait?: boolean;
  ended?: { seers?: PickEnd; cooldown?: PickEnd };
  besideRange?: boolean;
}

interface SeersPick {
  n: number;
  press: ChannelDraft;
  isOverSaved?: boolean;
}

let openings = 0;

let timesSavedAll = 0;

const everyoneSaved = (): number => (timesSavedAll += 1);

const opened = (): number => (openings += 1);

const sameOpening = (a: { opening: number } | null, b: { opening: number }): boolean => a?.opening === b.opening;

const channelOf = (channels: Channel[] | undefined, { from, uid }: ChannelDraft): Channel | undefined =>
  channels?.find((item) => (uid ? item.uid === uid : item.name === from));

const seersPicked = ({ roles, closed, opened }: ChannelDraft): string => seersWord(roles, closed && !opened);

const isDark = ({ roles, opened, emptied }: ChannelDraft): boolean => !!emptied && roles.length === 0 && !opened;

const alikeChannel = (a: ChannelDraft, b: ChannelDraft): boolean =>
  cleanName(a.name) === cleanName(b.name) && a.cooldown === b.cooldown && seersPicked(a) === seersPicked(b) && isDark(a) === isDark(b);

const isUntickOver = (now: ChannelDraft, kept: string[]): boolean =>
  !!now.touched?.length && untouchedChannel({ ...now, touched: undefined }) && seersWord(now.roles) === seersWord(kept);

const untouchedChannel = (now: ChannelDraft): boolean => !now.typed && !cooldownChanged(now) && !now.touched?.length && !seersChanged(now);

interface Tried {
  seers: string[];
  cooldown: number[];
}

const UNTRIED: Tried = { seers: [], cooldown: [] };

type Caret = { id: string; start: number | null; end: number | null };

function focusQuietly(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}

function caretNow(): Caret | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !el.id) return null;
  return el instanceof HTMLInputElement ? { id: el.id, start: el.selectionStart, end: el.selectionEnd } : { id: el.id, start: null, end: null };
}

function restoreCaret(at: Caret) {
  const el = document.getElementById(at.id);
  if (!el) return;
  el.focus({ preventScroll: true });
  if (el instanceof HTMLInputElement && at.start !== null) el.setSelectionRange(at.start, at.end);
}

function freshChannelName(channels: Channel[], kind: ChannelKind = 'text'): string {
  const taken = new Set(channels.map((item) => item.name));
  const word = kind === 'voice' ? 'new-voice' : 'new-channel';
  if (!taken.has(word)) return word;
  let n = 2;
  while (taken.has(`${word}-${n}`)) n += 1;
  return `${word}-${n}`;
}

function seersChanged({ roles, was, closed, opened, unhides, picked }: ChannelDraft): boolean {
  if (!picked?.seers) return false;
  if ([...roles].sort().join(' ') !== [...was.roles].sort().join(' ')) return true;
  return roles.length === 0 && (opened ? unhides === true : closed === true && !was.hidden);
}

const cooldownChanged = ({ cooldown, was, picked }: ChannelDraft): boolean => picked?.cooldown === true && cooldown !== was.cooldown;

function seersWord(roles: string[], hidden = false): string {
  return [...roles].sort().join(' ') || (hidden ? 'hidden' : 'everyone');
}

function mayHaveArrived<T>(tried: T[], now: T, wanted: T): boolean {
  return tried.length > 0 && (now === wanted || tried.includes(now));
}

function triedSince<T>(tried: T[], sent: T, end: PromiseSettledResult<unknown>): T[] {
  if (end.status === 'fulfilled') return [];
  return refusedForSure(end.reason) ? tried : [...tried, sent];
}

const idsIn = (word: string): string[] => (word === 'everyone' || word === 'hidden' ? [] : word.split(' '));

const keptIds = (room: GroupRoom, item: Channel): string[] => keptTo(room, item.name).map((role) => role.id);

const doubted = ({ tried, given, touched = [] }: ChannelDraft): string[] => [...tried.seers.flatMap(idsIn), ...touched].filter((id) => !given?.includes(id));

const ownSeers = (open: ChannelDraft): string[] => [...(open.was.hidden || open.was.theirs ? [] : open.was.roles), ...doubted(open)];

const seersSent = (open: ChannelDraft, room: GroupRoom, item: Channel): string[] =>
  seersPicked(open) === 'hidden' ? keptIds(room, item).filter((id) => !ownSeers(open).includes(id)) : open.roles;

function takenBackIds(open: ChannelDraft, roles: string[]): string[] {
  if (open.forAll || !open.picked?.seers || roles.length === 0 || seersChanged(open)) return [];
  const back = [...new Set(doubted(open))].filter((id) => !open.roles.includes(id));
  return roles.every((id) => back.includes(id)) ? [] : back;
}

const stillAsks = (open: ChannelDraft): boolean => (open.picked?.seers === 'shown' && open.tried.seers.length > 0) || (open.landed === true && open.picked?.seers === true && seersPicked(open) === 'hidden');

const isMidQuestion = ({ picked, asked }: ChannelDraft): boolean => picked?.seers === 'shown' || (asked === true && picked?.seers === true);

const isKeptByOthers = (open: ChannelDraft, room: GroupRoom): boolean => {
  const item = channelOf(room.channels, open);
  return item !== undefined && seersPicked(open) === 'hidden' && keptIds(room, item).length > 0 && seersOwed(open, room, item) === null;
};

function withTheirs(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, draft);
  if (!item || !isKeptByOthers(draft, room)) return draft;
  const roles = keptIds(room, item);
  return {
    ...draft,
    roles,
    touched: undefined,
    sentOver: overOf(draft),
    picked: { ...draft.picked, seers: undefined },
    was: { ...draft.was, roles, hidden: false, theirs: false },
    tried: { ...draft.tried, seers: rebased(draft, roles) }
  };
}

function withPage(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, draft);
  if (!item || item.hidden || draft.picked?.seers || draft.tried.seers.length > 0 || draft.roles.length === 0 || seersWord(draft.roles) !== seersWord(keptIds(room, item))) return draft;
  return { ...draft, was: { ...draft.was, roles: draft.roles, hidden: false, theirs: false } };
}

const isAsStored = (now: ChannelDraft, press: ChannelDraft, room: GroupRoom): boolean => {
  const item = channelOf(room.channels, now);
  return item !== undefined && !now.picked?.seers && !isMidQuestion(now) && !seersChanged(now) && now.cooldown === now.was.cooldown && cleanName(now.name) === cleanName(press.name) && seersWord(now.roles) === seersWord(keptIds(room, item));
};

const asQuestion = (part: Part): Part => (part.field === 'seers' ? { ...part, owed: true, stored: () => false } : part);

const isAnswer = (open: ChannelDraft): boolean => open.asked === true && open.picked?.seers === true && open.opened === true && seersPicked(open) === 'everyone' && open.tried.seers.length > 0;

const isWholeList = (open: ChannelDraft): boolean => open.opened === true && seersPicked(open) === 'everyone';

const isAnswerLost = (open: ChannelDraft): boolean => open.gave !== undefined && open.picked?.seers === true && seersPicked(open) === 'everyone' && open.tried.seers.length > 0;

const isBesideLost = (open: ChannelDraft, item: Channel): boolean => {
  const name = cleanName(open.name);
  return isAnswerLost(open) && ((name !== item.name && name !== open.gave?.name) || (!isVoice(item) && open.cooldown !== open.gave?.cooldown && cooldownOwed(open, item)));
};

const gaveBy = ({ name, cooldown }: ChannelDraft, why: unknown) => ({ name: cleanName(name), cooldown, why });

const numbered = (turn: SaveTurn, press: ChannelDraft): SaveTurn => (isAnswer(press) && press.askedAt !== undefined ? { ...turn, late: true, pressed: { ...turn.pressed, seen: press.askedAt } } : turn);

const isResting = (open: ChannelDraft): boolean => open.rests !== undefined && seersWord(open.rests) === seersWord(open.roles);

const isMissing = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean => {
  const roles = keptIds(room, item);
  return open.roles.some((id) => !roles.includes(id) && !open.was.roles.includes(id));
};

const losesHers = (open: ChannelDraft, room: GroupRoom): boolean => open.roles.some((id) => !open.was.roles.includes(id) && !room.roles.some((role) => role.id === id));

const isWaitOver = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean => {
  const kept = keptIds(room, item);
  const hers = open.roles.filter((id) => !kept.includes(id) && !open.was.roles.includes(id));
  return isResting(open) && hers.length > 0 && !room.roles.some((role) => hers.includes(role.id));
};

const isAllHeld = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean => {
  const roles = keptIds(room, item);
  const off = seersPart(open)?.remove ?? [];
  return !isWaitOver(open, room, item) && !off.some((id) => roles.includes(id)) && open.roles.every((id) => roles.includes(id) || !room.roles.some((role) => role.id === id));
};

const isWaiting = (open: ChannelDraft, room: GroupRoom): boolean => {
  const item = isResting(open) ? channelOf(room.channels, open) : undefined;
  return item !== undefined && (open.tried.seers.length > 0 || isMissing(open, room, item));
};

const isLeftBare = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean => open.emptied === 'by the page' && open.roles.length === 0 && !open.opened && !isOpenToAll(room, item);

const lostAdds = ({ stillAdds = [], heardAdds = [] }: ChannelDraft): string[] => [...stillAdds, ...heardAdds];

const mayStillAdd = (open: ChannelDraft, room: GroupRoom): boolean => {
  const adds = lostAdds(open);
  return adds.length > 0 && adds.every((id) => room.roles.some((role) => role.id === id));
};

const standsAside = (open: ChannelDraft, room: GroupRoom): boolean => !open.picked?.seers || mayStillAdd(open, room);

function isBackOnPage(draft: ChannelDraft, room: GroupRoom, item: Channel): boolean {
  const { was, tried, picked } = draft;
  const isElse = draft.onItsWay !== undefined || draft.asksWho || draft.emptied || draft.forAll || mayStillAdd(draft, room) || !tried.seers.every((word) => word === 'everyone');
  if (item.hidden || picked?.seers !== true || seersPicked(draft) !== 'hidden' || isElse) return false;
  const own = storedParts.get(channelLine(room.name, draft))?.seers?.press;
  const gaveAll = draft.landed === true || (!was.hidden && !was.theirs && was.roles.length === 0) || tried.seers.length > 0 || (own !== undefined && sameOpening(own, draft) && seersPicked(own) === 'everyone');
  return gaveAll && keptIds(room, item).length === 0;
}

function backOnPage(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  return isBackOnPage(draft, room, item) ? asOpened(draft, item) : draft;
}

function asOpened(draft: ChannelDraft, item: Channel): ChannelDraft {
  return { ...draft, ...UNPRESSED, roles: [], asked: undefined, hidSince: false, opened: opensTo(draft, item, []), offFrom: undefined, picked: { ...draft.picked, seers: undefined }, landed: undefined, was: { ...draft.was, roles: [], hidden: false, theirs: false }, tried: { ...draft.tried, seers: [] } };
}

function isLeftDark({ lent, roles, opened, emptied, picked, atOpen = [], touched = [] }: ChannelDraft, room: GroupRoom, item: Channel): boolean {
  return lent !== undefined && picked?.seers === true && roles.length === 0 && !opened && emptied !== true && item.hidden === true && keptIds(room, item).length === 0 && atOpen.some((id) => !touched.includes(id));
}

function seersOwed(open: ChannelDraft, room: GroupRoom, item: Channel, n?: number): 'send' | 'pick' | null {
  if (isLeftDark(open, room, item)) return null;
  if (isResting(open) && (open.aside || !isWaiting(open, room))) return null;
  if (room.perms.channels && isBesideLost(open, item)) return null;
  const roles = keptIds(room, item);
  const wanted = seersPicked(open);
  if (isLeftBare(open, room, item) || (isDark(open) && item.hidden)) return 'pick';
  if (isResting(open) && isMissing(open, room, item)) return 'send';
  if (isDark(open) && roles.length === 1 && roles.every((id) => seersPart(open)?.remove.includes(id))) return 'pick';
  if (isBackOnPage(open, room, item)) return null;
  if (item.hidden && open.against !== undefined && open.against.seers !== 'hidden' && isLaterEveryone(open, room)) return 'send';
  if (open.forAll && wanted === 'everyone' && (item.hidden || roles.length > 0 || mayStillAdd(open, room))) return 'send';
  const answers = open.picked?.seers === true || (open.picked?.seers === 'shown' && !nameOwed(open, room, item, n) && (isVoice(item) || !cooldownOwed(open, item)));
  if (wanted !== 'hidden') return seersChanged(open) || (answers && (mayHaveArrived(open.tried.seers, seersWord(roles, item.hidden), wanted) || takenBackIds(open, roles).length > 0)) ? 'send' : null;
  if (!open.picked?.seers) return null;
  if (open.asksWho) return 'pick';
  if (item.hidden) return open.tried.seers.length > 0 || open.hidSince ? 'pick' : null;
  if (roles.length === 0) return !open.was.hidden || open.tried.seers.length > 0 ? 'pick' : null;
  if (open.was.theirs && roles.some((id) => open.was.roles.includes(id))) return 'pick';
  const others = seersSent(open, room, item).length;
  if (others === roles.length) return open.tried.seers.length > 0 && !open.onItsWay?.seers && !open.onItsWay?.isPast ? 'send' : null;
  return others > 0 ? 'send' : 'pick';
}

const isFollowing = (open: ChannelDraft): boolean => open.lent !== undefined && (open.lent.length > 0 || open.emptied === 'by the page') && !open.picked?.seers && !isResting(open);

const ownUntick = (open: ChannelDraft, room: GroupRoom, item: Channel): string[] =>
  open.behindOwn && open.picked?.seers === true && seersPicked(open) === 'hidden' ? keptIds(room, item).filter((id) => ownSeers(open).includes(id)) : [];

function withTakenOff(now: ChannelDraft, off: string[], room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, now);
  const was = { ...now.was, roles: now.was.roles.filter((id) => !off.includes(id)) };
  if (!item?.hidden) return { ...now, was };
  return { ...now, was: { ...was, roles: [], hidden: true, theirs: false }, tried: { ...now.tried, seers: [] }, touched: undefined, hidSince: seersPicked(now) === 'hidden' || now.hidSince };
}

const isAnswered = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean =>
  open.picked?.seers === true && seersPicked(open) !== 'hidden' && seersPicked(open) === seersWord(keptIds(room, item), item.hidden);

const yieldsToOlder = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean =>
  isAnswered(open, room, item) || (seersPicked(open) !== 'hidden' && takenBackIds(open, keptIds(room, item)).length > 0);

const PICK_WHO = 'pick everyone or a role';

const NO_POWER = 'not allowed';

const NO_ROLE = 'no such role';

const SEERS_PART = 'channel visibility';
const COOLDOWN_PART = 'channel cooldown';
const NAME_PART = 'channel name';

function unreachedBeside(unsaved: Unsaved): Unsaved {
  const inWords = (why: string) => (why === NO_ANSWER ? UNREACHED : why);
  const { whys, each } = unsaved;
  return { ...unsaved, whys: [...new Set(whys.map(inWords))], ...(each && { each: each.map(inWords) }) };
}

const QUESTION: Unsaved = { whats: [SEERS_PART], whys: [PICK_WHO], alone: false };

const timeNow = () => Date.now();

function withSeers(now: ChannelDraft, sent: string[], picked: string[], hidden = false): ChannelDraft {
  if (isResting(now)) return now;
  const same = now.roles === picked;
  return {
    ...now,
    askedAt: undefined,
    gave: undefined,
    opened: now.opened && (now.closed || !same),
    unhides: now.unhides && !same,
    forAll: now.forAll && !same,
    heardAll: !hidden && sent.length === 0 && now.heardAll,
    rests: undefined,
    lent: undefined,
    given: undefined,
    touched: undefined,
    emptied: undefined,
    stillAdds: undefined,
    heardAdds: undefined,
    cleared: same ? undefined : now.cleared,
    tapped: undefined,
    sentOver: undefined,
    litOver: sent.length === 0 && !hidden ? undefined : now.litOver,
    ...(now.asksWho && !(now.roles.length === 0 && !same && sent.length > 0 && !hidden) && { asksWho: undefined, closed: hidden }),
    savedAll: sent.length === 0 ? undefined : now.savedAll,
    readIn: undefined,
    was: { ...now.was, roles: hidden ? [] : now.readIn?.by === picked ? now.readIn.roles : sent, hidden, theirs: false },
    tried: { ...now.tried, seers: [] }
  };
}

const isNotHeld = (tried: string[], was: string[], room: GroupRoom, item: Channel, isHere = (_id: string) => true): boolean => {
  const roles = keptIds(room, item);
  const isHeld = (word: string) => {
    if (word === 'everyone' || word === 'hidden') return word === seersWord(roles, item.hidden);
    const ids = idsIn(word).filter(isHere);
    return ids.every((id) => roles.includes(id)) && !was.some((id) => !ids.includes(id) && roles.includes(id));
  };
  return !tried.every(isHeld);
};

const overOf = ({ was, sentOver = [] }: ChannelDraft): string[] => [...was.roles, ...sentOver];

const unheard = (tried: string[], roles: string[]): string[] =>
  tried.filter((word) => (word === 'everyone' || word === 'hidden' ? roles.length > 0 : !idsIn(word).every((id) => roles.includes(id))));

function rebased({ was, tried, picked, asked }: ChannelDraft, roles: string[]): string[] {
  if (!picked?.seers && !asked) return [];
  return tried.seers.flatMap((word) => {
    if (word === 'everyone' || word === 'hidden') return roles.length > 0 ? [word] : [];
    const hers = idsIn(word).filter((id) => !was.roles.includes(id) && !roles.includes(id));
    return hers.length > 0 ? [seersWord([...roles, ...hers])] : [];
  });
}

const isOwnOrPressed = (now: ChannelDraft, room: GroupRoom, id: string): boolean => now.pressedRoles?.includes(id) === true || isOwnStored(now, room, id);

const asksOver = (now: ChannelDraft, roles: string[]): ChannelDraft => ({
  ...now,
  ...UNPRESSED,
  asksWho: true,
  asked: true,
  saved: true,
  landed: undefined,
  gave: undefined,
  was: { ...now.was, roles, hidden: false, theirs: false },
  tried: { ...now.tried, seers: [] }
});

function withKept(now: ChannelDraft, room: GroupRoom, isStored = false): ChannelDraft {
  const item = channelOf(room.channels, now);
  if (!item || item.hidden || now.asksWho || seersPicked(now) !== 'hidden') return now;
  const roles = keptIds(room, item);
  const isOwnOff = now.wasShut === true && now.closed === true && now.picked?.seers === true && roles.length > 0 && roles.every((id) => isOwnOrPressed(now, room, id));
  const isPressedHere = now.was.hidden && roles.every((id) => now.pressedRoles?.includes(id)) && now.tried.seers.every((word) => word === seersWord(roles));
  if (isOwnOff && (isStored || now.tried.seers.length === 0 || isPressedHere))
    return asksOver(now, roles);
  return {
    ...now,
    ...UNPRESSED,
    roles,
    opened: roles.length === 0,
    unhides: false,
    saved: true,
    asked: true,
    landed: undefined,
    askedAt: seenOf(item, 'seers'),
    gave: undefined,
    picked: { ...now.picked, seers: 'shown' },
    was: { ...now.was, roles, hidden: false, theirs: false },
    tried: { ...now.tried, seers: unheard(now.tried.seers, roles) }
  };
}

function withAddsIn(before: ChannelDraft, next: ChannelDraft, adds: string[]): ChannelDraft {
  const fresh = next.tried.seers.filter((word) => !before.tried.seers.includes(word));
  if (fresh.length === 0) return next;
  const known = before.tried.seers.length > 0 ? before.addsIn : undefined;
  return { ...next, addsIn: { ...known, ...Object.fromEntries(fresh.map((word) => [word, idsIn(word).filter((id) => adds.includes(id))])) } };
}

const addsOf = (now: ChannelDraft, word: string): string[] => now.addsIn?.[word] ?? Object.values(now.addsIn ?? {}).flat();

function withoutDeleted(now: ChannelDraft, room: GroupRoom): ChannelDraft {
  const isHere = (id: string) => room.roles.some((role) => role.id === id);
  const here = (ids?: string[]) => ids?.filter(isHere);
  const isSpent = (word: string) => idsIn(word).some((id) => !isHere(id) && addsOf(now, word).includes(id));
  const seers = now.tried.seers.flatMap((word) => {
    const left = isSpent(word) ? [] : idsIn(word).filter(isHere);
    return idsIn(word).length === 0 ? [word] : left.length > 0 ? [seersWord(left)] : [];
  });
  return { ...now, roles: now.roles.filter(isHere), lent: here(now.lent), given: here(now.given), touched: here(now.touched), was: { ...now.was, roles: now.was.roles.filter(isHere) }, tried: { ...now.tried, seers: [...new Set(seers)] } };
}

function withoutWait(now: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, now);
  const isHere = (id: string) => room.roles.some((role) => role.id === id);
  const isSpent = (word: string) => idsIn(word).some((id) => !isHere(id) && addsOf(now, word).includes(id));
  if (item && !isResting(now) && now.tried.seers.some(isSpent)) {
    if (now.roles.some(isHere)) return { ...withoutDeleted(now, room), stillAdds: now.stillAdds?.filter(isHere) };
    return { ...now, tried: { ...now.tried, seers: now.tried.seers.filter((word) => !isSpent(word)) } };
  }
  if (!item || !isResting(now) || now.roles.every(isHere)) return now;
  if (!isWaitOver(now, room, item)) {
    const left = withoutDeleted(now, room);
    return { ...left, rests: left.roles };
  }
  const roles = keptIds(room, item);
  return {
    ...now,
    ...UNPRESSED,
    roles,
    rests: undefined,
    closed: now.closed || item.hidden,
    opened: opensTo(now, item, roles),
    forAll: false,
    picked: { ...now.picked, seers: undefined },
    was: { ...now.was, roles, hidden: item.hidden, theirs: false },
    tried: { ...now.tried, seers: [] }
  };
}

function cooldownOwed(open: ChannelDraft, item: Channel): boolean {
  return cooldownChanged(open) || (open.picked?.cooldown === true && mayHaveArrived(open.tried.cooldown, item.cooldown ?? 0, open.cooldown));
}

type SeersSight = { seen?: number; kept: string[]; hidden: boolean; known: string[]; isPast?: boolean };
type SentList = { roles: string[]; change?: SeersChange };
type LostList = { n: number; line: string; late: boolean; why: string; list: SentList; sight?: SeersSight; givesBack: boolean; afterOpening: boolean; isFailed: boolean; wasHeard?: boolean; isEnded?: boolean };

const isWholeEveryone = ({ roles, change }: SentList): boolean => !change && roles.length === 0;

const addsGone = ({ list }: LostList, live: GroupRoom): boolean => (list.change?.add ?? list.roles).some((id) => !live.roles.some((role) => role.id === id));

const seersSight = (room: GroupRoom, item: Channel): SeersSight => ({ seen: seenOf(item, 'seers'), kept: keptIds(room, item), hidden: item.hidden === true, known: room.roles.map((role) => role.id) });

const areGone = (kept: string[], room: GroupRoom): boolean => kept.length > 0 && !kept.some((id) => room.roles.some((role) => role.id === id));

function isPastSight({ seen, kept, hidden, known }: SeersSight, room: GroupRoom, item: Channel): boolean {
  const at = seenOf(item, 'seers');
  if (seen === undefined || at === undefined || at <= seen) return false;
  const now = keptIds(room, item);
  const turned = known.some((id) => kept.includes(id) !== now.includes(id) && room.roles.some((role) => role.id === id));
  return turned || (areGone(kept, room) && isOpenToAll(room, item)) || (kept.length === 0 && now.length === 0 && hidden !== (item.hidden === true));
}

function follows(sight: SeersSight, room: GroupRoom, item: Channel) {
  if (isPastSight(sight, room, item)) sight.isPast = true;
  const made = room.roles.map((role) => role.id).filter((id) => !sight.known.includes(id));
  sight.known.push(...made);
  sight.kept.push(...made.filter((id) => keptIds(room, item).includes(id)));
}

function isShownBy({ roles, change }: SentList, room: GroupRoom, item: Channel): boolean {
  const kept = keptIds(room, item);
  const { add, remove } = change ?? { add: roles, remove: kept.filter((id) => !roles.includes(id)) };
  return !item.hidden && add.every((id) => kept.includes(id)) && !remove.some((id) => kept.includes(id));
}

function landingChanges({ roles, change }: SentList, room: GroupRoom, item: Channel): boolean {
  const kept = keptIds(room, item);
  const { add, remove } = change ?? { add: roles, remove: kept };
  if (!add.every((id) => room.roles.some((role) => role.id === id))) return false;
  if (!change && item.hidden === true) return true;
  return add.some((id) => !kept.includes(id)) || remove.some((id) => kept.includes(id) && !add.includes(id));
}

const UNPRESSED = { lent: undefined, given: undefined, touched: undefined, sentOver: undefined } as const;

const nameAt = (room: GroupRoom, { uid, from }: ChannelDraft): string[] => [room.name, uid ?? from];

function nameOwed(open: ChannelDraft, room: GroupRoom, item: Channel, n?: number): boolean {
  const name = cleanName(open.name);
  const at = nameAt(room, open);
  return open.typed === true && (name !== item.name || (n === undefined ? mayStillCome(at, 'name', name) : mayStillLand(at, 'name', name, n)));
}

function restsOnPage(open: ChannelDraft, room: GroupRoom): ChannelDraft {
  const name = cleanName(open.name);
  const isShown = channelOf(room.channels, open)?.name === name;
  return open.typed && !open.nameTouched && isShown && !mayStillCome(nameAt(room, open), 'name', name) ? { ...open, from: name, typed: false } : open;
}

function channelParts(open: ChannelDraft, room: GroupRoom, item: Channel, n?: number): Part[] {
  const clean = cleanName(open.name);
  const live = () => channelOf(roomNow(room).channels, open);
  const seersStored = () => {
    const now = live();
    return now !== undefined && seersPicked(open) === seersWord(keptTo(roomNow(room), now.name).map((role) => role.id), now.hidden);
  };
  return [
    { field: 'seers', what: SEERS_PART, value: seersPicked(open), owed: seersOwed(open, room, item, n) !== null, ...(yieldsToOlder(open, room, item) && { answers: PICK_WHO }), stored: seersStored },
    {
      field: 'cooldown',
      what: COOLDOWN_PART,
      value: String(open.cooldown),
      owed: !isVoice(item) && cooldownOwed(open, item),
      stored: () => (live()?.cooldown ?? 0) === open.cooldown
    },
    {
      field: 'name',
      what: NAME_PART,
      value: clean,
      owed: nameOwed(open, room, item, n),
      stored: () => live()?.name === clean && !mayStillLand(nameAt(room, open), 'name', clean),
      untold: (n) => forgetDoubt(nameAt(room, open), 'name', n)
    }
  ];
}

const isBack = ({ roles, was }: ChannelDraft, id: string): boolean => seersWord(roles.includes(id) ? roles.filter((one) => one !== id) : [...roles, id]) === seersWord(was.roles);

const EVERYONE_OFF = '';
const UNTAPPED = { tapped: undefined, tappedWait: undefined };

const isPutBack = (draft: ChannelDraft, item: Channel): boolean =>
  draft.tapped === true && !draft.cleared && (!item.hidden || (draft.roles.length > 0 && !draft.lent && draft.tried.seers.length === 0));

const isStillHidden = ({ was, hidSince, opened, roles, tried, cleared, aside }: ChannelDraft): boolean => was.hidden === true && !hidSince && !opened && !cleared && !aside && roles.length === 0 && tried.seers.length === 0;

function withoutPutBack(draft: ChannelDraft, item: Channel, out: ChannelDraft[]): ChannelDraft {
  const { picked, tried, was, cooldown } = draft;
  const isOwn = (field: 'seers' | 'cooldown') => out.some((one) => (one.picked?.[field] !== undefined && !(field === 'seers' && isStillHidden(one))) || one.onItsWay?.[field] !== undefined || (field === 'seers' && one.aside === true));
  const seers = picked?.seers === true && (isPutBack(draft, item) || isStillHidden(draft)) && !seersChanged(draft) && tried.seers.length === 0 && !draft.onItsWay?.seers && !isOwn('seers');
  const waits = picked?.cooldown === true && draft.tappedWait === true && cooldown === was.cooldown && tried.cooldown.length === 0 && !draft.onItsWay?.cooldown && !isOwn('cooldown');
  return seers || waits ? { ...draft, picked: { ...picked, ...(seers && { seers: undefined }), ...(waits && { cooldown: undefined }) } } : draft;
}

const isOverOwn = ({ ended, picked }: ChannelDraft): boolean => picked?.cooldown === true && ended?.cooldown === 'over her own';

const withEnd = (draft: ChannelDraft, field: 'seers' | 'cooldown', end: PickEnd | undefined): ChannelDraft => (draft.ended?.[field] === end ? draft : { ...draft, ended: { ...draft.ended, [field]: end } });

const isDone = ({ ended, tried, picked, forAll }: ChannelDraft, field: 'seers' | 'cooldown'): boolean => (ended?.[field] === 'stored' || ended?.[field] === 'refused') && picked?.[field] === true && tried[field].length === 0 && !(field === 'seers' && forAll);

const opensTo = ({ closed }: ChannelDraft, item: Channel, roles: string[]): boolean => closed === true && !item.hidden && roles.length === 0;

function withArrived(draft: ChannelDraft, item: Channel, roles: string[]): ChannelDraft {
  const { was, tried, picked, cooldown } = draft;
  const arrived = <T,>(all: T[], shown: T, stored: T) => all.length > 0 && shown === stored && all.every((one) => one === stored);
  const waits = arrived(tried.cooldown, cooldown, item.cooldown ?? 0);
  const stored = seersWord(roles, item.hidden);
  const isOverAll = draft.savedAll !== undefined && roles.length > 0 && tried.seers.at(-1) === stored && seersWord(was.roles, was.hidden) !== stored;
  const seers = seersPicked(draft) !== 'hidden' && (arrived(tried.seers, seersPicked(draft), stored) || (isOverAll && seersPicked(draft) === stored));
  if (!waits && !seers) return draft;
  return {
    ...draft,
    ...(seers && { opened: opensTo(draft, item, roles), unhides: false, cleared: undefined, sentOver: undefined }),
    ...(seers && !draft.lent?.length && { lent: undefined, given: undefined, touched: undefined, emptied: undefined }),
    was: { ...was, ...(waits && { cooldown }), ...(seers && { roles, hidden: item.hidden, theirs: false }) },
    tried: { cooldown: waits ? [] : tried.cooldown, seers: seers ? [] : tried.seers },
    picked: { ...picked, ...(waits && { cooldown: undefined }), ...(seers && { seers: undefined }) }
  };
}

const asksOverAdd = ({ picked, tried }: ChannelDraft): boolean => picked?.seers === 'shown' && tried.seers.some((word) => word !== 'everyone' && word !== 'hidden');

function renewed(made: ChannelDraft, room: GroupRoom, isCooldownOnly = false): ChannelDraft {
  const item = channelOf(room.channels, made);
  if (!item) return made;
  const draft = made.onItsWay || isCooldownOnly ? made : withArrived(made, item, keptTo(room, item.name).map((role) => role.id));
  const { was, tried } = draft;
  const cooldown = item.cooldown ?? 0;
  const roles = keptTo(room, item.name).map((role) => role.id);
  const isFree = (field: 'seers' | 'cooldown') => draft.picked?.[field] !== true || isDone(draft, field) || (field === 'seers' && draft.asksAgain === true && draft.roles.length === 0 && !draft.opened && !item.hidden) || (draft.saved === true && tried[field].length === 0 && !(field === 'seers' && draft.forAll)) || (field === 'seers' ? isPutBack(draft, item) : draft.tappedWait === true);
  const isHers = { seers: seersPicked(draft) === seersWord(roles, item.hidden), cooldown: draft.cooldown === cooldown };
  const isTheirs = (field: 'seers' | 'cooldown') => draft.ended?.[field] === 'refused' && isDone(draft, field) && !isHers[field];
  const waits = !draft.onItsWay?.cooldown && isFree('cooldown') && !isOverOwn(draft) && (isTheirs('cooldown') || !cooldownChanged(draft)) && (cooldown !== was.cooldown || (!draft.picked?.cooldown && cooldown !== draft.cooldown && !tried.cooldown.includes(draft.cooldown)));
  const stored = seersWord(roles, item.hidden);
  const shows = draft.picked?.seers || isResting(draft) || (seersPicked(draft) === stored && draft.roles.length === roles.length);
  const seers = !isCooldownOnly && !draft.onItsWay?.seers && isFree('seers') && (isTheirs('seers') || !seersChanged(draft)) && !(shows && stored === seersWord(was.roles, was.hidden));
  const isHeldByAll = draft.ended?.cooldown === 'refused' && isDone(draft, 'cooldown') && isHers.cooldown;
  if (!waits && !seers && isHeldByAll) return { ...draft, was: { ...was, cooldown }, picked: { ...draft.picked, cooldown: undefined } };
  if (!waits && !seers) return isOverOwn(draft) && tried.cooldown.length === 0 && cooldown !== was.cooldown && cooldown !== draft.cooldown ? { ...draft, was: { ...was, cooldown } } : draft;
  const next = waits && isDone(draft, 'cooldown') ? { ...draft, picked: { ...draft.picked, cooldown: undefined } } : draft;
  return {
    ...next,
    ...(waits && { cooldown }),
    ...(seers && { roles, closed: draft.closed || item.hidden, hidSince: draft.hidSince || (item.hidden && !draft.closed), opened: opensTo(draft, item, roles) }),
    ...(seers && { stillAdds: draft.stillAdds?.filter((id) => !roles.includes(id)) }),
    ...(seers && { forAll: false, heardAll: false, cleared: undefined, sentOver: undefined, picked: { ...next.picked, seers: undefined } }),
    ...(seers && { lostPick: undefined, askedAt: seenOf(item, 'seers'), gave: undefined }),
    ...(seers && !draft.lent && { touched: undefined }),
    ...(seers && { asksAgain: asksOverAdd(draft) && item.hidden ? true : undefined }),
    ...(seers && (draft.lostPick || asksOverAdd(draft)) && item.hidden && { hidSince: true, picked: { ...draft.picked, seers: true } }),
    was: { ...was, ...(waits && { cooldown }), ...(seers && { roles, hidden: item.hidden, theirs: false }) },
    tried: { cooldown: waits ? [] : tried.cooldown, seers: seers ? rebased(draft, roles) : tried.seers }
  };
}

function withoutGone(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const isHere = (id: string) => room.roles.some((role) => role.id === id);
  if (draft.roles.every(isHere)) return draft;
  const { was } = draft;
  const roles = draft.roles.filter(isHere);
  const left = draft.tried.seers.flatMap((word) => {
    const ids = idsIn(word).filter(isHere);
    return word === 'everyone' || word === 'hidden' ? [word] : ids.length > 0 ? [seersWord(ids)] : [];
  });
  const tried = { ...draft.tried, seers: [...new Set(left)] };
  if (roles.length > 0) return { ...draft, was: { ...was, roles: was.roles.filter(isHere) }, roles, tried };
  const before = was.hidden || was.theirs ? [] : was.roles.filter(isHere);
  if (draft.picked?.seers && before.length > 0)
    return { ...draft, asksWho: true, roles, was: { ...was, roles: before }, tried, lent: undefined, given: undefined, touched: undefined, cleared: undefined, forAll: false, unhides: false, opened: false, closed: true };
  if (before.length === 0 && channelOf(room.channels, draft)?.hidden)
    return { ...draft, ...UNPRESSED, cleared: undefined, roles: [], tried: { ...tried, seers: tried.seers.filter((word) => word !== 'hidden') }, forAll: false, unhides: false, opened: false, closed: true, hidSince: true, was: { ...was, roles: [], hidden: true, theirs: false }, picked: { ...draft.picked, seers: true } };
  return { ...draft, ...UNPRESSED, cleared: undefined, lostPick: true, roles: before, tried, forAll: false, unhides: false, opened: draft.closed === true && !was.hidden && before.length === 0, was: { ...was, roles: before }, picked: { ...draft.picked, seers: undefined } };
}

function withEveryone(draft: ChannelDraft): ChannelDraft {
  const { was, tried } = draft;
  return {
    ...draft,
    forAll: false,
    gave: undefined,
    was: { ...was, roles: [], hidden: false, theirs: false },
    heardAll: true,
    tried: withoutEveryone(tried),
    ...(seersPicked(draft) === 'everyone' && { unhides: false, cleared: undefined, picked: { ...draft.picked, seers: undefined } })
  };
}

const withoutEveryone = (tried: Tried): Tried => ({ ...tried, seers: tried.seers.filter((word) => word !== 'everyone') });

const isOpenToAll = (room: GroupRoom, item: Channel): boolean => !item.hidden && keptIds(room, item).length === 0;

function withRoleAfterAll(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { roles, was } = draft;
  if (!draft.cleared || draft.picked?.seers !== true || roles.length === 0) return draft;
  const isChanged = seersChanged(draft);
  const kept = keptIds(room, item);
  if (isOpenToAll(room, item)) return isChanged ? draft : { ...draft, was: { ...was, roles: [], hidden: false } };
  if (draft.savedAll) return draft;
  const later = kept.filter((id) => !roles.includes(id) && !was.roles.includes(id));
  if (isChanged) return later.length > 0 ? { ...draft, was: { ...was, roles: [...was.roles, ...later] }, touched: roles } : draft;
  if (draft.tried.seers.length > 0 || seersWord(kept, item.hidden) === seersPicked(draft)) return draft;
  return { ...draft, was: { ...was, roles: kept, hidden: item.hidden }, touched: roles };
}

function withOpenAgain(now: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, now);
  const { was } = now;
  const isRest = now.closed === true && now.roles.length === 0 && !now.opened && !was.hidden && !was.theirs && was.roles.length === 0;
  const inDoubt = now.tried.seers.length > 0 || (now.stillAdds?.length ?? 0) > 0 || now.onItsWay?.seers !== undefined;
  if (!item || !isRest || now.asksWho || inDoubt || !isOpenToAll(room, item)) return now;
  if (!now.overOut) return settledOn({ ...now, opened: true, unhides: false, forAll: false }, item);
  return { ...now, opened: true, unhides: false, forAll: true, cleared: (now.cleared ?? 0) + 1, savedAll: undefined, gave: undefined, lent: undefined, given: undefined, touched: undefined };
}

function withAbove(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { roles, was, given = [] } = draft;
  const above = room.roles.filter((role) => !reaches(room, role.perms)).map((role) => role.id);
  if (draft.picked?.seers !== true || roles.length === 0 || above.length === 0) return draft;
  const kept = keptIds(room, item).filter((id) => above.includes(id));
  const isSame = (ids: string[]) => above.every((id) => ids.includes(id) === kept.includes(id));
  if (isSame(roles) && isSame(was.roles)) return draft;
  const onPage = (ids: string[]) => [...ids.filter((id) => !above.includes(id)), ...kept];
  return { ...draft, roles: onPage(roles), was: { ...was, roles: onPage(was.roles) }, given: onPage(given) };
}

function theirsOverLost(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { was, tried, picked, onItsWay, landed, asksWho, lent } = draft;
  const kept = keptIds(room, item);
  const isPressedOff = picked?.seers === true && seersPicked(draft) === 'hidden' && !was.hidden && was.roles.length === 0 && tried.seers.length > 0;
  if (!isPressedOff || onItsWay || landed || asksWho || lent?.length || kept.length === 0 || tried.seers.some((word) => kept.includes(word))) return draft;
  const theirs = withKept(draft, room);
  return { ...theirs, picked: { ...theirs.picked, seers: undefined } };
}

function everyoneHeard(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { was, tried } = draft;
  if (draft.picked?.seers !== true || (draft.onItsWay?.isPast && draft.roles.length === 0) || !isOpenToAll(room, item) || !tried.seers.includes('everyone') || ((isAnswer(draft) || (seersPicked(draft) === 'everyone' && tried.seers.at(-1) === 'everyone')) && tried.seers.some((word) => word !== 'everyone')) || (was.roles.length === 0 && !was.hidden && !draft.forAll)) return draft;
  const now = withEveryone(draft);
  if (seersPicked(draft) !== 'hidden') return now;
  const again = withOpenAgain(now, room);
  return again === now ? { ...now, hidSince: false, landed: true } : { ...again, hidSince: false };
}

function keptOverOwn(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const kept = keptIds(room, item);
  const isHers = draft.picked?.seers === true && !draft.landed;
  if (!draft.heardAll || !draft.savedAll || isHers || draft.roles.length > 0 || kept.length === 0 || !draft.tried.seers.includes(seersWord(kept))) return draft;
  return { ...draft, opened: true, closed: false, landed: undefined, asked: undefined, forAll: true, cleared: (draft.cleared ?? 0) + 1, picked: { ...draft.picked, seers: true } };
}

function withAnswerHeard(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft | null {
  const roles = keptIds(room, item);
  if (draft.picked?.seers !== true || draft.roles.length === 0 || isResting(draft) || seersPicked(draft) !== seersWord(roles, item.hidden)) return null;
  return { ...draft, roles, touched: undefined, closed: false, hidSince: false, picked: { ...draft.picked, seers: undefined }, was: { ...draft.was, roles, hidden: false, theirs: false }, tried: { ...draft.tried, seers: rebased(draft, roles) } };
}

function hiddenSince(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  if (draft.lent && draft.emptied === 'by the page' && draft.hidSince && !item.hidden && draft.roles.length > 0 && draft.roles.every((id) => draft.given?.includes(id)))
    return { ...draft, closed: false, hidSince: false, hid: true, picked: { ...draft.picked, seers: undefined }, was: { ...draft.was, roles: draft.roles, hidden: false } };
  if (draft.lent && draft.emptied === 'by the page' && draft.roles.length === 0 && !draft.opened) {
    if (item.hidden && !(draft.picked?.seers && draft.closed)) return { ...draft, closed: true, hidSince: true, picked: { ...draft.picked, seers: true } };
    if (isOpenToAll(room, item) && (draft.hidSince || draft.picked?.seers)) return { ...draft, closed: false, hidSince: false, hid: true, picked: { ...draft.picked, seers: undefined }, was: { ...draft.was, roles: [], hidden: false } };
  }
  if (item.hidden && !draft.isSent && !isSeersDoubted(draft) && draft.roles.some((id) => draft.beside?.includes(id))) return { ...withoutSeers(draft, room, item), beside: undefined };
  if (item.hidden) return draft.picked?.seers && !draft.opened && !draft.closed ? { ...draft, closed: true, hidSince: true, offOver: true } : draft;
  const kept = keptIds(room, item);
  const isNewerPick = draft.opened === true && !draft.tried.seers.includes(seersWord(kept));
  if (draft.offOver && draft.hidSince && !isNewerPick && kept.length > 0 && kept.every((id) => isOwnStored(draft, room, id))) return withoutSeers(draft, room, item);
  return draft.hidSince && draft.tried.seers.length === 0 && kept.length === 0 ? { ...draft, closed: false, hidSince: false, hid: true } : draft;
}

function settledOn(draft: ChannelDraft, item: Channel): ChannelDraft {
  return { ...draft, rests: undefined, lent: undefined, given: undefined, touched: undefined, emptied: undefined, picked: { ...draft.picked, seers: undefined }, was: { ...draft.was, roles: draft.roles, hidden: item.hidden, theirs: false } };
}

function withoutRefused(draft: ChannelDraft, room: GroupRoom, offs: string[] = []): ChannelDraft {
  const item = channelOf(room.channels, draft);
  const kept = item ? keptIds(room, item) : [];
  const gone = (draft.carriedIn ?? []).filter((id) => draft.roles.includes(id) && refusedIn.get(draft.opening)?.has(id) && !kept.includes(id));
  if (!item || gone.length === 0) return draft;
  const stay = (ids: string[]) => ids.filter((id) => !gone.includes(id));
  const roles = stay(draft.roles);
  const onWay = stay(draft.onItsWay?.seers?.roles ?? []);
  const isMoreOut = onWay.some((id) => !kept.includes(id));
  const was = { ...draft.was, roles: stay(draft.was.roles) };
  const next = {
    ...draft,
    roles,
    carriedIn: stay(draft.carriedIn ?? []),
    was: { ...was, hidden: was.roles.length === 0 && item.hidden === true },
    tried: { ...draft.tried, seers: draft.tried.seers.filter((word) => !idsIn(word).some((id) => gone.includes(id))) },
    ...(draft.onItsWay && { onItsWay: { ...draft.onItsWay, seers: isMoreOut && draft.onItsWay.seers ? { ...draft.onItsWay.seers, roles: onWay } : undefined } })
  };
  if (offs.length > 0 && roles.length === 0 && isOpenToAll(room, item)) return { ...next, opened: true, forAll: true, litOver: { offs, cleared: (draft.cleared ?? 0) + 1, presses: draft.pressedRoles?.length ?? 0, seen: [] }, cleared: (draft.cleared ?? 0) + 1 };
  if (!isMoreOut && offs.length === 0 && seersWord(roles) === seersWord(kept)) return withoutSeers(next, room, item);
  if (kept.length === 0) return next;
  if (roles.length === 0 && draft.was.roles.length > 0 && kept.every((id) => isStillHers(channelLine(room.name, draft), id))) return { ...next, opened: true, closed: false, forAll: true, litOver: { offs: kept, cleared: (draft.cleared ?? 0) + 1, presses: draft.pressedRoles?.length ?? 0, seen: kept }, cleared: (draft.cleared ?? 0) + 1 };
  return withTheirGift(withNoneLit(next, kept, item), room, item);
}

function withTheirsOverLit(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { litOver } = draft;
  const isPressed = litOver !== undefined && (litOver.cleared !== draft.cleared || litOver.presses !== (draft.pressedRoles?.length ?? 0) || seersWord(draft.roles) !== seersWord(litOver.given ?? []));
  if (!litOver || isPressed || draft.onItsWay?.seers) return draft;
  const asStored = (): ChannelDraft => withoutSeers({ ...draft, litOver: undefined, cleared: undefined, gift: undefined }, room, item);
  if (item.hidden) return asStored();
  const kept = keptIds(room, item);
  if (kept.length === 0) return litOver.seen.length === 0 || draft.tried.seers.includes('everyone') ? draft : asStored();
  const offs = litOver.offs.filter((id) => kept.includes(id) || !litOver.seen.includes(id));
  const given = kept.filter((id) => !offs.includes(id));
  if (given.length === kept.length) return { ...draft, litOver: undefined, roles: given, gift: given, opened: false, closed: false, forAll: false, cleared: undefined, picked: { ...draft.picked, seers: undefined }, was: { ...draft.was, roles: kept, hidden: false, theirs: false } };
  const isSame = seersWord(given) === seersWord(litOver.given ?? []) && offs.every((id) => litOver.seen.includes(id)) && seersWord(litOver.seen) === seersWord(kept);
  if (isSame) return draft;
  const next = { ...litOver, offs, seen: kept };
  if (given.length > 0) return { ...draft, litOver: { ...next, cleared: undefined, given }, roles: given, gift: given, opened: false, closed: false, forAll: false, cleared: undefined, was: { ...draft.was, roles: kept, hidden: false, theirs: false } };
  if (!litOver.given) return { ...draft, litOver: next };
  return { ...draft, litOver: { ...next, cleared: 1, given: undefined }, roles: [], gift: undefined, opened: true, closed: false, forAll: true, cleared: 1, was: { ...draft.was, roles: kept, hidden: false, theirs: false } };
}

function withoutSeers(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const now = { ...draft, roles: keptIds(room, item), opened: false, closed: item.hidden, hidSince: false, unhides: false, forAll: false, asked: undefined, landed: undefined, tried: { ...draft.tried, seers: [] } };
  return settledOn(now, item);
}

const isPressedAll = (draft: ChannelDraft): boolean => draft.pressedAll === true && draft.picked?.seers === true && seersPicked(draft) === 'everyone';

const hasEndedAll = (draft: ChannelDraft): boolean => draft.endedOver !== undefined && !draft.picked?.seers;

function withoutAll(draft: ChannelDraft, room: GroupRoom, isOver = isPressedAll(draft)): ChannelDraft {
  const item = channelOf(room.channels, draft);
  if (!item || !isOver) return draft;
  return { ...withoutSeers(draft, room, item), pressedAll: undefined, cleared: undefined, savedAll: undefined, gave: undefined, endedOver: keptIds(room, item), ...(draft.onItsWay && { onItsWay: { ...draft.onItsWay, seers: undefined } }) };
}

function withTheirHide(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, draft);
  const showsAll = !draft.picked?.seers && (draft.pressedOff?.length ?? 0) > 0 && draft.opened === true && draft.roles.length === 0 && draft.tried.seers.length === 0 && !draft.onItsWay?.seers;
  return item?.hidden && showsAll ? withoutSeers(draft, room, item) : draft;
}

function withTheirOpening(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, draft);
  const isDarkPick = (one: ChannelDraft) => one.picked?.seers === true && seersPicked(one) === 'hidden';
  const line = channelLine(room.name, draft);
  const lost = new Set([...lostLists.values()].flat().flatMap((one) => (one.line === line ? [one.n] : [])));
  const isOut = [...(savesOn.get(line) ?? [])].some((one) => one.field === 'seers' && !lost.has(one.n));
  const isSaved = isDarkPick(draft) && !isOut && allHeld<ChannelDraft>(line).some(({ held }) => sameOpening(held, draft) && isDarkPick(held));
  return item && isSaved && isOpenToAll(room, item) ? { ...withoutSeers(draft, room, item), heardAll: true, openedByOther: true } : draft;
}

function withoutCooldown(draft: ChannelDraft, item: Channel): ChannelDraft {
  const cooldown = item.cooldown ?? 0;
  return { ...draft, cooldown, tappedWait: undefined, picked: { ...draft.picked, cooldown: undefined }, was: { ...draft.was, cooldown }, tried: { ...draft.tried, cooldown: [] } };
}

function withoutBarred(now: ChannelDraft, press: ChannelDraft, fields: readonly ('seers' | 'cooldown')[], room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, now);
  if (!item) return now;
  const isNewer = (field: 'seers' | 'cooldown') => room.perms.channels && now.picked?.[field] === true && (field === 'seers' ? seersPicked(withoutDeleted(now, room)) !== seersPicked(withoutDeleted(press, room)) : now.cooldown !== press.cooldown);
  const isOver = (field: 'seers' | 'cooldown') => fields.includes(field) && !isNewer(field);
  const stays = { ...now, isBarred: now.isBarred || (fields.length > 0 && canEditChannel(item)) };
  const lost = [...new Set([...(now.barredAdds ?? []), ...now.tried.seers.flatMap(idsIn)])];
  const left = isOver('seers') ? { ...withoutSeers(stays, room, item), barredAdds: lost, ...(now.onItsWay && { onItsWay: { ...now.onItsWay, seers: undefined } }) } : stays;
  return isOver('cooldown') ? withoutCooldown(left, item) : left;
}

function isLeftToOthers(open: ChannelDraft, room: GroupRoom, hers: string[]): boolean {
  const item = channelOf(room.channels, open);
  const kept = item && !item.hidden ? keptIds(room, item) : [];
  return kept.length > 0 && !kept.some((id) => hers.includes(id));
}

function leftToOthers(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, draft);
  return item && isTakenOff(draft) ? { ...withoutSeers(draft, room, item), behindOwn: undefined } : draft;
}

function nothingLeft(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { was, tried, picked, landed } = draft;
  const isOwnStored = landed === true || (!was.hidden && !draft.hidSince);
  if (picked?.seers !== true || tried.seers.length > 0 || was.roles.length > 0 || seersPicked(draft) !== 'hidden' || !isOwnStored || isOpenToAll(room, item) || (!landed && !item.hidden)) return draft;
  const roles = keptIds(room, item);
  return { ...draft, roles, landed: undefined, asked: undefined, opened: false, closed: item.hidden, picked: { ...picked, seers: undefined }, was: { ...was, roles, hidden: item.hidden, theirs: false } };
}

function rested(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  return !isResting(draft) || isWaiting(draft, room) ? draft : settledOn(draft, item);
}

const withIds = (ids: string[] | undefined, more: string[]): string[] => [...new Set([...(ids ?? []), ...more])];

function withNoneLit(draft: ChannelDraft, kept: string[], item: Channel): ChannelDraft {
  if (draft.roles.length > 0) return draft;
  return draft.was.roles.length > 0 ? { ...draft, asksWho: true, cleared: undefined, forAll: false, unhides: false, opened: false, closed: true } : settledOn({ ...draft, roles: kept }, item);
}

function newlyGiven({ roles, was, onPage, onItsWay, pressedOff = [], onceOn = [] }: ChannelDraft, kept: string[]): string[] {
  const isOwnLate = (id: string) => pressedOff.includes(id) && !onceOn.includes(id);
  const known = [...roles, ...was.roles, ...(onPage ?? kept), ...(onItsWay?.seers?.roles ?? [])];
  return kept.filter((id) => !known.includes(id) && !isOwnLate(id));
}

function withTouched(draft: ChannelDraft, id: string, kept: string[]): ChannelDraft {
  const { roles, lent, given = [], touched = [], emptied, givenOff = [] } = draft;
  const others = (ids: string[]) => ids.filter((one) => one !== id);
  if (!lent) return draft.cleared && draft.touched ? { ...draft, touched: [...others(touched), id] } : draft;
  if (givenOff.includes(id) && !roles.includes(id) && kept.includes(id)) return { ...draft, given: [...given, id], touched: others(touched), givenOff: others(givenOff) };
  return { ...draft, givenOff: given.includes(id) && roles.includes(id) ? [...givenOff, id] : others(givenOff), lent: others(lent), given: others(given), touched: [...others(touched), id], emptied: emptied && given.includes(id) && roles.includes(id) ? true : emptied };
}

function withTheirsWhileOut(open: ChannelDraft, sent: ChannelDraft[], room: GroupRoom, item: Channel): ChannelDraft {
  const { roles, was, given = [], heardOut = [], onItsWay, asksWho } = open;
  if (sent.length === 0 || open.picked?.seers !== true || roles.length === 0 || onItsWay?.seers || asksWho) return open;
  const kept = keptIds(room, item);
  const ownOf = (one: ChannelDraft): string[] => {
    const before = [...one.was.roles, ...(one.given ?? [])];
    return [...one.roles.filter((id) => !before.includes(id)), ...before.filter((id) => !one.roles.includes(id))];
  };
  const own = sent.flatMap(ownOf);
  const theirs = [...was.roles, ...given].filter((id) => !own.includes(id));
  const wasThere = (id: string) => kept.length === 0 || heardOut.includes(id) || sent.some((one) => one.sight?.kept.includes(id));
  const gone = theirs.filter((id) => !kept.includes(id) && wasThere(id));
  const comes = kept.filter((id) => ![...roles, ...was.roles, ...given, ...own].includes(id));
  if (!roles.some((id) => gone.includes(id)) && comes.length === 0) return open;
  const onPage = (ids: string[]) => withIds(ids.filter((id) => !gone.includes(id)), comes);
  return { ...open, roles: onPage(roles), was: { ...was, roles: onPage(was.roles) }, ...(open.given && { given: onPage(given) }) };
}

function withTheirsBesideOff(open: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { roles, was } = open;
  if (!open.wasShut || open.picked?.seers !== true || roles.length > 0 || open.opened || open.asksWho || item.hidden || isSeersDoubted(open)) return open;
  const kept = keptIds(room, item);
  const off = was.roles.filter((id) => kept.includes(id));
  const comes = kept.filter((id) => !was.roles.includes(id));
  if (off.length === 0 || comes.length === 0 || !off.every((id) => isOwnStored(open, room, id))) return open;
  return { ...open, roles: comes, was: { ...was, roles: [...was.roles, ...comes] } };
}

function withPressWhileOut(open: ChannelDraft, seen: ChannelDraft, id: string): ChannelDraft {
  const others = (ids: string[]) => ids.filter((one) => one !== id);
  const isDark = open.roles.includes(id) && !seen.roles.includes(id);
  if (isDark) return { ...open, roles: others(open.roles), was: { ...open.was, roles: others(open.was.roles) }, ...(open.given && { given: others(open.given) }) };
  const isLit = !open.roles.includes(id) && seen.roles.includes(id);
  return isLit ? { ...open, heardOut: withIds(open.heardOut, [id]), roles: [...open.roles, id], was: { ...open.was, roles: [...open.was.roles, id] }, ...(open.given && { given: [...open.given, id] }) } : open;
}

const tickedAgain = (now: ChannelDraft, sent: ChannelDraft): string[] =>
  sent.roles.filter((id) => now.roles.includes(id) && [...sent.was.roles, ...(sent.given ?? [])].includes(id) && ![...now.was.roles, ...(now.given ?? [])].includes(id));

function afterOut(now: ChannelDraft, sent: ChannelDraft, room: GroupRoom): { now: ChannelDraft; stored: string[] } {
  const item = channelOf(room.channels, now);
  if (!item || now.roles === sent.roles || sent.roles.length === 0) return { now, stored: sent.roles };
  const kept = keptIds(room, item);
  const again = tickedAgain(now, sent);
  const left = sent.roles.filter((id) => [...sent.was.roles, ...(sent.given ?? [])].includes(id) && !kept.includes(id));
  const theirs = kept.filter((id) => ![...sent.roles, ...sent.was.roles, ...(sent.given ?? [])].includes(id));
  const comes = theirs.filter((id) => ![...now.roles, ...now.was.roles].includes(id));
  const isGone = (id: string) => (left.includes(id) && !again.includes(id)) || (now.heardOut?.includes(id) === true && !kept.includes(id));
  return { now: { ...now, roles: [...now.roles.filter((id) => !isGone(id)), ...comes] }, stored: withIds(sent.roles.filter((id) => !left.includes(id)), theirs.filter((id) => comes.includes(id) || now.was.roles.includes(id))) };
}

function withLost(draft: ChannelDraft, sent: ChannelDraft, change: SeersChange | undefined, kept: string[]): ChannelDraft {
  if (draft.lent && change?.remove.length) return { ...draft, givenOff: draft.givenOff?.filter((id) => !change.remove.includes(id)) };
  if (draft.lent || !change) return draft;
  const pressed = [...tickedAgain(draft, sent), ...draft.roles.filter((id) => !sent.roles.includes(id)), ...sent.roles.filter((id) => !draft.roles.includes(id))];
  const touched = [...new Set([...change.add, ...change.remove, ...pressed])];
  return { ...draft, lent: [], given: kept.filter((id) => !touched.includes(id) && draft.roles.includes(id)), touched };
}

const isTheirs = (draft: ChannelDraft, room: GroupRoom, id: string): boolean => watched.get(channelLine(room.name, draft))?.theirs.has(id) === true;

const isFromOthers = ({ atOpen = [], answers = [], pressedRoles = [], gaveBack = [], ...draft }: ChannelDraft, room: GroupRoom, id: string): boolean => gaveBack.includes(id) || ((answers.includes(id) || (pressedRoles.includes(id) && !atOpen.includes(id))) && !isOwnStored(draft, room, id));

function withTheirGift(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  if (!draft.asksWho || draft.picked?.seers !== true || draft.roles.length > 0 || item.hidden) return draft;
  const kept = keptIds(room, item);
  const given = kept.filter((id) => !draft.was.roles.includes(id) && (isTheirs(draft, room, id) || (!draft.pressedRoles?.includes(id) && !draft.tried.seers.flatMap(idsIn).includes(id))));
  const isOver = !kept.some((id) => draft.was.roles.includes(id));
  return given.length === 0 ? draft : { ...draft, roles: given, gift: given, asksWho: undefined, closed: false, ...(isOver && { picked: { ...draft.picked, seers: undefined } }), was: { ...draft.was, roles: kept, hidden: false, theirs: false } };
}

function withList(draft: ChannelDraft, room: GroupRoom, item: Channel, out: ChannelDraft[], stored?: StoredPart): ChannelDraft {
  const { onList } = draft;
  const kept = keptIds(room, item);
  if (onList && seersWord(onList) === seersWord(kept)) return draft;
  if (!onList) return { ...draft, onList: kept };
  const added = kept.filter((id) => !onList.includes(id));
  const removed = onList.filter((id) => !kept.includes(id));
  const brings = (one: ChannelDraft) => one.picked?.seers !== undefined && added.every((id) => one.roles.includes(id)) && !removed.some((id) => one.roles.includes(id));
  const isStored = stored !== undefined && stored.n !== draft.heardOwn && brings(stored.press);
  const isHers = isStored || out.some(brings);
  const takenByThem = [...(draft.takenByThem ?? []), ...(isHers ? [] : removed)].filter((id) => !kept.includes(id));
  const leftList = withIds(draft.leftList, removed);
  const gaveBack = withIds(draft.gaveBack, isStored ? [] : added.filter((id) => draft.leftList?.includes(id))).filter((id) => kept.includes(id));
  return { ...draft, onList: kept, takenByThem, leftList, gaveBack, heardOwn: isStored ? stored.n : draft.heardOwn, byThem: isHers ? draft.byThem?.filter((id) => kept.includes(id)) : kept };
}

function withOwnTakeOff(draft: ChannelDraft, id: string, room: GroupRoom, isOlderDue: boolean): ChannelDraft {
  const item = channelOf(room.channels, draft);
  const { was } = draft;
  const kept = item ? keptIds(room, item) : [];
  if (item && !item.hidden && draft.roles.length === 0 && draft.tried.seers.length === 0 && lostAdds(draft).length === 0 && kept.some((one) => isFromOthers(draft, room, one)))
    return { ...draft, picked: { ...draft.picked, seers: true }, asksWho: true, closed: true, opened: false, unhides: false, cleared: undefined, was: { ...was, roles: [...new Set([...was.roles, ...kept])], hidden: false, theirs: false } };
  if (item && !item.hidden && draft.roles.length === 0 && (draft.onItsWay?.seers || draft.onItsWay?.isPast) && (draft.carriedIn?.length ?? 0) > 0 && !kept.every((one) => isStillHers(channelLine(room.name, draft), one)) && kept.every((one) => was.roles.includes(one)))
    return { ...draft, asksWho: true, closed: true, opened: false, unhides: false, cleared: undefined };
  if (item && !item.hidden && draft.roles.length === 0 && isOlderDue && kept.includes(id) && isTheirs(draft, room, id))
    return { ...draft, asksWho: true, closed: true, opened: false, unhides: false, cleared: undefined, was: { ...was, roles: [...new Set([...was.roles, ...kept])], hidden: false, theirs: false } };
  if (!item || item.hidden || draft.roles.includes(id) || isOlderDue || draft.overOut || draft.onItsWay?.seers) return draft;
  if (draft.beside && draft.roles.length > 0 && kept.includes(id) && !was.roles.includes(id)) return { ...draft, was: { ...was, roles: [...was.roles, id] } };
  const isHeard = draft.closed === true && !draft.isSent && !was.roles.includes(id);
  const off = [...was.roles, ...(isHeard ? [id] : [])].filter((one) => kept.includes(one));
  const isAsked = draft.roles.length === 0 && off.length > 0 && (off.some((one) => draft.byThem?.includes(one) || isPastHide(draft, room, one)) || (isHeard && kept.includes(id)));
  if (!isAsked || (isSeersDoubted(draft) && (draft.closed || draft.emptied))) return draft;
  const ofHers = (word: string) => idsIn(word).filter((one) => !draft.takenByThem?.includes(one));
  const seers = draft.tried.seers.flatMap((word) => (idsIn(word).length === 0 ? [word] : ofHers(word).length > 0 ? [seersWord(ofHers(word))] : []));
  return { ...draft, tried: { ...draft.tried, seers }, was: { ...was, roles: off, hidden: false, theirs: false }, asksWho: true, closed: true, opened: false, lent: undefined, given: undefined, touched: undefined, emptied: undefined };
}

const isSeersDoubted = (draft: ChannelDraft): boolean => draft.overOut === true || draft.lent !== undefined || draft.tried.seers.length > 0 || draft.onItsWay?.seers !== undefined || lostAdds(draft).length > 0;

function withTheirTakeOff(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { was } = draft;
  const kept = keptIds(room, item);
  const isOut = draft.isSent === true && draft.saved !== true;
  const gone = draft.gift?.filter((id) => draft.roles.includes(id) && !kept.includes(id)) ?? [];
  const stays = draft.roles.filter((id) => !gone.includes(id));
  if (draft.picked?.seers === true && !draft.asksWho && !item.hidden && gone.length > 0 && stays.length > 0)
    return { ...draft, roles: stays, gift: stays, was: { ...was, roles: was.roles.filter((id) => !gone.includes(id)) } };
  const isGift = draft.gift !== undefined && draft.roles.length > 0 && draft.roles.every((id) => draft.gift?.includes(id) && !kept.includes(id));
  if (draft.picked?.seers === true && !draft.asksWho && !item.hidden && isGift && kept.length > 0 && kept.every((id) => was.roles.includes(id)))
    return { ...draft, roles: [], gift: undefined, cleared: undefined, was: { ...was, roles: kept }, asksWho: true, closed: true, opened: false };
  if (draft.picked?.seers !== true || draft.asksWho || isOut || item.hidden || kept.length === 0 || isSeersDoubted(draft) || isResting(draft)) return draft;
  const isOff = was.roles.some((id) => kept.includes(id) && !draft.roles.includes(id));
  const given = isOff && draft.roles.length > 0 ? kept.filter((id) => !was.roles.includes(id) && !draft.roles.includes(id)) : [];
  const roles = [...draft.roles.filter((id) => kept.includes(id) || !was.roles.includes(id)), ...given];
  if (!isOff || draft.cleared || draft.beside || seersWord(roles) === seersWord(draft.roles)) return draft;
  const left = { ...draft, roles, was: { ...was, roles: [...was.roles.filter((id) => kept.includes(id)), ...given] } };
  if (roles.length > 0) return left;
  return kept.every((id) => was.roles.includes(id)) ? { ...left, asksWho: true, closed: true, opened: false } : draft;
}

function withTakeOffOver(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, draft);
  if (!item || !draft.asksWho) return draft;
  const kept = keptIds(room, item);
  const isNew = draft.asked === true && kept.some((id) => !draft.was.roles.includes(id));
  if (!isNew && draft.was.roles.some((id) => kept.includes(id))) return draft;
  const now = { ...draft, asksWho: undefined };
  return draft.roles.length > 0 || draft.opened ? { ...now, closed: item.hidden } : withoutSeers(now, room, item);
}

function withNoneStored(draft: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, draft);
  if (item && draft.asksWho) {
    if (!draft.picked?.seers) return { ...draft, asksWho: undefined, closed: false };
    const kept = keptIds(room, item);
    return { ...draft, was: { ...draft.was, roles: draft.was.roles.filter((id) => kept.includes(id)) } };
  }
  if (!item?.hidden || seersPicked(draft) !== 'hidden' || keptIds(room, item).length > 0) return draft;
  return { ...draft, touched: [...new Set([...(draft.touched ?? []), ...draft.was.roles])], was: { ...draft.was, roles: [], hidden: true, theirs: false } };
}

function settledHidden(draft: ChannelDraft, item: Channel): ChannelDraft {
  const settled = settledOn({ ...draft, roles: [], opened: false, closed: true, asksWho: undefined, tried: { ...draft.tried, seers: [] } }, item);
  return draft.lent ? { ...settled, lent: [], given: [] } : settled;
}

function leftHidden(draft: ChannelDraft, room: GroupRoom, item: Channel, isUnsent = draft.isSent !== true): ChannelDraft {
  const { roles, was, lent, tried, pressedRoles = [] } = draft;
  if (draft.picked?.seers !== true || !item.hidden || keptIds(room, item).length > 0 || draft.opened || lent) return draft;
  const isTheirs = roles.length > 0 && roles.every((id) => was.roles.includes(id));
  const isTakeOff = isUnsent && was.roles.length > roles.length && tried.seers.length === 0 && !roles.some((id) => pressedRoles.includes(id));
  const isOverLost = was.roles.length === roles.length && tried.seers.includes('everyone');
  return isTheirs && (isTakeOff || isOverLost) ? settledHidden(draft, item) : draft;
}

function withGiven(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { roles, was, rests, tried, lent, given = [], touched = [] } = draft;
  if (!lent || (roles.length === 0 && !draft.emptied)) return draft;
  const kept = keptIds(room, item);
  const known = [...roles, ...was.roles, ...tried.seers.flatMap(idsIn), ...given, ...touched];
  const heard = kept.filter((id) => !given.includes(id) && (lent.includes(id) || !known.includes(id)));
  const follows = [...given, ...heard];
  const isGone = (id: string) => given.includes(id) && !kept.includes(id);
  const isLeft = (id: string) => touched.includes(id) && roles.includes(id) && !kept.includes(id);
  const comes = follows.filter((id) => kept.includes(id));
  if (heard.length === 0 && !roles.some(isGone) && !was.roles.some(isLeft) && comes.every((id) => roles.includes(id))) return draft;
  const onPage = (ids: string[]) => [...new Set([...ids.filter((id) => !isGone(id)), ...comes])];
  const lit = onPage(roles);
  if (lit.length === 0 && kept.length === 0 && item.hidden) return settledHidden(draft, item);
  if (lit.length === 0 && kept.length === 0 && touched.length === 0) return settledOn({ ...draft, roles: [], opened: true, tried: { ...tried, seers: [] } }, item);
  return {
    ...draft,
    roles: lit,
    emptied: lit.length === 0 ? 'by the page' : draft.emptied,
    ...(rests && { rests: onPage(rests) }),
    was: { ...was, roles: onPage(was.roles.filter((id) => !isLeft(id))) },
    lent: lent.filter((id) => !heard.includes(id)),
    given: follows
  };
}

function withOlder(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { instead, was } = draft;
  if (!instead) return draft;
  const { seers, cooldown } = instead;
  const kept = keptIds(room, item);
  const { roles = [], change } = seers?.sent ?? {};
  const isHeld = change && kept.length > 0 ? change.add.every((id) => kept.includes(id)) && !change.remove.some((id) => kept.includes(id)) : seersWord(kept, item.hidden) === seersWord(roles);
  const bySeers = seers !== undefined && isHeld && seersWord(seers.refused) === seersWord(draft.roles) && seersWord(kept) !== seersWord(draft.roles);
  const byCooldown = cooldown !== undefined && (item.cooldown ?? 0) === cooldown.sent && draft.cooldown === cooldown.refused;
  if (!bySeers && !byCooldown) return draft;
  const next = bySeers ? settledOn({ ...draft, roles: kept, closed: draft.closed || item.hidden, opened: false, forAll: false, unhides: false, tried: { ...draft.tried, seers: [] } }, item) : draft;
  return {
    ...next,
    instead: { ...(!bySeers && { seers }), ...(!byCooldown && { cooldown }) },
    ...(byCooldown && { cooldown: cooldown.sent ?? 0, picked: { ...next.picked, cooldown: undefined }, was: { ...(bySeers ? next.was : was), cooldown: cooldown.sent ?? 0 }, tried: { ...next.tried, cooldown: [] } })
  };
}

function withHeardAdds(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const kept = keptIds(room, item);
  const { stillAdds = [], roles, was, given = [] } = draft;
  const heard = stillAdds.filter((id) => kept.includes(id));
  if (heard.length === 0 || (draft.cleared && roles.length > 0)) return draft;
  const next = { ...draft, stillAdds: stillAdds.filter((id) => !kept.includes(id)), heardAdds: [...new Set([...(draft.heardAdds ?? []), ...heard])] };
  const comes = heard.filter((id) => !roles.includes(id));
  const isKept = draft.forAll === true || (seersPicked(draft) === 'hidden' && !draft.asksWho);
  if (!draft.picked?.seers || isKept || comes.length === 0) return next;
  const pressed = [...roles.filter((id) => !was.roles.includes(id)), ...was.roles.filter((id) => !roles.includes(id))];
  return {
    ...next,
    roles: [...roles, ...comes],
    opened: false,
    unhides: false,
    was: { ...was, roles: [...new Set([...was.roles, ...comes])] },
    lent: draft.lent ?? [],
    given: [...new Set([...given, ...(draft.lent ? [] : roles.filter((id) => kept.includes(id) && !pressed.includes(id))), ...comes])],
    touched: draft.touched ?? pressed
  };
}

function isSwapped({ roles, was }: ChannelDraft, kept: string[], room: GroupRoom): boolean {
  const isLeft = (id: string) => !kept.includes(id) && room.roles.some((role) => role.id === id);
  const isPicked = roles.some((id) => !was.roles.includes(id) && !kept.includes(id));
  return isPicked && was.roles.some(isLeft) && kept.some((id) => !was.roles.includes(id) && !roles.includes(id));
}

function besideTheirs(draft: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft {
  const { roles, was } = draft;
  const isUntaken = draft.touched?.length === 0 && was.hidden;
  const isBefore = draft.isSent || draft.cleared || draft.onItsWay?.seers || draft.onItsWay?.isPast || draft.instead || draft.lent || (draft.touched && !isUntaken) || draft.stillAdds?.length || draft.tried.seers.length > 0;
  const isShut = draft.emptied || draft.forAll || item.hidden;
  const above = room.roles.filter((role) => !reaches(room, role.perms)).map((role) => role.id);
  const wasOpen = draft.beside !== undefined || was.roles.every((id) => above.includes(id));
  if (draft.picked?.seers !== true || isDone(draft, 'seers') || isBefore || isShut || isResting(draft) || roles.length === 0) return draft;
  const kept = keptIds(room, item);
  if (!wasOpen && !isSwapped(draft, kept, room)) return draft;
  const beside = draft.beside ?? (wasOpen ? [] : was.roles);
  if (seersWord(kept) === seersWord(beside)) return draft;
  const own = roles.filter((id) => !was.roles.includes(id));
  const taken = beside.filter((id) => !roles.includes(id));
  const theirs = kept.filter((id) => !own.includes(id));
  return { ...draft, roles: [...own, ...theirs.filter((id) => !taken.includes(id))], opened: false, beside: kept, was: { ...was, roles: theirs } };
}

function followed(made: ChannelDraft, room: GroupRoom): ChannelDraft {
  const item = channelOf(room.channels, made);
  const from = item ? withHeardAdds(withOlder(withTheirTakeOff(leftHidden(withTheirsOverLit(made, room, item), room, item), room, item), room, item), room, item) : made;
  const draft = item ? withGiven(rested(withTheirGift(from, room, item), room, item), room, item) : from;
  return item ? hiddenSince(renewed(nothingLeft(backOnPage(keptOverOwn(everyoneHeard(theirsOverLost(draft, room, item), room, item), room, item), room, item), room, item), room), room, item) : draft;
}

function besideHers({ beside }: ChannelDraft, press: ChannelDraft): ChannelDraft {
  const { roles, was, picked } = press;
  if (!beside || picked?.seers !== true || roles.length === 0) return press;
  return { ...press, roles: [...new Set([...beside.filter((id) => !was.roles.includes(id)), ...roles.filter((id) => !was.roles.includes(id) || beside.includes(id))])] };
}

function isSettled(now: ChannelDraft, press: ChannelDraft, room: GroupRoom): boolean {
  const seen = followed({ ...now, saved: false }, room);
  const isAsked = seen.picked?.seers === true && seersPicked(seen) === 'hidden' && (seen.hidSince === true || seen.tried.seers.length > 0) && !(press.picked?.seers && seersPicked(press) === 'hidden');
  const item = channelOf(room.channels, now);
  const isSend = item !== undefined && seersOwed(now, room, item) === 'send';
  const isHisOff = item !== undefined && now.picked?.seers === true && now.beside?.some((id) => keptIds(room, item).includes(id) && !now.roles.includes(id)) === true;
  if (isAsked || isHisOff) return false;
  return (!isSend && (alikeChannel(now, press) || (!seersChanged(now) && alikeChannel(now, besideHers(now, press))))) || alikeChannel(seen, followed({ ...press, saved: false }, room));
}

function isEndedAlone(now: ChannelDraft, room: GroupRoom): boolean {
  const item = channelOf(room.channels, now);
  return item !== undefined && hasEndedAll(now) && !nameOwed(now, room, item) && !cooldownOwed(now, item);
}

const isAsking = (press: ChannelDraft): boolean => press.aside === true || (press.picked?.seers === true && seersPicked(press) === 'hidden');

function isAnswerOwed(press: ChannelDraft, now: ChannelDraft, room: GroupRoom): boolean {
  const item = channelOf(room.channels, now);
  return item !== undefined && isAsking(press) && sameOpening(press, now) && now.picked?.seers === true && (now.opened === true || now.roles.length > 0) && seersOwed(now, room, item) === 'send';
}

function isAnswerStored(press: ChannelDraft, now: ChannelDraft, room: GroupRoom): boolean {
  const item = channelOf(room.channels, now);
  if (!item || !(isAsking(press) || press.asked === true) || !sameOpening(press, now) || isWaiting(now, room) || now.picked?.seers !== true || now.roles.length === 0) return false;
  if (cleanName(now.name) !== cleanName(press.name) || now.cooldown !== press.cooldown) return false;
  return seersPicked(now) === seersWord(keptIds(room, item), item.hidden);
}

function hiddenAfterAll(now: ChannelDraft, press: ChannelDraft, room: GroupRoom): ChannelDraft {
  if (isDark(press) && now.opened) return now;
  const isTurned = now.hidSince === true && seersPicked(now) === 'hidden' && now.was.roles.length === 0;
  const isPartOff = press.picked?.seers === true && press.roles.length > 0 && press.roles.length < press.was.roles.length;
  const isAllGone = isPartOff && !now.offOver && now.roles.every((id) => press.roles.includes(id));
  const isStored = press.picked?.seers === true && seersPicked(press) === 'everyone' && (isTurned || (!seersChanged(now) && seersPicked(now) === 'everyone'));
  if (!(isStored || isAllGone) || !channelOf(room.channels, now)?.hidden) return now;
  return { ...now, roles: [], opened: false, closed: true, hidSince: true, saved: true, was: { ...now.was, roles: [], hidden: true }, picked: { ...now.picked, seers: true } };
}

function isLaterEveryone(open: ChannelDraft, room: GroupRoom): boolean {
  if (!open.cleared || open.picked?.seers !== true || seersPicked(open) !== 'everyone') return false;
  const line = channelLine(room.name, open);
  return open.onItsWay !== undefined || [...lostLists].some(([opening, all]) => opening < open.opening && all.some((one) => one.line === line && one.list.roles.length > 0));
}

function seersAsked(open: ChannelDraft, room: GroupRoom, item: Channel): { roles: string[]; change?: SeersChange } {
  if (isLaterEveryone(open, room)) return { roles: [] };
  const kept = keptIds(room, item);
  const back = seersPicked(open) === 'hidden' || mayHaveArrived(open.tried.seers, seersWord(kept, item.hidden), seersPicked(open)) ? [] : takenBackIds(open, kept);
  if (back.length > 0) return { roles: kept.filter((id) => !back.includes(id)), change: { add: [], remove: back } };
  const roles = seersSent(open, room, item);
  const change = seersPart(open);
  if (change && open.roles.length > 0 && change.add.length === 0 && isOpenToAll(room, item)) return { roles, change: { ...change, add: roles.filter((id) => room.roles?.some((role) => role.id === id)) } };
  const mayBeOpen = seersPicked(open) === 'hidden' && open.tried.seers.some((word) => word === 'everyone' || word === 'hidden') && roles.length === kept.length;
  return { roles, change: change && mayBeOpen ? { ...change, add: roles } : change };
}

const listSent = (open: ChannelDraft, roles: string[], room: GroupRoom, item: Channel): string[] => (open.emptied && roles.length === 0 && !open.opened ? keptIds(room, item) : roles);

function seersPart({ roles, was, tried, opened, given, touched = [], stillAdds = [] }: ChannelDraft): SeersChange | undefined {
  if (roles.length === 0 && opened) return undefined;
  const before = [was.roles, ...tried.seers.map(idsIn)];
  return {
    add: roles.filter((id) => !given?.includes(id) && (touched.includes(id) || !before.every((ids) => ids.includes(id)))),
    remove: [...new Set([...before.flat(), ...touched, ...stillAdds])].filter((id) => !roles.includes(id) && !given?.includes(id))
  };
}

function withPart(stored: string[], { roles, change }: { roles: string[]; change?: SeersChange }): string[] {
  return change ? [...new Set([...stored.filter((id) => !change.remove.includes(id)), ...change.add])] : roles;
}

const leavesOut =
  (stored: ChannelDraft) =>
  (word: string): boolean =>
    seersPicked(stored) === 'everyone' || idsIn(word).some((id) => !stored.roles.includes(id));

const sightsOf = (item: Channel | undefined) => ({ name: seenOf(item, 'name'), cooldown: seenOf(item, 'cooldown'), seers: seenOf(item, 'seers') });

function pickedSince(now: ChannelDraft, sent: ChannelDraft, out: ChannelDraft | undefined, first: boolean): { add: string[]; remove: string[] } {
  if (!first) {
    const shown = out?.roles ?? now.was.roles;
    return { add: now.roles.filter((id) => !shown.includes(id)), remove: shown.filter((id) => !now.roles.includes(id)) };
  }
  const since = (now.pressedRoles ?? []).slice(sent.pressedRoles?.length ?? 0);
  const kept = [...new Set([...sent.was.roles.filter((id) => sent.roles.includes(id)), ...now.was.roles.filter((id) => since.includes(id))])];
  return { add: now.roles.filter((id) => !sent.roles.includes(id) && since.includes(id)), remove: kept.filter((id) => !now.roles.includes(id)) };
}

const withPicks = (roles: string[], { add, remove }: { add: string[]; remove: string[] }): string[] => [...new Set([...roles.filter((id) => !remove.includes(id)), ...add])];

function withStored(now: ChannelDraft, sent: ChannelDraft, left: ChannelField[], room: GroupRoom, first: boolean): ChannelDraft {
  const item = channelOf(room.channels, now);
  if (!item) return now;
  const stored = { roles: keptTo(room, item.name).map((role) => role.id), hidden: item.hidden, cooldown: item.cooldown ?? 0 };
  const next = { ...now, was: { ...now.was }, tried: { ...now.tried } };
  const follows = (field: 'seers' | 'cooldown', alike: boolean) => {
    if (now.picked?.[field] && !(first && alike)) return false;
    next.picked = { ...next.picked, [field]: undefined };
    return true;
  };
  const line = channelLine(room.name, now);
  const outOf = (field: 'seers' | 'cooldown') => {
    const pick = field === 'seers' ? 'roles' : 'cooldownPick';
    const isOut = ({ held, n }: { held: ChannelDraft; n: number }) => sameOpening(held, now) && held.picked?.[field] === true && held[pick] !== sent[pick] && (storedParts.get(line)?.[field]?.n ?? -1) < n;
    return first ? undefined : allHeld<ChannelDraft>(line).filter(isOut).at(-1)?.held;
  };
  if (left.includes('seers')) {
    const closed = (now.closed && !now.asksWho) || stored.hidden;
    const isByRole = now.picked?.seers === true && !closed && !sent.was.hidden && !now.cleared;
    const out = isByRole ? outOf('seers') : undefined;
    const { add, remove } = isByRole ? pickedSince(now, sent, out, first) : { add: [], remove: [] };
    const isHers = add.length + remove.length > 0 || out !== undefined;
    const beneath = out ? withPicks(stored.roles, seersPart(out) ?? { add: [], remove: [] }) : stored.roles;
    const isAgain = sent.was.roles.length === 0 && remove.length === 0 && add.length === now.roles.length && add.every((id) => sent.roles.includes(id));
    const shows = follows('seers', !isHers && (isByRole || seersPicked(now) === seersPicked(sent))) || (isByRole && !first && !isHers);
    if (shows) next.picked = { ...next.picked, seers: undefined };
    if (isHers && !isAgain) next.roles = withPicks(beneath, { add, remove });
    if (isHers && !isAgain && !first) Object.assign(next, { beside: stored.roles, readIn: out && { by: out.roles, roles: beneath } });
    const isNoneLeft = isHers && !isAgain && now.roles.length + stored.roles.length > 0 && next.roles.length === 0;
    Object.assign(next, { closed }, shows && { ...UNPRESSED, cleared: undefined, roles: stored.roles, forAll: false, opened: closed && !stored.hidden && stored.roles.length === 0 });
    if (shows || (isHers && !isAgain) || first || !seersChanged(now) || seersPicked(now) === 'hidden') Object.assign(next.was, { roles: stored.roles, hidden: stored.hidden, theirs: closed && !shows });
    if (isNoneLeft) Object.assign(next, { asksWho: true, closed: true, opened: false, forAll: false, unhides: false, cleared: undefined, was: { ...next.was, theirs: false } });
    else if (now.asksWho && next.roles.length > 0) Object.assign(next, { asksWho: undefined });
    Object.assign(next, { askedAt: undefined, gave: undefined });
    next.tried.seers = [];
    next.sentOver = undefined;
  }
  if (left.includes('cooldown')) {
    const isDone = !first && now.picked?.cooldown === true && now.cooldown === now.was.cooldown && now.tried.cooldown.length === 0 && (outOf('cooldown')?.cooldown ?? now.cooldown) === now.cooldown;
    if (isDone) next.picked = { ...next.picked, cooldown: undefined };
    if (isDone || follows('cooldown', now.cooldown === sent.cooldown)) next.cooldown = stored.cooldown;
    next.was.cooldown = stored.cooldown;
    next.tried.cooldown = [];
  }
  if (left.includes('name') && cleanName(now.name) === cleanName(sent.name)) Object.assign(next, { from: item.name, name: item.name, typed: false });
  return next;
}

function hasLanded(press: ChannelDraft, field: 'seers' | 'cooldown', room: GroupRoom, item: Channel): boolean {
  if (field === 'cooldown') return (item.cooldown ?? 0) === press.cooldown && press.was.cooldown !== press.cooldown;
  const kept = keptIds(room, item);
  const now = seersWord(kept, item.hidden);
  if (now === seersWord(press.was.roles, press.was.hidden)) return false;
  const { add, remove } = seersPart(press) ?? { add: [], remove: [] };
  const wantsAll = seersPicked(press) === 'everyone' && seersChanged(press);
  return !wantsAll && add.length + remove.length > 0 && kept.length > 0 ? add.every((id) => kept.includes(id)) && !remove.some((id) => kept.includes(id)) : now === (isDark(press) ? 'hidden' : seersPicked(press));
}

const pageOf = (room: GroupRoom, item: Channel) => ({ seers: seersWord(keptIds(room, item), item.hidden), cooldown: item.cooldown ?? 0 });

function holdsSent(press: ChannelDraft, field: 'seers' | 'cooldown', { cooldown, seers }: ChannelOwed, room: GroupRoom, item: Channel): boolean {
  const now = pageOf(room, item);
  if (field === 'cooldown') return now.cooldown === cooldown;
  const kept = keptIds(room, item);
  const { roles = [], change } = seers ?? {};
  return change && kept.length > 0 ? change.add.every((id) => kept.includes(id)) && !change.remove.some((id) => kept.includes(id)) : now.seers === (seersPicked(press) === 'hidden' ? 'hidden' : seersWord(roles));
}

function isOnPage(press: ChannelDraft, field: 'seers' | 'cooldown', sent: ChannelOwed, room: GroupRoom, item: Channel, mayChange: boolean): boolean {
  const { was, against } = press;
  const now = pageOf(room, item);
  const before = { seers: seersWord(was.roles, was.hidden), cooldown: was.cooldown };
  const isUnmoved = now[field] === (against ?? before)[field];
  if (isUnmoved && (now[field] === before[field] || mayChange)) return false;
  return holdsSent(press, field, sent, room, item);
}

interface SaveOut extends Pick<ChannelOwed, 'seers' | 'cooldown'> {
  field: 'seers' | 'cooldown';
  press: ChannelDraft;
  n: number;
  late?: boolean;
  mayLand?: boolean;
}

interface DoubtedRefusal {
  press: ChannelDraft;
  field: 'seers' | 'cooldown';
  sent: ChannelOwed;
  unsaved: Unsaved;
}

const savesOn = new Map<string, Set<SaveOut>>();
const listsLanded = new Map<string, Map<number, SentList>>();
onAccountLeft(() => {
  savesOn.clear();
  listsLanded.clear();
});
const refusals = new WeakMap<ChannelDraft, Map<ChannelField, unknown>>();
const leftParts = new WeakMap<ChannelDraft, ChannelField[]>();
const leftOver = new Map<number, Map<ChannelField, { value: string; err: unknown }>>();
const refusalHears = new Set<(press: ChannelDraft, field: ChannelField, err: unknown, out: ChannelDraft[], leaves: boolean) => boolean>();
const ownNames = new Map<string, Set<string>>();
const toldRange = new Map<string, { told: Unsaved; window: object }>();
const toldLost = new Map<string, Unsaved>();
const toldBy = new Map<string, { opening: number; window: object; isSeers: boolean }>();
const leftDoubts = new Map<string, { kind: 'own' | 'doubt' | 'lost' | 'comes' | 'lands' | 'beside'; press: ChannelDraft; ended?: ChannelDraft; isOwn?: boolean; why: string; of: Titles; stay: boolean; window: object }>();
const lostSeers = new Map<string, number>();
const ownStored = new Map<string, Set<string>>();

const isOwnStored = (draft: ChannelDraft, room: GroupRoom, id: string): boolean => ownStored.get(channelLine(room.name, draft))?.has(id) === true;
interface Watched {
  kept: string[];
  theirs: Set<string>;
  over: Set<string>;
  heard?: number;
  hidden: boolean;
  outAtHide?: string[];
  pastHide?: { ids: string[]; n: number };
  unsure?: Set<string>;
}

const watched = new Map<string, Watched>();
const isPastHide = (draft: ChannelDraft, room: GroupRoom, id: string): boolean => watched.get(channelLine(room.name, draft))?.pastHide?.ids.includes(id) === true;
const isUnsure = (draft: ChannelDraft, room: GroupRoom, id: string): boolean => watched.get(channelLine(room.name, draft))?.unsure?.has(id) === true;
const lostCooldowns = new Map<string, { n: number; cooldown: number }[]>();
const heardCooldowns = new Map<string, { at: number; past: number }>();
interface SeenSeers {
  kept: string[];
  hidden: boolean;
}
const seenSeers = new Map<string, SeenSeers>();
const theirSeers = new Map<string, { heardAt: number; hidAt: number; turned: Map<string, number> }>();
let lastSavedAt = -1;
let answerNow: { line: string; list: SentList; hidden: boolean } | undefined;
const endedAlls = new WeakSet<ChannelDraft>();
const endedOut = new WeakSet<ChannelDraft>();
let answered: { line: string; n: number } | undefined;
const theirsHears = new Set<(line: string) => void>();
const surelyRefused = new Map<string, { why: unknown; ids: string[] }>();
const allsLanded = new Map<string, number>();
const rangeWhys = new Map<string, string>();
const storedParts = new Map<string, StoredParts>();
const lostLists = new Map<number, LostList[]>();
const answeredAt = new Map<string, Partial<Record<'cooldown' | 'name', number>>>();
const refusedIn = new Map<number, Set<string>>();
type ToldRefusal = { told: Unsaved; why: string; press: ChannelDraft; isLine: boolean; isAsked?: boolean; form?: number; isRead?: boolean; isSeen?: boolean; toldIn?: ChannelDraft[]; until?: ChannelDraft };
const toldRefusals = new Map<string, ToldRefusal>();
const settingsUp = new Set<{ server: string }>();
const formsUp = new Set<() => ChannelDraft | null>();
const storedHears = new Set<(press: ChannelDraft, n: number) => void>();
onAccountLeft(() => {
  leftOver.clear();
  ownNames.clear();
  toldRange.clear();
  toldLost.clear();
  toldBy.clear();
  leftDoubts.clear();
  lostSeers.clear();
  ownStored.clear();
  watched.clear();
  seenSeers.clear();
  theirSeers.clear();
  surelyRefused.clear();
  allsLanded.clear();
  lostCooldowns.clear();
  heardCooldowns.clear();
  rangeWhys.clear();
  storedParts.clear();
  lostLists.clear();
  refusedIn.clear();
  toldRefusals.clear();
  answeredAt.clear();
});

const isCooldownPast = (line: string, n: number): boolean => n <= (heardCooldowns.get(line)?.past ?? -1);

const lostCooldown = (line: string, before: number): number | undefined => (lostCooldowns.get(line) ?? []).filter(({ n }) => n < before && !isCooldownPast(line, n)).at(-1)?.cooldown;

function notesLostCooldown(line: string, n: number, cooldown: number) {
  lostCooldowns.set(line, [...(lostCooldowns.get(line) ?? []).filter((one) => one.n !== n), { n, cooldown }].sort((a, b) => a.n - b.n));
}

function areCooldownsPast(line: string): boolean {
  const all = [...allHeld<ChannelDraft>(line, true).filter(({ held }) => held.picked?.cooldown), ...(lostCooldowns.get(line) ?? [])];
  return all.length > 0 && all.every(({ n }) => isCooldownPast(line, n));
}

function notesCooldown(line: string, now: number) {
  const heard = heardCooldowns.get(line);
  if (!heard || heard.at === now) return;
  const held = allHeld<ChannelDraft>(line, true);
  const lost = lostCooldowns.get(line) ?? [];
  const isHers = lost.some(({ cooldown }) => cooldown === now) || storedParts.get(line)?.cooldown?.press.cooldown === now || held.some(({ held: one }) => one.picked?.cooldown && one.cooldown === now);
  heardCooldowns.set(line, { at: now, past: isHers ? heard.past : Math.max(heard.past, ...[...held, ...lost].map(({ n }) => n)) });
}

const isStillHers = (line: string, id: string): boolean => ownStored.get(line)?.has(id) === true && watched.get(line)?.theirs.has(id) !== true;

function notesTheirs(line: string, now: string[], hidden: boolean) {
  const seen = watched.get(line);
  if (!seen) return;
  const own = ownStored.get(line);
  const saves = allHeld<ChannelDraft>(line, true);
  const out = saves.flatMap(({ held }) => (held.picked?.seers ? held.roles.filter((id) => !held.was.roles.includes(id)) : []));
  if (hidden && !seen.hidden) seen.outAtHide = out;
  const landed = now.filter((id) => !seen.kept.includes(id) && seen.outAtHide?.includes(id));
  if (landed.length > 0) seen.pastHide = { ids: landed, n: Math.max(-1, ...saves.map(({ n }) => n)) };
  if (!hidden && seen.hidden) seen.outAtHide = undefined;
  seen.hidden = hidden;
  const added = now.filter((one) => !seen.kept.includes(one));
  const removed = seen.kept.filter((one) => !now.includes(one));
  const stored = storedParts.get(line)?.seers;
  const leaves = (press: ChannelDraft) => press.picked?.seers !== undefined && added.every((id) => press.roles.includes(id)) && !removed.some((id) => press.roles.includes(id));
  const isStored = stored !== undefined && stored.n !== seen.heard && leaves(stored.press);
  const isHers = isStored || allHeld<ChannelDraft>(line, true).some(({ held }) => leaves(held));
  if (isStored) seen.heard = stored.n;
  for (const id of removed) {
    seen.theirs.delete(id);
    if (own?.has(id)) seen.over.add(id);
  }
  for (const id of added) if ((!own?.has(id) || seen.over.has(id)) && !out.includes(id)) seen.theirs.add(id);
  if (removed.length > 0 && !isHers) for (const id of now) seen.theirs.add(id);
  seen.kept = now;
}

function isOwnChange(line: string, was: SeenSeers, now: SeenSeers): boolean {
  const sent = [...(savesOn.get(line) ?? [])].flatMap(({ n, seers }) => (seers ? [{ n, list: seers }] : []));
  const lost = [...lostLists.values()].flat().filter((one) => one.line === line);
  const wordOf = ({ kept, hidden }: SeenSeers) => seersWord(kept, hidden);
  let reached = [was];
  for (const { list } of [...sent, ...lost].sort((a, b) => a.n - b.n)) {
    const next = reached.map(({ kept, hidden }): SeenSeers => {
      const roles = withPart(kept, list);
      return { kept: roles, hidden: roles.length === 0 && !!list.change && (hidden || kept.length > 0) };
    });
    reached = [...new Map([...reached, ...next].map((one) => [wordOf(one), one])).values()];
  }
  return reached.some((one) => wordOf(one) === wordOf(now));
}

function endsAlls(line: string) {
  const isOut = (n: number) => [...(savesOn.get(line) ?? [])].some((one) => one.field === 'seers' && one.n === n);
  for (const { held, n } of allHeld<ChannelDraft>(line, true)) {
    if (!isPressedAll(held) || endedAlls.has(held) || n <= (allsLanded.get(line) ?? -1) || (answered?.line === line && answered.n === n)) continue;
    endedAlls.add(held);
    if (isOut(n)) endedOut.add(held);
  }
  for (const one of [...lostLists.values()].flat()) if (one.line === line && isWholeEveryone(one.list) && lostSeers.get(line) === one.n) lostSeers.delete(line);
  for (const hears of theirsHears) hears(line);
}

function notesAnswer(line: string, list: SentList, hidden: boolean) {
  const now = { line, list, hidden };
  answerNow = now;
  queueMicrotask(() => {
    if (answerNow === now) answerNow = undefined;
  });
}

function notesTheirSeers(room: GroupRoom) {
  for (const item of room.perms.channels ? (room.channels ?? []) : []) {
    const line = channelLine(room.name, { uid: item.uid, from: item.name });
    const was = seenSeers.get(line);
    if (was) notesTheirTurn(line, room, was, { kept: keptIds(room, item), hidden: item.hidden === true });
  }
}

function notesTheirTurn(line: string, room: GroupRoom, was: SeenSeers, now: SeenSeers) {
  const isHere = (id: string) => room.roles.some((role) => role.id === id);
  const kept = was.kept.filter(isHere);
  const word = seersWord(now.kept, now.hidden);
  if (seersWord(kept, was.hidden) === word) return;
  if (answerNow?.line === line && seersWord(withPart(kept, answerNow.list).filter(isHere), answerNow.hidden) === word) return;
  const before = theirSeers.get(line);
  const turned = [...kept, ...now.kept].filter((id) => kept.includes(id) !== now.kept.includes(id));
  theirSeers.set(line, {
    heardAt: lastSavedAt,
    hidAt: now.hidden && now.kept.length === 0 ? lastSavedAt : (before?.hidAt ?? -1),
    turned: new Map([...(before?.turned ?? []), ...turned.map((id): [string, number] => [id, lastSavedAt])])
  });
}

function answers(line: string, n: number) {
  const now = { line, n };
  answered = now;
  queueMicrotask(() => {
    if (answered === now) answered = undefined;
  });
}

function hearsSeers(room: GroupRoom) {
  for (const item of room.channels ?? []) {
    const line = channelLine(room.name, { uid: item.uid, from: item.name });
    const was = seenSeers.get(line);
    const now = { kept: keptIds(room, item), hidden: item.hidden === true };
    seenSeers.set(line, now);
    if (was && room.perms.channels && !isOwnChange(line, was, now)) endsAlls(line);
  }
}

const wouldChange = ({ field, cooldown, seers }: SaveOut, room: GroupRoom, item: Channel): boolean =>
  field === 'cooldown' ? cooldown !== (item.cooldown ?? 0) : seers !== undefined && landingChanges(seers, room, item);

const channelLine = (server: string, { uid, from }: Pick<ChannelDraft, 'uid' | 'from'>): string => turnKey(server, `channel ${uid ?? from}`);

store.sub(roomAtom, () => {
  const room = store.get(roomAtom);
  if (!room) return;
  notesTheirSeers(room);
  hearsSeers(room);
  for (const [key, all] of savesOn)
    for (const one of all) {
      if (channelLine(room.name, one.press) !== key) continue;
      const item = channelOf(room.channels ?? [], one.press);
      if (item && wouldChange(one, room, item)) one.mayLand = true;
      else if (one.mayLand) {
        all.delete(one);
        if (one.seers && isWholeEveryone(one.seers)) allsLanded.set(key, Math.max(one.n, allsLanded.get(key) ?? -1));
        if (item && one.seers && (one.seers.change?.add ?? one.seers.roles).length > 0) listsLanded.set(key, (listsLanded.get(key) ?? new Map<number, SentList>()).set(one.n, one.seers));
      }
    }
});
const roomAtLoad = store.get(roomAtom);
if (roomAtLoad) hearsSeers(roomAtLoad);

function isTakenBack(key: string, n: number, room: GroupRoom, item: Channel): boolean {
  const list = listsLanded.get(key)?.get(n);
  return list !== undefined && landingChanges(list, room, item);
}

interface ChannelOwed {
  name?: string;
  cooldown?: number;
  seers?: SentList;
}

function bothSeers(before: ChannelOwed['seers'], { roles, change }: NonNullable<ChannelOwed['seers']>): ChannelOwed['seers'] {
  if (!before || !change) return { roles, change };
  if (!before.change) return { roles: change.add.length > 0 ? change.add : roles };
  const { add, remove } = before.change;
  return {
    roles,
    change: {
      add: [...new Set([...add.filter((id) => !change.remove.includes(id)), ...change.add])],
      remove: [...new Set([...remove.filter((id) => !change.add.includes(id)), ...change.remove])]
    }
  };
}

interface StoredPart {
  n: number;
  last: number;
  press: ChannelDraft;
}

type StoredParts = Partial<Record<'seers' | 'cooldown', StoredPart>>;

function afterStored(draft: ChannelDraft, n: number, stored: StoredPart | undefined): ChannelDraft {
  return !stored || n <= stored.n || n > stored.last || !sameOpening(stored.press, draft) ? draft : withStart(draft, stored.press);
}

function withStart(draft: ChannelDraft, { roles, was }: ChannelDraft): ChannelDraft {
  const left = draft.was.roles.filter((id) => roles.includes(id) || !was.roles.includes(id));
  return { ...draft, was: { ...draft.was, roles: [...new Set([...left, ...roles])], hidden: false, theirs: false }, tried: { ...draft.tried, seers: [] }, lent: undefined, given: undefined, touched: undefined };
}

function olderSeers(older: ChannelOwed['seers'], own: SeersChange, press: ChannelDraft, kept: string[]): ChannelOwed['seers'] {
  const { roles = kept, change } = older ?? {};
  const isForAll = older !== undefined && !change && roles.length === 0;
  const off = own.remove.filter((id) => !press.roles.includes(id) && (!isForAll || own.add.includes(id)));
  const add = (older ? (change?.add ?? roles) : []).filter((id) => !off.includes(id));
  const remove = [...new Set([...(change?.remove ?? []).filter((id) => !press.roles.includes(id)), ...off])];
  if (add.length + remove.length === 0) return undefined;
  const list = [...new Set([...(isForAll ? kept : roles).filter((id) => !remove.includes(id)), ...add])];
  return older && !change && !isForAll ? { roles: list } : { roles: list, change: { add, remove } };
}

const isSeersPick = (press: ChannelDraft): boolean => press.picked?.seers === true && seersPicked(press) !== 'hidden';

const timesPressed = ({ pressedRoles = [] }: ChannelDraft, id: string): number => pressedRoles.filter((one) => one === id).length;

const pressesOf = ({ pressedRoles = [], timesAll = 0 }: ChannelDraft): number => pressedRoles.length + timesAll;

const isEveryonePick = (press: ChannelDraft): boolean => isSeersPick(press) && press.opened === true && seersPicked(press) === 'everyone';

function isSameSeersPick(one: ChannelDraft, by: ChannelDraft): boolean {
  const ids = new Set([...(one.pressedRoles ?? []), ...(by.pressedRoles ?? [])]);
  const isSameAll = one.timesAll === by.timesAll && (one.pressedAll === true || !by.pressedAll);
  const isPressedDark = one.pressedRoles?.length !== by.pressedRoles?.length && seersPicked(one) !== 'hidden' && seersPicked(by) === 'hidden';
  return one.picked?.seers === true && by.picked?.seers === true && isSameAll && !isPressedDark && [...ids].every((id) => timesPressed(one, id) % 2 === timesPressed(by, id) % 2);
}

const isLitSince = (press: ChannelDraft, id: string, ended: ChannelDraft[]): boolean => press.roles.includes(id) && ended.length > 0 && ended.every((one) => timesPressed(press, id) > timesPressed(one, id));

const isTicked = (press: ChannelDraft, id: string): boolean => timesPressed(press, id) % 2 === 1;

const isTickedAnew = (line: string, before: ChannelDraft, now: ChannelDraft): boolean =>
  (before.lastPick?.n ?? Infinity) <= (theirSeers.get(line)?.heardAt ?? -1) && now.roles.some((id) => timesPressed(now, id) > timesPressed(before, id));

const isRealPick = ({ press, isOverSaved }: SeersPick): boolean => press.picked?.seers === true && (isOverSaved === true || seersChanged(press) || press.opened === true || (press.pressedRoles ?? []).some((id) => isTicked(press, id)));

function lastSeersPick(presses: ChannelDraft[], numbers: number[]): SeersPick & { at: number } {
  const picks = presses.map((press, i) => press.lastPick ?? { n: numbers[i]!, press });
  const last = Math.max(presses.findLastIndex((press, i) => press.picked?.seers === true && isRealPick(picks[i]!)), 0);
  const pick = picks[last]!;
  const at = numbers.indexOf(pick.n);
  return { ...pick, at: at < 0 ? last : at };
}

function staleSince(presses: ChannelDraft[], numbers: number[], i: number, hidAt: number, kept: string[]): string[] {
  const press = presses[i]!;
  if (hidAt < 0) return [];
  const older = [...(press.lastPick && press.lastPick.n <= hidAt ? [press.lastPick.press] : []), ...presses.slice(0, i).filter((one, j) => sameOpening(one, press) && numbers[j]! <= hidAt)];
  return press.roles.filter((id) => !kept.includes(id) && timesPressed(press, id) <= Math.max(0, ...older.map((one) => timesPressed(one, id))));
}

function endedAtClose(line: string, presses: ChannelDraft[], numbers: number[], kept: string[]): { isEnded: boolean[]; stale: string[][] } {
  const { heardAt, hidAt } = theirSeers.get(line) ?? { heardAt: -1, hidAt: -1 };
  const picks = presses.map((press, i) => press.lastPick ?? { n: numbers[i]!, press });
  const isOver = (i: number): boolean => isEveryonePick(picks[i]!.press) && picks[i]!.n <= heardAt;
  const isPickedOver = (i: number): boolean => presses.some((press, j) => j > i && numbers[j]! <= heardAt && sameOpening(press, presses[i]!) && isRealPick(picks[j]!) && !isEveryonePick(picks[j]!.press));
  const last = presses.findLastIndex((_, i) => numbers[i]! <= hidAt || (isOver(i) && !isPickedOver(i)));
  const stale = presses.map((_, i) => (numbers[i]! <= hidAt ? [] : staleSince(presses, numbers, i, hidAt, kept)));
  return { isEnded: presses.map((press, i) => i <= last || (stale[i]!.length > 0 && stale[i]!.length === press.roles.length)), stale };
}

function withoutTurned(line: string, list: SentList, presses: ChannelDraft[], numbers: number[]): SentList | undefined {
  const turned = theirSeers.get(line)?.turned;
  if (!list.change || !turned) return list;
  const pressedAt = (id: string): number => {
    const last = presses.findLastIndex((press, i) => timesPressed(press, id) > timesPressed(presses.slice(0, i).findLast((one) => sameOpening(one, press)) ?? { ...press, pressedRoles: [] }, id));
    return presses[last]?.lastPick?.n ?? numbers[last] ?? Infinity;
  };
  const stays = (id: string) => (turned.get(id) ?? -1) < pressedAt(id);
  const change = { add: list.change.add.filter(stays), remove: list.change.remove.filter(stays) };
  if (change.add.length === list.change.add.length && change.remove.length === list.change.remove.length) return list;
  const over = [...list.change.remove, ...list.change.add].filter((id) => !stays(id));
  return change.add.length + change.remove.length > 0 ? { roles: list.roles.filter((id) => !over.includes(id)), change } : undefined;
}

function endedBeforeLater(line: string, presses: ChannelDraft[], numbers: number[]): boolean[] {
  const heardAt = theirSeers.get(line)?.heardAt ?? -1;
  return presses.map((press, i) => endedOut.has(press) && presses.some((one, j) => j > i && numbers[j]! > heardAt && one.lastPick?.n === numbers[j] && one.roles.some((id) => isTicked(one, id))));
}

function withoutStale(press: ChannelDraft, stale: string[]): ChannelDraft {
  if (stale.length === 0) return press;
  const left = (ids: string[]) => ids.filter((id) => !stale.includes(id));
  const words = press.tried.seers.filter((word) => !idsIn(word).some((id) => stale.includes(id)));
  return { ...press, roles: left(press.roles), touched: press.touched && left(press.touched), stillAdds: press.stillAdds && left(press.stillAdds), was: { ...press.was, roles: left(press.was.roles) }, tried: { ...press.tried, seers: words } };
}

function withPickAgain(press: ChannelDraft, { roles, opened, closed, unhides, forAll, pressedAll, cleared, was, tried }: ChannelDraft): ChannelDraft {
  return { ...press, roles, opened, closed, unhides, forAll, pressedAll, cleared, asksWho: undefined, was: { ...was, cooldown: press.was.cooldown }, tried: { ...press.tried, seers: tried.seers }, picked: { ...press.picked, seers: true } };
}

const isTakenOff = (press: ChannelDraft): boolean => press.picked?.seers === true && seersPicked(press) === 'hidden';

const isOpenedSince = (press: ChannelDraft, room: GroupRoom, item: Channel): boolean => isTakenOff(press) && (press.offFrom ?? press.against?.seers) === 'hidden' && isOpenToAll(room, item);

const withTakeOffEnded = (draft: ChannelDraft, press: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft =>
  isOpenedSince(press, room, item) && isTakenOff(draft) && draft.roles === press.roles ? asOpened(draft, item) : draft;

const givenAfter = ({ roles, was, pressedOff = [] }: ChannelDraft, sight: SeersSight, kept: string[]): string[] =>
  kept.filter((id) => ![...sight.kept, ...roles, ...was.roles, ...pressedOff].includes(id));

function channelOwed(presses: ChannelDraft[], numbers: number[], room: GroupRoom, item: Channel, stored: StoredParts = {}): { owed: ChannelOwed; at: Partial<Record<ChannelField, number>>; owing: Record<keyof ChannelOwed, number[]>; askedBy: number | null; doubts: string[]; doubtsWas: string[] } {
  const owed: ChannelOwed = {};
  const owing: Record<keyof ChannelOwed, number[]> = { seers: [], cooldown: [], name: [] };
  const mayLand = (one: ChannelDraft, field: ChannelField) => !one.refused?.includes(field);
  const older = new Map<number, Pick<ChannelOwed, 'seers'> & { at?: number }>();
  const sentBy = new Map<number, SeersChange & { at: number }>();
  const isSamePick = {
    seers: (press: ChannelDraft, one: ChannelDraft) => press.roles.length > 0 && one.roles === press.roles,
    cooldown: (press: ChannelDraft, one: ChannelDraft) => press.cooldownPick !== undefined && one.cooldownPick === press.cooldownPick && one.cooldown === press.cooldown
  };
  const isStored = (field: 'seers' | 'cooldown', press: ChannelDraft, n: number): boolean => {
    const one = stored[field];
    return one !== undefined && (n <= one.n || (owed[field] === undefined && isSamePick[field](press, one.press)));
  };
  const isPickedAnew = ({ picked, cooldownPick, cooldown }: ChannelDraft): boolean =>
    picked?.cooldown === true && cooldownPick !== undefined && stored.cooldown !== undefined && cooldownPick > (stored.cooldown.press.cooldownPick ?? cooldownPick) && cooldown !== (item.cooldown ?? 0);
  const carriedOver = new Map<number, { owed: ChannelOwed; at: Partial<Record<ChannelField, number>> }>();
  let askedBy: number | null = null;
  let doubts: string[] = [];
  let doubtsWas: string[] = [];
  const at: Partial<Record<ChannelField, number>> = {};
  presses.forEach((press, i) => {
    const before = presses.slice(0, i).filter((one) => sameOpening(one, press));
    const tried = {
      seers: [...press.tried.seers, ...before.filter((one) => mayLand(one, 'seers') && (numbers[presses.indexOf(one)] ?? 0) > (stored.seers?.n ?? -1) && (one.stood ? seersPicked(press) !== 'everyone' : seersPicked(one) !== 'hidden' && seersOwed(one, room, item, numbers[presses.indexOf(one)]) === 'send')).map((one) => seersWord(one.roles))],
      cooldown: [...press.tried.cooldown, ...before.filter((one) => mayLand(one, 'cooldown') && cooldownOwed(one, item)).map((one) => one.cooldown)]
    };
    const open = { ...press, tried };
    const name = cleanName(press.name);
    const first = carriedOver.get(press.opening) ?? { owed: { ...owed }, at: { ...at } };
    carriedOver.set(press.opening, first);
    if (!mayLand(press, 'seers')) {
      const own = sentBy.get(press.opening);
      owed.seers = olderSeers(first.owed.seers, own ?? { add: [], remove: [] }, press, keptIds(room, item));
      at.seers = own?.remove.some((id) => owed.seers?.change?.remove.includes(id)) ? own.at : first.at.seers;
    }
    const keepsOwn = first.owed.cooldown !== undefined && at.cooldown !== undefined && sameOpening(presses[at.cooldown] ?? null, press) && owed.cooldown !== press.cooldown;
    if (!mayLand(press, 'cooldown') && !keepsOwn) {
      owed.cooldown = first.owed.cooldown;
      at.cooldown = first.at.cooldown;
    }
    const renames = [...before, press].some((one) => mayLand(one, 'name') && one.typed && cleanName(one.name) !== item.name) || (press.typed && owed.name !== undefined) || (mayLand(press, 'name') && nameOwed(press, room, item, numbers[i]));
    if (isValidName(name) && renames) {
      owed.name = name;
      at.name = i;
      owing.name.push(i);
    }
    if (mayLand(press, 'cooldown') && !isStored('cooldown', press, numbers[i] ?? 0) && (cooldownOwed(open, item) || isPickedAnew(press) || (press.picked?.cooldown && owed.cooldown !== undefined))) {
      owed.cooldown = press.cooldown;
      at.cooldown = i;
      owing.cooldown.push(i);
    }
    const isOlder = at.seers !== undefined && !sameOpening(presses[at.seers] ?? null, press);
    const isShown = press.onItsWay !== undefined && !press.onItsWay.seers && !(press.onItsWay.isPast && press.tried.seers.length > 0) && !seersChanged(press) && isAnswered(press, room, item);
    const replaces = press.picked?.seers && owed.seers !== undefined && isOlder && seersPicked(open) !== 'hidden';
    const isEnded = isOpenedSince(press, room, item);
    const isOver = !mayLand(press, 'seers') || isShown || isEnded || isStored('seers', press, numbers[i] ?? 0);
    const asks = isOver ? (isTakenOff(press) && item.hidden ? 'pick' : null) : replaces ? 'send' : seersOwed(open, room, item, numbers[i]);
    const litAgain = asks === null && !isOver && press.picked?.seers && before.some((one) => one.picked?.seers && seersPicked(one) === 'everyone') ? (sentBy.get(press.opening)?.remove ?? []).filter((id) => press.roles.includes(id) && room.roles.some((role) => role.id === id)) : [];
    const seers = litAgain.length > 0 ? 'send' : asks;
    if (!older.has(press.opening)) older.set(press.opening, { seers: owed.seers, at: at.seers });
    if (seersPicked(open) === 'hidden') {
      owed.seers = older.get(press.opening)?.seers;
      at.seers = older.get(press.opening)?.at;
    }
    if (seers === 'send') {
      const sent = litAgain.length > 0 ? { roles: press.roles, change: { add: litAgain, remove: [] } } : seersAsked(open, room, item);
      const { add = [], remove = [] } = sentBy.get(press.opening) ?? {};
      sentBy.set(press.opening, { add: [...add, ...(sent.change?.add ?? sent.roles)], remove: [...remove.filter((id) => !press.roles.includes(id)), ...(sent.change?.remove ?? [])], at: i });
      owed.seers = bothSeers(owed.seers, sent);
      at.seers = i;
      owing.seers.push(i);
      older.set(press.opening, {});
    }
    if (seers === 'pick') {
      askedBy = press.opening;
      const off = ownUntick(open, room, item);
      if (off.length > 0) {
        owed.seers = { roles: keptIds(room, item), change: { add: [], remove: [...new Set([...(owed.seers?.change?.remove ?? []), ...off])] } };
        at.seers = i;
      }
      doubts = tried.seers;
      doubtsWas = overOf(press);
    } else if (seers === 'send' || (press.picked?.seers === true && seersPicked(open) !== 'hidden') || askedBy === press.opening) askedBy = null;
  });
  const whole = at.seers !== undefined ? presses[at.seers] : undefined;
  if (owed.seers && !owed.seers.change && owed.seers.roles.length > 0 && whole?.sight) owed.seers = { roles: withIds(owed.seers.roles, givenAfter(whole, whole.sight, keptIds(room, item))) };
  return { owed, at, owing, askedBy, doubts, doubtsWas };
}

function withCarried(now: ChannelDraft, { name, cooldown, seers }: ChannelOwed, carried: (field: ChannelField) => boolean, everyone = false): ChannelDraft {
  return {
    ...now,
    ...(name !== undefined && carried('name') && !now.typed && { name }),
    ...(cooldown !== undefined && carried('cooldown') && !now.picked?.cooldown && { cooldown }),
    ...(seers && carried('seers') && !now.picked?.seers && { roles: seers.roles, opened: now.closed && everyone, unhides: false })
  };
}

class PickEnded extends Error {}

const isLitFromBefore = ({ onItsWay, picked, roles, pressedRoles = [] }: ChannelDraft): boolean => onItsWay?.seers !== undefined && !picked?.seers && (roles.length > 0 || pressedRoles.length === 0);

const isEndedByOthers = (press: ChannelDraft, item: Channel | undefined): boolean => press.sight?.isPast === true && (item?.hidden === true || seersPicked(press) === 'everyone');

const addsNew = ({ roles, was }: ChannelDraft): boolean => roles.length === 0 || roles.some((id) => !was.roles.includes(id));

const takesAlong = (held: ChannelDraft, { roles, change }: SentList): boolean => isLitFromBefore(held) || (held.picked?.seers === true && (seersPicked(held) === 'everyone' || (held.roles.length > 0 && (change?.add ?? roles).every((id) => held.roles.includes(id)))));

function withStoredNow(open: ChannelDraft, room: GroupRoom, item: Channel, isLost: boolean, older?: number): ChannelDraft {
  const { onItsWay, picked } = open;
  if (older !== undefined) return withStoredNow({ ...open, cooldown: older, picked: { ...picked, cooldown: true } }, room, item, isLost);
  if (isLost && isLitFromBefore(open)) return withStoredNow({ ...open, picked: { ...picked, seers: true } }, room, item, false);
  const roles = keptIds(room, item);
  return {
    ...open,
    ...(onItsWay?.seers && !picked?.seers && { roles, opened: opensTo(open, item, roles) }),
    ...(onItsWay?.cooldown && !picked?.cooldown && { cooldown: item.cooldown ?? 0 })
  };
}

function asShown(now: ChannelDraft): ChannelDraft {
  const shown = now.onItsWay?.seers;
  return shown && seersPicked({ ...now, ...shown }) === seersPicked(now) ? { ...now, ...shown, picked: { ...now.picked, seers: undefined } } : now;
}

function withEnds(now: ChannelDraft, endOf: (field: ChannelField) => SavesEnd, room: GroupRoom): ChannelDraft {
  const { onItsWay, ...rest } = now;
  const isLost = (['seers', 'cooldown'] as const).some((field) => onItsWay?.[field] && endOf(field) === 'not stored');
  const so = isLost ? { ...rest, closesAfter: undefined } : rest;
  const next = so.behindOwn && (!so.picked?.seers || so.roles.length > 0) ? { ...so, behindOwn: false, closed: false } : so;
  const item = channelOf(room.channels, now);
  if (!onItsWay || !item) return next;
  const keeps = (field: 'seers' | 'cooldown') => onItsWay[field] && !now.picked?.[field] && endOf(field) === 'not stored';
  const seers = keeps('seers');
  const cooldown = keeps('cooldown');
  const named = onItsWay.name && !now.typed && cleanName(now.name) !== item.name;
  const ended = {
    ...next,
    ...(named && (endOf('name') === 'not stored' ? { typed: true, nameShown: undefined } : { name: item.name })),
    ...((seers || cooldown) && { picked: { ...now.picked, ...(seers && { seers: true as const }), ...(cooldown && { cooldown: true as const }) } })
  };
  if (!onItsWay.seers || endOf('seers') !== 'not stored') return ended;
  const left = withoutGone(ended, room);
  const isUnpressed = left !== ended && seers && left.roles.length > 0 && !left.was.hidden && [...left.tried.seers, seersWord(left.was.roles)].every((word) => word === seersWord(left.roles));
  return isUnpressed ? { ...left, picked: { ...left.picked, seers: undefined }, tried: { ...left.tried, seers: [] } } : left;
}

function withinKind(channels: Channel[], voice: boolean, kindOrder: string[]): string[] {
  let i = 0;
  return channels.map((item) => (isVoice(item) === voice ? (kindOrder[i++] ?? item.name) : item.name));
}

function ChannelWord({ item, name }: { item: Channel; name: string }) {
  return isVoice(item) ? (
    <span className="flex min-w-0 items-center gap-1">
      <RiVolumeUpLine aria-label="voice" size={14} className="shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  ) : (
    <span className="truncate">#{name}</span>
  );
}

function SeersMark({ roles, hidden }: { roles: GroupRole[]; hidden?: boolean }) {
  if (roles.length === 0) {
    const Mark = hidden ? RiLockLine : RiGlobalLine;
    return (
      <span className="flex shrink-0 items-center gap-1 text-xs text-textTertiary">
        <Mark aria-hidden size={14} />
        {hidden ? 'hidden' : 'everyone'}
      </span>
    );
  }
  const words = `only ${roles.map((role) => role.name).join(', ')}`;
  return (
    <Tooltip content={words}>
      <span aria-label={words} className="flex shrink-0 items-center gap-1 text-xs text-textTertiary">
        <RiLockLine aria-hidden size={14} />
        {roles.map((role) => (
          <span key={role.id} aria-hidden className="h-2 w-2 shrink-0" style={{ backgroundColor: role.color }} />
        ))}
        <span aria-hidden>{roles.length === 1 ? '1 role' : `${roles.length} roles`}</span>
      </span>
    </Tooltip>
  );
}

const WHY = 'pointer-events-none absolute inset-y-0 hidden items-center slim:flex [@media(hover:none)_and_(pointer:coarse)]:flex';
const WHY_ROOM = 'slim:pr-[7.25rem] [@media(hover:none)_and_(pointer:coarse)]:pr-[7.25rem]';
const WHY_LONG_ROOM = 'slim:pr-[8.375rem] [@media(hover:none)_and_(pointer:coarse)]:pr-[8.375rem]';
const LONG_WORDS = 10;

function NameWhy({ words, className }: { words: string; className: string }) {
  return (
    <span aria-hidden className={cn(WHY, className)}>
      <span id="channel-name-why" className={cn(TIP_CARD, 'min-w-0 truncate py-0 leading-[0.875rem]')}>
        {words}
      </span>
    </span>
  );
}

type ChannelReorder = ReturnType<typeof useReorder<string>>;

function longestLine(isSeen: boolean, isPaced: boolean): string {
  const whats = [...(isSeen ? [SEERS_PART] : []), ...(isPaced ? ['channel cooldown'] : []), 'channel name'];
  if (whats.length === 1) return `channel name not saved: ${UNREACHED}`;
  const { what, text } = partsText(whats, [UNREACHED, ...(isSeen ? [PICK_WHO] : []), LEFT_WORDS].slice(0, whats.length));
  return `${what} ${text}`;
}

function ChannelsSection({ server, channel, room, run, tell, keepForm, lineIn }: ManageProps & FieldProps & FormLineProps & { channel: string }) {
  const navigate = useNavigate();
  const channels = room.channels ?? [];
  const textNames = channels.filter((item) => !isVoice(item)).map((item) => item.name);
  const voiceNames = channels.filter(isVoice).map((item) => item.name);
  const byName = new Map(channels.map((item) => [item.name, item]));
  const orders = room.perms.channels;
  const home = homeChannel(channels);
  const [draft, openNow, setDraft] = useBox<ChannelDraft | null>(null);
  const inName = useRef<number | null>(null);
  const savedByKeys = useRef(new Set<number>());
  const inFields = useRef<number | null>(null);
  const [heldBox, setHeldBox] = useState<{ opening: number; name: string } | null>(null);
  const shownName = heldBox && heldBox.opening === draft?.opening ? heldBox.name : undefined;
  const fieldsOf = (open: ChannelDraft) => ({
    onFocus: () => {
      inFields.current = open.opening;
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (document.activeElement !== e.target) inFields.current = null;
    }
  });
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState<{ stay: boolean; draft: ChannelDraft } | null>(null);
  const [lastPress, pressing] = useLastPress<ChannelDraft>();
  const last = useRef<{ draft: ChannelDraft; saved: boolean; beside?: boolean } | null>(null);
  const wantedOf = useRef(new Map<number, ChannelDraft>());
  const renamedIn = useRef(new Set<number>());
  const [stoodForAll] = useState(() => new WeakSet<string[]>());
  const unanswered = useRef(new Map<string, unknown>());
  const whyLost = (line: string): unknown => unanswered.current.get(line) ?? [...lostLists.values()].flat().findLast((one) => one.line === line)?.why;
  const pressedIn = useRef(new Set<ChannelDraft>());
  const doubtedRefusals = useRef(new Map<string, DoubtedRefusal>());
  const asked = useRef<{ shown: ChannelDraft; isOther?: boolean } | null>(null);
  const clickedAt = useRef(0);
  const isShown = useRef(false);
  useLayoutEffect(() => {
    const formNow = () => openNow.current;
    isShown.current = true;
    formsUp.add(formNow);
    return () => {
      isShown.current = false;
      formsUp.delete(formNow);
      const asks = lineAsks.current;
      if (asks) queueMicrotask(() => leavesQuestion(asks));
    };
  }, []);
  useEffect(() => {
    const followsAll = () => {
      const live = roomFollowed(server);
      if (!live?.channels) return;
      for (const { sight, ...press } of pressedIn.current) {
        const now = channelOf(live.channels, press);
        if (sight && now) follows(sight, live, now);
      }
      const lost = [...lostLists.values()].flat();
      for (const item of live.channels) {
        const key = channelLine(server, { uid: item.uid, from: item.name });
        for (const { line, sight } of lost) if (sight && line === key) follows(sight, live, item);
        notesTheirs(key, keptIds(live, item), item.hidden === true);
        notesCooldown(key, item.cooldown ?? 0);
      }
    };
    followsAll();
    return store.sub(roomAtom, followsAll);
  }, [server]);
  const here = useWindowUp();
  useLayoutEffect(() => {
    toldBy.clear();
    leftDoubts.clear();
  }, []);
  const lineAsks = useRef<{ opening: number; of: Titles; key: string; word?: string } | null>(null);
  const leftAsks = useRef(new Map<string, { form: ChannelDraft; word: string; of: Titles }>());
  const comesOver = useRef(new Map<string, ChannelDraft>());
  const [heldOpen] = useState(() => new Set<number>());
  const roomSeen = useRef(room);
  const lostWords = useRef(new Map<string, Set<string>>());
  const lostParts = useRef(new Map<string, { press: ChannelDraft; what: string; why: string; of: Titles }>());
  const [read] = useState(() => new Set<number>());
  const [closed] = useState(() => new Set<number>());
  const listsOut = useRef(new Map<number, number>());
  const cooldownsOut = useRef(new Map<number, number>());
  const tellsAfter = useRef(new Map<number, () => void>());
  const [lastSeen] = useState(() => new Map<number, { item: Channel; word: string }>());
  const newsOver = useRef(new Set<number>());
  const shutOver = useRef(new Map<number, { presses: number; isNews: boolean }>());
  const [toldGone] = useState(() => new Set<number>());
  const [sure, setSure] = useState<Channel | null>(null);
  const selected = useRef<HTMLInputElement | null>(null);
  const refocus = useRef<Caret | null>(null);
  const typedAt = useRef<Caret | null>(null);
  const textFull = textNames.length >= CHANNEL_CAP;
  const voiceFull = voiceNames.length >= VOICE_CHANNEL_CAP;
  const noText = textFull ? TEXT_FULL : null;
  const noVoice = voiceFull ? VOICE_FULL : null;
  const voiceCount = voiceNames.length;
  const draftItem = draft === null ? undefined : channelOf(channels, draft);
  const settledOf = (one: ChannelDraft): ChannelDraft => (one.picked?.seers && stoodForAll.has(one.roles) ? withEveryone(one) : one);
  const lineOf = (one: ChannelDraft) => channelLine(server, one);
  const withPickOverAll = (now: ChannelDraft, here: GroupRoom): ChannelDraft => {
    const item = channelOf(here.channels, now);
    return item ? withAbove(withRoleAfterAll(now, here, item), here, item) : now;
  };
  const hasItsRole = (now: ChannelDraft, here: GroupRoom): boolean => {
    const item = channelOf(here.channels, now);
    return !item || withRoleAfterAll(now, here, item) === now;
  };
  const withStood = (one: ChannelDraft): ChannelDraft => ({ ...settledOf(one), stood: stoodForAll.has(one.roles) });
  const titled = (held: ChannelDraft, item: Channel, title: string) => ({ [held.uid ?? channelTitle(item.name, item)]: title });
  const isBarred = (held: ChannelDraft): boolean => {
    const now = roomFollowed(server);
    return now !== null && !now.perms.channels && (!channelOf(now.channels ?? [], held) || !(now.channels ?? []).some((item) => item.can_delete));
  };
  function tellLost(now: ChannelDraft | null) {
    const seen = now && lastSeen.get(now.opening);
    if (!now || !seen || toldGone.has(now.opening) || (listsOut.current.get(now.opening) ?? 0) > 0) return;
    const live = roomNow(room);
    const item = channelOf(live.channels, now);
    const isAsked = lineAsks.current?.opening === now.opening || (read.has(now.opening) && (stillAsks(now) || seersPicked(now) === 'hidden'));
    const word = item ? pageOf(live, item).seers : seen.word;
    const asks = now.picked?.seers === 'shown' || (now.picked?.seers === true && isAsked && (seersPicked(now) === 'hidden' || seersPicked(now) !== word));
    const waits = isResting(now) && !(item && isAllHeld(now, live, item));
    const inDoubt = now.picked?.seers === true && now.tried.seers.length > 0 && seersPicked(now) !== word;
    if (!asks && !waits && !inDoubt) return;
    if ((cooldownsOut.current.get(now.opening) ?? 0) > 0) tellsAfter.current.set(now.opening, () => !toldGone.has(now.opening) && tellBarred(now, seen.item));
    else tellBarred(now, seen.item);
  }
  function tellBarred(now: ChannelDraft, item: Channel) {
    toldGone.add(now.opening);
    tell({ ...QUESTION, whys: [NO_POWER], of: titled(now, item, channelTitle(item.name, item)), page: true });
  }
  function endsGone(press: Press, held: ChannelDraft, asks = false) {
    press.gone();
    tellIfBarred(held, asks);
  }
  function tellIfBarred(held: ChannelDraft, asks: boolean) {
    const seen = lastSeen.get(held.opening);
    if (seen && (asks || (held.picked?.seers === true && seersPicked(held) !== seen.word)) && !toldGone.has(held.opening) && isBarred(held)) tellBarred(held, seen.item);
  }
  async function whileOut<T>(draft: ChannelDraft, sent: Promise<T>): Promise<T> {
    const out = (more: number) => listsOut.current.set(draft.opening, (listsOut.current.get(draft.opening) ?? 0) + more);
    out(1);
    try {
      return await untilHeard(draft, sent);
    } finally {
      out(-1);
    }
  }
  function whileCooldownOut({ opening }: ChannelDraft, sent: Promise<void>): Promise<void> {
    const same = sameAccount();
    const out = (more: number) => cooldownsOut.current.set(opening, (cooldownsOut.current.get(opening) ?? 0) + more);
    const ended = () => {
      out(-1);
      const tells = tellsAfter.current.get(opening);
      if (!tells || cooldownsOut.current.get(opening) !== 0) return;
      tellsAfter.current.delete(opening);
      if (same()) tells();
    };
    out(1);
    void sent.then(ended, ended);
    return sent;
  }
  async function untilHeard<T>(draft: ChannelDraft, sent: Promise<T>): Promise<T> {
    if (seersPicked(draft) !== 'everyone') return sent;
    const stands = () => {
      const here = roomFollowed(server);
      const item = here && channelOf(here.channels, draft);
      return item ? isOpenToAll(here, item) : null;
    };
    const isOnly = () => [...draft.tried.seers, ...(wantedOf.current.get(draft.opening)?.tried.seers ?? [])].every((word) => word === 'everyone');
    const isOther = (open: ChannelDraft) => open.roles !== draft.roles && seersPicked(open) === 'everyone';
    let isHeard = false;
    let isNews = stands() === false;
    const off = store.sub(roomAtom, () => {
      const now = stands();
      const ends = now === false && isHeard;
      if (now === false) isNews = true;
      isHeard = now === true && isNews;
      if (!ends && !isHeard) return;
      const only = isOnly();
      if (isHeard && only) stoodForAll.add(draft.roles);
      inOpening(draft)((open) => {
        if (isOther(open)) return only ? withEveryone(open) : open;
        return ends || open.roles === draft.roles ? open : { ...open, heardAll: true, tried: withoutEveryone(open.tried), was: { ...open.was, roles: [], hidden: false, theirs: false } };
      });
    });
    try {
      return await sent;
    } finally {
      off();
    }
  }
  if (draft && draftItem && draftItem.name !== draft.from) {
    const isOut = saving?.draft.opening === draft.opening;
    const keepsName = draft.typed && (!draft.nameTouched || (draft.nameTouched === 'over a save' && isOwnWord(nameAt(room, draft), 'name', draftItem.name)));
    const isOver = !isOut && isUntickOver(draft, keptIds(room, draftItem));
    const held = isOver ? { ...settledOn(draft, draftItem), tried: { ...draft.tried, seers: [] } } : draft;
    const isStored = draft.typed && draft.nameTouched && cleanName(draft.name) === draftItem.name;
    const name = isStored || keepsName || draft.onItsWay?.name ? draft.name : draftItem.name;
    if (name !== draft.name && inName.current === draft.opening && shownName === undefined) setHeldBox({ opening: draft.opening, name: draft.name });
    const isOwnNews = keepsName && (renamedIn.current.has(draft.opening) || draft.onItsWay?.name === true) && isOwnShown(nameAt(room, draft), 'name', draftItem.name);
    const nameShown = isStored || isOwnNews || (name === draftItem.name && inName.current !== draft.opening) ? undefined : (draft.nameShown ?? (keepsName ? draft.from : draft.name));
    const staysForOwn = savedByKeys.current.has(draft.opening) && (isOwnWord(nameAt(room, draft), 'name', draftItem.name) || ownNames.get(lineOf(draft))?.has(draftItem.name) === true);
    const isLineUp = savedByKeys.current.has(draft.opening) && standingRefusal(lineOf(draft)) !== undefined;
    const isSettled = !staysForOwn && !isLineUp && draft.ownName !== draftItem.name && untouchedChannel(draft) && !draft.staysOn && !draft.isBarred && !draft.isRefused && !isMidQuestion(draft) && !isOut && inFields.current !== draft.opening;
    const isWaiting = draft.onItsWay?.seers !== undefined || draft.onItsWay?.cooldown !== undefined || (draft.onItsWay?.name === true && draft.name !== draftItem.name);
    setDraft(isStored ? { ...held, from: draftItem.name, nameShown } : isSettled && !isWaiting ? null : { ...held, from: draftItem.name, name, typed: keepsName, nameShown, closesAfter: isSettled });
  } else if (draft?.closesAfter && !draft.onItsWay) {
    const closes = !savedByKeys.current.has(draft.opening) && untouchedChannel(draft) && !draft.staysOn && !draft.isBarred && !draft.isRefused && !isMidQuestion(draft) && saving?.draft.opening !== draft.opening && inFields.current !== draft.opening;
    setDraft(closes ? null : { ...draft, closesAfter: undefined });
  } else if (draft?.fresh && !draft.uid && draftItem?.uid) setDraft({ ...draft, uid: draftItem.uid });
  else if (draft && draftItem && draftItem.uid === draft.uid) {
    const isOut = saving?.draft.opening === draft.opening;
    const outNow = allHeld<ChannelDraft>(lineOf(draft)).map(({ held }) => held);
    const isNoneLost = ![...lostLists.values()].flat().some(({ line }) => line === lineOf(draft));
    const seen = withList(settledOf(draft), room, draftItem, outNow, storedParts.get(lineOf(draft))?.seers);
    const stood = outNow.length > 0 && isNoneLost ? withoutPutBack(seen, draftItem, outNow) : seen;
    const isOwnDone = isOut && isDone(draft, 'seers');
    const isListOut = isOut && !isOwnDone && !hasEndedAll(draft) && !(draft.overHide && !draft.picked?.seers) && ((saving.draft.picked?.seers !== undefined && !(isStillHidden(saving.draft) && isNoneLost)) || saving.draft.onItsWay?.seers !== undefined || saving.draft.onItsWay?.isPast === true);
    const isCooldownOut = isOut && saving.draft.picked?.cooldown !== undefined && !isDone(draft, 'cooldown');
    const isHideNews = draftItem.hidden && !draft.closed && !draft.opened && !draft.was.hidden && draft.picked?.seers === true && draft.roles.length > 0;
    const isPickOver = isHideNews && (draft.isRefused === true || (isNoneLost && draft.was.roles.length === 0));
    const next = isPickOver ? { ...withoutSeers(stood, room, draftItem), overHide: true } : isListOut ? hiddenSince(stood, room, draftItem) : isOut ? hiddenSince((stood.picked?.seers && !isOwnDone) || stood.tried.seers.length > 0 || (keptIds(room, draftItem).length === 0 && !isNoneLost) ? besideTheirs(isCooldownOut ? stood : renewed(stood, room, true), room, draftItem) : renewed(stood, room), room, draftItem) : followed(besideTheirs(withPickOverAll(withTakeOffOver(stood, room), room), room, draftItem), room);
    const isSent = next.picked?.seers !== undefined && ((isOut && saving.draft.picked?.seers !== undefined) || next.isSent === true);
    const isOver = next.cleared !== undefined && !next.picked?.seers && keptIds(room, draftItem).length > 0;
    if (next !== draft || isOver || isSent !== (draft.isSent === true)) setDraft({ ...next, isSent, ...(isOver && { cleared: undefined }) });
  }
  const open = draftItem && draftItem.uid === draft?.uid ? draft : null;
  const textReorder = useReorder({
    keys: textNames,
    name: (name) => `#${name}`,
    onMove: (name, to) => void run(() => presses.setChannelOrder(server, withinKind(channels, false, movedTo(textNames, name, to))), 'saved', 'channel order', undefined, { press: 'order text channels', named: 'text channel order not saved', asks: 'save text channel order' }),
    lift: true
  });
  const voiceReorder = useReorder({
    keys: voiceNames,
    name: (name) => `voice channel ${name}`,
    onMove: (name, to) => void run(() => presses.setChannelOrder(server, withinKind(channels, true, movedTo(voiceNames, name, to))), 'saved', 'channel order', undefined, { press: 'order voice channels', named: 'voice channel order not saved', asks: 'save voice channel order' }),
    lift: true
  });

  function carriedFor(key: string, item: Channel, room: GroupRoom, by?: number) {
    const kept = keptIds(room, item);
    const presses = allHeld<ChannelDraft>(key, true).filter(({ held }) => held.opening !== by);
    const stored = storedParts.get(key);
    const over = presses.findLastIndex(({ held: one }) => endedAlls.has(one));
    const held = presses.map(({ held: one, n }, i) => ({ ...withAnswered(withGiven(withStood(afterStored(withoutRefused(one, room), n, stored?.seers)), room, item), n, item), refused: [...(leftParts.get(one) ?? []), ...[...refusedOf(one)].flatMap(([field, err]) => (field === 'cooldown' && isOutOfRange(err) ? [] : field)), ...(isTakenBack(key, n, room, item) || isEndedByOthers(one, item) || i <= over ? ['seers' as const] : []), ...(isCooldownPast(key, n) ? ['cooldown' as const] : [])] }));
    const numbers = presses.map(({ n }) => n);
    const so = held.map((_, i) => channelOwed(held.slice(0, i + 1), numbers, room, item, stored));
    const { owed: shown = {}, at: { seers: from } = {} } = so.at(-1) ?? {};
    const lists = so.flatMap(({ owed: { seers } }) => (seers ? [withPart(kept, seers)] : []));
    const words = so.flatMap(({ owed: { seers } }) => (seers ? [seersWord(withPart(kept, seers), !!seers.change && seers.roles.length > 0)] : []));
    const cooldowns = so.flatMap(({ owed: { cooldown } }) => cooldown ?? []);
    return { shown, lists, opened: from === undefined ? undefined : held[from]?.opened, tried: { seers: words, cooldown: cooldowns } };
  }

  function dropsName(press: ChannelDraft) {
    setDraft((now) => {
      const live = roomNow(room);
      const item = now && channelOf(live.channels, now);
      if (!now?.onItsWay?.name || !item || now.typed || sameOpening(now, press) || lineOf(now) !== lineOf(press)) return now;
      const { name } = carriedFor(lineOf(now), item, live, now.opening).shown;
      return { ...now, name: name ?? item.name, nameShown: undefined, onItsWay: { ...now.onItsWay, name: name === undefined ? undefined : true } };
    });
  }

  function dropsCooldown(press: ChannelDraft) {
    setDraft((now) => {
      const live = roomNow(room);
      const item = now && channelOf(live.channels, now);
      if (!now?.onItsWay?.cooldown || !item || now.picked?.cooldown || sameOpening(now, press) || lineOf(now) !== lineOf(press)) return now;
      const { shown, tried } = carriedFor(lineOf(now), item, live, now.opening);
      const older = shown.cooldown === undefined ? lastSent(now, undefined, press)?.cooldown : undefined;
      const isRefused = now.isRefused || !isReplaced(press, 'cooldown');
      if (older !== undefined) return { ...now, cooldown: older, tried: { ...now.tried, cooldown: [older] }, onItsWay: { ...now.onItsWay, cooldown: undefined }, isRefused };
      return { ...now, cooldown: shown.cooldown ?? item.cooldown ?? 0, tried: { ...now.tried, cooldown: tried.cooldown }, onItsWay: { ...now.onItsWay, cooldown: shown.cooldown === undefined ? undefined : true }, isRefused };
    });
  }

  const darkens = (press: ChannelDraft) => darkensIf((now) => !sameOpening(now, press) && lineOf(now) === lineOf(press));
  function followsTakenBack(open: ChannelDraft, landed: ChannelDraft, n: number) {
    if (!open.picked?.seers) return darkensIf((now) => sameOpening(now, open));
    const item = channelOf(room.channels, open);
    if (!item || open.followed === n) return;
    const { shown, tried } = carriedFor(lineOf(open), item, room, open.opening);
    const kept = keptIds(room, item);
    const held = [...kept, ...(shown.seers?.change?.add ?? shown.seers?.roles ?? [])];
    const off = landed.roles.filter((id) => !held.includes(id));
    if (off.length === 0) return;
    inOpening(open)((now) => {
      const given = withStart(now, landed);
      const comes = newlyGiven({ ...now, was: given.was }, kept);
      const roles = [...now.roles.filter((id) => !off.includes(id)), ...comes];
      const was = [...given.was.roles.filter((id) => !off.includes(id)), ...comes];
      const way = now.onItsWay?.seers;
      const onItsWay = way ? { ...now.onItsWay, seers: { ...way, roles: way.roles.filter((id) => !off.includes(id)) } } : now.onItsWay;
      const next = { ...given, followed: n, behindOwn: false, onPage: kept, onceOn: withIds(now.onceOn, [...landed.roles, ...kept]), onItsWay, givenSince: withIds(now.givenSince, comes), roles, was: { ...given.was, roles: was }, tried: { ...given.tried, seers: shown.seers ? tried.seers : [] } };
      return now.roles.length === 0 ? next : withNoneLit(next, kept, item);
    });
  }

  function leavesLater(press: ChannelDraft, out: ChannelDraft[], form: ChannelDraft | null): boolean {
    const key = lineOf(press);
    const live = roomNow(room);
    const item = channelOf(live.channels, press);
    if (!item) return false;
    const kept = keptIds(live, item);
    const held = allHeld<ChannelDraft>(key).map((one) => one.held);
    const isLater = (one: ChannelDraft) => lineOf(one) === key && one.opening > press.opening && !out.some((sent) => sameOpening(sent, one));
    const adds = (one: ChannelDraft, id: string) => one.roles.includes(id) && !one.was.roles.includes(id) && !one.carriedIn?.includes(id) && !refusedOf(one).has('seers') && !leftParts.get(one)?.includes('seers');
    const leaves = (one: ChannelDraft, before: ChannelDraft[]): boolean => {
      const ids = isLater(one) ? press.roles.filter((id) => one.roles.includes(id) && one.carriedIn?.includes(id) && !kept.includes(id) && !before.some((other) => adds(other, id))) : [];
      if (ids.length > 0) refusedIn.set(one.opening, new Set([...(refusedIn.get(one.opening) ?? []), ...ids]));
      return ids.length > 0;
    };
    const left = held.filter((one, i) => leaves(one, held.slice(0, i)));
    if (form) leaves(form, held.filter((one) => !sameOpening(one, form)));
    return left.length > 0;
  }

  function dropsRefused(press: ChannelDraft, out: ChannelDraft[]) {
    const form = openNow.current;
    leavesLater(press, out, form);
    for (const opening of new Set([...wantedOf.current.keys(), ...(form ? [form.opening] : [])])) {
      const gone = refusedIn.get(opening);
      if (!gone) continue;
      const live = roomNow(room);
      const item = channelOf(live.channels, press);
      const kept = item ? keptIds(live, item) : [];
      const saved = (wantedOf.current.get(opening)?.roles ?? []).filter((id) => !gone.has(id) && !kept.includes(id));
      inOpening({ ...press, opening })((now) => withoutRefused(now, live, now.picked?.seers === true ? saved.filter((id) => !now.roles.includes(id)) : []));
    }
  }

  function followsGiven(open: ChannelDraft, item: Channel) {
    const kept = keptIds(room, item);
    if (!open.onPage || open.lent || saving?.draft.opening === open.opening || seersWord(open.onPage) === seersWord(kept)) return;
    const comes = newlyGiven(open, kept);
    const { seers } = carriedFor(lineOf(open), item, room, open.opening).shown;
    const held = [...kept, ...(seers?.change?.add ?? seers?.roles ?? [])];
    const gone = withIds(open.givenSince, comes.length > 0 ? open.onPage : []).filter((id) => !held.includes(id));
    const isPick = open.picked?.seers === true;
    const own = storedParts.get(lineOf(open))?.seers?.press;
    const isOwnEveryone = kept.length === 0 && !item.hidden && isPick && (open.tried.seers.includes('everyone') || (own !== undefined && seersPicked(own) === 'everyone'));
    if (isOwnEveryone) return inOpening(open)((now) => ({ ...now, onPage: kept, givenSince: [], was: { ...now.was, roles: [] } }));
    if (!isPick && comes.length + gone.length > 0) darkensIf((now) => sameOpening(now, open), false);
    inOpening(open)((now) => {
      const stays = (ids: string[]) => ids.filter((id) => !gone.includes(id));
      const roles = isPick && now.roles.length > 0 ? withIds(stays(now.roles), comes) : now.roles;
      const lit = comes.filter((id) => roles.includes(id));
      const next = { ...now, onPage: kept, onceOn: withIds(now.onceOn, kept), givenSince: withIds(stays(now.givenSince ?? []), lit) };
      if (lit.length + gone.length === 0) return next;
      const seers = now.tried.seers.flatMap((word) => {
        const ids = withIds(stays(idsIn(word)), lit);
        return word === 'everyone' || word === 'hidden' ? [word] : ids.length > 0 ? [seersWord(ids)] : [];
      });
      const followed = { ...next, roles, was: { ...now.was, roles: withIds(stays(now.was.roles), lit) }, tried: { ...now.tried, seers } };
      return isPick && now.roles.length > 0 ? withNoneLit(followed, kept, item) : followed;
    });
  }

  function darkensIf(isIt: (now: ChannelDraft) => boolean, byRefusal = true) {
    setDraft((now) => {
      const live = roomNow(room);
      const item = now && channelOf(live.channels, now);
      if (!now?.onItsWay?.seers || !item || now.picked?.seers || !isIt(now)) return now;
      const { shown, lists, tried, opened } = carriedFor(lineOf(now), item, live, now.opening);
      const roles = lists.at(-1) ?? keptIds(live, item);
      const seers = shown.seers && { roles, opened };
      const words = (one: Tried) => one.seers.join();
      if (seers && seersPicked({ ...now, roles, opened }) === seersPicked(now) && words(tried) === words(now.tried)) return now;
      return { ...now, roles, opened: seers && opened, cleared: undefined, behindOwn: undefined, closed: item.hidden, tried: { ...now.tried, seers: tried.seers }, onItsWay: { ...now.onItsWay, seers }, ...(byRefusal && { isRefused: true }) };
    });
  }

  function draftOf(item: Channel): ChannelDraft {
    const was = { roles: keptTo(room, item.name).map((role) => role.id), cooldown: item.cooldown ?? 0, hidden: item.hidden };
    const made: ChannelDraft = { opening: opened(), from: item.name, uid: item.uid, name: item.name, roles: was.roles, cooldown: was.cooldown, closed: item.hidden, was, tried: UNTRIED, atOpen: was.roles, onList: was.roles, wasShut: item.hidden };
    const key = lineOf(made);
    if (!heardCooldowns.has(key)) heardCooldowns.set(key, { at: was.cooldown, past: -1 });
    if (!watched.has(key)) watched.set(key, { kept: was.roles, theirs: new Set(), over: new Set(), hidden: item.hidden === true });
    const isFromThem = (id: string) => isTheirs(made, room, id) || isUnsure(made, room, id);
    made.byThem = was.roles.some(isFromThem) ? was.roles.filter((id) => isFromThem(id) || !isOwnStored(made, room, id)) : [];
    const last = storedParts.get(key)?.seers;
    if (last && seersWord(last.press.roles) === seersWord(was.roles)) made.heardOwn = last.n;
    const { shown, lists, tried, opened: everyone } = carriedFor(key, item, room);
    const ends = fieldsOut(key);
    const isBehindOwn = !made.closed && !!shown.seers?.change && shown.seers.roles.length > 0 && was.roles.some((id) => !lists.at(-1)?.includes(id));
    if (!ends) return made;
    const lastOut = allHeld<ChannelDraft>(key).at(-1)?.held;
    if (lastOut && savedByKeys.current.has(lastOut.opening)) savedByKeys.current.add(made.opening);
    if (toldRange.get(key)?.window === here && shown.cooldown === undefined) made.besideRange = true;
    const same = sameAccount();
    void ends.then((endOf) => same() && inOpening(made)((now) => withEnds(now, endOf, roomNow(room))));
    return {
      ...made,
      ...(shown.seers && { roles: lists.at(-1), opened: everyone, cleared: lists.at(-1)?.length === 0 && !shown.seers.change ? 1 : undefined, ...(isBehindOwn && { behindOwn: true, closed: true }) }),
      ...(shown.cooldown !== undefined && { cooldown: shown.cooldown }),
      ...(shown.name !== undefined && { name: shown.name, ...(!shown.seers && shown.cooldown === undefined && { ownName: shown.name }) }),
      tried,
      ...(shown.seers && { onPage: was.roles, onceOn: was.roles, carriedIn: (lists.at(-1) ?? []).filter((id) => !was.roles.includes(id)) }),
      onItsWay: { ...(shown.seers && { seers: { roles: lists.at(-1) ?? [], opened: everyone } }), ...(shown.cooldown !== undefined && { cooldown: true as const }), ...(shown.name !== undefined && { name: true as const }) }
    };
  }

  useLayoutEffect(() => {
    const at = refocus.current;
    refocus.current = null;
    if (at) restoreCaret(at);
    typedAt.current = caretNow();
  }, [draft]);

  const opening = open?.opening;
  const besideRange = open?.besideRange;
  const lineKey = open && draftItem ? (open.uid ?? channelTitle(draftItem.name, draftItem)) : null;
  useLayoutEffect(() => {
    if (opening !== undefined && lineKey !== null) keepForm({ opening, key: lineKey, besideRange });
    return () => keepForm(null);
  }, [opening, lineKey, besideRange, keepForm]);
  useLayoutEffect(() => tellOutOfRange(openNow.current), [opening]);

  const takenBack = !!open && !!lastPress && !endedAlls.has(lastPress) && sameOpening(lastPress, open) && (!alikeChannel(lastPress, open) || isAnswerOwed(lastPress, open, room));
  const channelDirty = !!open && !!draftItem && (takenBack || nameOwed(open, room, draftItem) || cooldownOwed(open, draftItem) || seersOwed(open, room, draftItem) !== null);
  const channelSaveRef = useSaveShortcut({ dirty: channelDirty, enabled: !!open, press: false, save: () => persist(true), idle: () => open && savedByKeys.current.add(open.opening) });

  useLayoutEffect(() => {
    const own = open ? [...(ownStored.get(lineOf(open)) ?? [])].filter((id) => ![...lostLists.values()].flat().some(({ line, list }) => line === lineOf(open) && (list.change?.add ?? list.roles).includes(id))) : [];
    const theirs = draftItem ? keptIds(room, draftItem).filter((id) => !own.includes(id) && (open?.pressedRoles?.filter((one) => one === id).length ?? 0) % 2 === 0) : [];
    const isShut = draftItem?.hidden === true && open !== null && lastSeen.get(open.opening)?.word === seersWord([]) && [...lostLists.values()].flat().some(({ line }) => line === lineOf(open));
    const shut = open && shutOver.current.get(open.opening);
    if (shut && shut.presses !== (open.pressedRoles?.length ?? 0)) {
      shutOver.current.delete(open.opening);
      if (shut.isNews) for (const all of [newsOver.current, heldOpen]) all.delete(open.opening);
    }
    if (isShut) shutOver.current.set(open.opening, { presses: open.pressedRoles?.length ?? 0, isNews: !newsOver.current.has(open.opening) && !heldOpen.has(open.opening) });
    if (open && (theirs.length > 0 || isShut)) newsOver.current.add(open.opening);
    if (open && draftItem) lastSeen.set(open.opening, { item: draftItem, word: seersWord(keptIds(room, draftItem), draftItem.hidden) });
    else if (draft && !draftItem && !orders) {
      tellLost(draft);
      setDraft(null);
    }
  });
  const tellsLost = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    tellsLost.current = () => {
      const now = openNow.current;
      if (now && isBarred(now)) tellLost(now);
    };
  });
  useLayoutEffect(() => () => tellsLost.current(), []);

  useLayoutEffect(() => {
    const isUnanswered = open !== null && (open.picked?.seers === 'shown' || (open.picked?.seers === true && seersPicked(open) === 'hidden'));
    const isLit = open !== null && open.picked?.seers === true && lineAsks.current?.opening === open.opening && draftItem !== undefined && !canEditChannel(draftItem);
    const asksHere = isLit || (isUnanswered && (lineAsks.current?.opening === open.opening || (read.has(open.opening) && (stillAsks(open) || seersPicked(open) === 'hidden'))));
    const isHeard = isLit && isAnswered(open, room, draftItem);
    if (asksHere && !orders) {
      const of = draftItem && titled(open, draftItem, channelTitle(draftItem.name, draftItem));
      const left = draftItem && canEditChannel(draftItem) ? withoutSeers(open, room, draftItem) : isHeard ? withAnswerHeard(open, room, draftItem) : null;
      if (left) setDraft(left);
      tell({ ...QUESTION, of, over: true });
      if (!left) closeForm(open, () => null);
      lineAsks.current = null;
      return isHeard ? undefined : tell({ ...QUESTION, of, whys: [NO_POWER] });
    }
    if (lineAsks.current === null) return;
    const pressed = open ? pressOf(open) : undefined;
    const hasArrivedSince = open !== null && draftItem !== undefined && lineAsks.current.word !== seersWord(keptIds(room, draftItem), draftItem.hidden) && hasOwnArrived(open, room, draftItem);
    if (open && draftItem && pressed && open.opening === lineAsks.current.opening && isTakenOff(open) && open.pressedRoles?.length === pressed.pressedRoles?.length) {
      if (isOpenedSince(pressed, room, draftItem)) return setDraft((now) => (now && sameOpening(now, open) ? asOpened(now, draftItem) : now));
      if (!draftItem.hidden && (pressed.offFrom ?? pressed.against?.seers) === 'hidden' && hasArrivedSince) return setDraft((now) => (now && sameOpening(now, open) ? withoutSeers(now, room, draftItem) : now));
    }
    const isStored = open?.picked?.seers === true && open.tried.seers.length === 0 && draftItem !== undefined && isOpenToAll(room, draftItem) && seersPicked(open) === 'everyone';
    const isAsked = open?.opening === lineAsks.current.opening;
    const heard = isAsked && draftItem ? withAnswerHeard(open, room, draftItem) : null;
    const isOwnHeard = isAsked && draftItem !== undefined && open.picked?.seers === true && open.opened === true && open.roles.length === 0 && (lostLists.get(open.opening) ?? []).some(({ list }) => list.roles.length > 0 && isShownBy(list, room, draftItem));
    const { of, key } = lineAsks.current;
    const refused = toldRefusals.get(key);
    const isBack = refused?.isAsked === true && !refused.isRead;
    const isPicked = isBack && isAsked && (open.roles.length > 0 || seersPicked(open) === 'everyone');
    if (isAsked && open.picked?.seers && !isStored && !heard && !isOwnHeard && !isPicked && !(draftItem?.hidden && isPastOwn(open, room))) return;
    if (heard) setDraft(heard);
    lineAsks.current = null;
    tell({ ...QUESTION, of, over: true });
    if (isBack && !isStored) {
      toldRefusals.set(key, { ...refused, isAsked: false, isLine: true, isSeen: true, form: undefined });
      return tell(refused.told);
    }
    const why = open && isAsked && isPastOwn(open, room) ? whyLost(lineOf(open)) : undefined;
    if (open && isAsked && draftItem && why === undefined && !open.picked?.seers && !hasEndedAll(open) && open.pressedRoles?.length === pressed?.pressedRoles?.length && (isOpenToAll(room, draftItem) || hasArrivedSince)) return endsQuestion(lineOf(open), open, of, draftItem);
    if (!open || why === undefined) return;
    tell({ ...QUESTION, whys: [messageOf(why)], of });
    heldOpen.add(open.opening);
    standsPastDoubt(open, why, of);
  });

  useLayoutEffect(() => {
    for (const all of lostLists.values())
      for (const one of all) {
        const adds = one.list.change?.add ?? one.list.roles;
        const item = [...wantedOf.current.values()].find((each) => lineOf(each) === one.line);
        const now = item && channelOf(room.channels, item);
        if (now && (isWholeEveryone(one.list) ? isOpenToAll(room, now) : adds.length > 0 && adds.every((id) => keptIds(room, now).includes(id)))) one.wasHeard = true;
      }
    for (const [key, { form, word, of }] of leftAsks.current) {
      const item = channelOf(room.channels, wantedOf.current.get(form.opening) ?? form);
      if (item && seersWord(keptIds(room, item), item.hidden) === word) continue;
      leftAsks.current.delete(key);
      tell({ ...QUESTION, of, over: true });
      if (item && (isOpenToAll(room, item) || hasOwnArrived(form, room, item))) {
        endsQuestion(key, form, of, item);
        continue;
      }
      const why = item && (item.hidden || keptIds(room, item).length > 0) && lineLands(key, item) ? whyLost(key) : undefined;
      if (why === undefined) continue;
      const isOut = () => {
        const now = channelOf(roomNow(room).channels, form);
        return now !== undefined && lineLands(key, now);
      };
      const doubt = { whats: [SEERS_PART], whys: [messageOf(why)], alone: false };
      tell(namedByChannel({ ...doubt, of, late: { unsaved: doubt, isOut } }));
      leftDoubts.set(key, { kind: 'lands', press: form, why: messageOf(why), of, stay: true, window: keepForm });
    }
    for (const [key, form] of comesOver.current) if (!mayArrive(form)) comesOver.current.delete(key);
    const isHeard = roomSeen.current !== room;
    roomSeen.current = room;
    for (const [key, { kind, press, ended, isOwn, why, of, stay, window }] of leftDoubts) {
      if (window === keepForm && isDoubted(kind, ended ?? press, isOwn)) continue;
      leftDoubts.delete(key);
      if (window !== keepForm) continue;
      tell({ ...QUESTION, whys: [why], of, over: true, ...(hasArrived(press) && { hasLanded: true }) });
      if (kind !== 'lands' && (isHeard || !['doubt', 'lost'].includes(kind) || !isAtRest(press))) closeUnlessNews(press, of, kind === 'comes' ? savedByKeys.current.has(press.opening) : stay);
    }
    endsLanded();
  });

  useLayoutEffect(() => {
    const readBack = open?.onItsWay?.seers && draftItem ? allHeld<ChannelDraft>(lineOf(open)).findLast(({ held, n }) => !sameOpening(held, open) && isTakenBack(lineOf(open), n, room, draftItem)) : undefined;
    if (open && readBack) followsTakenBack(open, readBack.held, readBack.n);
    if (open?.onItsWay?.seers && allHeld<ChannelDraft>(lineOf(open)).some(({ held }) => held.picked?.seers === true && isEndedByOthers(held, draftItem))) darkensIf(() => true, false);
    if (open && draftItem && !open.picked?.cooldown && (open.onItsWay?.cooldown || open.tried.cooldown.length > 0) && areCooldownsPast(lineOf(open)))
      inOpening(open)((now) => (now.picked?.cooldown ? now : { ...withoutCooldown(now, draftItem), onItsWay: now.onItsWay && { ...now.onItsWay, cooldown: undefined } }));
    if (open && draftItem) followsGiven(open, draftItem);
    for (const [key, { press, field, sent, unsaved }] of doubtedRefusals.current) {
      const item = channelOf(room.channels, press);
      if (!item || allHeld(lineOf(press)).length > 0 || mayChangeYet(press, field, room, item) || !holdsSent(press, field, sent, room, item)) continue;
      doubtedRefusals.current.delete(key);
      tell({ ...unsaved, over: true });
    }
  });

  async function add(kind: ChannelKind) {
    setAdding(true);
    try {
      await run(async () => {
        const made = await presses.createChannel(server, freshChannelName(channels, kind), kind);
        if (openNow.current !== draft) return;
        const was = { roles: [], cooldown: made.cooldown ?? 0 };
        setDraft({ opening: opened(), from: made.name, uid: made.uid, name: made.name, ...was, was, tried: UNTRIED, fresh: true });
      }, 'added', 'channel', undefined, { press: `add ${kind} channel`, named: `${kind} channel not added` });
    } finally {
      setAdding(false);
    }
  }

  function persist(stay: boolean) {
    if (!open || !draftItem) return;
    if (heldBox) setHeldBox(null);
    if (open.nameShown !== undefined) setDraft((now) => now && { ...now, nameShown: undefined });
    const { shown: before, isOther = false } = asked.current ?? {};
    const isSecond = before !== undefined && timeNow() - clickedAt.current < DOUBLE_MS && sameOpening(before, open) && seersPicked(before) === seersPicked(open) && before.picked?.seers === open.picked?.seers;
    const out = saving?.draft.opening === open.opening ? wantedOf.current.get(open.opening) : undefined;
    const isMore = (nameOwed(open, room, draftItem) && (!out || cleanName(open.name) !== cleanName(out.name))) || (!isVoice(draftItem) && cooldownOwed(open, draftItem) && open.cooldown !== out?.cooldown);
    if (isSecond && (!isMore || (!isOther && alikeChannel(before, open)))) return;
    const teller = toldBy.get(lineOf(open));
    const isToldHere = teller?.window === keepForm;
    const isToldBefore = isToldHere && teller.opening !== open.opening && !wantedOf.current.has(open.opening);
    const lostHere = [...lostLists.values()].flat().filter((one) => one.line === lineOf(open));
    const isRefusedHere = isToldHere && (open.isRefused === true || open.isBarred === true) && lostHere.every((one) => !teller.isSeers && isOnPageNow(one, roomNow(room), draftItem));
    const isToldAgain = window.matchMedia(MOBILE_QUERY).matches && landsLate(open);
    const isUntouched = (isToldBefore || isRefusedHere) && !isToldAgain && !mayOpenHidden(inRoom(open)) && (!open.picked?.seers || open.tried.seers.length === 0) && (!open.picked?.cooldown || (open.tappedWait === true && open.tried.cooldown.length === 0)) && untouchedChannel(open) && !isMore && seersOwed(open, room, draftItem) === null && whyBeside(open) === undefined;
    if (isUntouched && allHeld(lineOf(open)).length === 0) return stay ? undefined : closeForm(open, () => null);
    if (open.isRefused) setDraft((now) => now && { ...now, isRefused: undefined });
    if (open.carriedIn?.some((id) => !open.roles.includes(id))) setDraft((now) => now && { ...now, carriedIn: now.carriedIn?.filter((id) => open.roles.includes(id)) });
    savedByKeys.current[stay ? 'add' : 'delete'](open.opening);
    clickedAt.current = timeNow();
    asked.current = null;
    const isAside = isResting(open) ? isMore : stillAsks(open) && (seersOwed(open, room, draftItem) === null || (lastPress?.aside === true && sameOpening(lastPress, open)));
    const isPick = (open.picked?.seers === 'shown' || (isResting(open) && !isWaitOver(open, room, draftItem))) && !isAside && seersOwed(open, room, draftItem) === 'send';
    const isBeside = (!isVoice(draftItem) && cooldownOwed(open, draftItem)) || seersOwed(open, room, draftItem) !== null;
    const savesName = open.nameTouched !== undefined && nameOwed(open, room, draftItem) && (!isBeside || stillWaits(nameAt(room, open), 'name', cleanName(open.name)));
    const left = withoutDeleted(open, room);
    const isLess = orders && !isAside && open.rests !== undefined && left.roles.length < open.roles.length && left.roles.length > 0 && !isWaitOver(open, room, draftItem) && seersOwed(open, room, draftItem) === 'send';
    const gone = isLess && losesHers(open, room) ? { word: seersPicked(open), rest: seersPicked(left), why: new Error(NO_ROLE), closes: true } : undefined;
    const isQuiet = allHeld(lineOf(open)).length === 0;
    const putsBack = {
      seers: isQuiet && isPutBack(open, draftItem) && !seersChanged(open) && open.tried.seers.length === 0 && seersOwed(open, room, draftItem) === null && !mayStillArrive(open, room, draftItem),
      cooldown: isQuiet && open.tappedWait === true && !cooldownChanged(open) && open.tried.cooldown.length === 0 && !cooldownOwed(open, draftItem)
    };
    const ownPicks = { ...open.picked, ...(putsBack.seers && { seers: undefined }), ...(putsBack.cooldown && { cooldown: undefined }) };
    const shown: ChannelDraft = { ...(isLess ? { ...left, gone } : open), ...UNTAPPED, ended: open.ended?.cooldown === 'over her own' ? { cooldown: 'over her own' } : undefined, nameShown: undefined, isRefused: undefined, ...(savesName && { nameTouched: undefined }), ...(open.picked && { picked: ownPicks }), ...(isPick && { rests: undefined, picked: { ...ownPicks, seers: true } }) };
    const isGone = !isPick && open.rests !== undefined && !isResting(open) && seersOwed(open, room, draftItem) === 'send';
    if (isPick || isGone || isLess || open.tapped || open.tappedWait || savesName) setDraft(isGone ? { ...shown, rests: undefined } : shown);
    const held: ChannelDraft = isAside
      ? { ...shown, aside: true, picked: { ...ownPicks, seers: undefined } }
      : isAnswer(shown)
        ? { ...shown, forAll: true, pressedAll: true }
        : { ...shown };
    if (held.pressedAll && !open.pressedAll) setDraft((now) => now && { ...now, pressedAll: true });
    held.against = pageOf(roomNow(room), channelOf(roomNow(room).channels, held) ?? draftItem);
    held.sight = seersSight(roomNow(room), channelOf(roomNow(room).channels, held) ?? draftItem);
    pressedIn.current.add(held);
    if (open.lostPick) setDraft((now) => now && { ...now, lostPick: undefined });
    held.lostPick = undefined;
    const tellsGone = allHeld(lineOf(held)).length > 0 && (seersOwed(held, room, draftItem) === null || (held.roles.length > 0 && seersPicked(held) === held.gone?.rest));
    if (open.gone && !tellsGone) setDraft((now) => now && { ...now, gone });
    if (!tellsGone) held.gone = gone;
    if (open.picked?.seers === true && seersPicked(open) === 'everyone') {
      const savedAll = everyoneSaved();
      setDraft((now) => now && { ...now, savedAll });
      held.savedAll = savedAll;
    }
    const same = sameAccount();
    if (open.besideRange) setDraft((now) => now && { ...now, besideRange: undefined });
    typedAt.current = caretNow();
    const savedBefore = wantedOf.current.get(held.opening);
    wantedOf.current.set(held.opening, held);
    if (cleanName(held.name) !== held.from) {
      if (held.typed) renamedIn.current.add(held.opening);
      ownNames.set(lineOf(held), (ownNames.get(lineOf(held)) ?? new Set()).add(cleanName(held.name)));
    }
    if (seersOwed(held, room, draftItem) === 'send') {
      read.delete(held.opening);
      held.pressedOff = undefined;
      if (open.pressedOff) setDraft((now) => now && { ...now, pressedOff: undefined });
    }
    const ends = pressing(held);
    const key = lineOf(held);
    for (const field of ['seers', 'cooldown']) doubtedRefusals.current.delete(`${field} ${key}`);
    const pressed = pressedNow(sightsOf(channelOf(roomNow(room).channels, held)));
    lastSavedAt = pressed.n;
    held.lastPick = savedBefore?.lastPick && isSameSeersPick(savedBefore, held) && !isTickedAnew(key, savedBefore, held) ? savedBefore.lastPick : { n: pressed.n, press: { ...held, lastPick: undefined }, isOverSaved: savedBefore?.picked?.seers === true && pressesOf(savedBefore) !== pressesOf(held) };
    const called = followChannelName(server, draftItem.name, held.uid);
    const parts = partsOf(held, room, draftItem);
    const tellOfIt: Tell = (all, by) => {
      const lostEarly = toldLost.get(key);
      toldLost.delete(key);
      if (lostEarly) tell({ ...lostEarly, over: true });
      const isGone = all !== null && isBarred(held);
      const isSeersTold = isGone && toldGone.has(by?.seers ?? held.opening);
      const refused = toldRefusals.get(key);
      const isRefusalTold = refused !== undefined && refused.form === undefined && (!refused.isLine || !here.current) && by?.seers === refused.press.opening && all?.each?.[all.whats.indexOf(SEERS_PART)] === refused.why;
      const now = openNow.current;
      const inForm = isShown.current ? now : ([...formsUp].map((formNow) => formNow()).find((form) => form && lineOf(form) === key) ?? null);
      const asker = refused && all?.each?.[all.whats.indexOf(SEERS_PART)] === PICK_WHO ? by?.seers : undefined;
      const isQuestionLeft = asker !== undefined && refused?.form === undefined && (!isSettingsUp() || (inForm !== null && lineOf(inForm) === key && (inForm.opening !== asker || inForm.roles.length > 0 || seersPicked(inForm) === 'everyone')));
      const isQuestionTold = asker !== undefined && refused?.toldIn?.some((one) => one === held || (one.opening === asker && held.opening !== asker)) === true;
      const question = all?.whys.includes(PICK_WHO) && by?.seers !== undefined && by.seers !== now?.opening ? wantedOf.current.get(by.seers) : undefined;
      const itemThen = channelOf(roomNow(room).channels, held);
      const isAskedOver = question !== undefined && itemThen !== undefined && isOpenedSince(question, roomNow(room), itemThen) && whyComes(held) === undefined;
      const next = isSeersTold ? withoutPart(unreachedBeside(all), SEERS_PART) : all && (isRefusalTold || isQuestionLeft || isQuestionTold || isAskedOver) ? withoutPart(all, SEERS_PART) : all;
      if (all && !next) return;
      if (refused && !refused.isRead && asker !== undefined && !isQuestionLeft && (refused.form === undefined || refused.form === asker)) {
        toldRefusals.set(key, { ...refused, isAsked: true });
        tell({ ...refused.told, over: true });
      }
      const asking = next?.whys.includes(PICK_WHO) ? by?.seers : undefined;
      const isOpen = asking !== undefined && now?.opening === asking;
      const of = titled(held, draftItem, channelTitle(called.here() ?? called.last(), draftItem));
      if (isOpen) read.add(asking);
      if (isOpen || !now || lineOf(now) === key) lineAsks.current = isOpen ? { opening: asking, of, key, word: itemThen && seersWord(keptIds(roomNow(room), itemThen), itemThen.hidden) } : null;
      const told = next && { ...next, alone: false, of, ...(isGone && { page: true as const }) };
      if (told) toldBy.set(key, { opening: held.opening, window: keepForm, isSeers: told.whats.includes(SEERS_PART) });
      else toldBy.delete(key);
      const left = asking !== undefined && !isOpen && here.current ? channelOf(roomNow(room).channels, wantedOf.current.get(asking) ?? held) : undefined;
      if (left) leftAsks.current.set(key, { form: held, word: seersWord(keptIds(roomNow(room), left), left.hidden), of });
      else leftAsks.current.delete(key);
      const doubt = next?.whats.includes(SEERS_PART) ? doubtOf(held) : undefined;
      const isOpenNow = held.offFrom === 'hidden' && itemThen !== undefined && isOpenToAll(roomNow(room), itemThen);
      const comes = next?.whats.includes(SEERS_PART) && (comesOver.current.has(key) || (doubt !== undefined && isOpenNow)) ? whyComes(held) : undefined;
      const isOwn = now !== null && sameOpening(now, held) && isPastOwn(inRoom(now), roomNow(room));
      const isAddOut = isOwn && lostAdds(inRoom(now)).length > 0;
      if (comes !== undefined && isOpenNow && itemThen) setDraft((form) => form && (sameOpening(form, held) && form.pressedRoles?.length === held.pressedRoles?.length ? asOpened(form, itemThen) : form));
      const ended = now && lineOf(now) === key ? inRoom(now) : (wantedOf.current.get(held.opening) ?? held);
      if (next?.whats.includes(SEERS_PART) && next.whys.includes(UNREACHED) && whyBeside(ended) !== undefined) leftDoubts.set(key, { kind: 'beside', press: held, ended, why: UNREACHED, of, stay, window: keepForm });
      else if (comes !== undefined && next?.whys.includes(messageOf(comes))) leftDoubts.set(key, { kind: 'comes', press: held, why: messageOf(comes), of, stay, window: keepForm });
      else if (doubt !== undefined && !isAddOut && next?.whys.includes(messageOf(doubt))) leftDoubts.set(key, { kind: 'doubt', press: held, isOwn, why: messageOf(doubt), of, stay, window: keepForm });
      else if (next?.whats.includes(SEERS_PART) && next.whys.includes(messageOf(whyLost(key)))) leftDoubts.set(key, { kind: 'lost', press: held, why: messageOf(whyLost(key)), of, stay, window: keepForm });
      else leftDoubts.delete(key);
      watchesLost(held, told, of);
      const isApart = asking !== undefined && !(now && lineOf(now) === key);
      if (told && asking !== undefined && !here.current) {
        const item = channelOf(roomNow(room).channels, held);
        const why = item && !refused && lineLands(key, item) ? whyLost(key) : undefined;
        const last = wantedOf.current.get(asking) ?? held;
        const isStill = item !== undefined && why === undefined && last.picked?.seers === true && keptIds(roomNow(room), item).some((id) => last.pressedRoles?.includes(id) && !last.roles.includes(id));
        if (isStill) return tell({ ...told, page: true, inSettings: true });
        const each = told.each?.map((one) => (one === PICK_WHO ? messageOf(why) : one));
        const left = why === undefined ? withoutPart(told, SEERS_PART) : { ...told, each, whys: [...new Set(each ?? [messageOf(why)])] };
        return left ? tell({ ...left, page: true }) : undefined;
      }
      if (!told) {
        toldRange.delete(key);
        const stays = standingRefusal(key);
        return tell({ whats: [], whys: [], alone: false, of, over: true, ...(stays && { stays }) });
      }
      dropsOlderRefusal(key, told);
      const early = toldRange.get(key)?.told;
      toldRange.delete(key);
      const [why = ''] = told.each?.filter((_, i) => told.whats[i] === COOLDOWN_PART) ?? (told.whats.includes(COOLDOWN_PART) ? told.whys : []);
      const isRange = why !== '' && why === rangeWhys.get(key);
      rangeWhys.delete(key);
      if (early?.whys[0] === told.whys[0] && told.whats.length === 1 && told.whats[0] === COOLDOWN_PART) return;
      if (early) tell({ ...early, over: true });
      const isBeside = isRange && here.current && !!now && lineOf(now) === key && (!!now.besideRange || (by?.cooldown !== now.opening && !now.onItsWay?.cooldown && !now.picked?.cooldown));
      if (isBeside) {
        setDraft((one) => one && { ...one, besideRange: true });
        keepForm({ opening: now.opening, key: now.uid ?? channelTitle(draftItem.name, draftItem), besideRange: true });
        tell({ whats: [COOLDOWN_PART], whys: [why], each: [why], alone: false, of, isRange: true });
      }
      const rest = isBeside ? withoutPart(told, COOLDOWN_PART) : told;
      if (rest) tell(isApart ? namedByChannel(rest) : rest);
    };
    const sends = (press: Press, waited: boolean, turn: Turn<ChannelDraft>) => {
      const sent = send(held, draftItem, stay, waited, notesLost(key, press), turn);
      return !isVoice(draftItem) && cooldownOwed(held, draftItem) ? whileCooldownOut(held, sent) : sent;
    };
    const stands = toldRefusals.get(key);
    const owedNow = seersOwed(held, room, draftItem);
    const waiting = allHeld<ChannelDraft>(key).filter(({ held: one }) => one !== held && one.picked?.seers === true);
    const isSame = (one: ChannelDraft) => seersWord(one.roles.filter((id) => !refusedIn.get(one.opening)?.has(id)), one.closed && !one.opened) === seersPicked(held);
    const isNewPick = held.picked?.seers === true && (owedNow === 'send' || (owedNow === null && waiting.length > 0)) && !waiting.some(({ held: one }) => one !== stands?.until && isSame(one));
    if (stands && isNewPick) toldRefusals.set(key, { ...stands, form: undefined, until: held });
    void saveInTurn(key, tellOfIt, parts, held.opening, (press, waited, turn: Turn<ChannelDraft>) =>
      ends(same() ? sends(press, waited, turn).finally(() => endsRefusalLine(held, turn.pressed.n)) : Promise.resolve(), turn), { holds: () => held, pressed }
    ).finally(called.stop);
    const ended = savesOut(key);
    if (ended && nameOwed(held, room, draftItem))
      void ownPress(nameAt(room, held), 'name', cleanName(held.name), pressed, ended).then(() => {
        if (same()) inOpening(held)((now) => restsOnPage(now, roomNow(room)));
      });
  }

  const listsOutOf = (open: ChannelDraft): ChannelDraft[] =>
    allHeld<ChannelDraft>(lineOf(open)).flatMap(({ held: one }) => (one.opening === open.opening && one.picked?.seers === true && one.roles.length > 0 ? [one] : []));

  const isListOut = (open: ChannelDraft): boolean => listsOutOf(open).length > 0;

  const takesBackSoon = (now: ChannelDraft): boolean => now.overOut === true && now.opened === true && now.picked?.seers === true && now.roles.length === 0 && isListOut(now);

  const olderLost = (open: ChannelDraft, room: GroupRoom, item: Channel): ChannelDraft[] =>
    [...wantedOf.current.values()].filter((one) => !sameOpening(one, open) && lineOf(one) === lineOf(open) && isNotHeld(one.tried.seers, overOf(one), room, item));

  const mayStillArrive = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean => olderLost(open, room, item).length > 0;

  const couldLand = ({ opening }: ChannelDraft, room: GroupRoom, item: Channel): boolean => {
    const lists = lostLists.get(opening);
    return !lists || lists.some((one) => mayLand(one, room, item));
  };

  const mayStillChange = (open: ChannelDraft, room: GroupRoom, item: Channel): boolean => olderLost(open, room, item).some((one) => couldLand(one, room, item));

  function endLost(line: string, n: number) {
    for (const [opening, all] of lostLists) lostLists.set(opening, all.filter((one) => one.line !== line || one.n > n));
  }

  const keepsOlderWait = (open: ChannelDraft, live: GroupRoom, item: Channel): boolean => !orders && isWaiting(open, live) && !isAllHeld(open, live, item) && !isWaitOver(open, live, item) && mayStillArrive(open, live, item);

  function noteSure(press: ChannelDraft, err: unknown, list: SentList | undefined) {
    const ids = list ? (list.change?.add ?? list.roles) : [];
    if (ids.length > 0 && (refusedForSure(err) || leftUnwritten(err))) surelyRefused.set(lineOf(press), { why: err, ids });
  }

  function tellStillRefused(press: Press, form: ChannelDraft) {
    const now = roomNow(room);
    const item = channelOf(now.channels, form);
    const told = surelyRefused.get(lineOf(form));
    if (!item || !told || !hasEndedAll(form) || told.ids.every((id) => keptIds(now, item).includes(id))) return;
    press.owes(partsOf(form, now, item).flatMap((part) => (part.field === 'seers' ? { ...part, owed: true, answers: undefined, stored: () => false } : [])), true);
    press.failed(told.why, 'seers');
  }

  function noteLost(press: ChannelDraft, err: unknown, { late, pressed: { n } }: SaveTurn, list: SentList, ...openings: number[]) {
    if (leftUnwritten(err)) return endLost(lineOf(press), n);
    if (refusedForSure(err)) return;
    ownStored.set(lineOf(press), new Set([...(ownStored.get(lineOf(press)) ?? []), ...(list.change?.add ?? list.roles)]));
    const seen = watched.get(lineOf(press));
    if (seen) seen.unsure = new Set([...(seen.unsure ?? []), ...(list.change?.add ?? list.roles)]);
    const givesBack = list.change?.add.some((id) => !press.pressedRoles?.includes(id) && !press.sight?.kept.includes(id)) ?? false;
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    const afterOpening = now !== undefined && isOpenToAll(live, now);
    for (const opening of new Set([press.opening, ...openings])) lostLists.set(opening, [...(lostLists.get(opening) ?? []), { n, line: lineOf(press), late, why: messageOf(err), list, sight: press.sight, givesBack, afterOpening, isFailed: statusOf(err) === 500, isEnded: endedAlls.has(press) }]);
  }

  function hasWholeLanded(press: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    const lists = [...lostLists.values()].flat().filter((one) => one.line === lineOf(press));
    if (!now) return false;
    const isLate = ({ list, givesBack }: LostList): boolean => givesBack || (!list.change && list.roles.length > 0);
    const landed = lists.filter((one) => one.list.roles.length > 0 && isShownBy(one.list, live, now) && seersWord(keptIds(live, now)) === seersWord(one.list.roles) && seersWord(one.sight?.kept ?? []) !== seersWord(one.list.roles));
    const last = Math.max(...landed.map(({ n }) => n));
    return landed.length > 0 && lists.some(isLate) && !lists.some((one) => one.n > last && one.list.roles.length > 0 && mayLand(one, live, now));
  }

  function isAllOvertaken(press: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    const lists = [...lostLists.values()].flat().filter((one) => one.line === lineOf(press));
    return now !== undefined && lists.length > 0 && lists.every((one) => isOvertaken(one, live, now));
  }

  function hasAllArrived(press: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    const form = openNow.current;
    const isOpen = form !== null && lineOf(form) === lineOf(press);
    const isHers = now !== undefined && seersPicked(press) === seersWord(keptIds(live, now), now.hidden) && !form?.pressedOff?.length;
    const lists = [...lostLists.values()].flat().filter((one) => one.line === lineOf(press));
    return now !== undefined && (!isOpen || isHers) && lists.length > 0 && lists.every((one) => isOnPageNow(one, live, now));
  }

  const isOnPageNow = (one: LostList, live: GroupRoom, now: Channel): boolean => (one.list.change?.add ?? one.list.roles).length > 0 && isShownBy(one.list, live, now) && !mayLand(one, live, now);

  const hasArrived = (press: ChannelDraft): boolean => hasWholeLanded(press) || hasAllArrived(press);

  function isDoubted(kind: 'own' | 'doubt' | 'lost' | 'comes' | 'lands' | 'beside', press: ChannelDraft, isOwn = false): boolean {
    if (kind === 'own') return (isOwnOut(press) && !hasWholeLanded(press)) || olderLands(press);
    if (kind === 'comes') return mayArrive(press);
    if (kind === 'beside') return whyBeside(press) !== undefined;
    if (kind === 'lands') {
      const now = channelOf(roomNow(room).channels, press);
      return now !== undefined && lineLands(lineOf(press), now);
    }
    if (hasEnded(press)) return false;
    return kind === 'doubt' ? (isOwn ? olderLands(press) : isOlderOut(wantedOf.current.get(press.opening) ?? press)) || isOwnOut(press) : !isRefusedWhole(press) && !hasAllArrived(press);
  }

  function isAtRest(press: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    const form = openNow.current && inRoom(openNow.current);
    const lists = [...lostLists.values()].flat().filter((one) => one.line === lineOf(press));
    if (!now?.hidden || !form || !sameOpening(form, press) || lists.length === 0 || lists.some((one) => mayLand(one, live, now))) return false;
    return seersOwed(form, live, now) === null && (isLeftDark(form, live, now) || seersPicked(form) === seersWord(keptIds(live, now), now.hidden));
  }

  const hasEnded = (press: ChannelDraft): boolean => hasWholeLanded(press) || (openNow.current !== null && hasAllArrived(press)) || isAllOvertaken(press) || isAtRest(press);

  function isRefusedWhole(press: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    if (!now) return false;
    const lists = [...lostLists.values()].flat().filter((one) => one.line === lineOf(press));
    const form = openNow.current;
    const picksAll = form !== null && lineOf(form) === lineOf(press) && form.picked?.seers === true && seersPicked(form) === 'everyone';
    const isOn = (one: LostList) => !picksAll && isShownBy(one.list, live, now) && !mayLand(one, live, now);
    return lists.some((one) => addsGone(one, live)) && lists.every((one) => addsGone(one, live) || isOn(one));
  }

  const isOwnLanded = (line: string, n: number, live: GroupRoom, now: Channel): boolean => [...lostLists.values()].some((all) => all.some((one) => one.line === line && one.n < n && isShownBy(one.list, live, now)));

  const followsUnnumbered = (line: string, n: number, live: GroupRoom, now: Channel): boolean => [...lostLists.values()].some((all) => all.some((one) => one.line === line && one.n < n && !one.late && landingChanges(one.list, live, now)));

  const isOvertaken = ({ n, line, late, sight }: LostList, live: GroupRoom, now: Channel): boolean => late && sight?.isPast === true && !isOwnLanded(line, n, live, now) && !followsUnnumbered(line, n, live, now);

  function isSpent(open: ChannelDraft, live: GroupRoom): boolean {
    const lists = lostLists.get(open.opening) ?? [];
    const now = channelOf(live.channels, open);
    return lists.length > 0 && lists.every((one) => addsGone(one, live) || (now !== undefined && isOvertaken(one, live, now)));
  }

  function mayLand(one: LostList, live: GroupRoom, now: Channel): boolean {
    const { list } = one;
    return !isOvertaken(one, live, now) && landingChanges(list, live, now);
  }

  function mayArrive(press: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    if (!now) return false;
    const lost = [...lostLists.values()].flat().filter((one) => one.line === lineOf(press) && !isWholeEveryone(one.list));
    const isOnWay = (one: SaveOut) => one.seers !== undefined && !isWholeEveryone(one.seers) && !lost.some(({ n }) => n === one.n) && !(one.late && one.press.sight?.isPast) && wouldChange(one, live, now);
    return lost.some((one) => !one.isFailed && mayLand(one, live, now)) || [...(savesOn.get(lineOf(press)) ?? [])].some(isOnWay);
  }

  const hasOwnArrived = (press: ChannelDraft, live: GroupRoom, now: Channel): boolean =>
    !mayArrive(press) && [...lostLists.values()].flat().some(({ line, list }) => line === lineOf(press) && (list.change?.add ?? list.roles).length > 0 && isShownBy(list, live, now) && seersWord(keptIds(live, now)) === seersWord(list.roles));

  function isOverOpening(press: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, press);
    const wasLostBefore = [...lostLists.values()].flat().some((one) => one.line === lineOf(press) && !one.afterOpening);
    return now !== undefined && (comesOver.current.has(lineOf(press)) || [...wantedOf.current.values()].some((one) => lineOf(one) === lineOf(press) && (wasLostBefore || sameOpening(one, press)) && isOpenedSince(one, live, now)));
  }

  function pressOf(form: ChannelDraft): ChannelDraft | undefined {
    return wantedOf.current.get(form.opening);
  }

  function endsQuestion(key: string, form: ChannelDraft, of: Titles, item: Channel) {
    const shown = openNow.current;
    const why = shown && lineOf(shown) === key ? whyComes(form) : undefined;
    if (why === undefined) return closeUnlessNews(form, of, savedByKeys.current.has(form.opening));
    if (!isOpenToAll(roomNow(room), item)) return;
    comesOver.current.set(key, form);
    tell({ ...QUESTION, whys: [messageOf(why)], of });
    leftDoubts.set(key, { kind: 'comes', press: form, why: messageOf(why), of, stay: false, window: keepForm });
  }

  const whyComes = (press: ChannelDraft): unknown => (mayArrive(press) ? whyLost(lineOf(press)) : undefined);

  function maySetRoles(open: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    return now !== undefined && (lostLists.get(open.opening) ?? []).some((one) => !one.list.change && one.list.roles.length > 0 && mayLand(one, live, now));
  }

  function withLanding(open: ChannelDraft): ChannelDraft {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    const lists = lostLists.get(open.opening);
    if (!now || !lists || lostAdds(open).length === 0) return open;
    const lands = lists.filter((one) => mayLand(one, live, now)).flatMap(({ list }) => list.change?.add ?? list.roles);
    const only = (ids?: string[]) => ids?.filter((id) => lands.includes(id));
    return { ...open, stillAdds: only(open.stillAdds), heardAdds: only(open.heardAdds) };
  }

  function mayLandLate(open: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    if (!now) return false;
    const lists = lostLists.get(open.opening);
    if (lists && !lists.some((one) => mayLand(one, live, now))) return false;
    if (maySetRoles(open)) return true;
    const isHere = (id: string) => live.roles.some((role) => role.id === id);
    const adds = lostAdds(withLanding(open));
    if (adds.every(isHere) && adds.some((id) => !keptIds(live, now).includes(id))) return true;
    const over = overOf(open);
    const canLand = open.tried.seers.filter((word) => idsIn(word).every((id) => isHere(id) || over.includes(id)));
    return isFollowing(open) && isNotHeld(canLand, over.filter((id) => !open.given?.includes(id)), live, now, isHere);
  }

  const isHiddenSince = (open: ChannelDraft, err: unknown): boolean => isDark(open) && !refusedForSure(err) && !(err instanceof Overtaken) && channelOf(roomNow(room).channels, open)?.hidden === true;

  const putBackOver = (open: ChannelDraft) => (now: ChannelDraft): ChannelDraft => (open.picked?.seers && now.roles === open.roles ? { ...now, touched: undefined, picked: { ...now.picked, seers: undefined } } : now);

  function aListLands(open: ChannelDraft, isOlder: boolean): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    return now !== undefined && [...lostLists].some(([opening, all]) => (isOlder ? opening < open.opening : opening === open.opening) && all.some((one) => one.line === lineOf(open) && !one.list.change && one.list.roles.length > 0 && mayLand(one, live, now)));
  }

  function standsPastDoubt(open: ChannelDraft, why: unknown, of: Titles) {
    const stay = savedByKeys.current.has(open.opening);
    leftDoubts.set(lineOf(open), { kind: 'own', press: open, why: messageOf(why), of, stay, window: keepForm });
  }

  function olderLands(open: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    if (!now || (lostLists.get(open.opening) ?? []).some(({ wasHeard }) => wasHeard)) return false;
    return [...lostLists].some(([opening, all]) => opening < open.opening && all.some((one) => one.line === lineOf(open) && (one.list.change?.add ?? one.list.roles).length > 0 && mayLand(one, live, now)));
  }

  function anAddLands(open: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    return now?.hidden === true && !isBarred(open) && (lostLists.get(open.opening) ?? []).some((one) => one.line === lineOf(open) && one.list.change?.add.length === 1 && mayLand(one, live, now));
  }

  function lineLands(line: string, item: Channel): boolean {
    const live = roomNow(room);
    return [...lostLists.values()].flat().some((one) => one.line === line && mayLand(one, live, item));
  }

  const picksNothing = (open: ChannelDraft): boolean => !open.picked?.seers || !seersChanged(open);

  function landsOnHidden(open: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    const lists = [...lostLists.values()].flat().filter((one) => one.line === lineOf(open));
    if (!now?.hidden || keptIds(live, now).length > 0) return false;
    return (open.atOpen?.length ?? 0) > 0 && lists.some((one) => !(one.wasHeard && isWholeEveryone(one.list)) && mayLand(one, live, now));
  }

  function mayOpenHidden(open: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    return now !== undefined && (!open.picked?.seers || isLeftDark(open, live, now)) && landsOnHidden(open);
  }

  const landsLate = (open: ChannelDraft): boolean => mayLandLate(open) || mayOpenHidden(open) || (picksNothing(open) && aListLands(open, true));

  const partsOf = (open: ChannelDraft, here: GroupRoom, item: Channel, n?: number): Part[] =>
    channelParts(open, here, item, n).map((part) => (part.field === 'seers' ? { ...part, mayLand: () => aListLands(open, false) || anAddLands(open) || landsOnHidden(open), whyLate: (why: string) => (why === PICK_WHO ? messageOf(whyLost(lineOf(open)) ?? new Error(why)) : why) } : part));

  const isStillOut = (open: ChannelDraft, live: GroupRoom, item: Channel, n: number): boolean => orders && (picksNothing(open) || standsAside(open, live) || maySetRoles(open)) && seersOwed(open, live, item, n) === null && landsLate(open);

  const asLate = (part: Part, open: ChannelDraft): Part => ({ ...part, owed: true, isLate: true, answers: undefined, stored: () => !landsLate(open) });

  const givesRoleAgain = ({ opening, picked }: ChannelDraft, live: GroupRoom, item: Channel): boolean =>
    picked?.seers === true && (lostLists.get(opening) ?? []).some((one) => one.wasHeard && !isWholeEveryone(one.list) && mayLand(one, live, item));

  function whyBeside(form: ChannelDraft): unknown {
    const now = roomNow(room);
    const item = channelOf(now.channels, form);
    if (!item || form.picked?.seers) return undefined;
    const before = [...lostLists].flatMap(([at, all]) => (at <= form.opening ? all.filter((one) => one.line === lineOf(form)) : []));
    if (before.some((one) => (hasEndedAll(form) || one.isEnded) && isWholeEveryone(one.list) && mayLand(one, now, item))) return new Error(UNREACHED);
    if (!hasEndedAll(form) && !form.openedByOther) return undefined;
    const isOut = before.some((one) => mayLand(one, now, item));
    return isOut ? whyLost(lineOf(form)) : undefined;
  }

  function isOlderOut(form: ChannelDraft): boolean {
    const now = roomNow(room);
    const item = channelOf(now.channels, form);
    return item !== undefined && (whyBeside(form) !== undefined || (!isSpent(form, now) && ((form.stillAdds?.length ?? 0) > 0 || isNotHeld(form.tried.seers, overOf(form), now, item))) || givesRoleAgain(form, now, item) || mayStillChange(form, now, item));
  }

  function closeUnlessNews(held: ChannelDraft, of: Titles, stay: boolean, open = openNow.current) {
    const now = roomNow(room);
    const form = open && withoutGone(open, now);
    const item = channelOf(now.channels, held);
    const isHere = form !== null && (hasWholeLanded(held) ? lineOf(form) === lineOf(held) : sameOpening(form, held));
    if (!form || !isHere || !item) return;
    const kept = keptIds(now, item);
    const isHers = nameOwed(form, now, item) || cooldownOwed(form, item) || seersPicked(form) !== seersWord(kept, item.hidden) || isWaiting(form, now);
    if (isHers) return;
    if (stay || (caretNow()?.start ?? null) !== null) return form === open ? undefined : setDraft({ ...form, staysOn: true });
    tell({ whats: [], whys: [], alone: false, of, over: true });
    closeForm(form, () => null);
  }

  function isPartLanded(press: ChannelDraft, what: string): boolean {
    const live = roomNow(room);
    const item = channelOf(live.channels, press);
    if (!item) return false;
    const [field, value, shown] = what === NAME_PART ? ['name', cleanName(press.name), item.name] : ['cooldown', String(press.cooldown), String(item.cooldown ?? 0)];
    const tried = (wantedOf.current.get(press.opening) ?? press).tried.cooldown;
    return shown === value && !mayStillCome(nameAt(live, press), field, value) && (what === NAME_PART || tried.every((one) => one === press.cooldown));
  }

  function endsLanded() {
    for (const [key, { press, what, why, of }] of lostParts.current) {
      if (!isPartLanded(press, what)) continue;
      lostParts.current.delete(key);
      tell({ whats: [what], whys: [why], alone: false, of, over: true });
      const form = openNow.current;
      if (!form || !sameOpening(form, press)) continue;
      let settled: ChannelDraft = form;
      if (what === COOLDOWN_PART && form.cooldown === press.cooldown) {
        settled = { ...form, picked: { ...form.picked, cooldown: undefined }, was: { ...form.was, cooldown: press.cooldown }, tried: { ...form.tried, cooldown: [] } };
        setDraft(settled);
      }
      closeUnlessNews(press, of, savedByKeys.current.has(form.opening), settled);
    }
  }

  function notesLost(line: string, press: Press): Press {
    return {
      ...press,
      failed: (err, only) => {
        if (!refusedForSure(err) && !(err instanceof Overtaken)) lostWords.current.set(line, (lostWords.current.get(line) ?? new Set()).add(messageOf(err)));
        press.failed(err, only);
      }
    };
  }

  function watchesLost(press: ChannelDraft, told: Unsaved | null, of: Titles) {
    const line = lineOf(press);
    for (const what of [COOLDOWN_PART, NAME_PART]) {
      const key = `${what} ${line}`;
      const why = told?.whats.includes(what) ? (told.each?.[told.whats.indexOf(what)] ?? told.whys[0]) : undefined;
      if (why !== undefined && lostWords.current.get(line)?.has(why)) lostParts.current.set(key, { press, what, why, of });
      else lostParts.current.delete(key);
    }
    if (isShown.current) queueMicrotask(endsLanded);
  }

  function dropOlderDoubts(stored: ChannelDraft) {
    for (const [opening, one] of wantedOf.current)
      if (opening <= stored.opening && lineOf(one) === lineOf(stored)) wantedOf.current.set(opening, { ...one, tried: { ...one.tried, seers: [] } });
  }

  function inOpening({ opening }: ChannelDraft) {
    return (edit: (now: ChannelDraft) => ChannelDraft) => {
      const made = (now: ChannelDraft) => (hasEndedAll(now) ? withoutAll(edit(now), roomNow(room), true) : edit(now));
      const kept = wantedOf.current.get(opening);
      if (kept) wantedOf.current.set(opening, made(kept));
      setDraft((now) => (now && now.opening === opening ? made(now) : now));
    };
  }

  const isEditable = (press: ChannelDraft): boolean => {
    const item = channelOf(roomNow(room).channels, press);
    return item !== undefined && canEditChannel(item);
  };
  const isQuestionBarred = (asks: boolean): boolean => asks && !roomNow(room).perms.channels;

  const dropsBarred = (press: ChannelDraft, fields: readonly ('seers' | 'cooldown')[]) => setDraft((now) => (now && sameOpening(now, press) ? withoutBarred(now, press, fields, roomNow(room)) : now));

  const endsBarred = (press: ChannelDraft, fields: readonly ('seers' | 'cooldown')[]) => {
    dropsBarred(press, fields);
    const item = channelOf(roomNow(room).channels, press);
    if (fields.length > 0 && item && !canEditChannel(item)) closeForm(press, (now) => (now && sameOpening(now, press) ? null : now));
  };

  function showStored(sent: ChannelDraft, left: ChannelField[]) {
    const same = sameAccount();
    const inOpen = inOpening(sent);
    inOpen((now) => withStored(now, sent, left, roomNow(room), true));
    void readAgain(room).then((after) => same() && inOpen((now) => withStored(now, sent, left, after, false)));
  }

  function closeForm({ opening }: ChannelDraft, edit: (now: ChannelDraft | null) => ChannelDraft | null) {
    const before = openNow.current;
    setDraft(edit);
    if (before?.opening !== opening || openNow.current !== null) return;
    closed.add(opening);
    keepForm(null);
  }

  function showKept(press: ChannelDraft, isStored = false): ChannelDraft | null {
    const before = openNow.current;
    setDraft((now) => (now && sameOpening(now, press) ? withKept(now, roomNow(room), isStored) : now));
    const shown = openNow.current;
    const wanted = wantedOf.current.get(press.opening);
    if (wanted && shown !== before && seersPicked(wanted) === 'hidden') wantedOf.current.set(press.opening, { ...wanted, ...UNPRESSED });
    const isOpen = shown !== null && before !== null && sameOpening(before, press) && seersPicked(before) === seersPicked(press);
    const isOther = isOpen && !alikeChannel(before, press);
    asked.current = isOpen ? { shown, isOther } : null;
    return isOpen && !isOther ? shown : null;
  }

  const inRoom = (now: ChannelDraft): ChannelDraft => followed(settledOf(now), roomNow(room));

  function givesWay(form: ChannelDraft): boolean {
    const now = roomNow(room);
    const item = channelOf(now.channels, form);
    return item !== undefined && isKeptByOthers(form, now);
  }

  function asksNow(open: ChannelDraft): boolean {
    const isOpen = isShown.current && openNow.current !== null && sameOpening(openNow.current, open);
    const now = isOpen ? openNow.current : wantedOf.current.get(open.opening);
    if (!now || (!isOpen && closed.has(open.opening)) || (!(isOpen && here.current) && read.has(open.opening))) return false;
    const form = inRoom(now);
    const item = channelOf(roomNow(room).channels, form);
    if (item && (isLeftBare(form, roomNow(room), item) || (!isOpen && form.aside && isNotHeld(form.tried.seers, overOf(form), roomNow(room), item) && couldLand(form, roomNow(room), item)))) return true;
    if (isOpen && form.picked?.seers === true && form.hidSince && seersPicked(form) === 'hidden' && anAddLands(form)) return true;
    return stillAsks(form) || (!open.aside && (form.picked?.seers === 'shown' || ((form.picked?.seers === true || form.tried.seers.length > 0) && seersPicked(form) === 'hidden' && !givesWay(form))));
  }

  const showTheirs = (open: ChannelDraft) => inOpening(open)((now) => (inRoom(now).landed || (isKeptByOthers(now, roomNow(room)) && !givesWay(now)) ? withKept(inRoom(now), roomNow(room)) : withPage(withTheirs(now, roomNow(room)), roomNow(room))));

  function closeAsStored(open: ChannelDraft) {
    if (!orders || !isAsking(open)) return;
    closeForm(open, (now) => (now && sameOpening(now, open) && isAsStored(inRoom(now), open, roomNow(room)) && !isOlderOut(inRoom(now)) && !isOwnOut(open) && !asksNow(open) ? null : now));
  }

  function keepsAsking(press: ChannelDraft) {
    const form = openNow.current;
    if (!form || !sameOpening(form, press) || press.tried.seers.length === 0 || press.aside || press.picked?.seers !== true || seersPicked(press) !== 'hidden') return;
    const seen = inRoom(form);
    if (seen.asked !== true || seen.picked?.seers || seersPicked(seen) !== 'hidden' || !channelOf(roomNow(room).channels, seen)?.hidden) return;
    inOpening(press)((now) => ({ ...inRoom(now), hidSince: true, picked: { ...now.picked, seers: true } }));
  }

  function askedAgain(open: ChannelDraft) {
    const shown = openNow.current;
    if (shown && asksNow(open)) asked.current = { shown, isOther: !alikeChannel(shown, open) };
  }

  const isDeleted = (open: ChannelDraft): boolean => {
    const here = roomFollowed(server);
    return !!here && !channelOf(here.channels, open);
  };

  function doubtOf(open: ChannelDraft): unknown {
    const shown = openNow.current;
    if (!shown || !sameOpening(shown, open)) return undefined;
    const form = inRoom(shown);
    const now = roomNow(room);
    const item = channelOf(now.channels, form);
    const isStored = item !== undefined && (form.picked?.seers === true || heldOpen.has(form.opening)) && form.roles.length > 0 && seersPicked(form) === seersWord(keptIds(now, item), item.hidden);
    const isOwnOut = item !== undefined && form.heardAll === true && isOpenToAll(now, item) && aListLands(form, false);
    const isPast = isPastOwn(form, now);
    if (isPast) heldOpen.add(form.opening);
    return isOwnOut || (isStored && isOlderOut(form)) || isPast ? whyLost(lineOf(form)) : undefined;
  }

  const isPressedOffOut = (form: ChannelDraft, now: GroupRoom, item: Channel): boolean =>
    lostAdds(form).every((id) => form.pressedOff?.includes(id)) && (lostLists.get(form.opening) ?? []).some(({ list, ...one }) => !one.wasHeard && (list.roles.length > 0 ? list.roles.some((id) => form.pressedOff?.includes(id) && !form.roles.includes(id)) : !list.change && form.pressedOff?.includes(EVERYONE_OFF) && form.roles.length > 0) && mayLand({ list, ...one }, now, item));

  function isOwnOut(open: ChannelDraft): boolean {
    const live = roomNow(room);
    const now = channelOf(live.channels, open);
    const shown = openNow.current;
    return now !== undefined && (!now.hidden || heldOpen.has(open.opening)) && isPressedOffOut(shown && sameOpening(shown, open) ? shown : open, live, now);
  }

  function isPastOwn(form: ChannelDraft, now: GroupRoom): boolean {
    const item = channelOf(now.channels, form);
    const isShutOver = item?.hidden === true && shutOver.current.get(form.opening)?.presses === (form.pressedRoles?.length ?? 0);
    const isFollowed = (form.picked?.seers !== true || isShutOver) && newsOver.current.has(form.opening);
    const isShown = item?.hidden ? seersPicked(form) === 'hidden' : item !== undefined && seersPicked(form) === seersWord(keptIds(now, item));
    return item !== undefined && isFollowed && isShown && !(item.hidden && !now.perms.channels) && isPressedOffOut(form, now, item);
  }

  function followsPastDoubt(asked: ChannelDraft, isToldElse: boolean, onlyOwn = false): unknown {
    const shown = openNow.current;
    if (!orders || !shown || !sameOpening(shown, asked)) return undefined;
    const beside = whyBeside(inRoom(shown));
    if (beside !== undefined) return beside;
    if (isToldElse && !onlyOwn && shown.roles.every((id) => shown.was.roles.includes(id)) && landsOnHidden(shown)) return whyLost(lineOf(shown));
    const now = roomNow(room);
    const isPast = (form: ChannelDraft): boolean => {
      const item = channelOf(now.channels, form);
      const theirs = item ? keptIds(now, item) : [];
      if (!item) return false;
      if (form.picked?.seers || theirs.length === 0 || seersPicked(form) !== seersWord(theirs) || !mayStillChange(form, now, item)) return false;
      return heldOpen.has(asked.opening) || seersWord(theirs) !== seersWord(asked.was.roles, asked.was.hidden);
    };
    if (!(!isToldElse && (!asked.was.hidden || heldOpen.has(asked.opening)) && isPastOwn(inRoom(shown), now)) && (onlyOwn || ![shown, wantedOf.current.get(asked.opening) ?? shown].map(inRoom).some(isPast))) return undefined;
    const why = whyLost(lineOf(shown));
    if (why !== undefined) heldOpen.add(asked.opening);
    return why;
  }

  function tellDoubt(press: Press, open: ChannelDraft, why: unknown) {
    const now = roomNow(room);
    const item = channelOf(now.channels, open);
    if (!item) return;
    press.owes(partsOf(open, now, item).flatMap((part) => (part.field === 'seers' ? { ...part, owed: true, answers: undefined, stored: () => !isOlderOut(open) && !isOwnOut(open) && !olderLands(open) && !landsOnHidden(open), mayLand: () => whyBeside(open) !== undefined || aListLands(open, false) || aListLands(open, true) || anAddLands(open) || landsOnHidden(open) } : [])), true);
    press.failed(why, 'seers');
    if (isOpenToAll(now, item) && isOwnOut(open)) inOpening(open)((form) => (form.picked?.seers === 'shown' ? { ...form, picked: { ...form.picked, seers: undefined }, tried: { ...form.tried, seers: [] } } : form));
  }

  function tellComes(press: Press, open: ChannelDraft, why: unknown) {
    const now = roomNow(room);
    const item = channelOf(now.channels, open);
    if (!item) return;
    comesOver.current.set(lineOf(open), open);
    press.owes(partsOf(open, now, item).flatMap((part) => (part.field === 'seers' ? { ...part, owed: true, answers: undefined, stored: () => !mayArrive(open), mayLand: () => mayArrive(open) } : [])), true);
    press.failed(why, 'seers');
  }

  const whyAsked = (open: ChannelDraft): Error => {
    if (roomNow(room).perms.channels || (openNow.current && sameOpening(openNow.current, open))) return new Error(PICK_WHO);
    toldGone.add(open.opening);
    return new Error(NO_POWER);
  };

  function tellQuestion(press: Press, open: ChannelDraft) {
    const doubt = doubtOf(open);
    if (doubt !== undefined) return press.failed(doubt, 'seers');
    const now = openNow.current;
    const form = now && sameOpening(now, open) ? inRoom(now) : null;
    if (form && isAnswerLost(form)) press.failed(form.gave?.why, 'seers');
    else if (!isDeleted(open) && asksNow(open)) press.failed(whyAsked(open), 'seers');
    else if (!here.current && anAddLands(open)) press.failed(whyLost(lineOf(open)), 'seers');
    else press.overtaken('seers');
    if (isDeleted(open) && asksNow(open)) tellIfBarred(open, true);
    askedAgain(open);
  }

  function tellUnsent(press: Press, open: ChannelDraft, fields: readonly ChannelField[], waiting = open) {
    const now = roomNow(room);
    const item = channelOf(now.channels, open);
    const isOver = fields.includes('seers') && item !== undefined && isWaitOver(waiting, now, item);
    for (const field of fields) press.unsent(field, isOver && field === 'seers' ? NO_ROLE : NO_POWER);
    const held = wantedOf.current.get(waiting.opening);
    if (fields.includes('seers')) inOpening(waiting)((one) => withoutWait(one, now));
    const later = wantedOf.current.get(waiting.opening);
    if (isOver && later && later !== held && !later.picked?.seers) wantedOf.current.set(waiting.opening, { ...later, gone: { word: seersPicked(waiting), rest: seersPicked(later), why: new Error(NO_ROLE), closes: true } });
    if (fields.length > 0 && isDeleted(open)) endsGone(press, open);
  }

  function tellGone(press: Press, open: ChannelDraft, item: Channel, live: GroupRoom) {
    if (!open.gone) return;
    const { word, why } = open.gone;
    press.owes(partsOf(open, live, item).filter((part) => part.field === 'seers').map((part) => ({ ...asQuestion(part), value: word })), true);
    press.failed(why, 'seers');
  }

  async function dropGone(open: ChannelDraft, why: unknown) {
    const same = sameAccount();
    const inOpen = inOpening(open);
    const here = roomNow(room);
    const known = here.roles.map((role) => role.id);
    const after = open.roles.every((id) => known.includes(id)) ? await readAgain(room) : here;
    if (!same()) return;
    const without = (word: (now: ChannelDraft) => string) => (now: ChannelDraft) => {
      const left = withoutGone(now, after);
      return left === now ? now : { ...left, gone: { word: word(now), rest: seersPicked(left), why, ...(!sameOpening(now, open) && !now.picked?.seers && { closes: true }) } };
    };
    inOpen(without(() => seersPicked(open)));
    for (const { held } of allHeld<ChannelDraft>(lineOf(open))) if (!sameOpening(held, open)) inOpening(held)(without(seersPicked));
  }

  const refusedOf = (press: ChannelDraft): Map<ChannelField, unknown> => refusals.get(press) ?? new Map<ChannelField, unknown>();

  function noteUnanswered(open: ChannelDraft, err: unknown) {
    if (!refusedForSure(err)) unanswered.current.set(lineOf(open), err);
  }

  const heldBack = (open: ChannelDraft) => (part: Part): Part => {
    const isStored = () => {
      const now = roomNow(room);
      const item = channelOf(now.channels, open);
      return item !== undefined && isAllHeld(open, now, item);
    };
    return part.field === 'seers' ? { ...part, owed: true, stored: isStored } : part;
  };

  function keepsOlder(press: Press, open: ChannelDraft) {
    const err = whyLost(lineOf(open));
    if (err !== undefined) press.keeps('seers', err, PICK_WHO);
  }

  function refusalOf(press: ChannelDraft, err: unknown): Unsaved | null {
    const item = channelOf(roomNow(room).channels, press);
    const why = messageOf(err);
    return item ? { whats: [SEERS_PART], whys: [why], each: [why], alone: false, of: titled(press, item, channelTitle(item.name, item)) } : null;
  }

  function tellsRefusal(press: ChannelDraft, field: ChannelField, err: unknown, out: ChannelDraft[]) {
    const older = toldRefusals.get(lineOf(press));
    if (field === 'seers' && older && older.why !== messageOf(err)) tell({ ...older.told, over: true });
    if (field === 'seers') toldRefusals.delete(lineOf(press));
    const kept = keptIds(roomNow(room), channelOf(roomNow(room).channels, press) ?? { name: press.from } as Channel);
    const isOffToo = (one: ChannelDraft | null) => one !== null && lineOf(one) === lineOf(press) && one.opening > press.opening && one.asksWho === true && one.roles.length === 0 && press.roles.some((id) => (one.carriedIn?.includes(id) || one.pressedRoles?.includes(id)) && !kept.includes(id));
    const isLeft = field === 'seers' && !roleGone(err) && (leavesLater(press, out, null) || allHeld<ChannelDraft>(lineOf(press)).some(({ held }) => held !== press && !out.some((sent) => sameOpening(sent, held)) && isOffToo(wantedOf.current.get(held.opening) ?? held)));
    const isTold = [...refusalHears].map((hears) => hears(press, field, err, out, isLeft)).some(Boolean);
    if (isLeft && !isShown.current) dropsRefused(press, out);
    const told = refusalOf(press, err);
    const form = openNow.current;
    const isDropped = field === 'seers' && form !== null && lineOf(form) === lineOf(press) && (isOffToo(form) || press.roles.some((id) => refusedIn.get(form.opening)?.has(id)));
    if (told && !isLeft && isDropped) toldRefusals.set(lineOf(press), { told, why: messageOf(err), press, isLine: true, isSeen: true, form: form.opening });
    if (!told || !isLeft) return;
    const key = lineOf(press);
    const asks = ({ held }: { held: ChannelDraft }) => {
      const last = wantedOf.current.get(held.opening);
      return last?.asksWho === true && last.picked?.seers === true && last.roles.length === 0;
    };
    const isNoted = !isTold && !isShown.current;
    const toldIn = isNoted && isSettingsUp() ? allHeld<ChannelDraft>(key).filter(asks).map(({ held }) => held) : [];
    const isHeld = toldIn.length > 0;
    const page = !isShown.current && { page: true as const };
    toldRefusals.set(key, { told, why: messageOf(err), press, isLine: isTold || isShown.current, isRead: isNoted, ...(isHeld && { toldIn }) });
    if (isHeld) return tell({ ...QUESTION, each: [PICK_WHO], of: told.of, ...page });
    if (!isTold) tell({ ...told, ...page });
  }

  function leavesQuestion({ of, key }: { of: Titles; key: string }) {
    const refused = toldRefusals.get(key);
    if (!refused?.isAsked || refused.isRead) return;
    toldRefusals.set(key, { ...refused, isRead: true });
    const item = channelOf(roomNow(room).channels, refused.press);
    if (isSettingsUp() && !(item && canEditChannel(item))) return;
    if (isSettingsUp()) tell({ ...QUESTION, each: [PICK_WHO], of, page: true });
    else if (!refused.isSeen) tell({ ...refused.told, page: true });
  }

  const isSettingsUp = (): boolean => [...settingsUp].some((one) => one.server === server);

  function standingRefusal(key: string): Unsaved | undefined {
    const refused = toldRefusals.get(key);
    return refused?.isLine && !refused.isAsked && !refused.isRead ? refused.told : undefined;
  }

  function dropsOlderRefusal(key: string, { whats, whys, each = [] }: Unsaved) {
    const refused = toldRefusals.get(key);
    const at = whats.indexOf(SEERS_PART);
    const why = each[at] ?? whys[0];
    if (!refused || refused.isAsked || at < 0 || why === refused.why || why === PICK_WHO) return;
    toldRefusals.delete(key);
    tell({ ...refused.told, over: true });
  }

  function endsRefusalLine(held: ChannelDraft, n: number) {
    const key = lineOf(held);
    const stands = toldRefusals.get(key);
    if (stands?.until !== held || lostLists.get(held.opening)?.some((one) => one.n === n)) return;
    toldRefusals.delete(key);
    tell({ ...stands.told, over: true });
  }

  const isOverOwnSave = (open: ChannelDraft, seconds: number): boolean =>
    open.tried.cooldown.some((one) => one !== seconds) || allHeld<ChannelDraft>(lineOf(open)).some(({ held }) => sameOpening(held, open) && held.picked?.cooldown && held.cooldown !== seconds && !isDone(open, 'cooldown'));

  function noteEnded(press: ChannelDraft, field: 'seers' | 'cooldown', end: PickEnd) {
    const isSame = (now: ChannelDraft) => (field === 'cooldown' ? now.cooldown === press.cooldown : press.roles.length > 0 && (seersPicked(now) === seersPicked(press) || (end === 'refused' && !seersChanged(now))));
    inOpening(press)((now) => (now.picked?.[field] && isSame(now) ? withEnd(now, field, end) : now));
  }

  function isReplaced(press: ChannelDraft, field: ChannelField): boolean {
    const held = allHeld<ChannelDraft>(lineOf(press)).map((one) => one.held);
    return held.slice(held.indexOf(press) + 1).some((one) => one !== press && (field === 'name' ? cleanName(one.name) !== one.from && cleanName(one.name) !== cleanName(press.name) : field === 'cooldown' && one.picked?.cooldown === true && one.cooldown !== press.cooldown));
  }

  function takeLeft(open: ChannelDraft, parts: Part[]): { parts: Part[]; left: Map<ChannelField, unknown> } {
    const over = new Map([...(leftOver.get(open.opening) ?? [])].filter(([field]) => !parts.some((part) => part.field === field && part.owed)));
    if (over.size > 0) leftOver.set(open.opening, over);
    else leftOver.delete(open.opening);
    const told = (part: Part): Part => {
      const one = over.get(part.field as ChannelField);
      return one ? { ...part, value: one.value, owed: true, answers: undefined, stored: () => false } : part;
    };
    return { parts: parts.map(told), left: new Map([...over].map(([field, { err }]) => [field, err])) };
  }

  function noteRefusal(press: ChannelDraft, field: ChannelField, err: unknown, isSame: boolean, out = [press]) {
    if (refusedForSure(err) && !leftUnwritten(err) && !roleGone(err) && !aboutTheChannel(err) && (field === 'seers' || field === 'cooldown')) noteEnded(press, field, 'refused');
    if (refusedForSure(err)) inOpening(press)((now) => ({ ...now, isRefused: true }));
    if (!refusedForSure(err)) return;
    if (leftUnwritten(err)) {
      leftParts.set(press, [...(leftParts.get(press) ?? []), field]);
      const isOver = isReplaced(press, field);
      if (field !== 'seers' && !isOver && allHeld<ChannelDraft>(lineOf(press)).some(({ held }) => held !== press && sameOpening(held, press)))
        leftOver.set(press.opening, new Map(leftOver.get(press.opening)).set(field, { value: field === 'name' ? cleanName(press.name) : String(press.cooldown), err }));
      if (!isOver) setDraft((now) => (now?.onItsWay && !sameOpening(now, press) && lineOf(now) === lineOf(press) ? { ...now, isRefused: true } : now));
      else if (field === 'name') setDraft((now) => (now?.ownName && !sameOpening(now, press) && lineOf(now) === lineOf(press) ? { ...now, ownName: undefined } : now));
      tellsRefusal(press, field, err, out);
      return;
    }
    refusals.set(press, new Map([...refusedOf(press), [field, err]]));
    if (roleGone(err) && !allHeld<ChannelDraft>(lineOf(press)).some(({ held }) => held !== press && held.picked?.seers === true && !(sameOpening(held, press) && seersPicked(held) === seersPicked(press)))) setDraft((now) => (now?.onItsWay && !sameOpening(now, press) && lineOf(now) === lineOf(press) ? { ...now, isRefused: true } : now));
    if (field === 'name') ownNames.get(lineOf(press))?.delete(cleanName(press.name));
    if (field === 'cooldown' && isOutOfRange(err) && isSame) rangeWhys.set(lineOf(press), messageOf(err));
    tellsRefusal(press, field, err, out);
    if (field === 'seers' && press.savedAll) inOpening(press)((now) => (now.savedAll === press.savedAll && !now.tried.seers.includes('everyone') ? { ...now, savedAll: undefined } : now));
  }

  const laterThan = (press: ChannelDraft, n: number): ChannelDraft[] => allHeld<ChannelDraft>(lineOf(press)).flatMap(({ held, n: at }) => (at > n ? [held] : []));

  function isPickEnded(press: ChannelDraft, n: number): boolean {
    const later = laterThan(press, n);
    return isEndedByOthers(press, channelOf(roomNow(room).channels, press)) && later.length > 0 && later.every((held) => !held.picked?.seers);
  }

  const isCooldownOver = (press: ChannelDraft, n: number): boolean => isCooldownPast(lineOf(press), n) && laterThan(press, n).length > 0;

  function tellsLostNow(press: ChannelDraft, err: unknown) {
    const item = channelOf(roomNow(room).channels, press);
    if (!item || !here.current) return;
    const why = messageOf(err);
    const told: Unsaved = { whats: [SEERS_PART], whys: [why], each: [why], alone: false, of: titled(openNow.current && lineOf(openNow.current) === lineOf(press) ? openNow.current : press, item, channelTitle(item.name, item)) };
    toldLost.set(lineOf(press), told);
    tell(told);
  }

  function tellOutOfRange(now: ChannelDraft | null) {
    const live = roomNow(room);
    const item = now && channelOf(live.channels, now);
    if (!now?.onItsWay?.cooldown || now.picked?.cooldown || !item) return;
    const err = allHeld<ChannelDraft>(lineOf(now)).flatMap(({ held }) => (held.cooldown === now.cooldown && !sameOpening(held, now) ? (refusedOf(held).get('cooldown') ?? []) : [])).at(-1);
    if (!isOutOfRange(err) || !here.current || toldRange.get(lineOf(now))?.window === here) return;
    const why = messageOf(err);
    const told: Unsaved = { whats: [COOLDOWN_PART], whys: [why], each: [why], alone: false, of: titled(now, item, channelTitle(item.name, item)) };
    toldRange.set(lineOf(now), { told, window: here });
    tell(told);
  }

  const followsRefusal = useRef<(press: ChannelDraft, field: ChannelField, err: unknown, out: ChannelDraft[], leaves: boolean) => boolean>(() => false);
  useLayoutEffect(() => {
    followsRefusal.current = (press, field, err, out, leaves) => {
      if (field === 'seers' && !roleGone(err)) {
        darkens(press);
        dropsRefused(press, out);
      }
      if (field === 'name') dropsName(press);
      if (field === 'cooldown' && !isOutOfRange(err)) dropsCooldown(press);
      else if (field === 'cooldown' && openNow.current && !sameOpening(openNow.current, press) && lineOf(openNow.current) === lineOf(press)) tellOutOfRange(openNow.current);
      const told = leaves && !!openNow.current && lineOf(openNow.current) === lineOf(press) ? refusalOf(press, err) : null;
      if (told) tell(told);
      return told !== null;
    };
  });
  const followsTheirs = useRef<(line: string) => void>(() => undefined);
  useLayoutEffect(() => {
    followsTheirs.current = (line) => {
      const live = roomNow(room);
      for (const [opening, one] of wantedOf.current) if (lineOf(one) === line) wantedOf.current.set(opening, withTheirOpening(withoutAll(one, live), live));
      setDraft((now) => (now && lineOf(now) === line ? withTheirOpening(withTheirHide(withoutAll(now, live), live), live) : now));
      if (allHeld<ChannelDraft>(line).some(({ held }) => endedAlls.has(held))) darkensIf((now) => lineOf(now) === line, false);
    };
  });
  const followsStored = useRef<(press: ChannelDraft, n: number) => void>(() => undefined);
  useLayoutEffect(() => {
    followsStored.current = teachesOthers;
  });
  useLayoutEffect(() => {
    const hears = (press: ChannelDraft, field: ChannelField, err: unknown, out: ChannelDraft[], leaves: boolean) => followsRefusal.current(press, field, err, out, leaves);
    const learns = (press: ChannelDraft, n: number) => followsStored.current(press, n);
    const ends = (line: string) => followsTheirs.current(line);
    refusalHears.add(hears);
    storedHears.add(learns);
    theirsHears.add(ends);
    return () => {
      theirsHears.delete(ends);
      refusalHears.delete(hears);
      storedHears.delete(learns);
    };
  }, []);

  function noteAnswered(press: ChannelDraft, field: 'cooldown' | 'name', n: number) {
    const was = answeredAt.get(lineOf(press));
    if ((was?.[field] ?? 0) < n) answeredAt.set(lineOf(press), { ...was, [field]: n });
  }

  function withAnswered(press: ChannelDraft, n: number, item: Channel): ChannelDraft {
    const at = answeredAt.get(lineOf(press));
    return {
      ...press,
      ...(n <= (at?.name ?? 0) && { name: item.name, typed: false }),
      ...(n <= (at?.cooldown ?? 0) && { picked: { ...press.picked, cooldown: undefined }, was: { ...press.was, cooldown: press.cooldown }, tried: { ...press.tried, cooldown: [] } })
    };
  }

  function noteSent(sent: SaveOut): SaveOut {
    const key = lineOf(sent.press);
    savesOn.set(key, (savesOn.get(key) ?? new Set()).add(sent));
    const item = channelOf(roomNow(room).channels, sent.press);
    sent.mayLand = item !== undefined && wouldChange(sent, roomNow(room), item);
    return sent;
  }

  function lastSent(draft: ChannelDraft, by?: ChannelDraft, not?: ChannelDraft): SaveOut | undefined {
    return [...(savesOn.get(lineOf(draft)) ?? [])].filter((one) => one.field === 'cooldown' && one.mayLand !== false && !isCooldownPast(lineOf(draft), one.n) && (!by || sameOpening(one.press, by)) && !(not && sameOpening(one.press, not) && one.cooldown === not.cooldown)).sort((a, b) => a.n - b.n).at(-1);
  }

  function noteEnd(sent: SaveOut | undefined, err: unknown) {
    if (!sent) return;
    if (leftUnwritten(err) || err instanceof Overtaken) noteSpent(sent.press, sent.field, sent.n);
    else if (refusedForSure(err)) savesOn.get(lineOf(sent.press))?.delete(sent);
  }

  function noteSpent(press: ChannelDraft, field: ChannelField, n: number) {
    const all = savesOn.get(lineOf(press));
    for (const one of all ?? []) if (one.field === field && one.n <= n) all?.delete(one);
  }

  function mayChangeYet(press: ChannelDraft, field: 'seers' | 'cooldown', room: GroupRoom, item: Channel): boolean {
    return [...(savesOn.get(lineOf(press)) ?? [])].some((one) => one.field === field && wouldChange(one, room, item));
  }

  function isThereFor(press: ChannelDraft, field: ChannelField, sent: ChannelOwed, err: unknown, now: Channel): boolean {
    if (field !== 'seers' && field !== 'cooldown') return false;
    const live = roomNow(room);
    if (isOnPage(press, field, sent, live, now, mayChangeYet(press, field, live, now))) return true;
    const what = partsOf(press, live, now).find((part) => part.field === field)?.what;
    if (what && holdsSent(press, field, sent, live, now)) doubtedRefusals.current.set(`${field} ${lineOf(press)}`, { press, field, sent, unsaved: { whats: [what], whys: [messageOf(err)], alone: false, of: titled(press, now, channelTitle(now.name, now)) } });
    return false;
  }

  function noteStands(press: ChannelDraft, hidden: boolean) {
    if (!hidden && press.opened && seersPicked(press) === 'everyone') stoodForAll.add(press.roles);
  }

  function noteStored(field: 'seers' | 'cooldown', press: ChannelDraft, n: number) {
    if (field === 'seers') surelyRefused.delete(lineOf(press));
    noteSpent(press, field, n);
    noteEnded(press, field, 'stored');
    if (field === 'seers') endLost(lineOf(press), n);
    if (field === 'cooldown') lostCooldowns.set(lineOf(press), (lostCooldowns.get(lineOf(press)) ?? []).filter((one) => one.n > n));
    else if ((lostSeers.get(lineOf(press)) ?? Infinity) <= n) lostSeers.delete(lineOf(press));
    const told = field === 'seers' ? toldLost.get(lineOf(press)) : undefined;
    if (told) {
      toldLost.delete(lineOf(press));
      tell({ ...told, over: true });
    }
    const seen = field === 'seers' ? watched.get(lineOf(press)) : undefined;
    if (seen?.pastHide && n > seen.pastHide.n) seen.pastHide = undefined;
    for (const id of press.roles) seen?.unsure?.delete(id);
    if (field === 'seers') ownStored.set(lineOf(press), new Set([...(ownStored.get(lineOf(press)) ?? []), ...press.roles.filter((id) => !press.was.roles.includes(id))]));
    const was = storedParts.get(lineOf(press));
    if ((was?.[field]?.n ?? -1) >= n) return;
    storedParts.set(lineOf(press), { ...was, [field]: { n, press, last: Math.max(n, ...allHeld(lineOf(press)).map((one) => one.n)) } });
    if (field === 'seers' && (seersPicked(press) !== 'hidden' || channelOf(roomNow(room).channels, press)?.hidden === false)) for (const hears of storedHears) hears(press, n);
  }

  function teachesOthers(press: ChannelDraft, n: number) {
    const learns = (now: ChannelDraft) => (!sameOpening(now, press) && lineOf(now) === lineOf(press) && now.onItsWay?.seers && seersPicked(now) !== 'hidden' && n > (now.followed ?? 0) ? withStart(now, press) : now);
    const live = roomNow(room);
    const item = channelOf(live.channels, press);
    const kept = item ? keptIds(live, item) : [];
    const isAsLeft = press.roles.every((id) => kept.includes(id)) && !press.was.roles.some((id) => kept.includes(id) && !press.roles.includes(id));
    for (const opening of isAsLeft ? [] : new Set(allHeld<ChannelDraft>(lineOf(press)).map(({ held }) => held.opening))) {
      const waiting = wantedOf.current.get(opening);
      if (waiting) wantedOf.current.set(opening, learns(waiting));
    }
    setDraft((now) => {
      if (!now) return now;
      const next = learns(now);
      const isOver = next !== now && isAsLeft && item !== undefined && carriedFor(lineOf(now), item, live, now.opening).shown.seers === undefined;
      return isOver ? { ...next, onItsWay: { ...next.onItsWay, seers: undefined } } : next;
    });
  }

  function tellReplaced(press: Press, item: Channel, refused: [ChannelField, ChannelDraft][]) {
    for (const [field, sent] of refused) {
      const err = refusedOf(sent).get(field);
      const own = partsOf(sent, roomNow(room), item).filter((part) => part.field === field && !part.stored());
      if (own.length === 0) continue;
      press.owes(own.map((part) => ({ ...part, owed: true })), true);
      press.failed(err, field);
    }
  }

  async function sendAtOnce(asked: ChannelDraft, open: ChannelDraft, ended: ChannelDraft | null, item: Channel, live: GroupRoom, stay: boolean, { before, pressed, broke }: NonNullable<Turn<ChannelDraft>['leaving']>, press: Press, turn: Turn<ChannelDraft>): Promise<void> {
    if (broke?.field === 'seers') unanswered.current.set(lineOf(open), broke.err);
    const first = { press: before[0] ?? asked, pressed: pressed[0] ?? turn.pressed };
    if (broke?.field === 'seers' && endedOut.has(first.press)) noteLost(first.press, broke.err, { ...turn, late: false, pressed: first.pressed }, { roles: [] }, open.opening);
    const storedNow = storedParts.get(lineOf(open));
    const earlier = before.map((one, i) => withStood(afterStored(withoutRefused(one, live), pressed[i]?.n ?? 0, storedNow?.seers)));
    const numbers = [...pressed, turn.pressed].map(({ n }) => n);
    const over = broke ? [...before, asked].findLastIndex((one) => endedAlls.has(one) && !endedOut.has(one)) : -1;
    const { isEnded, stale } = broke ? { isEnded: endedBeforeLater(lineOf(open), [...before, asked], numbers), stale: [] } : endedAtClose(lineOf(open), [...before, asked], numbers, keptIds(live, item));
    const all = [...before.map((one, i) => ({ ...withoutStale(sameOpening(one, open) ? earlier[i]! : withGiven(earlier[i]!, live, item), stale[i] ?? []), ...(open.given && sameOpening(one, open) && { given: open.given }), refused: [...refusedOf(one).keys(), ...(i <= over || isEnded[i] || (!sameOpening(one, open) && isTakenBack(lineOf(open), pressed[i]?.n ?? 0, live, item)) ? (['seers'] as const) : [])] })), { ...withoutStale(ended ?? open, stale[before.length] ?? []), refused: [...refusedOf(asked).keys(), ...(isEnded[before.length] ? (['seers'] as const) : [])] }];
    const { owed, at, owing, askedBy, doubts, doubtsWas } = channelOwed(all, numbers, live, item, storedNow);
    const isDarkOver = open.picked?.seers === true && seersPicked(open) === 'hidden' && !sameOpening(all[at.seers ?? before.length] ?? open, open);
    if (broke && askedBy === null && !isDarkOver && owed.seers && isWholeEveryone(owed.seers) && [...before, asked].findLastIndex((one) => endedAlls.has(one)) >= (at.seers ?? 0)) {
      owed.seers = undefined;
      at.seers = undefined;
    }
    const refused = refusedOf(asked);
    const lastPick = broke ? undefined : lastSeersPick([...before, asked], numbers);
    const ofPick = lastPick?.at ?? before.length;
    const pick = ofPick === before.length ? open : earlier[ofPick] ?? open;
    const mayUndo = (one: ChannelDraft, i: number) => !sameOpening(one, pick) && isSeersPick(one) && one.roles.length > 0 && (pressed[i]?.n ?? 0) > (storedNow?.seers?.n ?? -1);
    const nOfPick = lastPick?.n ?? turn.pressed.n;
    const isCut = !broke && [...(savesOn.get(lineOf(open)) ?? [])].some((one) => one.field === 'seers' && one.n === nOfPick);
    const isPickEnded = !broke && isEnded[ofPick] === true;
    if (!broke && owed.seers) owed.seers = isPickEnded ? undefined : withoutTurned(lineOf(open), owed.seers, [...before, asked], numbers);
    if (!broke && !owed.seers) at.seers = undefined;
    const isLitAgain = lastPick?.isOverSaved === true && !isPickEnded && askedBy === null && isEnded.slice(0, ofPick).includes(true) && seersPicked(pick) !== 'everyone';
    const litAgain = isLitAgain && !owed.seers ? pick.roles.filter((id) => isLitSince(lastPick.press, id, before.filter((one, i) => isEnded[i] && sameOpening(one, pick))) && !keptIds(live, item).includes(id) && live.roles.some((role) => role.id === id)) : [];
    if (litAgain.length > 0) {
      owed.seers = { roles: withIds(keptIds(live, item), litAgain), change: { add: litAgain, remove: [] } };
      at.seers = ofPick;
      owing.seers.push(ofPick);
    }
    const isPickRefused = refusedOf(before[ofPick] ?? asked).has('seers');
    if ((!broke || broke.field === 'seers') && orders && (owed.seers === undefined || (broke ? isCut && (at.seers ?? before.length) < ofPick : at.seers !== ofPick)) && askedBy === null && !isPickRefused && isSeersPick(pick) && seersPicked(pick) === 'everyone' && (broke || (pick.opened && !isPickEnded)) && (isCut || before.slice(0, ofPick).some(mayUndo))) {
      owed.seers = seersAsked(pick, live, item);
      at.seers = ofPick;
      owing.seers.push(ofPick);
    }
    if (owed.seers === undefined && !isAnswerLost(open) && !refused.has('seers') && open.picked?.seers && seersPicked(open) === 'everyone' && isOpenToAll(live, item)) stoodForAll.add(open.roles);
    const asking = all.find((one) => one.opening === askedBy) ?? open;
    const from = (field: ChannelField): ChannelDraft => all[at[field] ?? before.length] ?? open;
    const carried = (field: ChannelField): boolean => !sameOpening(from(field), open);
    const withEarlier = (now: ChannelDraft, taken = carried) => withCarried(now, owed, taken, from('seers').opened);
    const unlit = seersPicked(withEarlier(open)) === 'hidden';
    const unsure = askedBy !== null || (unlit && carried('seers') && !!open.picked?.seers);
    const asks = orders && unsure;
    const turnOf = (field: ChannelField): SaveTurn => ({ ...turn, pressed: pressedOn(pressed[at[field] ?? pressed.length] ?? turn.pressed, field) });
    const isRefused = (field: keyof ChannelOwed) => refused.has(field) && owed[field] === undefined;
    const name = owed.name;
    const cooldown = orders && !isVoice(item) ? owed.cooldown : undefined;
    const opens = asks && owed.seers?.roles.length === 0 && !owed.seers.change;
    const seers = orders && !opens ? owed.seers : undefined;
    const waiting = owed.seers !== undefined ? undefined : [open, asked, ...before.filter((one) => !sameOpening(one, open)).reverse()].find((one) => (!orders || isWaitOver(one, live, item)) && isWaiting(one, live) && !isAllHeld(one, live, item));
    const isHeldBack = waiting !== undefined;
    const isSent = (field: ChannelField) => (field === 'seers' ? seers : cooldown) !== undefined;
    const unsent = (['seers', 'cooldown'] as const).filter((field) => (owed[field] !== undefined ? !isSent(field) : isRefused(field) || (field === 'seers' && (isHeldBack || (unsure && !orders)))));
    const landed = unsent.filter((field) => !(unsure && field === 'seers') && hasLanded(from(field), field, live, item));
    const keptBack = unsent.filter((field) => !landed.includes(field));
    const turnedDown = keptBack.filter(isRefused);
    const barred = orders ? [] : keptBack.filter((field) => !isRefused(field) && !(field === 'seers' && waiting && isWaitOver(waiting, live, item)));
    const keepsBarred = () => barred.length > 0 && isEditable(open);
    const isLanded = (field: 'seers' | 'cooldown') => landed.includes(field) && !carried(field);
    const notSent = (next: ChannelDraft): ChannelDraft => (aside || keptBack.includes('seers') ? next : { ...next, forAll: next.forAll && next.roles !== open.roles });
    const takenOff = open.roles.filter((id) => keptIds(live, item).length > 0 && !keptIds(live, item).includes(id));
    const formRoles = (roles: string[]) => {
      if (carried('seers')) return roles;
      if (open.roles.length === 0 || (at.seers === before.length && owed.seers?.change)) return open.roles;
      if (at.seers === before.length) return [...new Set([...roles, ...takenOff])];
      const stored = channelOf(roomNow(room).channels, open);
      const kept = stored ? keptIds(roomNow(room), stored) : roles;
      if (open.roles.some((id) => kept.includes(id))) return roles;
      const heard = owed.seers?.change?.add.filter((id) => keptIds(live, item).includes(id)) ?? [];
      const hers = seersPicked(from('seers')) === 'hidden' ? [] : roles.filter((id) => kept.includes(id) && !heard.includes(id));
      return [...new Set([...hers, ...takenOff])];
    };
    const takenAgain = (): string[] => open.roles.filter((id) => seers?.change?.remove.includes(id));
    const isHeld = (ids: string[]): boolean => {
      const stored = channelOf(roomNow(room).channels, open);
      return stored !== undefined && ids.every((id) => keptIds(roomNow(room), stored).includes(id));
    };
    const litOf = (): string[] => {
      if (!seers || carried('seers') || open.roles.length === 0) return open.roles;
      if (at.seers === before.length) return !seers.change && seers.roles.some((id) => !open.roles.includes(id)) ? [...new Set([...open.roles, ...seers.roles])] : open.roles;
      const stored = channelOf(roomNow(room).channels, open);
      const kept = stored ? keptIds(roomNow(room), stored) : [];
      const isHers = !seers.change || seers.change.add.some((id) => kept.includes(id) && !keptIds(live, item).includes(id));
      return isHers || kept.length === 0 || open.roles.some((id) => kept.includes(id)) ? open.roles : [...kept, ...takenAgain()];
    };
    const pageRoles = () => {
      const stored = channelOf(roomNow(room).channels, open);
      return keptIds(stored ? roomNow(room) : live, stored ?? item);
    };
    const isWhole = (now: ChannelDraft) => !!now.cleared && now.cleared !== open.cleared && now.roles.length > 0;
    const whole = (now: ChannelDraft) => ({ ...now, was: { ...now.was, roles: [...new Set([...now.was.roles.filter((id) => !now.roles.includes(id)), ...pageRoles()])] }, rests: undefined, touched: now.roles });
    const withSent = (draft: ChannelDraft, roles: string[]): ChannelDraft => {
      if (isWhole(draft)) {
        const stored = withSeers({ ...draft, rests: undefined }, roles, open.roles);
        const isAll = [roles, pageRoles()].every((ids) => seersWord(ids) === seersWord(draft.roles));
        return isAll ? { ...stored, cleared: undefined, picked: { ...stored.picked, seers: undefined } } : whole(stored);
      }
      const lit = litOf();
      if (draft.roles !== open.roles && (open.lent || isOpenToAll(live, item)) && !carried('seers')) {
        const { now, stored } = afterOut(draft, open, roomNow(room));
        return withSeers(now, stored, open.roles, unlit);
      }
      if (lit === open.roles || draft.roles !== open.roles) return withSeers(draft, formRoles(roles), open.roles, unlit);
      const stays = at.seers === before.length;
      if (stays) return { ...withSeers(draft, formRoles(roles), open.roles), roles: lit };
      return resting(draft, lit);
    };
    const resting = (next: ChannelDraft, lit: string[]): ChannelDraft => {
      const again = takenAgain();
      const now = withSeers(next, lit.filter((id) => !again.includes(id)), open.roles);
      return { ...now, roles: lit, ...(again.length > 0 ? { rests: lit } : { picked: { ...next.picked, seers: undefined } }) };
    };
    const isBehind = () => {
      if (!seers || carried('seers')) return false;
      const next = withSent(open, seers.roles);
      return seersChanged(next) || next.roles !== open.roles;
    };
    const aside = orders && (open.aside === true || isBesideLost(open, item)) && owed.seers === undefined && !unsure;
    const asksNothing = (one: ChannelDraft) => one.picked?.seers === true && seersPicked(one) === 'hidden' && isOpenToAll(live, item);
    const asideBefore = !aside && !isHeldBack && !isRefused('seers') && owed.seers === undefined && !unsure && before.some((one, i) => (one.aside || asksNothing(one) || (isTakenOff(one) && (pressed[i]?.n ?? 0) <= (storedParts.get(lineOf(open))?.seers?.n ?? -1))) && !sameOpening(one, open));
    const same = sameAccount();
    const sent = { ...open, name: name ?? open.name, cooldown: owed.cooldown ?? open.cooldown, ...(owed.seers && carried('seers') && { roles: owed.seers.roles, opened: from('seers').opened }) };
    const yields = !aside && !unsure && !isRefused('seers') && !carried('seers') && yieldsToOlder(open, live, item);
    const isLost = before.some((one, i) => (pressed[i]?.n ?? Infinity) > (storedParts.get(lineOf(open))?.seers?.n ?? -1) && !sameOpening(one, open) && one.picked?.seers && seersPicked(one) !== 'hidden' && seersPicked(one) !== seersPicked(open) && isNotHeld([seersPicked(one)], one.was.roles, live, item));
    const leavesOlder = owed.seers === undefined && yields && (isLost || isNotHeld(doubts, doubtsWas, live, item) || mayStillArrive(open, live, item));
    const answered = owed.seers === undefined && yields && !leavesOlder && isAnswered(open, live, item);
    const sendsAll = seers !== undefined && !seers.change && seers.roles.length === 0 && !unsure && isLaterEveryone(open, live);
    last.current = null;
    const { parts, left: leftBefore } = takeLeft(open, partsOf(unsure ? { ...sent, roles: open.roles, opened: open.opened } : sent, live, item).map((part) => ({
      ...part,
      by: (part.field === 'seers' && asks ? asking : from(part.field as ChannelField)).opening,
      owed: !(leavesOlder && part.field === 'seers') && (owed[part.field as keyof ChannelOwed] !== undefined || ((unsure || isHeldBack) && part.field === 'seers') || isRefused(part.field as keyof ChannelOwed)),
      answers: yields && !leavesOlder && !sendsAll && part.field === 'seers' ? PICK_WHO : undefined,
      ...(sendsAll && part.field === 'seers' && { owed: true, stored: () => false })
    })));
    const isOwnLost = orders && !unsure && owed.seers === undefined && !isRefused('seers') && (picksNothing(open) || standsAside(open, live) || maySetRoles(open)) && seersOwed(open, live, item) === null && landsLate(open);
    press.owes(waiting ? parts.map(heldBack(waiting)) : aside || asideBefore || (asks && (item.hidden || (unlit && !carried('seers')))) ? parts.map(asQuestion) : isOwnLost ? parts.map((part) => (part.field === 'seers' ? asLate(part, open) : part)) : parts);
    if (isOwnLost) keepsOlder(press, open);
    for (const [field, err] of leftBefore) press.failed(err, field);
    for (const field of landed) press.done(field);
    if (answered && !isOwnLost) press.done('seers');
    const done = (field: ChannelField) => () => (field === 'seers' && isBehind() ? press.overtaken(field) : press.done(field));
    const left: ChannelField[] = [];
    let isEndedLost = false;
    const hasEndedOut = () => seers !== undefined && isWholeEveryone(seers) && [...before, asked].findLastIndex((one) => endedAlls.has(one)) >= (at.seers ?? 0);
    const isThere = (field: ChannelField, err: unknown) => {
      const now = channelOf(roomNow(room).channels, open);
      if (unsure || !refusedForSure(err) || leftUnwritten(err) || roleGone(err) || !now) return false;
      return isThereFor(from(field), field, { seers, cooldown }, err, now);
    };
    const orLeft = (field: keyof ChannelOwed) => (err: unknown) => {
      if (field === 'seers' || field === 'cooldown') noteEnd(out[field], err);
      if (field === 'seers') noteSure(from('seers'), err, seers);
      if (isThere(field, err)) return done(field)();
      if (field === 'seers' && seers && same()) noteLost(hasEndedOut() ? ([...before, asked][at.seers ?? before.length] ?? asked) : from('seers'), err, turnOf('seers'), seers, open.opening);
      if (field === 'seers' && hasEndedOut() && (leftUnwritten(err) || !refusedForSure(err))) {
        isEndedLost = true;
        return press.overtaken(field);
      }
      if (field === 'seers' && same() && addsNew(open) && !refusedForSure(err) && !leftUnwritten(err) && !(err instanceof Overtaken) && !(err instanceof TypeError)) lostSeers.set(lineOf(open), turnOf('seers').pressed.n);
      if (field === 'cooldown' && cooldown !== undefined && !refusedForSure(err) && !leftUnwritten(err) && !(err instanceof Overtaken)) {
        if (same()) notesLostCooldown(lineOf(open), turnOf('cooldown').pressed.n, cooldown);
        if (isCooldownOver(open, turnOf('cooldown').pressed.n)) return done(field)();
      }
      if (leftUnwritten(err) || err instanceof Overtaken) left.push(field);
      if (leftUnwritten(err) && field === 'seers') dropOlderDoubts(from('seers'));
      if (err instanceof Overtaken) return press.overtaken(field);
      const why = field === 'seers' && isHiddenSince(from('seers'), err) ? asksPick : err;
      for (const n of owing[field]) if (field !== 'cooldown' || !before[n] || before[n].cooldown === owed.cooldown || !lastSent(before[n], before[n])) noteRefusal(before[n] ?? asked, field, why, same(), [...before, asked]);
      throw why;
    };
    const inOpen = inOpening(open);
    const asksPick = new Error(PICK_WHO);
    const out = {
      seers: seers && noteSent({ press: from('seers'), field: 'seers', n: turnOf('seers').pressed.n, late: true, seers }),
      cooldown: cooldown === undefined ? undefined : noteSent({ press: from('cooldown'), field: 'cooldown', n: turnOf('cooldown').pressed.n, cooldown })
    };
    const ends = await Promise.allSettled([
      undefined,
      seers &&
        whileOut(from('seers'), savedInRoom(
          server,
          setChannelRoles(server, item.name, listSent(from('seers'), seers.change && seers.roles.length === 0 && (open.picked?.seers || !carried('seers')) ? open.roles : seers.roles, live, item), item.uid, seers.change, numbered(turnOf('seers'), from('seers'))),
          () => false,
          ({ roles, hidden, seq }) => (answers(lineOf(from('seers')), turnOf('seers').pressed.n), notesAnswer(lineOf(open), seers, hidden === true), noteStands(from('seers'), hidden === true), { what: 'seers_saved', channel: item.name, uid: item.uid, roles, hidden: hidden === true, seq })
        )).then((end) => (same() && noteStored('seers', from('seers'), turnOf('seers').pressed.n), dropOlderDoubts(from('seers')), end)).then(() => {
          if (!unsure && !carried('seers') && same()) inOpen((now) => withStart(now, open));
          return asks || done('seers')();
        }, orLeft('seers')),
      cooldown !== undefined &&
        savedInRoom(
          server,
          api.setChannelCooldown(server, item.name, cooldown, item.uid, turnOf('cooldown')),
          (change) => change.what === 'channel_cooldown' && change.channel === item.name && change.cooldown === cooldown,
          ({ seq }) => ({ what: 'channel_cooldown', channel: item.name, uid: item.uid, cooldown, seq })
        ).then((end) => (same() && noteAnswered(from('cooldown'), 'cooldown', turnOf('cooldown').pressed.n), end)).then(done('cooldown'), orLeft('cooldown')),
      name !== undefined && rename(item.name, name, item.uid, turnOf('name')).then(() => same() && noteAnswered(from('name'), 'name', turnOf('name').pressed.n)).then(done('name'), orLeft('name'))
    ]);
    if (seers && !isEndedLost && ends[1].status === 'fulfilled' && !left.includes('seers')) {
      if (same()) noteStored('seers', from('seers'), turnOf('seers').pressed.n);
      press.overRefused('seers', leavesOut(from('seers')));
    }
    if (cooldown !== undefined && ends[2].status === 'fulfilled' && !left.includes('cooldown') && same()) noteStored('cooldown', from('cooldown'), turnOf('cooldown').pressed.n);
    const itemNow = channelOf(roomNow(room).channels, open);
    const isReplaced = !item.hidden && itemNow !== undefined && keptIds(roomNow(room), itemNow).length > 0 && seersWord(keptIds(roomNow(room), itemNow)) !== seersWord(keptIds(live, item));
    const isOver = asks && owed.seers === undefined && (isReplaced || (item.hidden === true && (doubts.length === 0 || read.has(open.opening)))) && !asksNow(asking);
    const takeOff = [...before, open].findLast((one) => sameOpening(one, asking) && isTakenOff(one));
    const isLeft = asks && !!seers && ends[1].status === 'fulfilled' && !left.includes('seers') && isTakenOff(asking) && isLeftToOthers(open, roomNow(room), [...ownSeers(asking), ...doubts.flatMap(idsIn), ...(seers.change?.add ?? seers.roles)]);
    const isUnasked = asks && isDeleted(open);
    const doubt = asks && owed.seers === undefined ? (doubtOf(open) ?? (isOver && !here.current && anAddLands(open) ? whyLost(lineOf(open)) : undefined)) : undefined;
    const isOpened = asks && doubt === undefined && owed.seers === undefined && takeOff !== undefined && itemNow !== undefined && isOpenedSince(takeOff, roomNow(room), itemNow);
    const comes = isOpened || ended !== null || (!asks && owed.seers === undefined && isOverOpening(open)) ? whyComes(open) : undefined;
    if (doubt !== undefined) ends[0] = { status: 'rejected', reason: doubt };
    else if (isLeft) press.done('seers');
    else if (isOver || isOpened) press.overtaken('seers');
    else if (asks && !isUnasked) ends[0] = { status: 'rejected', reason: whyAsked(open) };
    (['seers', 'seers', 'cooldown', 'name'] as const).forEach((field, i) => {
      const end = ends[i];
      if (end?.status !== 'rejected') return;
      const isAsked = i === 1 && asks && !isUnasked && !refusedForSure(end.reason) && asksNow(asking);
      press.failed(isAsked ? whyAsked(open) : end.reason, field);
      if (i === 1 && end.reason !== asksPick) noteUnanswered(open, end.reason);
    });
    if (isUnasked) endsGone(press, open, asksNow(open));
    if (leavesOlder || (waiting && keepsOlderWait(waiting, live, item))) keepsOlder(press, open);
    if (aside) tellQuestion(press, open);
    if (asideBefore) press.overtaken('seers');
    for (const field of turnedDown) press.failed(refused.get(field), field);
    tellUnsent(press, open, keptBack.filter((field) => !isRefused(field)), waiting);
    const replaced = (['seers', 'cooldown'] as const).filter((field) => refused.has(field) && owed[field] !== undefined);
    const replacedOf = (['seers', 'cooldown'] as const).flatMap((field): [ChannelField, ChannelDraft][] => {
      const one = [...before, asked].findLast((sent, i) => i > (field === 'cooldown' && open.picked?.cooldown && !asked.picked?.cooldown ? -1 : (at[field] ?? i)) && refusedOf(sent).has(field));
      return one ? [[field, one]] : [];
    });
    tellReplaced(press, item, replacedOf);
    const tellsGone = !!open.gone && ends[1].status === 'fulfilled' && (!turnedDown.includes('seers') || roleGone(refused.get('seers')));
    const staysForGone = tellsGone && !open.gone?.closes;
    if (tellsGone) tellGone(press, open, item, live);
    if (!same()) return;
    if (replaced.length > 0)
      inOpen((now) => ({
        ...now,
        instead: {
          ...now.instead,
          ...(replaced.includes('seers') && seersPicked(now) === seersPicked(open) && { seers: { refused: open.roles, sent: owed.seers } }),
          ...(replaced.includes('cooldown') && now.cooldown === open.cooldown && { cooldown: { refused: open.cooldown, sent: owed.cooldown } })
        }
      }));
    const inDoubt = (next: ChannelDraft, tried: string[], end: PromiseSettledResult<unknown>): ChannelDraft => {
      const own = (seersPicked(from('seers')) === 'hidden' ? owed.seers?.change?.remove : owed.seers?.roles) ?? [];
      const isHidden = !owed.seers?.roles.length && !!owed.seers?.change && channelOf(roomNow(room).channels, open)?.hidden === true;
      const earlier = owed.seers && (end.status === 'fulfilled' || !refusedForSure(end.reason)) ? [seersWord(own, isHidden)] : [];
      const all = [...new Set([...tried, ...doubts, ...earlier])];
      if (next.picked?.seers !== 'shown' && (open.picked?.seers || next.picked?.seers)) return { ...next, picked: { ...next.picked, seers: true }, tried: { ...next.tried, seers: all } };
      const now = channelOf(roomNow(room).channels, next);
      const kept = now && !now.hidden ? keptIds(roomNow(room), now) : [];
      const isOwnOff = next.wasShut === true && !next.pressedRoles?.length && kept.length > 0 && kept.every((id) => isOwnOrPressed(next, roomNow(room), id));
      if (isOwnOff) return { ...asksOver(next, kept), roles: [], opened: false, closed: true, picked: { ...next.picked, seers: true } };
      return { ...next, asked: true, askedAt: seenOf(now, 'seers'), picked: { ...next.picked, seers: 'shown' }, tried: { ...next.tried, seers: now && !now.hidden ? unheard(all, keptIds(roomNow(room), now)) : all } };
    };
    const [, seersEnd, cooldownEnd, nameEnd] = ends;
    const closeStored = () => !stay && leftBefore.size === 0 && turnedDown.length === 0 && !isQuestionBarred(aside) && closeAsStored(open);
    const isGone = seersEnd.status === 'rejected' && roleGone(seersEnd.reason);
    const takenOffNow = seers && sameOpening(asking, open) && !left.includes('seers') ? ownUntick(asking, live, item) : [];
    const nameStored = name !== undefined && nameEnd.status === 'fulfilled' && !left.includes('name');
    const withName = (now: ChannelDraft): ChannelDraft => {
      if (!nameStored || cleanName(now.name) !== name || mayStillCome(nameAt(live, now), 'name', name)) return now;
      return isBehind() || now.from === name ? { ...now, name, from: name, typed: false, staysOn: left.includes('seers'), isBarred: keepsBarred() } : { ...now, nameTouched: 'at rest' };
    };
    const isLater = (now: ChannelDraft) => {
      const stored = channelOf(roomNow(room).channels, now);
      return now.picked?.seers === true && !open.picked?.seers && !(now.opened && now.roles.length === 0) && !(stored && seersPicked(now) === seersWord(keptIds(roomNow(room), stored), stored.hidden));
    };
    const noted = (edit: (now: ChannelDraft) => ChannelDraft) => (now: ChannelDraft): ChannelDraft => withAddsIn(now, edit(now), [...(seers?.change?.add ?? seers?.roles ?? []), ...takenAgain()]);
    const withLater = (now: ChannelDraft) => renewed(withPickOverAll({ ...now, saved: true }, roomNow(room)), roomNow(room));
    const closeOwn = () => closeForm(open, (now) => (now && !takesBackSoon(now) && !mayOpenHidden(inRoom(now)) && ((isAnswerStored(open, now, roomNow(room)) && !isOlderOut(now)) || (sameOpening(now, open) && hasItsRole(now, roomNow(room)) && !(orders && (isWaiting(now, roomNow(room)) || stillAsks(inRoom(now)) || isAnswerLost(inRoom(now)) || isAnswerOwed(open, inRoom(now), roomNow(room)))) && !(seers && !(carried('seers') && ends[1]?.status === 'rejected' && !now.picked?.seers) && seersPicked(now) !== seersWord(now.was.roles, now.was.hidden)) && (isEndedAlone(now, roomNow(room)) || isSettled(withEarlier(now), unsure ? { ...sent, roles: open.roles, opened: open.opened } : at.seers === before.length && !carried('seers') ? { ...sent, roles: litOf() } : sent, roomNow(room))))) ? null : now));
    const isOfOthers = (['seers', 'cooldown', 'name'] as const).every((field, i) => {
      const end = ends[i + 1];
      return end?.status !== 'rejected' || (carried(field) && refusedForSure(end.reason) && !(field === 'cooldown' && isOutOfRange(end.reason)));
    });
    if (ends.some((end) => end.status === 'rejected')) {
      const isStored = (field: ChannelField) => isSent(field) && (field === 'seers' ? seersEnd : cooldownEnd).status === 'fulfilled' && !left.includes(field);
      inOpen(noted((draft) => {
        const now = withEarlier({ ...draft, saved: draft.saved || isStored('cooldown') || isStored('seers') }, (field) => field !== 'name' && carried(field) && isStored(field));
        const next =
          cooldown === undefined
            ? isLanded('cooldown')
              ? { ...now, was: { ...now.was, cooldown: open.cooldown }, tried: { ...now.tried, cooldown: [] } }
              : now
            : {
                ...now,
                was: cooldownEnd.status === 'fulfilled' ? { ...now.was, cooldown } : now.was,
                tried: { ...now.tried, cooldown: triedSince(now.tried.cooldown, cooldown, cooldownEnd) }
              };
        if (isLeft) return leftToOthers(next, roomNow(room));
        if (isOpened) return sameOpening(asking, open) && isTakenOff(next) ? asOpened(next, itemNow) : next;
        if (unsure && seersEnd.status === 'fulfilled' && takenOffNow.length > 0) return withTakenOff(next, takenOffNow, roomNow(room));
        if (unsure) return inDoubt(next, now.tried.seers, seersEnd);
        if (!seers) return isLanded('seers') ? withSeers(next, open.roles, open.roles) : isOwnLost ? putBackOver(open)(next) : notSent(next);
        if (seersEnd.status === 'fulfilled' && isLater(next)) return withLater(next);
        if (seersEnd.status === 'fulfilled') return withSent(next, seers.roles);
        if (unlit && !carried('seers')) return next;
        const again = takenAgain();
        const isRefusal = refusedForSure(seersEnd.reason);
        const isOutrun = leftUnwritten(seersEnd.reason);
        if (isRefusal && isWhole(next)) return whole(next);
        if (isRefusal && isHeld(again)) return next;
        if (!carried('seers') && at.seers !== before.length && again.length > 0) {
          const off = seers.change?.remove ?? [];
          const own = now.tried.seers.filter((word) => word !== seersWord(from('seers').roles));
          const doubtOf = (ids: string[]) => ({ ...next.tried, seers: [...own, seersWord([...new Set([...ids.filter((id) => !off.includes(id)), ...(seers.change?.add ?? [])])], channelOf(roomNow(room).channels, open)?.hidden)] });
          const lentBeside = (ids: string[]) => (seers.change?.add ?? []).filter((id) => from('seers').was.roles.includes(id) && !ids.includes(id));
          const stored = channelOf(roomNow(room).channels, open);
          const withPage = (ids: string[]) => {
            if (isOutrun) return { ...next.tried, seers: own };
            if (isRefusal) return next.tried;
            const inDoubt = doubtOf(ids);
            return ids.some((id) => again.includes(id)) ? { ...inDoubt, seers: [...inDoubt.seers, seersWord(ids)] } : inDoubt;
          };
          if (isWhole(next)) return { ...whole(next), sentOver: overOf(next), tried: withPage(pageRoles()) };
          if (seersPicked(next) !== seersPicked(open) || tickedAgain(next, open).length > 0) {
            if (seersPicked(next) === 'everyone' && isOutrun) return { ...next, stillAdds: undefined, tried: { ...next.tried, seers: own } };
            if (seersPicked(next) === 'everyone') return { ...next, tried: { ...next.tried, seers: triedSince(now.tried.seers, seersWord(from('seers').roles), seersEnd) } };
            const held = pageRoles();
            const theirs = held.filter((id) => ![...open.was.roles, ...open.roles, ...next.roles].includes(id));
            const touched = [...open.roles.filter((id) => !next.roles.includes(id)), ...next.roles.filter((id) => !open.roles.includes(id)), ...tickedAgain(next, open)];
            const isHidden = held.length === 0 && stored?.hidden === true;
            const gone = next.roles.filter((id) => open.was.roles.includes(id) && ![...held, ...again, ...touched, ...(seers.change?.add ?? [])].includes(id));
            const lent = lentBeside(held).filter((id) => !touched.includes(id));
            const lit = [...next.roles.filter((id) => !gone.includes(id) && (again.includes(id) || !lent.includes(id))), ...theirs];
            const emptied = lit.length === 0 && held.length > 0;
            if (lit.length === 0 && !emptied)
              return {
                ...next,
                roles: [],
                emptied: (isHidden || lent.length > 0) && 'by the page',
                closed: isHidden || next.closed,
                opened: !isHidden && next.closed === true,
                hidSince: isHidden,
                unhides: false,
                forAll: false,
                picked: { ...next.picked, seers: isHidden ? true : undefined },
                was: { ...next.was, roles: [], hidden: isHidden, theirs: false },
                sentOver: overOf(next),
                stillAdds: isHidden || isOutrun ? undefined : seers.change?.add.filter((id) => !held.includes(id)),
                tried: lent.length > 0 || (isHidden && seers.change?.add.length) ? withPage(held) : { ...next.tried, seers: own },
                ...(isHidden || lent.length > 0 ? { lent, given: [], touched } : { lent: undefined, given: undefined, touched: undefined })
              };
            const roles = lit;
            const was = [...new Set([...next.was.roles, ...theirs])].filter((id) => !again.includes(id) && (roles === next.roles || ![...lent, ...gone].includes(id)));
            const given = held.filter((id) => !again.includes(id) && !touched.includes(id) && roles.includes(id));
            const tried = isHidden && !seers.change?.add.length ? { ...next.tried, seers: own } : withPage(held);
            return { ...next, emptied, roles, was: { ...next.was, roles: was }, sentOver: overOf(next), tried, lent: [...lent, ...again.filter((id) => roles.includes(id) && !held.includes(id))], given, touched };
          }
          const page = pageRoles();
          const lit = [...new Set([...page, ...again])];
          return { ...next, tried: withPage(page), sentOver: overOf(next), roles: lit, rests: lit, lent: [...lentBeside(page), ...again.filter((id) => !page.includes(id))], given: page.filter((id) => !again.includes(id)), touched: undefined, was: { ...next.was, roles: page.filter((id) => !again.includes(id)), hidden: false, theirs: false } };
        }
        if (stoodForAll.has(from('seers').roles)) return { ...next, tried: withoutEveryone(next.tried) };
        return { ...next, ...(isWholeList(from('seers')) && { gave: gaveBy(from('seers'), seersEnd.reason) }), tried: { ...next.tried, seers: triedSince(now.tried.seers, seersWord(carried('seers') || at.seers !== before.length ? seers.roles : open.roles), seersEnd) } };
      }));
      inOpen(withName);
      endsBarred(open, barred);
      if (asks && !isLeft && open.picked?.seers) showKept(open, seers !== undefined && seersEnd.status === 'fulfilled');
      if (orders) showTheirs(open);
      const late = comes ?? followsPastDoubt(asked, isOwnLost || seers !== undefined || turnedDown.includes('seers'), !asks);
      if (comes !== undefined) tellComes(press, open, comes);
      else if (late !== undefined) tellDoubt(press, hasEndedOut() ? withoutAll(open, roomNow(room)) : open, late);
      if (ends.every((end, i) => i === 0 || end.status === 'fulfilled')) closeStored();
      else if (!stay && leftBefore.size === 0 && late === undefined && ends[0].status === 'fulfilled' && isOfOthers && left.every(carried) && turnedDown.length === 0 && replacedOf.length === 0 && !staysForGone && !keepsBarred()) closeOwn();
      if (left.length > 0) showStored(open, left);
      if (isGone) await dropGone(open, seersEnd.reason);
      return;
    }
    const asStored = (draft: ChannelDraft): ChannelDraft => {
      const now = withEarlier(draft, (field) => field !== 'name' && isSent(field) && carried(field) && !left.includes(field));
      const next = { ...now, was: { ...now.was, cooldown: cooldown ?? (isLanded('cooldown') ? open.cooldown : now.was.cooldown) }, tried: { seers: aside || (!owed.seers && (!open.picked?.seers || isResting(draft))) || keptBack.includes('seers') ? now.tried.seers : [], cooldown: keptBack.includes('cooldown') ? now.tried.cooldown : [] } };
      if (isLeft) return leftToOthers(next, roomNow(room));
      if (isOpened) return sameOpening(asking, open) && isTakenOff(next) ? asOpened(next, itemNow) : next;
      if (unsure) return inDoubt(next, now.tried.seers, seersEnd);
      if (isLanded('seers')) return withSeers(next, open.roles, open.roles);
      if (seers && isLater(next)) return withLater(next);
      return seers ? withSent(next, seers.roles) : isOwnLost ? putBackOver(open)(next) : notSent(next);
    };
    const isAllStored = keptBack.length === 0 && left.length === 0 && !unsure && !isBehind();
    inOpen((now) => {
      const next = carried('seers') || (open.opened && (nameStored || stoodForAll.has(open.roles))) ? withName(asStored(now)) : hiddenAfterAll(withName(asStored(now)), open, roomNow(room));
      const held = isAllStored && turnedDown.length === 0 ? { ...next, isRefused: undefined } : next;
      return isAllStored && alikeChannel(now, open) ? { ...held, saved: true } : held;
    });
    endsBarred(open, barred);
    if (aside) askedAgain(open);
    last.current = isBehind() ? null : { draft: sent, saved: keptBack.length === 0 && !tellsGone };
    if (orders) showTheirs(open);
    const late = comes ?? followsPastDoubt(asked, isOwnLost || seers !== undefined || turnedDown.includes('seers'));
    if (comes !== undefined) tellComes(press, open, comes);
    else if (late !== undefined) tellDoubt(press, hasEndedOut() ? withoutAll(open, roomNow(room)) : open, late);
    if (!stay && leftBefore.size === 0 && late === undefined && turnedDown.length === 0 && replacedOf.length === 0 && !staysForGone && !keepsBarred()) closeOwn();
    if (orders) showTheirs(open);
    if (replacedOf.length === 0 && !staysForGone) closeStored();
    if (left.length > 0) showStored(open, left);
  }

  const rename = (from: string, name: string, uid: string | undefined, turn: SaveTurn) =>
    editChannel(server, from, { name, uid }, true, turn).catch(unlessCut(turn.cut, unlessOvertaken([server, uid ?? from], ['name'], turn.pressed.n, false)));

  const settled = (open: ChannelDraft) => setSaving((now) => (now?.draft === open ? null : now));

  async function send(asked: ChannelDraft, pressed: Channel, stay: boolean, waited: boolean, press: Press, turn: Turn<ChannelDraft>): Promise<void> {
    const { cut, leaving } = turn;
    const same = sameAccount();
    const here = roomFollowed(server);
    const timesHeard = timesNameHeard(server, asked.uid ?? asked.from);
    const found = here ?? (leaving ? null : await api.groupInTime(server).catch(() => null));
    if (!same()) return;
    const live = found ?? room;
    if (waited) inOpening(asked)((now) => ({ ...followed({ ...withPickOverAll(settledOf(now), live), saved: false }, live), saved: now.saved }));
    if (leaving && orders) keepsAsking(wantedOf.current.get(asked.opening) ?? asked);
    const shut = channelOf(live.channels, asked);
    if (shut) inOpening(asked)((form) => (isLeftDark(form, live, shut) && !landsOnHidden(form) ? settledHidden(form, shut) : form));
    const allAgain = leaving && !leaving.broke && asked.lastPick && isEveryonePick(asked.lastPick.press) && asked.lastPick.n > (theirSeers.get(lineOf(asked))?.heardAt ?? -1) && asked.picked?.seers && (endedAlls.has(asked) || !isEveryonePick(asked)) ? withPickAgain(asked, asked.lastPick.press) : undefined;
    const held = withoutRefused(settledOf(allAgain ?? wantedOf.current.get(asked.opening) ?? asked), live);
    const before = shut ? leftHidden(held, live, shut, !lostLists.has(held.opening)) : held;
    const there = orders ? channelOf(live.channels, before) : undefined;
    const ended = (one: ChannelDraft) => (there ? withTakeOffEnded(one, before, live, there) : one);
    const heard = ended(before);
    if (heard !== before) {
      inOpening(asked)(ended);
      comesOver.current.set(lineOf(heard), heard);
    }
    const wanted = endedAlls.has(asked) && !allAgain ? withoutAll(heard, live) : heard;
    const known = { ...pressed, name: wanted.from };
    const item = found ? channelOf(found.channels, wanted) : known;
    if (!item) {
      if (here) {
        endsGone(press, wanted);
        if (!isBarred(wanted) || isVoice(known) || !cooldownOwed(wanted, known)) return;
        press.owes(partsOf(wanted, room, known).filter((part) => part.field === 'cooldown'));
        return press.failed(new Error(NO_POWER), 'cooldown');
      }
      press.owes(partsOf(wanted, room, known));
      return press.failed(new Error('the channel is gone'));
    }
    if (found && !here) hearChannelName(server, wanted.uid ?? wanted.from, item.name, item.save_seq, timesHeard);
    const isLost = orders && (lostSeers.get(lineOf(wanted)) ?? Infinity) < turn.pressed.n;
    const older = orders && !isVoice(item) ? lostCooldown(lineOf(wanted), turn.pressed.n) : undefined;
    const isCooldownLost = older !== undefined && !wanted.picked?.cooldown && (wanted.onItsWay?.cooldown === true || asked.cooldown === older);
    const open = withStoredNow({ ...wanted, from: item.name, name: wanted.typed ? wanted.name : item.name }, live, item, isLost, isCooldownLost ? older : undefined);
    const sentAlong = [...(isLost && !wanted.picked?.seers ? ['seers'] : []), ...(isCooldownLost ? ['cooldown'] : [])];
    if (leaving) {
      leaving.cut();
      setSaving({ stay, draft: open });
      return sendAtOnce(asked, open, heard === before ? null : before, item, live, stay, leaving, press, turn).finally(() => settled(open));
    }
    const clean = cleanName(open.name);
    const inOpen = inOpening(open);
    let drawn = open;
    let mayClose = false;
    const drawnBy = (now: ChannelDraft): ChannelDraft => (!drawn.picked?.seers && !now.picked?.seers && now.closed && now.was.hidden === true && now.roles.length === 0 ? { ...drawn, roles: [], closed: now.closed, opened: now.opened, ...(!now.picked?.cooldown && { cooldown: now.cooldown }) } : drawn);
    const close = () => closeForm(open, (now) => (now && !takesBackSoon(now) && !mayOpenHidden(inRoom(now)) && ((isAnswerStored(open, now, roomNow(room)) && !isOlderOut(now)) || (hasItsRole(now, roomNow(room)) && !(orders && (isWaiting(now, roomNow(room)) || stillAsks(inRoom(now)) || isAnswerLost(inRoom(now)) || isAnswerOwed(open, inRoom(now), roomNow(room)))) && (sameOpening(now, open) ? isEndedAlone(now, roomNow(room)) || isSettled(settledOf(now), drawnBy(now), roomNow(room)) : now.ownName !== clean && !savedByKeys.current.has(now.opening) && !now.isRefused && now.uid === open.uid && now.from === clean && untouchedChannel(now)))) ? null : now));
    if (waited) {
      const before = last.current;
      const owesName = before?.saved === true && open.typed === true && (nameOwed(open, live, item, turn.pressed.n) || mayStillCome(nameAt(room, open), 'name', clean));
      if (before && sameOpening(before.draft, open) && alikeChannel(before.draft, open) && !open.forAll && !owesName) {
        const asks = orders && (open.aside || before.beside || (before.saved && isAnswerLost(open)));
        if (!before.saved && !asks) return;
        const isOwnLost = !asks && isStillOut(open, live, item, turn.pressed.n);
        const seersOnly = asks || isOwnLost ? partsOf(open, live, item).filter((part) => part.field === 'seers') : [];
        press.owes(asks ? seersOnly.map(asQuestion) : seersOnly.map((part) => asLate(part, open)), !before.saved);
        if (isOwnLost) keepsOlder(press, open);
        if (asks) tellQuestion(press, open);
        if (!before.saved) return;
        return stay ? undefined : close();
      }
      if (!isValidName(clean)) return;
    }
    const orTried = async <T,>(sent: Promise<T>, add: (tried: Tried) => Tried, lost = (now: ChannelDraft) => now, list?: SentList): Promise<T> => {
      const field = list ? 'seers' : answered;
      const out = field === 'seers' || field === 'cooldown' ? noteSent({ press: open, field, n: turn.pressed.n, late: turn.late, ...(field === 'seers' ? { seers: list } : { cooldown: open.cooldown }) }) : undefined;
      try {
        return await sent;
      } catch (err) {
        noteEnd(out, err);
        noteSure(open, err, list);
        if (!refusedForSure(err)) inOpen((now) => withAddsIn(now, lost({ ...now, ...(answered === 'seers' && !cut.aborted && isWholeList(open) && { gave: gaveBy(open, err) }), tried: add(now.tried) }), list?.change?.add ?? []));
        if (leftUnwritten(err) && answered === 'seers') dropOlderDoubts(open);
        listLost ||= answered === 'seers' && !refusedForSure(err) && !(err instanceof Overtaken);
        const isUnsure = same() && !refusedForSure(err) && !leftUnwritten(err) && !(err instanceof Overtaken) && !(err instanceof TypeError);
        const isOver = list !== undefined && isWholeEveryone(list) && endedAlls.has(asked);
        if (list && isUnsure && isPickEnded(asked, turn.pressed.n)) throw new PickEnded();
        if (answered === 'seers') noteUnanswered(open, err);
        if (list && same()) noteLost(isOver ? asked : open, err, turn, list);
        if (field === 'cooldown' && isUnsure) {
          notesLostCooldown(lineOf(open), turn.pressed.n, open.cooldown);
          if (isCooldownOver(open, turn.pressed.n)) throw new PickEnded();
        }
        if (list && isUnsure && !isOver) {
          lostSeers.set(lineOf(open), turn.pressed.n);
          const later = laterThan(open, turn.pressed.n);
          if (turn.unheard?.() && later.every((held) => !takesAlong(held, list) && seersPicked(held) !== 'hidden')) tellsLostNow(open, err);
        }
        throw err;
      }
    };
    const turnOf = (field: ChannelField): SaveTurn => ({ ...turn, pressed: pressedOn(turn.pressed, field), broke: (err) => turn.broke?.(err, field) });
    const left: ChannelField[] = [];
    const turnedDown: ChannelField[] = [];
    const whys = new Map<ChannelField, unknown>();
    let gone: Promise<void> | undefined;
    const tells = (field: ChannelField, err: unknown) => {
      whys.set(field, err);
      if (field === 'seers') owesOwn();
      press.failed(err, field);
    };
    const owesOwn = () => {
      if ((leavesOlder || (sentSeers && !sentSeers.change && isLaterEveryone(open, live))) && seersOwed(open, live, item, turn.pressed.n) === 'send') press.owes(parts.map((part) => (part.field === 'seers' ? { ...part, owed: true, answers: undefined, stored: () => false } : part)), true);
    };
    let answered: ChannelField = 'seers';
    let listLost = false;
    let sentSeers: ChannelOwed['seers'];
    let late: unknown;
    let comes: unknown;
    let isStored = false;
    let isPartFailed = false;
    let isEndedLost = false;
    const isOnChannel = (list: ChannelOwed['seers']): boolean => {
      const now = channelOf(roomNow(room).channels, open);
      const ids = list?.change?.add ?? list?.roles ?? [];
      const hasEndedAfter = allHeld<ChannelDraft>(lineOf(open)).some(({ held, n }) => n > turn.pressed.n && endedAlls.has(held));
      return now !== undefined && hasEndedAfter && ids.length > 0 && ids.every((id) => keptIds(roomNow(room), now).includes(id));
    };
    const hasEndedOut = () => sentSeers !== undefined && isWholeEveryone(sentSeers) && endedAlls.has(asked);
    const orLeft = async (field: ChannelField, sent: () => Promise<unknown>, asksMore = false) => {
      answered = field;
      try {
        await sent();
        if (field === 'seers' && sentSeers) owesOwn();
        if (!asksMore && !(isOwnLost && field === 'seers')) press.done(field);
      } catch (err) {
        if (err instanceof PickEnded) return press.done(field);
        const quiet = err instanceof Overtaken && !cut.aborted;
        if (field === 'seers' && hasEndedOut() && (!cut.aborted || err instanceof TypeError) && (leftUnwritten(err) || !refusedForSure(err))) {
          isEndedLost = true;
          return cut.aborted ? undefined : press.overtaken('seers');
        }
        if (field === 'seers' && !cut.aborted && isOnChannel(sentSeers)) return press.done('seers');
        if (!leftUnwritten(err) && !quiet && (field === 'seers' || field === 'cooldown') && refusedForSure(err) && !aboutTheChannel(err)) {
          const now = channelOf(roomNow(room).channels, open);
          if (!now || roleGone(err) || !isThereFor(open, field, { seers: sentSeers ?? { roles: open.roles }, cooldown: open.cooldown }, err, now)) {
            noteRefusal(asked, field, err, same());
            turnedDown.push(field);
            if (field === 'cooldown' && sentAlong.includes(field)) inOpen((form) => (form.cooldown === open.cooldown ? withoutCooldown(form, now ?? item) : form));
            if (roleGone(err)) gone = dropGone(open, err);
            return tells(field, err);
          }
          return press.done(field);
        }
        noteRefusal(asked, field, err, same());
        if (field === 'seers' && isHiddenSince(open, err)) tells(field, new Error(PICK_WHO));
        if (sentAlong.includes(field) && !leftUnwritten(err) && !quiet && !cut.aborted) {
          turnedDown.push(field);
          return tells(field, err);
        }
        if (!leftUnwritten(err) && !quiet) {
          if (field === 'seers') owesOwn();
          throw err;
        }
        left.push(field);
        if (quiet) press.overtaken(field);
        else tells(field, err);
      }
    };
    const isOwed = { seers: seersOwed(open, live, item, turn.pressed.n) !== null, cooldown: !isVoice(item) && cooldownOwed(open, item) };
    const waitsBarred = (!orders || isWaitOver(open, live, item)) && isWaiting(open, live);
    const isHeldBack = waitsBarred && !isAllHeld(open, live, item);
    const unsent = (['seers', 'cooldown'] as const).filter((field) => (field === 'seers' && waitsBarred ? isHeldBack : !orders && isOwed[field] && !hasLanded(open, field, live, item)));
    const isUnsent = (field: ChannelField) => (unsent as ChannelField[]).includes(field);
    const barred = orders ? [] : unsent.filter((field) => !(field === 'seers' && isWaitOver(open, live, item)));
    const keepsBarred = () => barred.length > 0 && isEditable(open);
    const isMore = nameOwed(open, live, item, turn.pressed.n) || (!isVoice(item) && cooldownOwed(open, item));
    const unticks = orders && seersOwed(open, live, item, turn.pressed.n) === 'pick' ? ownUntick(open, live, item) : [];
    let beside = orders && isMore && seersOwed(open, live, item, turn.pressed.n) === 'pick' && unticks.length === 0;
    let aside = beside || (orders && !isHeldBack && (open.aside === true || isBesideLost(open, item)) && seersOwed(open, live, item, turn.pressed.n) === null);
    const failed = (err: unknown) => [...new Set<ChannelField>([answered, 'seers', 'cooldown', 'name'])].filter((field) => !isUnsent(field) && !whys.has(field) && !((aside || isOwnLost) && field === 'seers')).forEach((field) => press.failed(err, field));
    last.current = { draft: open, saved: false, beside };
    setSaving({ stay, draft: open });
    const { parts, left: leftBefore } = takeLeft(open, partsOf(open, live, item, turn.pressed.n));
    const isOwnLost = isStillOut(open, live, item, turn.pressed.n);
    const leavesOlder = !aside && !isHeldBack && (isOwnLost || (mayStillArrive(open, live, item) && parts.some((part) => part.answers !== undefined)));
    const asOlder = (part: Part): Part => (isOwnLost && part.field === 'seers' ? asLate(part, open) : part.answers ? { ...part, owed: false, answers: undefined } : part);
    press.owes(isHeldBack ? parts.map(heldBack(open)) : aside || (orders && unticks.length === 0 && seersOwed(open, live, item, turn.pressed.n) === 'pick') ? parts.map(asQuestion) : leavesOlder ? parts.map(asOlder) : parts);
    for (const [field, err] of leftBefore) whys.set(field, err);
    if (keepsOlderWait(open, live, item) || (leavesOlder && (!isOwnLost || seersOwed(open, live, item, turn.pressed.n) === null))) keepsOlder(press, open);
    try {
        const seers = orders && !isHeldBack ? seersOwed(open, live, item, turn.pressed.n) : null;
        if (!isHeldBack && seersOwed(open, live, item, turn.pressed.n) === null && !isAnswerLost(open) && open.picked?.seers && seersPicked(open) === 'everyone' && isOpenToAll(live, item)) stoodForAll.add(open.roles);
        if (unticks.length > 0) {
          await orLeft('seers', () => orTried(
            savedInRoom(
              server,
              setChannelRoles(server, open.from, keptIds(live, item), open.uid, { add: [], remove: unticks }, turnOf('seers')),
              () => false,
              ({ roles, hidden, seq }) => (notesAnswer(lineOf(open), { roles: [], change: { add: [], remove: unticks } }, hidden === true), { what: 'seers_saved', channel: open.from, uid: open.uid, roles, hidden: hidden === true, seq })
            ),
            (tried) => tried,
            undefined,
            { roles: keptIds(live, item), change: { add: [], remove: unticks } }
          ), true);
          if (!same()) return;
        }
        if (unticks.length > 0 && !turnedDown.includes('seers') && !left.includes('seers')) {
          const after = roomNow(room);
          const now = partsOf(open, after, channelOf(after.channels, open) ?? item, turn.pressed.n);
          noteStored('seers', open, turn.pressed.n);
          dropOlderDoubts(open);
          const isLeft = isLeftToOthers(open, after, ownSeers(open));
          inOpen((draft) => (isLeft ? leftToOthers(draft, after) : withTakenOff(draft, unticks, after)));
          if (isLeft) press.done('seers');
          else {
            press.owes(isMore ? now.map(asQuestion) : now);
            if (!isMore) throw new Error(PICK_WHO);
            beside = aside = true;
          }
        }
        if (seers === 'pick' && unticks.length === 0 && !(beside && item.hidden)) {
          drawn = showKept(open) ?? open;
        }
        if (seers === 'pick' && unticks.length === 0 && !beside) throw doubtOf(open) ?? new Error(PICK_WHO);
        if (seers !== 'pick' && !isUnsent('seers') && !aside) await orLeft('seers', async () => {
          if (seers !== 'send') return;
          sentSeers = seersAsked(open, live, item);
          const { roles: kept, change: part } = sentSeers;
          await orTried(
            whileOut(open, savedInRoom(
              server,
              setChannelRoles(server, open.from, listSent(open, kept, live, item), open.uid, part, numbered(turnOf('seers'), open)),
              () => false,
              ({ roles, hidden, seq }) => (answers(lineOf(open), turn.pressed.n), notesAnswer(lineOf(open), { roles: kept, change: part }, hidden === true), noteStands(open, hidden === true), { what: 'seers_saved', channel: open.from, uid: open.uid, roles, hidden: hidden === true, seq })
            )),
            (tried) => (seersPicked(open) === 'hidden' || stoodForAll.has(open.roles) ? tried : { ...tried, seers: [...tried.seers, seersWord(open.roles)] }),
            (now) => withLost(now, open, part, keptIds(live, item)),
            sentSeers
          );
          if (same()) noteStored('seers', open, turn.pressed.n);
          press.overRefused('seers', leavesOut(open));
          dropOlderDoubts(open);
          isStored = true;
        });
        if (!same()) return;
        if (!isEndedLost && !left.includes('seers') && seers !== 'pick' && !turnedDown.includes('seers') && !isUnsent('seers') && !aside)
          inOpen((before) => {
            const { now, stored } = seers === 'send' ? afterOut(before, open, roomNow(room)) : { now: before, stored: open.roles };
            return isOwnLost && open.picked?.seers ? putBackOver(open)(now) : (seers === null && !open.picked?.seers && (now.picked?.seers || now.tried.seers.length > 0 || lostAdds(now).length > 0) ? now : { ...withSeers(seers === 'send' ? { ...now, rests: undefined, heardAll: now.heardAll || isWholeList(open) } : now, stored, open.roles, seersPicked(open) === 'hidden' || (seers === null && now.was.hidden)), ...(seers === null && { cleared: now.cleared }) });
          });
        const itemNow = store.get(roomAtom)?.channels?.find((c) => c.name === open.from && c.uid === open.uid) ?? item;
        if (!isUnsent('cooldown') && !leftBefore.has('cooldown')) await orLeft('cooldown', async () => {
          if (!orders || isVoice(item) || !cooldownOwed(open, itemNow)) return;
          await orTried(
            savedInRoom(
              server,
              api.setChannelCooldown(server, open.from, open.cooldown, open.uid, turnOf('cooldown')),
              (change) => change.what === 'channel_cooldown' && change.channel === open.from && change.cooldown === open.cooldown,
              ({ seq }) => ({ what: 'channel_cooldown', channel: open.from, uid: open.uid, cooldown: open.cooldown, seq })
            ),
            (tried) => ({ ...tried, cooldown: [...tried.cooldown, open.cooldown] })
          );
          if (same()) {
            noteAnswered(open, 'cooldown', turn.pressed.n);
            noteStored('cooldown', open, turn.pressed.n);
          }
          isStored = true;
        });
        if (!same()) return;
        if (!left.includes('cooldown') && !turnedDown.includes('cooldown') && !isUnsent('cooldown')) inOpen((now) => ({ ...now, was: { ...now.was, cooldown: open.cooldown }, tried: { ...now.tried, cooldown: [] } }));
        if (!leftBefore.has('name')) await orLeft('name', async () => {
          const here = open.typed ? channelOf(roomFollowed(server)?.channels, open) : undefined;
          if (nameOwed(open, live, here ?? item, turn.pressed.n)) await rename(open.from, clean, open.uid, turnOf('name'));
        });
        if (![...whys.values()].some(leftUnwritten)) {
          last.current = { draft: open, saved: !isEndedLost && unsent.length === 0 && turnedDown.length === 0 && !beside && !open.gone, beside };
          if (orders && !open.opened) inOpen((now) => hiddenAfterAll(now, open, roomNow(room)));
          if (orders) showTheirs(open);
          comes = heard !== before || (sentSeers === undefined && !aside && isOverOpening(open)) ? whyComes(open) : undefined;
          late = comes ?? followsPastDoubt(asked, isOwnLost || sentSeers !== undefined || turnedDown.includes('seers'));
          if (!stay && late === undefined && turnedDown.length === 0 && (!open.gone || open.gone.closes) && !(beside && asksNow(open)) && !keepsBarred() && !isQuestionBarred(aside)) close();
          mayClose = !stay && late === undefined && turnedDown.length === 0;
        }
        if (left.length > 0 && same()) showStored(open, left);
        if (isResting(open)) last.current = null;
        if (left.includes('name')) return;
        if (!open.uid && clean !== open.from) refocus.current = caretNow() ?? typedAt.current;
        const after = roomNow(room);
        inOpen((now) => renewed(withPickOverAll({ ...now, from: clean, ...(open.typed && clean !== open.from && { nameShown: undefined }), saved: true, staysOn: left.includes('seers'), isBarred: keepsBarred(), ...(left.length + turnedDown.length === 0 && { isRefused: undefined }), ...(now.name === open.name && { name: clean, ...(open.typed && !mayStillCome(nameAt(after, now), 'name', clean) && { typed: false }) }) }, after), after));
    } catch (err) {
      if (isStored && left.length === 0 && (answered as ChannelField) === 'name' && refusedForSure(err)) inOpen((now) => ({ ...now, saved: true }));
      isPartFailed = (answered as ChannelField) !== 'seers' && !leftUnwritten(err);
      if (!cut.aborted) failed(err);
    } finally {
      if (aside && !cut.aborted) {
        keepsAsking(open);
        tellQuestion(press, drawn);
      }
      if (orders && !cut.aborted) showTheirs(open);
      if (isPartFailed) late ??= followsPastDoubt(asked, isOwnLost || sentSeers !== undefined || turnedDown.includes('seers'), true);
      if (comes !== undefined && !cut.aborted) tellComes(press, open, comes);
      else if (late !== undefined && !cut.aborted) tellDoubt(press, hasEndedOut() ? withoutAll(open, roomNow(room)) : open, late);
      if (mayClose && !cut.aborted && !isQuestionBarred(aside)) closeAsStored(open);
      if (!cut.aborted) {
        for (const [field, err] of whys) press.failed(err, field);
        if (!whys.has('seers') && late === undefined) tellStillRefused(press, wantedOf.current.get(open.opening) ?? open);
        tellUnsent(press, open, unsent);
        endsBarred(open, barred);
        if (open.gone && !whys.has('seers') && !listLost) tellGone(press, open, item, live);
      }
      await gone;
      settled(open);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    persist(false);
  }

  const savedOver = (now: ChannelDraft): boolean => now.onItsWay?.seers !== undefined && wantedOf.current.get(now.opening)?.picked?.seers === true;
  const pickedAfter = (now: ChannelDraft): ChannelDraft => (savedOver(now) ? { ...now, onItsWay: { ...now.onItsWay, seers: undefined, isPast: true } } : now);
  const typedName = (open: ChannelDraft, name: string) => {
    const mayCome = mayStillCome(nameAt(room, open), 'name', cleanName(name));
    const isMeant = name !== open.from || open.onItsWay?.name === true || (mayCome && renamedIn.current.has(open.opening));
    const isOut = saving?.draft.opening === open.opening;
    const nameTouched = isMeant ? undefined : isOut ? ('over a save' as const) : ('at rest' as const);
    return { name, typed: isMeant || isOut || mayCome, nameTouched };
  };

  const asEnded = (now: ChannelDraft): ChannelDraft => {
    const item = channelOf(room.channels, now);
    const isSaved = allHeld<ChannelDraft>(lineOf(now)).some(({ held }) => sameOpening(held, now) && isSeersPick(held) && !endedAlls.has(held));
    const isAsStored = item !== undefined && seersWord(now.roles) === seersWord(keptIds(room, item));
    return now.overEnded && isAsStored && !isSaved && now.tried.seers.length === 0 ? withoutAll(now, room, true) : now;
  };
  const keyOf = (name: string) => byName.get(name)?.uid ?? name;
  const focusRows = (add: string, names: string[]) => [
    { key: add, ids: [add] },
    ...names.map((name) => ({ key: keyOf(name), ids: [`channel-open-${name}`, `channel-drag-${name}`] }))
  ];
  const sureVoice = sure !== null && isVoice(sure);

  async function remove(item: Channel) {
    const { name, uid } = item;
    const here = samePage();
    const same = sameAccount();
    const called = followChannelName(server, name, uid);
    const key = uid ?? channelTitle(name, item);
    const titleNow = () => channelTitle(called.here() ?? called.last(), item);
    const naming = (title: string, err: unknown) => (err instanceof Unknown ? new Unknown(`delete ${title}`, new Error(err.why)) : err);
    const notDeleted = (err: unknown) => undone('deleted', key, naming(key, err), undefined, { [key]: titleNow() });
    await run(async () => {
      await presses.deleteChannel(server, name, uid).catch((err: unknown) => {
        throw naming(titleNow(), err);
      });
      if (name === channel && same() && here()) navigate(groupPath(server));
    }, 'deleted', undefined, notDeleted).finally(called.stop);
  }

  function row(name: string, reorder: ChannelReorder) {
    const item = byName.get(name);
    if (!item) return null;
    const handle = orders && <DragHandle id={`channel-drag-${name}`} {...reorder.handle(name)} />;
    const isHome = name === home;
    if (open?.from === name) {
      const onPage = withTheirsBesideOff(withTheirsWhileOut(open, listsOutOf(open), room, item), room, item);
      const clean = cleanName(open.name);
      const fault = clean === name ? '' : channelNameFault(clean, channels);
      const short = shortNameFault(fault);
      const longWords = short.length > LONG_WORDS;
      const ok = isValidName(clean) && fault === '';
      const cooldowns = COOLDOWNS.includes(open.cooldown) ? COOLDOWNS : [...COOLDOWNS, open.cooldown].sort((a, b) => a - b);
      const shown = room.roles.filter((role) => open.roles.includes(role.id));
      const stays = isHome ? `${name} stays everyone's` : null;
      const sendsSeers = saving?.draft.opening === open.opening && seersPicked(saving.draft) !== 'hidden';
      const own = open.closed && (sendsSeers || !open.was.hidden || open.tried.seers.length > 0 || keptTo(room, name).length > 0);
      const everyone = onPage.roles.length === 0 && (open.opened === true || !(item.hidden || own || (open.emptied && keptTo(room, name).length > 0)));
      const isUnlit = shown.length === 0 && !everyone;
      const canDelete = item.can_delete && !isHome && !(isVoice(item) && voiceCount === 1);
      return (
        <li
          key={keyOf(name)}
          data-channel={name}
          data-open
          {...reorder.item(name)}
          className={cn('rounded-card border border-primaryBlue bg-background', reorder.held === name && 'z-[1]')}
        >
          <form id="channel-form" onSubmit={save}>
            <div className="flex items-center gap-2.5 border-b border-primaryStroke px-2.5 py-2 slim:flex-wrap slim:gap-y-2">
              {handle}
              <span
                ref={open.fresh ? undefined : focusQuietly}
                role="heading"
                aria-level={3}
                tabIndex={-1}
                className="flex min-w-0 flex-1 text-[15px] font-semibold outline-none slim:basis-auto slim:text-[0.9375rem]"
              >
                <ChannelWord item={item} name={clean || name} />
              </span>
              <SeersMark roles={isUnlit ? keptTo(room, name) : shown} hidden={isUnlit && item.hidden} />
              {canDelete && (
                <Button
                  id="channel-delete"
                  size="sm"
                  variant="outline-danger"
                  className="gap-1 border-decrease/40 px-2 py-1 text-xs slim:ml-auto slim:px-3 slim:text-sm"
                  onClick={() => setSure(item)}
                >
                  <RiDeleteBinLine aria-hidden size={14} />
                  delete
                </Button>
              )}
            </div>
            <div className="flex flex-col gap-2.5 p-2.5">
              <div className="flex flex-col gap-1">
                <div className="relative">
                  <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-textTertiary">
                    {isVoice(item) ? <RiVolumeUpLine size={14} className="block" /> : '#'}
                  </span>
                  <input
                    id="channel-name"
                    value={shownName ?? open.name}
                    onChange={(e) => {
                      const name = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
                      const isBack = name === open.nameShown && !open.onItsWay?.name && !mayStillCome(nameAt(room, open), 'name', name);
                      if (isBack || heldBox) setHeldBox(isBack ? { opening: open.opening, name } : null);
                      setDraft({ ...open, ...typedName(open, isBack ? open.from : name) });
                    }}
                    placeholder="name"
                    maxLength={32}
                    aria-label="channel name"
                    aria-invalid={fault !== '' || undefined}
                    aria-describedby={fault ? 'channel-name-fault' : undefined}
                    disabled={!canEditChannel(item)}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    autoFocus={open.fresh}
                    onBlur={(e) => {
                      if (document.activeElement === e.currentTarget) return;
                      inName.current = null;
                      inFields.current = null;
                      if (!heldBox) return;
                      setDraft({ ...open, nameShown: undefined });
                      setHeldBox(null);
                    }}
                    onFocus={(e) => {
                      inName.current = open.opening;
                      inFields.current = open.opening;
                      if (!open.fresh || selected.current === e.currentTarget) return;
                      selected.current = e.currentTarget;
                      e.currentTarget.select();
                    }}
                    className={cn(INPUT, isVoice(item) ? 'pl-8' : 'pl-7', fault && 'border-decrease pr-8 focus:border-decrease motion-safe:animate-shake', fault && !orders && (longWords ? WHY_LONG_ROOM : WHY_ROOM))}
                  />
                  {fault && (
                    <>
                      <span id="channel-name-fault" className="sr-only">
                        {fault}
                      </span>
                      <Tooltip content={fault}>
                        <span className="absolute right-2.5 top-1/2 flex -translate-y-1/2 text-decrease">
                          <RiErrorWarningLine size={15} aria-hidden />
                        </span>
                      </Tooltip>
                      {!orders && <NameWhy words={short} className="right-7 max-w-[6.5rem]" />}
                    </>
                  )}
                </div>
              </div>
              {orders && (
                <div className="group/seers flex flex-col gap-1">
                  <div className="relative flex slim:[container-type:inline-size]">
                    <span
                      id="channel-seers-label"
                      className={cn('select-none text-xs font-semibold text-textSecondary', longWords && 'slim:[@container(max-width:11.25rem)]:invisible')}
                    >
                      who sees it
                    </span>
                    {fault && <NameWhy words={short} className={cn('right-0 max-w-[calc(100%-4.75rem)] group-has-[[data-shown]]/seers:invisible', longWords && 'slim:[@container(max-width:11.25rem)]:max-w-full')} />}
                  </div>
                  <div role="group" aria-labelledby="channel-seers-label" {...fieldsOf(open)} className="flex flex-wrap gap-1.5">
                    <TapReason id="channel-seers-everyone-why" why={stays} tapAt={FROM_LEFT} tapClassName={BESIDE_RAIL}>
                      <Button
                        id="channel-seers-everyone"
                        size="sm"
                        aria-pressed={everyone}
                        aria-disabled={isHome || undefined}
                        aria-describedby={isHome ? 'channel-seers-everyone-why' : undefined}
                        className={cn('gap-1.5 font-semibold', everyone ? 'border-primaryBlue text-primaryBlue hover:border-primaryBlue' : 'text-textTertiary')}
                        onClick={() => {
                          if (isHome || (everyone && onPage !== open)) return;
                          const kept = keptTo(room, name).length > 0;
                          const still = withLanding(open.barredAdds ? { ...open, stillAdds: [...(open.stillAdds ?? []), ...open.barredAdds] } : open);
                          const isOutOther = saving?.draft.opening === open.opening && seersPicked(saving.draft) !== 'everyone';
                          const isShown = isOpenToAll(room, item) && !open.staysOn && open.was.roles.length === 0 && open.tried.seers.length === 0 && !open.lent && !open.forAll && !mayStillAdd(still, room);
                          const isOut = saving?.draft.opening === open.opening;
                          if (everyone && !open.picked?.seers && lostAdds(open).length === 0 && newsOver.current.has(open.opening) && isOpenToAll(room, item) && isOwnOut(open)) return;
                          if (isShown && everyone && (!open.picked?.seers || (isPutBack(open, item) && !aListLands(open, false))) && !(isOut && saving.draft.picked?.seers)) return;
                          const isNewer = open.was.roles.length === 0 && (open.heardAll || open.tried.seers.length > 0 || saving?.draft.opening === open.opening) && kept;
                          const pressed = pickedAfter({ ...still, picked: { ...open.picked, seers: true }, roles: [], opened: true, asksAgain: undefined, ended: { ...open.ended, seers: undefined }, pressedOff: undefined, pressedAll: true, timesAll: (open.timesAll ?? 0) + 1, endedOver: undefined, overEnded: undefined, cleared: (open.cleared ?? 0) + 1, savedAll: undefined, gave: undefined, lent: undefined, given: undefined, touched: undefined, forAll: open.closed || item.hidden || open.hid || open.lent !== undefined || mayStillAdd(still, room) || isNewer || (isOpenToAll(room, item) && open.roles.length > 0 && open.tried.seers.length === 0) || (open.forAll && everyone), unhides: item.hidden || (open.was.hidden && kept) });
                          setDraft(open.heardAll && open.roles.length === 0 && !isOutOther && isOpenToAll(room, item) && open.tried.seers.length === 0 ? withEveryone(pressed) : pressed);
                        }}
                      >
                        <RiGlobalLine aria-hidden size={14} />
                        everyone
                      </Button>
                    </TapReason>
                    {room.roles.map((role) => {
                      const isNew = isListOut(open) && open.onPage !== undefined && open.roles.length > 0 && !onPage.roles.includes(role.id) && newlyGiven(open, keptIds(room, item)).includes(role.id);
                      const seen = isNew ? { ...open, roles: [...open.roles, role.id], was: { ...open.was, roles: [...open.was.roles, role.id] } } : withPressWhileOut(open, onPage, role.id);
                      const on = isNew || onPage.roles.includes(role.id);
                      const why = stays ?? (!reaches(room, role.perms) ? STRONGER : null);
                      return (
                        <TapReason key={role.id} id={`channel-role-${role.id}-why`} why={why} tapAt={FROM_LEFT} tapClassName={BESIDE_RAIL}>
                          <Button
                            id={`channel-role-${role.id}`}
                            data-role={role.name}
                            size="sm"
                            aria-pressed={on}
                            aria-disabled={why !== null || undefined}
                            aria-describedby={why === null ? undefined : `channel-role-${role.id}-why`}
                            className={cn('gap-1.5 font-semibold', !on && 'text-textTertiary', why !== null && 'cursor-not-allowed opacity-50')}
                            style={on ? { color: roleInk(role.color), borderColor: role.color } : undefined}
                            onClick={() => why === null && setDraft(asEnded(withOpenAgain(withOwnTakeOff((savedOver(open) ? pickedAfter : asShown)({ ...withTouched(withNoneStored(seen, room), role.id, keptIds(room, item)), gift: undefined, offOver: undefined, offFrom: on ? seersWord(keptIds(room, item), item.hidden) : undefined, asksAgain: undefined, ended: { ...open.ended, seers: undefined }, pressedAll: undefined, endedOver: undefined, overEnded: open.overEnded ?? (hasEndedAll(open) || undefined), givenSince: !on && isListOut(open) ? open.givenSince?.filter((id) => id !== role.id) : open.givenSince, pressedRoles: [...(open.pressedRoles ?? []), role.id], carriedIn: open.carriedIn?.filter((id) => id !== role.id || !refusedIn.get(open.opening)?.has(id)), answers: !on && open.asksWho ? [...(open.answers ?? []), role.id] : open.answers, pressedOff: on ? [...(open.pressedOff ?? []), role.id] : [...(open.pressedOff ?? []).filter((id) => id !== role.id), ...(everyone && !isOpenToAll(room, item) ? [EVERYONE_OFF] : [])], tapped: open.picked?.seers && !(open.isRefused && isBack(open, role.id)) ? open.tapped : true, picked: { ...open.picked, seers: true }, opened: false, forAll: false, overOut: isListOut(open), roles: on ? seen.roles.filter((id) => id !== role.id) : [...seen.roles, role.id] }), role.id, room, mayStillArrive(open, room, item)), room)))}
                          >
                            <span aria-hidden className="h-2 w-2 shrink-0" style={{ backgroundColor: role.color }} />
                            {role.name}
                          </Button>
                        </TapReason>
                      );
                    })}
                  </div>
                </div>
              )}
              {orders && !isVoice(item) && (
                <div className="flex flex-col gap-1">
                  <span id="channel-cooldown-label" className="select-none text-xs font-semibold text-textSecondary">
                    cooldown
                  </span>
                  <div
                    role="group"
                    aria-labelledby="channel-cooldown-label"
                    {...fieldsOf(open)}
                    className="grid divide-x divide-primaryStroke overflow-hidden rounded-control border border-primaryStroke"
                    style={{ gridTemplateColumns: `repeat(${cooldowns.length}, minmax(0, 1fr))` }}
                  >
                    {cooldowns.map((seconds) => (
                      <button
                        key={seconds}
                        id={`channel-cooldown-${seconds}`}
                        type="button"
                        aria-pressed={open.cooldown === seconds}
                        onClick={() => setDraft({ ...withEnd(open, 'cooldown', isOverOwnSave(open, seconds) ? 'over her own' : undefined), tappedWait: open.picked?.cooldown && !(open.isRefused && seconds === open.was.cooldown) ? open.tappedWait : true, picked: { ...open.picked, cooldown: true }, cooldown: seconds, cooldownPick: opened() })}
                        className={cn(
                          'py-1.5 text-sm font-semibold slim:min-h-10 focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue',
                          open.cooldown === seconds ? 'bg-primaryBlue/10 text-primaryBlue' : 'text-textTertiary hover:text-textPrimary'
                        )}
                      >
                        {cooldownWords(seconds)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {lineIn?.(longestLine(orders && !isHome, orders && !isVoice(item)))}
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  id="channel-cancel"
                  size="sm"
                  onClick={(e) => {
                    spendPress(e.nativeEvent);
                    setDraft(null);
                  }}
                >
                  cancel
                </Button>
                <Button ref={channelSaveRef} id="channel-save" type="submit" size="sm" variant="primary" className="text-white" onClick={(e) => spendPress(e.nativeEvent)} disabled={!ok || (saving !== null && !takenBack && sameOpening(saving.draft, open) && alikeChannel(saving.draft, open))}>
                  save
                </Button>
              </div>
            </div>
          </form>
        </li>
      );
    }
    const opens = orders || canEditChannel(item) || item.can_delete;
    const seconds = item.cooldown ?? 0;
    const body = (
      <>
        <span className="flex min-w-0 flex-1 font-semibold slim:basis-auto slim:text-[0.9375rem]">
          <ChannelWord item={item} name={name} />
        </span>
        <SeersMark roles={keptTo(room, name)} hidden={item.hidden} />
        {!isVoice(item) && (
          <span data-cooldown={seconds} className="flex shrink-0 items-center gap-1 text-xs text-textTertiary">
            <RiTimeLine aria-hidden size={14} />
            <span className="sr-only">cooldown</span>
            {cooldownWords(seconds)}
          </span>
        )}
      </>
    );
    return (
      <li
        key={keyOf(name)}
        data-channel={name}
        {...reorder.item(name)}
        className={cn(
          'flex items-center gap-2.5 rounded-card border bg-background pl-2.5 transition-[border-color] duration-150',
          reorder.held === name ? 'z-[1] border-primaryBlue' : 'border-primaryStroke',
          opens && reorder.held !== name && 'hover:bg-primaryStroke/20'
        )}
      >
        {handle}
        {opens ? (
          <button
            id={`channel-open-${name}`}
            type="button"
            aria-label={`edit ${isVoice(item) ? '' : '#'}${name}`}
            className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-2.5 text-left slim:relative slim:min-h-10 slim:flex-wrap slim:gap-y-0 slim:py-1 slim:pr-8 focus-visible:outline-none focus-visible:[&>span:first-child]:text-primaryBlue"
            onClick={() => setDraft(draftOf(item))}
          >
            {body}
            <RiArrowRightSLine aria-hidden size={16} className="shrink-0 text-textTertiary slim:absolute slim:right-2.5 slim:top-1/2 slim:-translate-y-1/2" />
          </button>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-2.5 slim:min-h-10 slim:flex-wrap slim:gap-y-0 slim:py-1">{body}</span>
        )}
      </li>
    );
  }

  return (
    <div className="[&>section]:py-4">
      <Section title="text channels" count={`${textNames.length} / ${CHANNEL_CAP}`}>
        <div className="relative">
          <ul id="manage-channels" {...textReorder.list} className="flex flex-col gap-1">
            {textReorder.order.map((name) => row(name, textReorder))}
          </ul>
          {textReorder.status}
        </div>
        {orders && (
          <TapReason id="manage-channel-add-why" why={noText} tapAt="bottom" tapClassName={BESIDE_RAIL}>
            <Button
              id="manage-channel-add"
              size="sm"
              aria-disabled={textFull || undefined}
              aria-describedby={textFull ? 'manage-channel-add-why' : undefined}
              className={cn('w-full gap-1.5 py-2 text-primaryBlue', textFull && 'cursor-not-allowed opacity-50 hover:bg-transparent')}
              disabled={adding}
              onClick={() => {
                if (!textFull) void add('text');
              }}
            >
              <RiAddLine aria-hidden size={16} />
              add channel
            </Button>
          </TapReason>
        )}
      </Section>
      <Section title="voice channels" count={`${voiceNames.length} / ${VOICE_CHANNEL_CAP}`}>
        <div className="relative">
          <ul id="manage-voice-channels" {...voiceReorder.list} className="flex flex-col gap-1">
            {voiceReorder.order.map((name) => row(name, voiceReorder))}
          </ul>
          {voiceReorder.status}
        </div>
        {orders && (
          <TapReason id="manage-voice-add-why" why={noVoice} tapAt="bottom" tapClassName={BESIDE_RAIL}>
            <Button
              id="manage-voice-add"
              size="sm"
              aria-disabled={voiceFull || undefined}
              aria-describedby={voiceFull ? 'manage-voice-add-why' : undefined}
              className={cn('w-full gap-1.5 py-2 text-primaryBlue', voiceFull && 'cursor-not-allowed opacity-50 hover:bg-transparent')}
              disabled={adding}
              onClick={() => {
                if (!voiceFull) void add('voice');
              }}
            >
              <RiAddLine aria-hidden size={16} />
              add voice channel
            </Button>
          </TapReason>
        )}
        {sure && (
          <ConfirmDialog
            id={`manage-channel-delete-${sure.name}`}
            title={`delete ${sureVoice ? '' : '#'}${sure.name}?`}
            heroIcon={RiDeleteBinLine}
            heroDanger
            message="the channel goes."
            yes="yes, delete"
            onYes={() => {
              const gone = sure;
              setSure(null);
              setDraft(null);
              void remove(gone);
            }}
            onNo={() => setSure(null)}
          />
        )}
      </Section>
      <KeepRowFocus
        lists={[focusRows('manage-channel-add', textNames), focusRows('manage-voice-add', voiceNames)]}
        open={open && keyOf(open.from)}
        hold={saving?.stay === true || sure !== null}
      />
    </div>
  );
}

type RoleField = 'name' | 'color' | 'cooldown' | keyof RolePerms;

type RoleValue = string | number | boolean;

interface RoleEdit {
  value: RoleValue;
  was: RoleValue;
  tried: RoleValue[];
}

type RoleEdits = Partial<Record<RoleField, RoleEdit>>;

interface RoleDraft {
  opening: number;
  id: string;
  edits: RoleEdits;
  fresh?: boolean;
}

type RoleShown = GroupRole & { cooldown: number };

function roleValue(role: GroupRole, field: RoleField): RoleValue {
  if (field === 'name' || field === 'color') return role[field];
  return field === 'cooldown' ? (role.cooldown ?? 0) : role.perms[field] === true;
}

function rolePart(values: [RoleField, RoleValue][]): RolePart {
  const part: Record<string, unknown> = {};
  const perms: Record<string, unknown> = {};
  for (const [field, value] of values) (field === 'name' || field === 'color' || field === 'cooldown' ? part : perms)[field] = value;
  return Object.keys(perms).length > 0 ? { ...part, perms } : part;
}

function roleWith(role: GroupRole, values: [RoleField, RoleValue][]): RoleShown {
  const { perms, ...part } = rolePart(values);
  return { ...role, cooldown: role.cooldown ?? 0, ...part, perms: { ...role.perms, ...perms } };
}

function roleSaved(done: SavedRole, now: GroupRoom, fields: RoleField[]): GroupChange {
  const { id, name, color, perms, cooldown, seq } = done;
  const held = seq === undefined ? now.roles.find((role) => role.id === id) : undefined;
  return { what: 'role', role: held ? roleWith(held, fields.map((field) => [field, roleValue(done, field)])) : { id, name, color, perms, cooldown }, seq };
}

function roleEdits(edits: RoleEdits): [RoleField, RoleEdit][] {
  return Object.entries(edits) as [RoleField, RoleEdit][];
}

type RoleOwed = [RoleField, RoleValue][];

function roleOwed(edits: RoleEdits, live: GroupRole): RoleOwed {
  return roleEdits(edits)
    .map(([field, edit]) => ({ ...edit, field, value: typeof edit.value === 'string' ? edit.value.trim() : edit.value }))
    .filter(({ field, value, was, tried }) => value !== was || mayHaveArrived(tried, roleValue(live, field), value))
    .map(({ field, value }) => [field, value]);
}

function roleParts(id: string, values: [RoleField, RoleValue][], room: GroupRoom): Part[] {
  return values.map(([field, value]) => ({
    field,
    what: field === 'name' || field === 'color' || field === 'cooldown' ? `role ${field}` : 'role powers',
    value: String(value),
    stored: () => {
      const role = roomNow(room).roles.find((one) => one.id === id);
      return role !== undefined && roleValue(role, field) === value;
    }
  }));
}

const roleEditWords = ({ edits }: RoleDraft): string => JSON.stringify(roleEdits(edits).map(([field, { value }]) => [field, value]).sort());

function freshRoleName(roles: GroupRole[]): string {
  const taken = new Set(roles.map((role) => role.name.toLowerCase()));
  if (!taken.has('new role')) return 'new role';
  let n = 2;
  while (taken.has(`new role ${n}`)) n += 1;
  return `new role ${n}`;
}

function RolesSection({ server, room, run, tell, head }: ManageProps & FieldProps & { head: HTMLElement | null }) {
  const [draft, , setDraft] = useBox<RoleDraft | null>(null);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const ownerOpening = useRef(0);
  const owner = useKeptField({
    what: 'owner role',
    takesOver: true,
    field: 'owner_role',
    room,
    read: ownerRoleOf,
    alike: alikeWords,
    tell,
    fits: hasWords,
    send: (name, turn) =>
      savedInRoom(
        server,
        api.renameOwnerRole(server, name.trim(), turn),
        (change, saved) => change.what === 'owner_role' && change.name === saved.name,
        ({ name, seq }) => ({ what: 'owner_role', name, seq })
      )
  });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [sure, setSure] = useState<{ id: string; same: () => boolean } | null>(null);
  const selected = useRef<HTMLInputElement | null>(null);
  const drilled = useRef<Drill | null>(null);
  const full = room.roles.length >= ROLE_CAP;
  const ownerRole = ownerRoleOf(room);
  const openRole = draft === null ? undefined : room.roles.find((role) => role.id === draft.id);
  const open = openRole ? draft : null;
  const last = useRef<{ id: string; owed: string; saved: boolean } | null>(null);
  const wantedOf = useRef(new Map<number, RoleDraft>());
  const editing = open !== null || ownerOpen;
  const was = useRef(editing);
  const scroller = () => head?.closest<HTMLElement>('[role="tabpanel"]') ?? null;
  const shown = open && openRole ? roleWith(openRole, roleEdits(open.edits).map(([field, edit]) => [field, edit.value])) : null;
  const mayWrite = !!openRole && !!shown && reaches(room, openRole.perms) && reaches(room, shown.perms);
  const asking = mayWrite && sure?.id === open?.id ? sure : null;
  if (sure && !asking) setSure(null);
  const roleDirty = !!open && !!openRole && roleOwed(open.edits, openRole).length > 0;
  const saveRef = useSaveShortcut({
    dirty: ownerOpen ? owner.changed || owner.untouched : roleDirty,
    enabled: editing,
    press: false,
    save: () => (ownerOpen ? persistOwner(true) : persistRole(true))
  });

  function drill(from: string) {
    drilled.current = drillIn(scroller(), from);
  }

  function back() {
    setDraft(null);
    openOwner(false);
  }

  function openOwner(on: boolean) {
    ownerOpening.current = opened();
    owner.reset();
    setOwnerOpen(on);
  }

  useLayoutEffect(() => onAccountLeft(() => setSure(null)), []);

  useLayoutEffect(() => {
    if (editing === was.current) return;
    was.current = editing;
    if (editing) return;
    const from = drillOut(head?.closest<HTMLElement>('[role="tabpanel"]') ?? null, drilled.current);
    drilled.current = null;
    if (from && focusNowhere()) focusQuietly(document.getElementById(from));
  }, [editing, head]);

  async function add() {
    setAdding(true);
    try {
      await run(async () => {
        const made = await presses.createRole(server, {
          name: freshRoleName(room.roles),
          color: COLORS[0],
          perms: NO_PERMS,
          channels: [],
          cooldown: 0
        });
        if (was.current) return;
        drill('role-add');
        openOwner(false);
        setDraft({ opening: opened(), id: made.id, edits: {}, fresh: true });
      }, 'added', 'role');
    } finally {
      setAdding(false);
    }
  }

  function change(field: RoleField, value: RoleValue) {
    setDraft((now) => {
      if (!now || !openRole) return now;
      const before = now.edits[field] ?? { was: roleValue(openRole, field), tried: [] };
      const { [field]: _, ...others } = now.edits;
      const undone = field !== 'name' && value === before.was && before.tried.length === 0;
      return { ...now, edits: undone ? others : { ...others, [field]: { ...before, value } } };
    });
  }

  function persistRole(stay: boolean) {
    if (!open || !shown?.name.trim()) return;
    const same = sameAccount();
    wantedOf.current.set(open.opening, open);
    const pressed = roleEdits(open.edits).map(([field, { value }]): [RoleField, RoleValue] => [field, typeof value === 'string' ? value.trim() : value]);
    void saveInTurn(turnKey(server, `role ${open.id}`), (unsaved, by) => tell(unsaved && { ...unsaved, role: open.id }, by), roleParts(open.id, pressed, room), open.opening, (press, waited, turn: Turn<RoleOwed>) =>
      same() ? send(open, stay, waited, press, turn) : Promise.resolve(), {
        holds: () => {
          const role = roomNow(room).roles.find((one) => one.id === open.id);
          return role ? roleOwed((wantedOf.current.get(open.opening) ?? open).edits, role) : [];
        },
        seen: () => seenOf(roomNow(room), `role:${open.id}`)
      }
    );
  }

  async function send(asked: RoleDraft, stay: boolean, waited: boolean, press: Press, turn: Turn<RoleOwed>) {
    const { cut, leaving } = turn;
    const live = roomNow(room);
    const open = wantedOf.current.get(asked.opening) ?? asked;
    const openRole = live.roles.find((role) => role.id === open.id);
    if (!openRole) return press.gone();
    const mine = roleOwed(open.edits, openRole);
    const owed = [...new Map([...(leaving?.before ?? []), mine].flat())];
    const older = leaving?.before.flatMap((values, i) => values.filter(([field]) => !mine.some(([own]) => own === field)).map(([field]) => [field, leaving.pressed[i] ?? turn.pressed] as const));
    const words = JSON.stringify(owed);
    const sent = new Map(owed);
    const picked = roleEditWords(open);
    const close = () => setDraft((now) => (now && sameOpening(now, open) && roleEditWords(now) === picked ? null : now));
    if (waited) {
      const before = last.current;
      const known = !leaving && before?.id === open.id && before.owed === words;
      if (known && !before.saved && owed.length > 0) return;
      if (known || owed.length === 0) {
        press.owes([]);
        return stay ? undefined : close();
      }
      if (sent.get('name') === '') return;
    }
    leaving?.cut();
    const inOpen = (edit: (field: RoleField, now: RoleEdit) => RoleEdit | null) => {
      const edited = (now: RoleDraft): RoleDraft => {
        const edits = roleEdits(now.edits).map(([field, one]) => [field, sent.has(field) ? edit(field, one) : one] as const);
        return { ...now, edits: Object.fromEntries(edits.filter(([, one]) => one !== null)) };
      };
      const kept = wantedOf.current.get(open.opening);
      if (kept) wantedOf.current.set(open.opening, edited(kept));
      setDraft((now) => (now && sameOpening(now, open) ? edited(now) : now));
    };
    const notWritten = (left: string[], err: unknown) => {
      press.owes(roleParts(open.id, owed.filter(([field]) => left.includes(field)), room));
      press.failed(err);
      inOpen((field, now) => (now.value === sent.get(field) ? null : { ...now, was: sent.get(field)!, tried: [] }));
      void readAgain(room);
    };
    last.current = { id: open.id, owed: words, saved: false };
    inOpen((field, now) => ({ ...now, tried: [...now.tried, sent.get(field)!] }));
    press.owes(roleParts(open.id, owed, room));
    try {
      if (owed.length > 0) {
        const { name, color, perms, cooldown, channels = [] } = roleWith(openRole, owed);
        const seen = new Set((live.channels ?? []).map((item) => item.name));
        let saved: SavedRole;
        try {
          saved = await savedInRoom(
            server,
            api.saveRole(server, open.id, rolePart(owed), { name, color, perms, cooldown, channels: channels.filter((one) => seen.has(one)) }, turn, older && Object.fromEntries(older)),
            (change, done) => change.what === 'role' && change.role.id === done.id && owed.every(([field]) => roleValue(change.role as GroupRole, field) === roleValue(done, field)),
            (done, now) => roleSaved(done, now, owed.map(([field]) => field))
          );
        } catch (err) {
          if (cut.aborted) return;
          if (leftUnwritten(err)) return notWritten(owed.map(([field]) => field), err);
          if (refusedForSure(err)) inOpen((_, now) => ({ ...now, tried: now.tried.slice(0, -1) }));
          throw err;
        }
        const { left = [] } = saved;
        if (left.length > 0) return notWritten(left, new Error(LEFT_WORDS));
        last.current = { id: open.id, owed: words, saved: true };
        press.owes([]);
        if (!stay) close();
        inOpen((field, now) => (now.value === sent.get(field) && (field !== 'name' || saved.name === now.value) ? null : { ...now, was: sent.get(field)!, tried: [] }));
      } else if (!stay) close();
    } catch (err) {
      press.failed(err);
    }
  }

  function persistOwner(stay: boolean) {
    const opening = ownerOpening.current;
    const close = () => ownerOpening.current === opening && openOwner(false);
    if (owner.value.trim() && !owner.follow(close)) owner.save(stay ? undefined : close);
  }

  function save(e: FormEvent) {
    e.preventDefault();
    persistRole(false);
  }

  function saveOwner(e: FormEvent) {
    e.preventDefault();
    persistOwner(false);
  }

  async function remove() {
    if (!open || removing) return;
    setRemoving(true);
    try {
      await run(async () => {
        await presses.deleteRole(server, open.id);
        setDraft((now) => (now?.id === open.id ? null : now));
      }, 'deleted', 'role', undefined, { press: `delete role ${open.id}`, named: `role ${openRole?.name ?? ''} not deleted`, about: { role: open.id } });
    } finally {
      setRemoving(false);
    }
  }

  const keeper = (
    <KeepRowFocus
      key="focus"
      lists={[
        [
          { key: 'role-add', ids: ['role-add'] },
          { key: 'owner', ids: ['role-row-owner'] },
          ...room.roles.map((role) => ({ key: role.id, ids: [`role-row-${role.id}`] }))
        ]
      ]}
      open={ownerOpen ? 'owner' : open && (!open.fresh || full) ? open.id : null}
      hold={asking !== null}
    />
  );
  const slot = (node: ReactNode) =>
    head
      ? createPortal(
          <div data-slim className="contents">
            {node}
          </div>,
          head
        )
      : node;
  const backButton = (
    <Tooltip content="back">
      <button id="role-back" type="button" aria-label="back" onClick={back} className={ROLE_BACK}>
        <RiArrowLeftLine aria-hidden size={18} />
      </button>
    </Tooltip>
  );
  const footer = (cancelId: string, saveId: string, canSave: boolean) => (
    <div className="flex items-center justify-end gap-1.5">
      <Button
        id={cancelId}
        size="sm"
        onClick={(e) => {
          spendPress(e.nativeEvent);
          back();
        }}
      >
        cancel
      </Button>
      <Button ref={saveRef} id={saveId} type="submit" size="sm" variant="primary" className="text-white" onClick={(e) => spendPress(e.nativeEvent)} disabled={!canSave}>
        save
      </Button>
    </div>
  );

  if (ownerOpen) {
    return (
      <>
        {slot(
          <div id="role-head" data-owner className={ROLE_HEAD}>
            {backButton}
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <h2 ref={focusQuietly} id="role-title" tabIndex={-1} className={cn(ROLE_TITLE, 'border-primaryBlue text-primaryBlue')}>
                <RiVipCrownLine aria-hidden size={18} className="shrink-0" />
                <span className="truncate">{owner.value.trim() || ownerRole}</span>
              </h2>
              <TapReason why={OWNER_POWERS} tapAt="bottom" tapClassName={BESIDE_RAIL}>
                <span
                  role="img"
                  aria-label={OWNER_POWERS}
                  tabIndex={0}
                  className="flex shrink-0 text-textTertiary outline-none hover:text-textPrimary focus-visible:text-textPrimary"
                >
                  <RiLockLine aria-hidden size={14} />
                </span>
              </TapReason>
            </span>
          </div>
        )}
        <form id="owner-role-form" data-role={ownerRole} data-owner onSubmit={saveOwner} className={ROLE_BODY}>
          <div className={ROLE_FIELD}>
            <label htmlFor="owner-role-name" className={ROLE_LABEL}>
              name
            </label>
            <input
              id="owner-role-name"
              value={owner.value}
              onChange={(e) => owner.type(e.target.value)}
              onFocus={owner.hold}
              onBlur={owner.leave}
              placeholder="role"
              maxLength={32}
              aria-label="owner role name"
              className={cn(INPUT, 'min-w-0')}
            />
          </div>
          <div className={ROLE_FIELD}>
            <span id="owner-role-powers-label" className={ROLE_LABEL}>
              powers
            </span>
            <div role="group" aria-labelledby="owner-role-powers-label" className={TILE_GRID}>
              {POWERS.map((power, i) => (
                <PowerTile key={power.key} power={power} id={`owner-role-perm-${power.key}`} on locked className={TILE_SPAN[i]} />
              ))}
            </div>
          </div>
          {footer('owner-role-cancel', 'owner-role-save', !!owner.value.trim() && !owner.following)}
        </form>
        {keeper}
      </>
    );
  }

  if (open && openRole && shown) {
    const noDelete = removing || mayWrite ? null : STRONGER;
    const custom = !SWATCHES.includes(shown.color.toLowerCase());
    const cooldowns = COOLDOWNS.includes(shown.cooldown) ? COOLDOWNS : [...COOLDOWNS, shown.cooldown].sort((a, b) => a - b);
    return (
      <>
        {slot(
          <div id="role-head" className={ROLE_HEAD}>
            {backButton}
            <h2 ref={open.fresh ? undefined : focusQuietly} id="role-title" tabIndex={-1} className={cn(ROLE_TITLE, 'flex-1 slim:basis-auto')} style={{ borderColor: shown.color }}>
              <span className="truncate">{shown.name.trim() || openRole.name}</span>
            </h2>
            <TapReason id="role-delete-why" why={noDelete} tapAt="bottom" tapClassName={BESIDE_RAIL}>
              <Button
                id="role-delete"
                size="sm"
                variant="outline-danger"
                className={cn(
                  'shrink-0 gap-1 border-decrease/40 px-2 py-1 text-xs slim:ml-auto slim:px-3 slim:text-sm',
                  noDelete && 'cursor-not-allowed opacity-50 hover:border-decrease hover:bg-transparent active:scale-100'
                )}
                disabled={removing}
                aria-disabled={noDelete !== null || undefined}
                aria-describedby={noDelete === null ? undefined : 'role-delete-why'}
                onClick={(e) => {
                  if (noDelete !== null) return;
                  focusQuietly(e.currentTarget);
                  setSure({ id: open.id, same: sameAccount() });
                }}
              >
                <RiDeleteBinLine aria-hidden size={14} />
                delete
              </Button>
            </TapReason>
          </div>
        )}
        <form id="role-form" data-role={openRole.name} onSubmit={save} className={ROLE_BODY}>
          <div className={ROLE_FIELD}>
            <label htmlFor="role-name" className={ROLE_LABEL}>
              name
            </label>
            <div className="flex items-center gap-2 slim:flex-wrap">
              <input
                id="role-name"
                value={shown.name}
                onChange={(e) => change('name', e.target.value)}
                placeholder="role"
                maxLength={32}
                aria-label="role name"
                autoFocus={open.fresh}
                onFocus={(e) => {
                  if (!open.fresh || selected.current === e.currentTarget) return;
                  selected.current = e.currentTarget;
                  e.currentTarget.select();
                }}
                className={cn(INPUT, 'min-w-0 flex-1 slim:basis-32')}
              />
              <div role="group" aria-label="colour" className="flex shrink-0 items-center gap-1">
                {SWATCHES.map((swatch) => {
                  const on = swatch === shown.color.toLowerCase();
                  return (
                    <Tooltip key={swatch} content={swatch}>
                      <button
                        type="button"
                        aria-label={swatch}
                        aria-pressed={on}
                        onClick={() => change('color', swatch)}
                        style={{ backgroundColor: swatch }}
                        className={cn(SWATCH, on ? SWATCH_ON : 'border-transparent')}
                      />
                    </Tooltip>
                  );
                })}
                <Tooltip content="any colour">
                  <label
                    className={cn(
                      SWATCH,
                      'relative flex cursor-pointer items-center justify-center text-textTertiary focus-within:outline focus-within:outline-1 focus-within:outline-primaryBlue',
                      custom ? SWATCH_ON : 'border-dashed border-secondaryStroke hover:text-textPrimary'
                    )}
                    style={custom ? { backgroundColor: shown.color } : undefined}
                  >
                    {!custom && <RiPaletteLine aria-hidden size={15} />}
                    <input
                      id="role-color"
                      type="color"
                      value={shown.color}
                      onChange={(e) => change('color', e.target.value)}
                      aria-label="any colour"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0 slim:-top-[7px] slim:h-10"
                    />
                  </label>
                </Tooltip>
              </div>
            </div>
          </div>
          <div className={ROLE_FIELD}>
            <span id="role-powers-label" className={ROLE_LABEL}>
              powers
            </span>
            <div role="group" aria-labelledby="role-powers-label" className={TILE_GRID}>
              {POWERS.map((power, i) => {
                const on = shown.perms[power.key] === true;
                return (
                  <PowerTile
                    key={power.key}
                    power={power}
                    id={`role-perm-${power.key}`}
                    on={on}
                    mine={room.perms[power.key] === true}
                    onToggle={() => change(power.key, !on)}
                    className={TILE_SPAN[i]}
                  />
                );
              })}
            </div>
          </div>
          <div className={ROLE_FIELD}>
            <span id="role-cooldown-label" className={ROLE_LABEL}>
              cooldown
            </span>
            <div
              role="group"
              aria-labelledby="role-cooldown-label"
              className="grid divide-x divide-primaryStroke overflow-hidden rounded-control border border-primaryStroke"
              style={{ gridTemplateColumns: `repeat(${cooldowns.length}, minmax(0, 1fr))` }}
            >
              {cooldowns.map((seconds) => (
                <button
                  key={seconds}
                  id={`role-cooldown-${seconds}`}
                  type="button"
                  aria-pressed={shown.cooldown === seconds}
                  onClick={() => change('cooldown', seconds)}
                  className={cn(
                    'py-1.5 text-sm font-semibold slim:min-h-10 focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue',
                    shown.cooldown === seconds ? 'bg-primaryBlue/10 text-primaryBlue' : 'text-textTertiary hover:text-textPrimary'
                  )}
                >
                  {cooldownWords(seconds)}
                </button>
              ))}
            </div>
          </div>
          {footer('role-cancel', 'role-save', !!shown.name.trim() && mayWrite)}
        </form>
        {asking && (
          <ConfirmDialog
            id="role-delete-confirm"
            title={`delete role ${openRole.name}?`}
            heroIcon={RiDeleteBinLine}
            heroDanger
            message="everyone who has it loses it."
            yes="yes, delete"
            onYes={() => {
              setSure(null);
              if (asking.same()) void remove();
            }}
            onNo={() => setSure(null)}
          />
        )}
        {keeper}
      </>
    );
  }

  return (
    <>
      <Section title="roles" count={`${room.roles.length} / ${ROLE_CAP}`}>
        <ul id="group-roles" className="flex flex-col gap-1">
          <li data-role={ownerRole} data-owner className="rounded-card border border-primaryStroke">
            {room.owner ? (
              <button
                id="role-row-owner"
                type="button"
                className={ROLE_ROW}
                onClick={() => {
                  drill('role-row-owner');
                  setDraft(null);
                  openOwner(true);
                }}
              >
                <OwnerRowBody name={ownerRole} />
                <RiArrowRightSLine aria-hidden size={16} className="shrink-0 text-textTertiary slim:absolute slim:right-2.5 slim:top-1/2 slim:-translate-y-1/2" />
              </button>
            ) : (
              <span className={cn(ROLE_ROW, 'cursor-default hover:bg-transparent')}>
                <OwnerRowBody name={ownerRole} />
              </span>
            )}
          </li>
          {room.roles.map((role) => {
            const within = reaches(room, role.perms);
            return (
              <li key={role.id} data-role={role.name} data-reach={within || undefined} className="rounded-card border border-primaryStroke">
                <TapReason id={`role-row-${role.id}-why`} why={within ? null : STRONGER} tapAt="inside" tapClassName="text-balance">
                  <button
                    id={`role-row-${role.id}`}
                    type="button"
                    className={cn(ROLE_ROW, !within && 'cursor-not-allowed hover:bg-transparent')}
                    aria-disabled={!within || undefined}
                    aria-describedby={within ? undefined : `role-row-${role.id}-why`}
                    onClick={() => {
                      if (!within) return;
                      drill(`role-row-${role.id}`);
                      openOwner(false);
                      setDraft({ opening: opened(), id: role.id, edits: {} });
                    }}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold" style={{ color: roleInk(role.color) }}>
                      <span aria-hidden className="h-2 w-2 shrink-0" style={{ backgroundColor: role.color }} />
                      <span data-tip-name className="truncate">{role.name}</span>
                    </span>
                    <PowerIcons perms={role.perms} />
                    {within && (
                      <RiArrowRightSLine aria-hidden size={16} className="shrink-0 text-textTertiary slim:absolute slim:right-2.5 slim:top-1/2 slim:-translate-y-1/2" />
                    )}
                  </button>
                </TapReason>
              </li>
            );
          })}
        </ul>
        {full ? (
          <p className="text-textTertiary">{ROLE_CAP} roles is the cap. delete one to add another.</p>
        ) : (
          <Button id="role-add" size="sm" className="w-full gap-1.5 py-2 text-primaryBlue" disabled={adding} onClick={() => void add()}>
            <RiAddLine aria-hidden size={16} />
            add role
          </Button>
        )}
      </Section>
      {keeper}
    </>
  );
}

const ROLE_HEAD = 'flex min-w-0 items-center gap-3 pr-12 max-md:pr-0 slim:flex-wrap slim:gap-y-2';

const ROLE_BACK =
  'slim:relative slim:after:absolute slim:after:-inset-[7px] flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-[color,border-color,transform] duration-100 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:active:scale-100';

const ROLE_TITLE = 'flex min-w-0 items-center gap-2 border-l-4 pl-3 text-xl font-semibold leading-tight outline-none';

const ROLE_BODY = 'flex flex-col gap-4 pt-1';

const ROLE_FIELD = 'flex flex-col gap-1.5';

const ROLE_LABEL = 'select-none text-xs font-semibold text-textSecondary';

const TILE_GRID = 'grid grid-cols-6 gap-1.5 md:grid-cols-[repeat(6,minmax(0,1fr))]';

const ROLE_ROW = 'flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left slim:relative slim:min-h-10 slim:flex-wrap slim:gap-y-0 slim:py-1 slim:pr-8 slim:[&>span:first-child]:basis-auto slim:[&>span:first-child]:text-[0.9375rem] hover:bg-primaryStroke/20';

function OwnerRowBody({ name }: { name: string }) {
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-primaryBlue">
        <RiVipCrownLine aria-hidden size={15} className="shrink-0" />
        <span className="truncate">{name}</span>
      </span>
      <PowerIcons perms={ALL_PERMS} color="rgb(var(--primary-color))" />
    </>
  );
}

const SWATCHES: string[] = COLORS.slice(0, 3).map((color) => color.toLowerCase());

const SWATCH = 'slim:relative slim:after:absolute slim:after:-inset-x-0.5 slim:after:-inset-y-2 h-[30px] w-[30px] shrink-0 rounded-control border-2';

const SWATCH_ON = 'border-textPrimary outline outline-2 -outline-offset-4 outline-background';

const ALL_PERMS: RolePerms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };

function AboutTab({ server, room, run, tell }: ManageProps & FieldProps) {
  const about = useAboutField({ server, room, tell });
  return (
    <div className="divide-y divide-primaryStroke">
      <ProfileSections server={server} room={room} run={run} tell={tell} about={about.value} />
      <NameSection server={server} room={room} tell={tell} />
      <BadgeSection server={server} room={room} tell={tell} />
      <AboutSection field={about} />
      <TabTitleSection server={server} room={room} tell={tell} />
      <PrivacySection server={server} room={room} run={run} />
    </div>
  );
}

export function ManageBody({
  tab,
  server,
  channel,
  room,
  me,
  run,
  tell,
  head,
  keepForm,
  lineIn,
  asks
}: FormLineProps & {
  tab: ManageTab;
  server: string;
  channel: string;
  room: GroupRoom;
  me: string | null;
  run: Run;
  tell: Tell;
  head: HTMLElement | null;
  asks: JoinAsks;
}) {
  useLayoutEffect(() => {
    const up = { server };
    settingsUp.add(up);
    return () => {
      settingsUp.delete(up);
      for (const [key, refused] of toldRefusals)
        if (refused.isLine && !refused.isAsked && allHeld(key).length === 0) toldRefusals.delete(key);
        else if (refused.isLine && !refused.isAsked) toldRefusals.set(key, { ...refused, isRead: true });
    };
  }, [server]);
  return (
    <div data-slim className="contents">
      {tab === 'about' && <AboutTab server={server} room={room} run={run} tell={tell} />}
      {tab === 'channels' && <ChannelsSection server={server} channel={channel} room={room} run={run} tell={tell} keepForm={keepForm} lineIn={lineIn} />}
      {tab === 'roles' && <RolesSection server={server} room={room} run={run} tell={tell} head={head} />}
      {tab === 'emotes' && <EmotesSection server={server} run={run} />}
      {tab === 'members' && <MembersSection server={server} room={room} me={me} run={run} />}
      {tab === 'requests' && <JoinRequests server={server} sealed={!!room.shield} asks={asks} run={run} />}
      {tab === 'invites' && <InvitesSection server={server} run={run} />}
      {tab === 'timeouts' && <TimeoutsSection server={server} room={room} run={run} />}
      {tab === 'bans' && <BansSection server={server} room={room} run={run} asks={asks} />}
      {tab === 'automod' && <AutomodSection server={server} run={run} />}
    </div>
  );
}
