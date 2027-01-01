import { RiArticleLine, RiDashboardLine, RiDiscussLine, RiForbidLine, RiGroupLine, RiMegaphoneLine, RiUpload2Line, RiUserLine } from '@remixicon/react';
import type { ReactNode } from 'react';

import { AccountsIcon } from './Accounts';
import type { Editing, GitHubUser } from './api';
import { cn } from './cn';
import { Header } from './Header';

export type Tab = 'overview' | 'users' | 'groups' | 'accounts' | 'blog' | 'boards' | 'news' | 'bans' | 'uploads';

const TABS: { tab: Tab; Icon: typeof RiUserLine; needs?: 'editing' | 'manager' }[] = [
  { tab: 'overview', Icon: RiDashboardLine },
  { tab: 'users', Icon: RiUserLine },
  { tab: 'groups', Icon: RiGroupLine },
  { tab: 'blog', Icon: RiArticleLine, needs: 'editing' },
  { tab: 'boards', Icon: RiDiscussLine, needs: 'editing' },
  { tab: 'news', Icon: RiMegaphoneLine, needs: 'editing' },
  { tab: 'bans', Icon: RiForbidLine, needs: 'editing' },
  { tab: 'uploads', Icon: RiUpload2Line, needs: 'editing' },
  { tab: 'accounts', Icon: AccountsIcon, needs: 'manager' }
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
        <nav aria-label="admin" className="flex flex-col gap-1 md:sticky md:top-3 md:-m-1 md:max-h-[calc(100dvh-1.5rem)] md:overflow-y-auto md:p-1">
          <div role="tablist" className="grid grid-cols-3 gap-1 md:flex md:flex-col">
            {TABS.filter(({ needs }) => !needs || (needs === 'manager' ? manager : editing === 'on')).map(({ tab: t, Icon }) => (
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
                <Icon aria-hidden size={16} className="shrink-0 max-md:hidden" />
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
