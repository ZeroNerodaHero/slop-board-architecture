import { RiArrowRightLine, RiCloseLine, RiGroupLine, RiLogoutBoxRLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { favoritesFirst } from '@/app/home/arrange';
import { groupWords, type Group, type Server } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import {
  clearGroupsStatus,
  groupsAtom,
  groupsBusyAtom,
  groupsLoadedAtom,
  groupsStatusAtom,
  leaveGroup,
  loadGroups,
  loadMyServers,
  myServersAtom,
  setPrimaryGroup
} from '@/infra/atoms/groups-atoms';
import { leaveUserModal } from '@/infra/atoms/user-modal-atoms';
import { groupPath } from '@/infra/group-slugs';
import { useIsMobile } from '@/infra/mobile';
import { Button, buttonClassName } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { FavoriteButton } from '@/shared-components/FavoriteButton';
import { GROUP_SQUARE_BOX, GroupSquareFace } from '@/shared-components/GroupSquare';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { AccountGate } from '@/shared-components/user-modal/AccountGate';
import { Block, Status } from '@/shared-components/user-modal/parts';
import { cn } from '@/utils/cn';

const GRID = 'grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3';

const bones = Array.from({ length: 4 }, (_, i) => <Bone key={i} className="aspect-square rounded-card" />);

export function GroupsTab() {
  const me = useAtomValue(meAtom);
  const groups = useAtomValue(groupsAtom);
  const loaded = useAtomValue(groupsLoadedAtom);
  const servers = useAtomValue(myServersAtom);
  const busy = useAtomValue(groupsBusyAtom);
  const status = useAtomValue(groupsStatusAtom);
  const mobile = useIsMobile();
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    clearGroupsStatus();
    void loadGroups();
    void loadMyServers();
  }, []);

  async function retry() {
    clearGroupsStatus();
    setRetrying(true);
    await loadGroups();
    setRetrying(false);
  }

  if (!me) return <AccountGate tab="groups" />;

  const mine = favoritesFirst(groups.filter((g) => g.mine));

  return (
    <div className="divide-y divide-primaryStroke">
      <Block title="groups">
        {loaded !== true && mine.length === 0 && (
          <div className="relative">
            {loaded === false ? (
              <div aria-hidden className={GRID}>
                {bones}
              </div>
            ) : (
              <Skeleton id="group-list-loading" className={GRID}>
                {bones}
              </Skeleton>
            )}
            {loaded === false && (
              <div id="group-list-failed" className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-card bg-background text-center">
                <p className="text-sm text-textSecondary">could not load</p>
                <Button id="group-reload" size="sm" disabled={retrying} onClick={() => void retry()}>
                  try again
                </Button>
              </div>
            )}
          </div>
        )}
        {loaded && mine.length === 0 && (
          <div id="groups-empty" className="flex flex-col items-center gap-2 rounded-card border border-dashed border-secondaryStroke px-4 py-8 text-sm text-textTertiary">
            <RiGroupLine aria-hidden size={28} />
            no groups yet
            <Link id="groups-find" to="/groups" onClick={leaveUserModal} className={buttonClassName('outline', undefined, 'sm')}>
              find groups
            </Link>
          </div>
        )}
        {mine.length > 0 && (
          <ul id="group-list" role="radiogroup" aria-label="primary group" className={GRID}>
            {mine.map((group) => (
              <GroupPick key={group.name} group={group} server={servers?.find((s) => s.name === group.name)} busy={busy} mobile={mobile} />
            ))}
          </ul>
        )}
        <Status id="group-status" text={loaded === false && mine.length === 0 ? '' : status} quiet />
      </Block>
    </div>
  );
}

function GroupPick({ group, server, busy, mobile }: { group: Group; server: Server | undefined; busy: boolean; mobile: boolean }) {
  const [leaving, setLeaving] = useState(false);
  const words = groupWords(group);
  const primary = group.primary === true;
  const starred = group.favorite === true;
  const pickable = group.primary !== undefined;
  const shown: Server = {
    ...group,
    icon: server?.icon ?? null,
    banner: server?.banner ?? null,
    channels: []
  };
  return (
    <li id={`group-${group.name}`} data-title={words.title} data-primary={primary || undefined} data-starred={starred || undefined} className="group/sq relative">
      <button
        id={`group-primary-${group.name}`}
        type="button"
        role="radio"
        aria-checked={primary}
        aria-label={words.tag ? `${words.title} #${words.tag}` : words.title}
        disabled={busy || !pickable}
        onClick={() => void setPrimaryGroup(group.name, !primary)}
        className={cn(
          GROUP_SQUARE_BOX,
          'group relative flex w-full flex-col justify-end overflow-hidden text-left transition-[border-color] duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none disabled:cursor-default',
          starred ? 'border-amber-400 outline outline-1 outline-offset-0 outline-amber-400' : primary && 'border-2 border-primaryBlue'
        )}
      >
        <GroupSquareFace
          server={shown}
          compact
          corner={
            primary && (
              <span className="absolute right-2 top-2 rounded-control bg-primaryBlue px-1.5 py-0.5 text-xs font-semibold text-white md:group-hover/sq:opacity-0 md:group-focus-within/sq:opacity-0 max-md:right-14 slim:right-[calc(2.75rem+2px)] slim:px-1 slim:text-[11px] slim:leading-4">
                primary
              </span>
            )
          }
        />
      </button>
      <FavoriteButton
        group={group.name}
        favorite={starred}
        id={`group-favorite-${group.name}`}
        className={
          mobile
            ? 'absolute right-2 top-2 h-10 w-10 slim:h-9 slim:w-9 slim:after:absolute slim:after:-inset-[5px] border-white/15 bg-black/55 text-white hover:border-white/50 hover:bg-black/75'
            : 'absolute right-[4.5rem] top-2 h-7 w-7 border-primaryStroke bg-background/90 text-textSecondary opacity-0 hover:text-textPrimary focus-visible:opacity-100 group-hover/sq:opacity-100 group-focus-within/sq:opacity-100'
        }
      />
      {!mobile && (
        <Tooltip content="go to">
          <Link
            id={`group-goto-${group.name}`}
            to={groupPath(group.name)}
            onClick={leaveUserModal}
            aria-label={`go to ${words.title}`}
            className={buttonClassName(
              'secondary',
              'absolute right-10 top-2 h-7 w-7 bg-background/90 p-0 opacity-0 focus-visible:opacity-100 group-hover/sq:opacity-100 group-focus-within/sq:opacity-100',
              'sm'
            )}
          >
            <RiArrowRightLine aria-hidden size={16} />
          </Link>
        </Tooltip>
      )}
      {!mobile && (
        <Tooltip content="leave group">
          <Button
            id={`group-leave-${group.name}`}
            size="sm"
            aria-label={`leave ${words.title}`}
            disabled={busy}
            onClick={() => setLeaving(true)}
            className="absolute right-2 top-2 h-7 w-7 bg-background/90 p-0 opacity-0 focus-visible:opacity-100 group-hover/sq:opacity-100 group-focus-within/sq:opacity-100"
          >
            <RiCloseLine aria-hidden size={16} />
          </Button>
        </Tooltip>
      )}
      {leaving && (
        <ConfirmDialog
          id={`group-leave-${group.name}-confirm`}
          title={`leave ${words.title}?`}
          heroIcon={RiLogoutBoxRLine}
          heroDanger={group.members <= 1}
          message={group.members <= 1 ? "you're the last one: it gets deleted." : 'your badge goes. rejoin from its page.'}
          yes={group.members <= 1 ? 'yes, leave and delete' : 'yes, leave'}
          onYes={() => {
            setLeaving(false);
            void leaveGroup(group.name);
          }}
          onNo={() => setLeaving(false)}
        />
      )}
    </li>
  );
}
