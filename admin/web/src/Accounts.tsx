import { RiCheckLine, RiFileCopyLine, RiGithubFill, RiShieldUserLine, RiUserAddLine } from '@remixicon/react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import { type AccountList, type AccountRow, addAccount, ApiError, type Level, LEVELS, listAccounts, removeAccount, resetAccount, setLevels } from './api';
import { cn } from './cn';
import { ago } from './Search';
import { ICON_BUTTON } from './theme';
import { Avatar, Button, Chip, ConfirmDialog, DoneLabel, FIELD, held, Modal, Notice, Segmented, Tooltip } from './ui';

export const AccountsIcon = RiShieldUserLine;

type Site = 'admin' | 'stats';

type Pending = { kind: 'levels'; row: AccountRow; site: Site; to: Level } | { kind: 'reset'; row: AccountRow } | { kind: 'remove'; row: AccountRow };

type Shown = { name: string; password: string };

const TH = 'px-3 py-2 text-left text-xs font-semibold text-textTertiary';
const TD = 'px-3 py-2 align-middle';
const NAME = /^[a-z0-9_-]{2,32}$/;

function exact(at: string): string {
  return new Date(at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function When({ at, tip }: { at: string; tip?: string }) {
  return (
    <Tooltip content={tip ? `${tip} · ${exact(at)}` : exact(at)}>
      <span tabIndex={0} className="tabular-nums">
        {ago(at)}
      </span>
    </Tooltip>
  );
}

function fits(password: string): boolean {
  const n = [...password].length;
  return n === 0 || (n >= 12 && n <= 256);
}

function headingOf(p: Pending | null): string {
  if (!p) return '';
  if (p.kind === 'levels') return `${p.site} for ${p.row.username}`;
  if (p.kind === 'reset') return `reset ${p.row.username}`;
  return `remove ${p.row.username}`;
}

function text(p: Pending | null): string {
  if (!p) return '';
  if (p.kind === 'levels') return `${p.row[p.site]} → ${p.to}`;
  if (p.kind === 'reset') return 'leave empty to make one';
  return 'logs them out of both';
}

export function Accounts({ onRefused }: { onRefused: () => void }) {
  const [list, setList] = useState<AccountList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const had = useRef(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState(false);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 403 && err.need !== 'github') {
        setPending(null);
        setAdding(false);
        onRefused();
        return;
      }
      setNotice(err instanceof ApiError ? err.message : 'something went wrong');
    },
    [onRefused]
  );

  const load = useCallback(() => {
    setLoadError(null);
    listAccounts()
      .then((l) => {
        had.current = true;
        setList(l);
      })
      .catch((err: unknown) => {
        if (had.current || (err instanceof ApiError && err.status === 403 && err.need !== 'github')) return fail(err);
        setLoadError(err instanceof ApiError ? err.message : 'accounts failed to load');
      });
  }, [fail]);

  useEffect(load, [load]);

  const ask = (p: Pending) => {
    setTyped('');
    setPending(p);
  };

  const run = () => {
    const p = pending;
    if (!p || busy) return;
    if (p.kind === 'reset' && !fits(typed)) {
      setNotice('12 to 256 characters');
      return;
    }
    setBusy(true);
    const work: Promise<void> =
      p.kind === 'levels'
        ? setLevels(p.row.id, p.site === 'admin' ? p.to : p.row.admin, p.site === 'stats' ? p.to : p.row.stats).then(() => undefined)
        : p.kind === 'reset'
          ? resetAccount(p.row.id, typed).then((r) => {
              if (r.password) return setShown({ name: r.username, password: r.password });
              setDone(true);
              return held();
            })
          : removeAccount(p.row.id).then(() => undefined);
    work
      .then(() => {
        setPending(null);
        load();
      })
      .catch(fail)
      .finally(() => {
        setBusy(false);
        setDone(false);
      });
  };

  return (
    <div id="accounts-page" className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold text-textSecondary">accounts for admin and stats</h2>
        <Button id="account-add-open" variant="primary" className="ml-auto" onClick={() => setAdding(true)}>
          <RiUserAddLine aria-hidden size={16} />
          add user
        </Button>
      </div>

      {list ? (
        <Table list={list} onLevel={(row, site, to) => ask({ kind: 'levels', row, site, to })} onReset={(row) => ask({ kind: 'reset', row })} onRemove={(row) => ask({ kind: 'remove', row })} />
      ) : (
        <div id="accounts-loading" className="flex h-40 flex-col items-center justify-center gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary">
          {loadError && (
            <>
              <p id="accounts-load-error" className="text-sm text-decrease">
                {loadError}
              </p>
              <Button id="accounts-retry" onClick={load}>
                retry
              </Button>
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        id="account-confirm"
        open={pending !== null}
        heading={headingOf(pending)}
        text={text(pending)}
        yes={pending?.kind === 'remove' ? 'remove' : pending?.kind === 'reset' ? 'reset' : 'save'}
        danger={pending?.kind === 'remove'}
        done={done}
        busy={busy}
        onYes={run}
        onNo={() => setPending(null)}
      >
        {pending?.kind === 'reset' && (
          <label className="relative">
            <span className="sr-only">new password, empty makes one</span>
            <input
              id="account-reset-password"
              type="password"
              autoComplete="new-password"
              placeholder="password"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-invalid={!fits(typed) ? true : undefined}
              className={FIELD}
            />
          </label>
        )}
      </ConfirmDialog>
      <AddUser
        open={adding}
        onClose={() => setAdding(false)}
        onMade={(name, password) => {
          setAdding(false);
          load();
          if (password) setShown({ name, password });
        }}
        onFail={fail}
      />
      <PasswordShown shown={shown} onClose={() => setShown(null)} />
      <Notice id="accounts-notice" open={notice !== null} text={notice ?? ''} onClose={() => setNotice(null)} />
    </div>
  );
}

function Table({
  list,
  onLevel,
  onReset,
  onRemove
}: {
  list: AccountList;
  onLevel: (r: AccountRow, site: Site, to: Level) => void;
  onReset: (r: AccountRow) => void;
  onRemove: (r: AccountRow) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-card border border-primaryStroke">
      <table id="accounts" className="w-max min-w-full text-sm md:w-full md:min-w-[720px]">
        <thead className="border-b border-primaryStroke bg-backgroundSecondary">
          <tr>
            <th className={TH}>username</th>
            <th className={TH}>admin</th>
            <th className={TH}>stats</th>
            <th className={cn(TH, 'max-md:hidden')}>password set</th>
            <th className={cn(TH, 'max-md:hidden')}>last login</th>
            <th className={cn(TH, 'text-right')}>actions</th>
          </tr>
        </thead>
        <tbody>
          {list.shared.map((s) => (
            <tr key={`${s.site}-${s.username}`} className="account-shared border-b border-primaryStroke last:border-b-0">
              <td className={TD}>
                <span className="flex items-center gap-2">
                  <span className="truncate font-semibold">{s.username}</span>
                  <Chip tone="blue">shared</Chip>
                </span>
              </td>
              <td className={TD}>
                <Chip>{s.admin}</Chip>
              </td>
              <td className={TD}>
                <Chip>{s.stats}</Chip>
              </td>
              <td className={cn(TD, 'text-textTertiary max-md:hidden')}>from .env</td>
              <td className={cn(TD, 'text-textTertiary max-md:hidden')}>not tracked</td>
              <td className={cn(TD, 'text-right text-textTertiary')}>none</td>
            </tr>
          ))}
          {(list.github ?? []).map((g) => {
            const name = g.login ?? String(g.id);
            return (
              <tr key={`github-${g.id}`} data-github-id={g.id} className="account-github border-b border-primaryStroke last:border-b-0">
                <td className={TD}>
                  <span className="flex items-center gap-2">
                    <Avatar name={name} src={g.avatar_url} size={24} />
                    <Tooltip content={`github id ${g.id}`}>
                      <span tabIndex={0} className="account-github-login truncate font-semibold">
                        {g.login ? `@${g.login}` : name}
                      </span>
                    </Tooltip>
                    <Tooltip content="signs in with github">
                      <span tabIndex={0} aria-label="github" className="inline-flex">
                        <Chip tone="blue">
                          <RiGithubFill aria-hidden size={14} />
                        </Chip>
                      </span>
                    </Tooltip>
                  </span>
                </td>
                <td className={TD}>
                  <Chip>{g.admin}</Chip>
                </td>
                <td className={TD}>
                  {g.stats === 'unknown' ? (
                    <Tooltip content="stats can't be reached">
                      <span tabIndex={0} className="account-github-stats inline-flex">
                        <Chip>unknown</Chip>
                      </span>
                    </Tooltip>
                  ) : (
                    <Chip>{g.stats}</Chip>
                  )}
                </td>
                <td className={cn(TD, 'text-textTertiary max-md:hidden')}>from .env</td>
                <td className={cn(TD, 'whitespace-nowrap text-textSecondary max-md:hidden')}>{g.last_login_at ? <When at={g.last_login_at} /> : <span className="text-textTertiary">never</span>}</td>
                <td className={cn(TD, 'whitespace-nowrap text-right text-textTertiary')}>managed in env</td>
              </tr>
            );
          })}
          {list.rows.map((r) => {
            const gone = r.revoked_at !== null;
            const me = r.id === list.me;
            return (
              <tr key={r.id} data-id={r.id} className={cn('account-row border-b border-primaryStroke last:border-b-0', gone && 'text-textTertiary')}>
                <td className={TD}>
                  <span className="flex items-center gap-2">
                    <Tooltip content={`by ${r.created_by} · ${exact(r.created_at)}`}>
                      <span tabIndex={0} className="account-username truncate font-semibold">
                        {r.username}
                      </span>
                    </Tooltip>
                    {me && <Chip>you</Chip>}
                    {gone && (
                      <Tooltip content={`by ${r.revoked_by ?? 'unknown'} · ${exact(r.revoked_at ?? r.created_at)}`}>
                        <span tabIndex={0} className="inline-flex">
                          <Chip tone="red">removed</Chip>
                        </span>
                      </Tooltip>
                    )}
                  </span>
                </td>
                {(['admin', 'stats'] as const).map((site) => (
                  <td key={site} className={TD}>
                    {gone ? <Chip>{r[site]}</Chip> : <Segmented id={`level-${site}-${r.id}`} label={`${site} level for ${r.username}`} value={r[site]} options={LEVELS} onPick={(to) => onLevel(r, site, to)} />}
                  </td>
                ))}
                <td className={cn(TD, 'whitespace-nowrap text-textSecondary max-md:hidden')}>
                  <When at={r.password_set_at} />
                </td>
                <td className={cn(TD, 'whitespace-nowrap text-textSecondary max-md:hidden')}>{r.last_login_at ? <When at={r.last_login_at} /> : <span className="text-textTertiary">never</span>}</td>
                <td className={TD}>
                  <span className="flex justify-end gap-2">
                    {gone ? (
                      <span className="text-textTertiary">none</span>
                    ) : (
                      <>
                        <Button className="account-reset" onClick={() => onReset(r)}>
                          reset password
                        </Button>
                        {!me && (
                          <Button className="account-remove" variant="outline-danger" onClick={() => onRemove(r)}>
                            remove
                          </Button>
                        )}
                      </>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AddUser({ open, onClose, onMade, onFail }: { open: boolean; onClose: () => void; onMade: (name: string, password: string | null) => void; onFail: (e: unknown) => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [admin, setAdmin] = useState<Level>('view');
  const [stats, setStats] = useState<Level>('view');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setPassword('');
    setAdmin('view');
    setStats('view');
  }, [open]);

  const clean = name.trim().toLowerCase();
  const nameOk = NAME.test(clean);
  const passwordOk = fits(password);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!nameOk || !passwordOk) {
      onFail(new ApiError(nameOk ? '12 to 256 characters' : '2 to 32 letters, digits, - or _', 400, null));
      return;
    }
    setBusy(true);
    addAccount(clean, password, admin, stats)
      .then((r) => {
        if (r.password) return onMade(r.username, r.password);
        setDone(true);
        return held().then(() => onMade(r.username, null));
      })
      .catch(onFail)
      .finally(() => {
        setBusy(false);
        setDone(false);
      });
  };

  return (
    <Modal
      id="account-add"
      open={open}
      heading="add user"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button id="account-add-cancel" size="md" disabled={busy} onClick={onClose}>
            cancel
          </Button>
          <Button id="account-add-submit" size="md" variant="primary" type="submit" form="account-add-form" disabled={busy}>
            <DoneLabel done={done}>add</DoneLabel>
          </Button>
        </>
      }
    >
      <form id="account-add-form" onSubmit={submit} className="flex flex-col gap-3">
        <label className="relative">
          <span className="sr-only">username</span>
          <input
            id="account-add-name"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={32}
            placeholder="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={name.trim() !== '' && !nameOk ? true : undefined}
            className={FIELD}
          />
        </label>
        <label className="relative">
          <span className="sr-only">password, empty makes one</span>
          <input
            id="account-add-password"
            type="password"
            autoComplete="new-password"
            placeholder="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!passwordOk ? true : undefined}
            className={FIELD}
          />
        </label>
        <div className="flex flex-col gap-2">
          {(
            [
              ['admin', admin, setAdmin],
              ['stats', stats, setStats]
            ] as const
          ).map(([site, value, set]) => (
            <div key={site} className="flex items-center justify-between gap-3">
              <span className="text-sm text-textSecondary">{site}</span>
              <Segmented id={`account-add-${site}`} label={`${site} level`} value={value} options={LEVELS} onPick={set} />
            </div>
          ))}
        </div>
      </form>
    </Modal>
  );
}

function PasswordShown({ shown, onClose }: { shown: Shown | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!shown) setCopied(false);
  }, [shown]);

  const copy = () => {
    if (!shown) return;
    navigator.clipboard?.writeText(shown.password).then(() => setCopied(true));
  };

  return (
    <Modal
      id="account-password"
      open={shown !== null}
      heading={shown ? `password for ${shown.name}` : ''}
      onClose={onClose}
      wide
      footer={
        <Button id="account-password-done" size="md" variant="primary" onClick={onClose}>
          done
        </Button>
      }
    >
      {shown && (
        <>
          <div className="flex w-full items-center gap-2">
            <code id="account-password-value" className="min-w-0 flex-1 select-all break-all rounded-control border border-primaryStroke bg-background px-3 py-2 text-left font-code text-sm">
              {shown.password}
            </code>
            <Tooltip content={copied ? 'copied' : 'copy password'}>
              <button id="account-password-copy" type="button" aria-label="copy password" onClick={copy} className={cn(ICON_BUTTON, copied && 'border-primaryBlue text-primaryBlue')}>
                {copied ? <RiCheckLine aria-hidden size={16} /> : <RiFileCopyLine aria-hidden size={16} />}
              </button>
            </Tooltip>
          </div>
          <p className="text-textSecondary">shown once. copy it now.</p>
        </>
      )}
    </Modal>
  );
}
