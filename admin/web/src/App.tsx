import { RiGithubFill } from '@remixicon/react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import { Accounts } from './Accounts';
import { Blog } from './Blog';
import { sendBeforeSignOut, watchLeaving, writeAs } from './blog-saves';
import { ApiError, type Editing, getMe, GITHUB_START, gitHubLogOut, logIn, logOut, type Me } from './api';
import { AuditPanel } from './Audit';
import { KeptLists } from './board-kit';
import { Boards } from './Boards';
import { BoardThreads } from './BoardThreads';
import { BansView, NewsView } from './BoardViews';
import { ChangePassword } from './ChangePassword';
import { GroupPage } from './GroupPage';
import { boardPath, go, isAuditPath, leaveThread, useRoute } from './nav';
import { Overview } from './Overview';
import { type Kind, Search } from './Search';
import { Shell, type Tab } from './Shell';
import { ThemeToggle } from './theme';
import { Button, Notice, Tooltip } from './ui';
import { UploadsView } from './Uploads';
import { UserPage } from './UserPage';

type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'out'; me: Me } | { kind: 'in'; user: string | null; me: Me };

function signedIn(me: Me): boolean {
  return Boolean(me.user) || Boolean(me.github && me.standalone && me.editing === 'on');
}

function accountOf(me: Me): string | null {
  if (!signedIn(me)) return null;
  return me.user ? `user:${me.user}` : `github:${me.github?.id}`;
}

function backToThreads(slug: string) {
  leaveThread(slug);
  if (window.location.pathname === boardPath(slug)) window.scrollTo(0, 0);
}

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const route = useRoute();
  const [kind, setKind] = useState<Kind>('users');
  const [auditOpen, setAuditOpen] = useState(() => isAuditPath(window.location.pathname));
  const shownPath = useRef(window.location.pathname);
  const [denied, setDenied] = useState(() => new URLSearchParams(window.location.search).get('github') === 'denied');
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('github')) return;
    url.searchParams.delete('github');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    if (isAuditPath(window.location.pathname)) window.history.replaceState(null, '', '/');
    shownPath.current = window.location.pathname;
  }, []);

  useEffect(() => {
    if (window.location.pathname === shownPath.current) return;
    shownPath.current = window.location.pathname;
    setAuditOpen(false);
  }, [route]);

  const refresh = useCallback(() => {
    getMe()
      .then((me) => {
        writeAs(accountOf(me));
        setState(signedIn(me) ? { kind: 'in', user: me.user, me } : { kind: 'out', me });
      })
      .catch(() => setState({ kind: 'failed' }));
  }, []);

  useEffect(refresh, [refresh]);

  useEffect(watchLeaving, []);

  useEffect(() => {
    if (route.kind === 'search') setKind(route.list);
  }, [route]);

  const out = () => {
    void sendBeforeSignOut().then(logOut).finally(refresh);
  };

  const gitHubOut = () => {
    void sendBeforeSignOut().then(gitHubLogOut).finally(refresh);
  };

  if (state.kind === 'failed') {
    return (
      <Centered>
        <p className="text-sm text-decrease">admin is not answering</p>
        <Button onClick={refresh}>retry</Button>
      </Centered>
    );
  }
  if (state.kind === 'loading') {
    return (
      <Centered>
        <p id="loading" className="text-sm text-textSecondary">
          loading
        </p>
      </Centered>
    );
  }
  if (state.kind === 'out') {
    return (
      <>
        <LoginForm editing={state.me.editing} onIn={refresh} />
        <Notice id="github-denied" open={denied} text="that github account can't get in" onClose={() => setDenied(false)} />
      </>
    );
  }
  const canEdit = state.me.editing === 'on';
  const manager = Boolean(state.me.manager);
  const account = state.me.account ?? null;
  const editTab: Tab | null =
    route.kind === 'board' || route.kind === 'thread'
      ? 'boards'
      : route.kind === 'blog' || route.kind === 'boards' || route.kind === 'news' || route.kind === 'bans' || route.kind === 'uploads'
        ? route.kind
        : null;
  const fallback = (route.kind === 'accounts' && !manager) || (editTab !== null && !canEdit);
  const tab: Tab =
    route.kind === 'group'
      ? 'groups'
      : route.kind === 'user'
        ? 'users'
        : route.kind === 'search'
          ? route.list
          : editTab && canEdit
            ? editTab
            : route.kind === 'accounts' && manager
              ? 'accounts'
              : 'overview';
  const back =
    route.kind === 'user'
      ? { label: 'back to search', onBack: () => go('/users') }
      : route.kind === 'group'
        ? { label: 'back to search', onBack: () => go('/groups') }
        : route.kind === 'thread' && canEdit
          ? { label: 'back to threads', onBack: () => backToThreads(route.slug), narrow: true }
          : undefined;
  const shownKind: Kind = route.kind === 'search' ? route.list : kind;
  const pick = (t: Tab) => {
    if (t === 'users' || t === 'groups') setKind(t);
    go(t === 'overview' ? '/' : `/${t}`);
  };
  return (
    <Shell
      name={state.user}
      github={state.me.github}
      editing={state.me.editing}
      standalone={!state.user && Boolean(state.me.standalone)}
      manager={manager}
      onPassword={account ? () => setChanging(true) : undefined}
      tab={tab}
      onTab={pick}
      onOut={out}
      onGitHubOut={gitHubOut}
      back={back}
      onAudit={() => setAuditOpen((v) => !v)}
      auditOpen={auditOpen}
    >
      <Overview onRefused={refresh} hidden={route.kind !== 'overview' && !fallback} />
      <Search kind={shownKind} onRefused={refresh} hidden={route.kind !== 'search'} />
      {route.kind === 'user' && <UserPage id={route.id} canEdit={canEdit} onRefused={refresh} />}
      {route.kind === 'group' && <GroupPage key={route.name} slug={route.name} onRefused={refresh} />}
      {route.kind === 'accounts' && manager && <Accounts onRefused={refresh} />}
      {route.kind === 'blog' && canEdit && <Blog key={accountOf(state.me)} onRefused={refresh} />}
      <KeptLists key={`lists-${accountOf(state.me)}`}>
        {route.kind === 'boards' && canEdit && <Boards onRefused={refresh} />}
        {route.kind === 'news' && canEdit && <NewsView onRefused={refresh} />}
        {route.kind === 'bans' && canEdit && <BansView onRefused={refresh} />}
        {route.kind === 'uploads' && canEdit && <UploadsView onRefused={refresh} />}
      </KeptLists>
      {(route.kind === 'board' || route.kind === 'thread') && canEdit && (
        <BoardThreads key={route.slug} slug={route.slug} thread={route.kind === 'thread' ? route.thread : null} onRefused={refresh} />
      )}
      <AuditPanel open={auditOpen} onClose={() => setAuditOpen(false)} onRefused={refresh} />
      <Notice id="github-denied" open={denied} text="that github account can't edit" onClose={() => setDenied(false)} />
      {account && <ChangePassword open={changing} user={account.username} onClose={() => setChanging(false)} onRefused={refresh} />}
    </Shell>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex min-h-dvh w-full max-w-xs flex-col items-center justify-center gap-4 px-6">{children}</main>;
}

const FIELD = 'h-11 w-full rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm text-textPrimary placeholder:text-textTertiary aria-[invalid=true]:border-decrease';

function GitHubSignIn({ editing }: { editing: Editing }) {
  const label = (
    <>
      <RiGithubFill aria-hidden size={16} />
      sign in with github
    </>
  );
  if (editing === 'unconfigured') {
    return (
      <Tooltip content="github sign-in is not set up">
        <span tabIndex={0} className="flex w-full rounded-control">
          <Button id="github-start" size="md" disabled className="pointer-events-none w-full">
            {label}
          </Button>
        </span>
      </Tooltip>
    );
  }
  return (
    <Button id="github-start" size="md" className="w-full" onClick={() => window.location.assign(GITHUB_START)}>
      {label}
    </Button>
  );
}

function LoginForm({ editing, onIn }: { editing: Editing; onIn: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!username || !password || busy) return;
    setBusy(true);
    setError(null);
    logIn(username, password)
      .then((me) => (me.user ? onIn() : setError('something went wrong')))
      .catch((err: unknown) => {
        setError(err instanceof ApiError ? err.message : 'something went wrong');
        setPassword('');
      })
      .finally(() => setBusy(false));
  };

  return (
    <Centered>
      <form id="login" onSubmit={submit} className="flex w-full flex-col gap-3">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">admin</h1>
          <ThemeToggle />
        </div>
        <label htmlFor="login-username" className="sr-only">
          username
        </label>
        <input
          id="login-username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          placeholder="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          aria-invalid={error ? true : undefined}
          className={FIELD}
        />
        <label htmlFor="login-password" className="sr-only">
          password
        </label>
        <input
          id="login-password"
          type="password"
          autoComplete="current-password"
          placeholder="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error ? true : undefined}
          className={FIELD}
        />
        <Button type="submit" variant="primary" size="md" disabled={!username || !password || busy}>
          log in
        </Button>
        <p id="login-error" aria-live="polite" className="min-h-5 text-sm text-decrease">
          {error}
        </p>
        <div aria-hidden className="flex items-center gap-3 text-xs text-textTertiary">
          <span className="h-px flex-1 bg-primaryStroke" />
          or
          <span className="h-px flex-1 bg-primaryStroke" />
        </div>
        <GitHubSignIn editing={editing} />
      </form>
    </Centered>
  );
}
