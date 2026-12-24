import { useAtomValue } from 'jotai';
import { type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import { PRESENCE_WORD, presencesAtom } from '@/infra/atoms/presence-atoms';
import { profilePopupAtom } from '@/infra/atoms/profile-popup-atoms';
import { roleColorsAtom, roomAtom, rolesOf } from '@/infra/atoms/room-atoms';
import { type PanelSide, paletteAtom } from '@/infra/atoms/settings-atoms';
import { Badge } from '@/shared-components/Badge';
import { Face } from '@/shared-components/Face';
import { FollowButton } from '@/shared-components/FollowButton';
import { Who } from '@/shared-components/PersonRow';
import type { CardAction, CardPerson, CardSpot, PeekHold } from '@/shared-components/peek';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { Tooltip } from '@/shared-components/Tooltip';
import { ensureContrast, fromHex, hex, isHex } from '@/infra/theme';
import { cn } from '@/utils/cn';
import { groupKey } from '@/infra/group-slugs';

const CARD_W = 260;
const GAP = 4;
const ACTIONS_W = 30;

interface PersonCardProps {
  id?: string;
  person: CardPerson;
  at: CardSpot;
  side?: PanelSide;
  actions?: CardAction[] | null;
  below?: ReactNode;
  follow?: boolean;
  hold: PeekHold;
}

interface HeldRole {
  id: string;
  name: string;
  color?: string;
}

function useGroupRoles(name: string): { roles: HeldRole[]; tint?: string } | null {
  const { pathname } = useLocation();
  const room = useAtomValue(roomAtom);
  const { server, colors } = useAtomValue(roleColorsAtom);
  const card = useAtomValue(paletteAtom).backgroundSecondary;
  const slug = /^\/groups\/([^/]+)/.exec(pathname)?.[1];
  if (!room || !slug || groupKey(decodeURIComponent(slug)) !== room.name) return null;
  const roles = rolesOf(room, name).map((role) => ({
    id: role.id,
    name: role.name,
    color: isHex(role.color) ? hex(ensureContrast(fromHex(role.color), card, 4.5)) : undefined
  }));
  if (roles.length === 0) return null;
  return { roles, tint: server === room.name ? colors.get(name) : undefined };
}

export function PersonCard({ id, person, at, side, actions, below, follow, hold }: PersonCardProps) {
  const { setCard } = hold;
  const peek = useAtomValue(peeksAtom)[person.name]?.card;
  const covered = useAtomValue(profilePopupAtom) !== null;
  const held = useGroupRoles(person.name);
  const mapped = useAtomValue(presencesAtom).get(person.name);
  const mine = useAtomValue(meAtom) === person.name;
  if (covered) return null;
  const known = person.verified && peek && !peek.verified ? undefined : peek;
  const presence = person.presence ?? mapped ?? known?.presence;
  const badge = person.groups?.[0] ?? known?.badge ?? null;
  const root = at.host.ownerDocument.documentElement;
  const w = root.clientWidth;
  const h = root.clientHeight;
  const edge = side ?? (at.column.left + at.column.width / 2 > w / 2 ? 'right' : 'left');
  const x = edge === 'right' ? at.column.left - GAP - CARD_W : at.column.right + GAP;
  const pressable = !!actions && actions.length > 0;
  const followable = !!follow && !mine;
  const interactive = pressable || !!below || followable;
  const least = GAP + (pressable ? ACTIONS_W : 0);
  const left = Math.max(least, Math.min(x, w - CARD_W - GAP));
  const over = left < at.column.right && left + CARD_W > at.column.left;
  const style: CSSProperties = {
    width: CARD_W,
    left,
    ...(at.row.top < h / 2 ? { top: over ? at.row.bottom + GAP : at.row.top } : { bottom: over ? h - at.row.top + GAP : h - at.row.bottom })
  };
  return createPortal(
    <div
      ref={setCard}
      style={style}
      data-peek-hold
      onPointerEnter={hold.enter}
      onPointerLeave={hold.leave}
      onKeyDown={hold.keyDown}
      onBlur={hold.blur}
      className="pointer-events-auto fixed z-[70]"
    >
      {pressable && (
        <div
          id={id ? `${id}-mod` : undefined}
          role="toolbar"
          aria-orientation="vertical"
          aria-label={`moderate ${person.name}`}
          className="absolute right-full top-0 -mr-px flex flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary"
        >
          {actions.map((a) => (
            <Tooltip key={a.key} content={a.label} at="left">
              <button
                type="button"
                aria-label={a.label}
                data-card-action={a.key}
                onClick={a.onPick}
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none',
                  a.danger ? 'text-decrease' : 'text-textSecondary hover:text-textPrimary'
                )}
              >
                {a.icon}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
      <div
        id={id}
        role={interactive ? 'dialog' : 'tooltip'}
        aria-label={interactive ? person.name : undefined}
        data-presence={presence}
        data-tint={held?.tint}
        style={held?.tint ? { backgroundImage: `linear-gradient(${held.tint}1f, ${held.tint}1f)` } : undefined}
        className="flex flex-col gap-2.5 rounded-panel border border-primaryStroke bg-backgroundSecondary p-3 text-sm text-textPrimary"
      >
        <span className="flex items-center gap-2.5">
          <span className="relative flex shrink-0">
            <Face name={person.name} version={person.avatar} className="h-8 w-8 text-sm" />
            {presence && (
              <>
                <PresenceSquare status={presence} className="border-backgroundSecondary" />
                <span className="sr-only">{PRESENCE_WORD[presence]}</span>
              </>
            )}
          </span>
          <span className="flex h-8 min-w-0 flex-1 flex-col items-start justify-center">
            <Who
              name={person.name}
              verified={person.verified}
              oauthVerified={person.oauth_verified ?? known?.oauth_verified}
              className="max-w-full text-sm font-semibold leading-4"
            />
            {badge && (
              <span className="flex min-w-0 max-w-full items-center gap-2 text-xs leading-4">
                <Badge group={badge} className="min-w-0" />
              </span>
            )}
          </span>
          {followable && <FollowButton id={`${id ?? `peek-${person.name}`}-follow`} name={person.name} added={peek?.following} addedYou={peek?.follows_you} icon />}
        </span>
        {held && (
          <span id={id ? `${id}-roles` : undefined} data-roles className="flex flex-wrap items-center gap-1 text-xs leading-4">
            <span className="text-textSecondary">role:</span>
            {held.roles.map((role) => (
              <span
                key={role.id}
                data-role={role.name}
                style={role.color ? { color: role.color } : undefined}
                className={cn(
                  'inline-flex max-w-full items-center truncate rounded-control border border-primaryStroke bg-backgroundSecondary px-1.5 font-semibold',
                  !role.color && 'text-textSecondary'
                )}
              >
                {role.name}
              </span>
            ))}
          </span>
        )}
        {below}
      </div>
    </div>,
    at.host
  );
}
