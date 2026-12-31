import { RiArrowLeftLine, RiGithubFill, RiHistoryLine, RiLockPasswordLine, RiLogoutBoxRLine } from '@remixicon/react';

import { type Editing, GITHUB_START, type GitHubUser } from './api';
import { cn } from './cn';
import { go } from './nav';
import { SiteStats } from './SiteStats';
import { ICON_BUTTON, ThemeToggle } from './theme';
import { Button, Chip, Tooltip } from './ui';

function GitHubSlot({ github, editing, standalone, onGitHubOut }: { github: GitHubUser | null; editing: Editing; standalone: boolean; onGitHubOut: () => void }) {
  if (!github && editing === 'on') {
    return (
      <span id="github" className="flex items-center gap-2">
        <span id="can-edit">
          <Chip tone="blue">can edit</Chip>
        </span>
      </span>
    );
  }
  if (github && editing === 'on') {
    return (
      <span id="github" className="flex min-w-0 items-center gap-2 max-md:order-last max-md:w-full">
        <span aria-hidden className="inline-flex h-6 w-6 shrink-0 overflow-hidden rounded-avatar border border-primaryStroke bg-backgroundTertiary">
          <img id="github-avatar" src={github.avatar_url} alt="" width={24} height={24} className="h-full w-full object-cover" />
        </span>
        <span id="github-login" className="truncate text-sm font-semibold text-textPrimary">
          @{github.login}
        </span>
        {!standalone && (
          <Tooltip content="github log out">
            <button id="github-logout" type="button" aria-label="github log out" onClick={onGitHubOut} className={ICON_BUTTON}>
              <RiLogoutBoxRLine aria-hidden size={16} />
            </button>
          </Tooltip>
        )}
      </span>
    );
  }
  const off = editing === 'unconfigured';
  return (
    <span id="github" className="flex items-center gap-2 max-md:order-last max-md:w-full">
      <span id="read-only">
        <Chip>read-only</Chip>
      </span>
      {off ? (
        <Tooltip content="github sign-in is not set up">
          <span tabIndex={0} className="inline-flex rounded-control max-md:flex-1">
            <Button id="github-start" disabled className="pointer-events-none max-md:flex-1">
              <RiGithubFill aria-hidden size={16} />
              sign in with github to edit
            </Button>
          </span>
        </Tooltip>
      ) : (
        <Button id="github-start" variant="outline" className="max-md:flex-1" onClick={() => window.location.assign(GITHUB_START)}>
          <RiGithubFill aria-hidden size={16} />
          sign in with github to edit
        </Button>
      )}
    </span>
  );
}

export function Header({
  name,
  github,
  editing,
  standalone,
  onOut,
  onGitHubOut,
  back,
  onAudit,
  auditOpen,
  onPassword
}: {
  name: string | null;
  github: GitHubUser | null;
  editing: Editing;
  standalone: boolean;
  onOut: () => void;
  onGitHubOut: () => void;
  back?: { label: string; path: string; narrow?: boolean };
  onAudit: () => void;
  auditOpen: boolean;
  onPassword?: () => void;
}) {
  return (
    <header className="flex flex-wrap items-center gap-2 md:flex-nowrap md:gap-3">
      {back && (
        <Tooltip content={back.label}>
          <button id="back" type="button" aria-label={back.label} onClick={() => go(back.path)} className={cn(ICON_BUTTON, back.narrow && 'lg:hidden')}>
            <RiArrowLeftLine aria-hidden size={16} />
          </button>
        </Tooltip>
      )}
      <h1 className="text-xl font-semibold text-primaryBlue">admin</h1>
      <SiteStats />
      <span className="ml-auto truncate text-sm text-textSecondary" id="who">
        {name}
      </span>
      <GitHubSlot github={github} editing={editing} standalone={standalone} onGitHubOut={onGitHubOut} />
      {onPassword && (
        <Tooltip content="change password">
          <button id="password-open" type="button" aria-label="change password" aria-haspopup="dialog" onClick={onPassword} className={ICON_BUTTON}>
            <RiLockPasswordLine aria-hidden size={16} />
          </button>
        </Tooltip>
      )}
      <ThemeToggle />
      <Tooltip content="audit log">
        <button
          id="audit-open"
          type="button"
          aria-label="audit log"
          aria-haspopup="dialog"
          aria-expanded={auditOpen}
          aria-controls="audit-panel"
          onClick={onAudit}
          className={cn(ICON_BUTTON, auditOpen && 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue hover:text-primaryBlue')}
        >
          <RiHistoryLine aria-hidden size={16} />
        </button>
      </Tooltip>
      <Button id="logout" onClick={onOut}>
        log out
      </Button>
    </header>
  );
}
