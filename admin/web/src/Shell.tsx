import { RiArticleLine, RiDashboardLine, RiDiscussLine, RiGroupLine, RiUserLine } from '@remixicon/react';
import type { ReactNode } from 'react';

import { AccountsIcon } from './Accounts';
import type { Editing, GitHubUser } from './api';
import { cn } from './cn';
import { Header } from './Header';

export type Tab = 'overview' | 'users' | 'groups' | 'accounts' | 'blog' | 'boards';

const TABS: { tab: Tab; Icon?: typeof RiUserLine }[] = [
  { tab: 'overview', Icon: RiDashboardLine },
  { tab: 'users', Icon: RiUserLine },
  { tab: 'groups', Icon: RiGroupLine },
  { tab: 'blog', Icon: RiArticleLine },
  { tab: 'boards', Icon: RiDiscussLine },
  { tab: 'accounts', Icon: AccountsIcon }
];

export function Shell({
  name,
  github,
  editing,
  standalone,
  manager,
  tab,
  onTab,
  onOut,
  onGitHubOut,
  back,
  onAudit,
  auditOpen,
  onPassword,
  children
}: {
  name: string | null;
  github: GitHubUser | null;
  editing: Editing;
  standalone: boolean;
  manager: boolean;
  tab: Tab | null;
  onTab: (t: Tab) => void;
  onOut: () => void;
  onGitHubOut: () => void;
  back?: { label: string; onBack: () => void; narrow?: boolean };
  onAudit: () => void;
  auditOpen: boolean;
  onPassword?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh w-full flex-col gap-4 px-4 py-4 md:px-6">
      <Header
        name={name}
        github={github}
        editing={editing}
        standalone={standalone}
        onOut={onOut}
        onGitHubOut={onGitHubOut}
        back={back}
        onAudit={onAudit}
        auditOpen={auditOpen}
        onPassword={onPassword}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 md:grid md:grid-cols-[9rem_minmax(0,1fr)] md:items-start">
        <nav aria-label="admin" className="flex flex-col gap-1 md:sticky md:top-4">
          <div role="tablist" className="grid grid-cols-3 gap-1 md:flex md:flex-col">
            {TABS.filter(({ tab: t }) => (t !== 'accounts' || manager) && ((t !== 'blog' && t !== 'boards') || editing === 'on')).map(({ tab: t, Icon }) => (
              <button
                key={t}
                id={`tab-${t}`}
                role="tab"
                type="button"
                aria-selected={tab === t}
                aria-label={t}
                onClick={() => onTab(t)}
                className={cn(
                  'inline-flex h-11 min-w-0 shrink-0 items-center gap-2 rounded-control border px-4 text-sm font-semibold transition-[color,background-color,border-color,transform] duration-100 active:scale-[0.97] motion-reduce:active:scale-100 max-md:justify-center max-md:px-1 max-md:text-xs md:h-9 md:w-full md:px-3',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue',
                  tab === t ? 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue' : 'border-primaryStroke text-textSecondary hover:bg-backgroundTertiary hover:text-textPrimary'
                )}
              >
                {Icon ? <Icon aria-hidden size={16} className="shrink-0 max-md:hidden" /> : <span aria-hidden className="h-4 w-4 shrink-0 max-md:hidden" />}
                <span className="truncate">{t}</span>
              </button>
            ))}
          </div>
        </nav>
        <div className="flex min-w-0 flex-col gap-4">{children}</div>
      </div>
    </div>
  );
}
