import {
  RiEmotionLine,
  RiFilterOffLine,
  RiForbidLine,
  RiHashtag,
  RiInformationLine,
  RiRefreshLine,
  RiShieldStarLine,
  RiUserUnfollowLine,
  RiVipCrownLine,
  type RemixiconComponentType
} from '@remixicon/react';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { api, type Channel, groupImage, type GroupMember, type GroupRole, type GroupRoom, type RolePerms } from '@/infra/api';
import { isValidName } from '@/infra/names';
import { type Upload, uploadError } from '@/infra/upload';
import { Button } from '@/shared-components/Button';
import { GroupShareCopy } from '@/shared-components/GroupShareCopy';
import { GroupSharePreview } from '@/shared-components/GroupSharePreview';
import { groupTitle } from '@/shared-components/group-card';
import { Tooltip } from '@/shared-components/Tooltip';

export const RESERVED = new Set(['before', 'search', 'by', 'around']);

export const ABOUT_CAP = 200;

export const POWERS: { key: keyof RolePerms; label: string; description: string; Icon: RemixiconComponentType }[] = [
  {
    key: 'appearance',
    label: 'about',
    description: 'edit about, privacy and member order',
    Icon: RiInformationLine
  },
  { key: 'roles', label: 'roles', description: 'make, edit and hand out roles', Icon: RiShieldStarLine },
  {
    key: 'channels',
    label: 'channels',
    description: 'add, edit and delete channels',
    Icon: RiHashtag
  },
  { key: 'kick', label: 'kick', description: 'kick members and time them out', Icon: RiUserUnfollowLine },
  { key: 'ban', label: 'ban', description: 'ban and unban members', Icon: RiForbidLine },
  { key: 'emotes', label: 'emotes', description: "upload, rename and delete the group's custom emotes", Icon: RiEmotionLine },
  { key: 'filter', label: 'bypass filter', description: 'skip the chat filter', Icon: RiFilterOffLine }
];

export function reaches(room: GroupRoom, perms: RolePerms): boolean {
  return room.owner || room.admin === true || POWERS.every((power) => !perms[power.key] || room.perms[power.key]);
}

export function cooldownWords(seconds: number): string {
  if (seconds === 0) return 'off';
  return seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`;
}

export function timedOut(member: GroupMember): boolean {
  return (member.timeout ?? 0) * 1000 > Date.now();
}

export function untilWords(unix: number): string {
  const at = new Date(unix * 1000);
  const far = at.getTime() - Date.now() > 20 * 3600_000;
  return far ? at.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function ownerRoleOf(room: GroupRoom): string {
  return room.owner_role ?? 'owner';
}

export function OwnerMark({ name, size = 14, words = false }: { name: string; size?: number; words?: boolean }) {
  if (words) {
    return (
      <span data-owner-mark className="flex shrink-0 items-center gap-1 text-xs text-primaryBlue">
        <RiVipCrownLine aria-hidden size={size} />
        {name}
      </span>
    );
  }
  return (
    <Tooltip content={name}>
      <span role="img" aria-label={name} data-owner-mark className="flex shrink-0 text-primaryBlue">
        <RiVipCrownLine aria-hidden size={size} />
      </span>
    </Tooltip>
  );
}

export function keptTo(room: GroupRoom, channel: string): GroupRole[] {
  return room.roles.filter((role) => (role.channels ?? []).includes(channel));
}

export function ownsPictures(room: GroupRoom): boolean {
  return room.owner || room.admin === true;
}

export type { Run } from '@/shared-components/late-error';

export function channelNameFault(clean: string, channels: Channel[]): string {
  if (!isValidName(clean)) return 'bad name: use letters, digits, _ and -';
  if (RESERVED.has(clean)) return `reserved name: #${clean} is a reserved word`;
  if (channels.some((item) => item.name === clean)) return `name taken: there is a #${clean} already`;
  return '';
}

export function shortNameFault(fault: string): string {
  if (/^bad name\b/.test(fault)) return 'needs a name';
  if (/^(reserved name|that name is reserved)\b/.test(fault)) return 'reserved word';
  if (/^name taken\b/.test(fault)) return 'name taken';
  return fault;
}

export function MoreRow({
  id,
  root,
  at,
  busy,
  failed,
  onMore,
  compact = false
}: {
  id?: string;
  root?: RefObject<HTMLElement | null>;
  at: string;
  busy: boolean;
  failed: boolean;
  onMore: (height: number) => void;
  compact?: boolean;
}) {
  const ref = useRef<HTMLLIElement | null>(null);
  const ask = useRef(onMore);
  useLayoutEffect(() => {
    ask.current = onMore;
  });
  const height = () => (root?.current ?? document.documentElement).clientHeight;
  useEffect(() => {
    const el = ref.current;
    if (!el || failed) return;
    const box = root?.current ?? null;
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && ask.current((box ?? document.documentElement).clientHeight), {
      root: box,
      rootMargin: '0px 0px 50% 0px'
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [root, at, failed]);
  return (
    <li ref={ref} id={id} data-more aria-busy={busy} className="flex min-h-7 shrink-0 items-center justify-center gap-2 text-xs text-textTertiary">
      {failed && compact ? (
        <Tooltip content="could not load more: try again" at="left">
          <button
            type="button"
            aria-label="could not load more: try again"
            className="flex h-7 w-7 items-center justify-center rounded-control border border-primaryStroke text-textSecondary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
            onClick={() => ask.current(height())}
          >
            <RiRefreshLine aria-hidden size={14} />
          </button>
        </Tooltip>
      ) : failed ? (
        <>
          could not load more
          <Button size="sm" onClick={() => ask.current(height())}>
            try again
          </Button>
        </>
      ) : compact ? (
        <>
          <span aria-hidden>…</span>
          <span className="sr-only">loading</span>
        </>
      ) : (
        'loading…'
      )}
    </li>
  );
}

export type ManageTab = 'about' | 'channels' | 'roles' | 'emotes' | 'members' | 'requests' | 'invites' | 'timeouts' | 'bans' | 'automod';

export function GroupShareCard({
  id,
  previewId,
  server,
  room,
  url,
  color,
  ink,
  about,
  className
}: {
  id: string;
  previewId: string;
  server: string;
  room: GroupRoom;
  url: string;
  color: string;
  ink: string | null;
  about: string;
  className?: string;
}) {
  return (
    <GroupShareCopy id={id} url={url} className={className}>
      <GroupSharePreview
        id={previewId}
        slug={server}
        title={groupTitle({ name: server, title: room.title })}
        color={color}
        textColor={ink}
        members={room.members}
        about={about}
        icon={room.icon}
        banner={groupImage(server, 'banner', room.banner)}
        className="h-full group-focus-visible/share:border-primaryBlue"
      />
    </GroupShareCopy>
  );
}

export function sendGroupPicture(up: Upload, server: string, kind: 'icon' | 'banner', jpeg: Blob, onError?: (text: string, cause: unknown) => void) {
  return up.run<unknown>(jpeg, (onProgress) =>
    (kind === 'icon' ? api.saveGroupIcon(server, jpeg, onProgress) : api.saveGroupBanner(server, jpeg, onProgress)).catch((err: unknown) => {
      onError?.(uploadError(err), err);
      throw err;
    })
  );
}
