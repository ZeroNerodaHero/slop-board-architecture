import {
  RiCloseLine,
  RiCameraLine,
  RiCheckboxBlankCircleLine,
  RiEyeOffLine,
  RiIndeterminateCircleLine,
  RiUserLine,
  RiTimeLine,
  RiUserSmileLine
} from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import {
  accountAtom,
  clearRenameStatus,
  hasPasswordAtom,
  loadOAuthProviders,
  meAtom,
  oauthProvidersAtom,
  oauthVerifiedAtom,
  openAuthDialog,
  RENAME_DAYS,
  renameDaysLeftAtom,
  renameBusyAtom,
  renameMe,
  renameStatusAtom,
  sameAccount
} from '@/infra/atoms/auth-atoms';
import { chars } from '@/infra/atoms/chat-atoms';
import { clearPresenceNote, type PresenceChoice, presenceChoiceAtom, presenceChoiceNoteAtom, setPresenceChoice } from '@/infra/atoms/presence-atoms';
import { profileTabUp, startSave, tellIfTabGone } from '@/infra/atoms/profile-refusals';
import { loadGroups, myBadgesAtom } from '@/infra/atoms/groups-atoms';
import {
  BIO_LATE_MS,
  bioInOneLine,
  canEditProfileAtom,
  clearAvatarStatus,
  closeMyBio,
  holdMyBio,
  identityChanged,
  keepMyBio,
  letGoOfMyBio,
  loadMyProfile,
  lookAtMyBio,
  myAvatarVersionAtom,
  myBioWaits,
  openMyBio,
  myCustomAvatarAtom,
  myNameAtom,
  profileAvatarStatusAtom,
  profileBioAtom,
  profileBioStatusAtom,
  profileBioWaitsAtom,
  profileForAtom,
  takeNewerBio,
  typeMyBio,
  whyNotEditAtom
} from '@/infra/atoms/profile-atoms';
import { leaveUserModal, pickTab } from '@/infra/atoms/user-modal-atoms';
import { api, groupWords } from '@/infra/api';
import { savedSocialsAtom, sendingSocialsAtom } from '@/infra/atoms/socials-atoms';
import { focusFromNowhere } from '@/infra/focus-back';
import { cleanSocials, type Socials as SocialsDoc } from '@/infra/socials';
import { cleanName, isValidName } from '@/infra/names';
import { askOwn } from '@/infra/own-reads';
import { shouldIgnore } from '@/infra/save-shortcut';
import { store } from '@/infra/store';
import { AvatarDialog } from '@/shared-components/AvatarDialog';
import { Badge } from '@/shared-components/Badge';
import { Button, buttonClassName } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { Face } from '@/shared-components/Face';
import { OAuthMark } from '@/shared-components/OAuthMark';
import { INPUT } from '@/shared-components/input';
import { Block, OptionCard, PasswordInput, SECTION_TITLE, Status } from '@/shared-components/user-modal/parts';
import { SaveTip } from '@/shared-components/SaveTip';
import { Socials } from '@/shared-components/Socials';
import { SocialsEditor } from '@/shared-components/SocialsEditor';
import { Tooltip } from '@/shared-components/Tooltip';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { cn } from '@/utils/cn';

const NAME_MAX = 32;

type LinksLoad = { kind: 'loading' } | { kind: 'ready'; doc: SocialsDoc } | { kind: 'failed' };

function Links({ me }: { me: string }) {
  const [load, setLoad] = useState<LinksLoad>({ kind: 'loading' });
  const [tries, setTries] = useState(0);
  const [editing, setEditing] = useState(false);
  const saved = useAtomValue(savedSocialsAtom)[me];
  const sending = useAtomValue(sendingSocialsAtom);
  const [before] = useState(saved);
  const editRef = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) focusFromNowhere(editRef.current, { preventScroll: false });
    wasEditing.current = editing;
  }, [editing]);
  useEffect(() => {
    let live = true;
    const hear = askOwn(me);
    api
      .user(me)
      .then((card) => {
        hear(card);
        if (live) setLoad({ kind: 'ready', doc: cleanSocials(card.socials) });
      })
      .catch(() => {
        if (live) setLoad((had) => (had.kind === 'ready' ? had : { kind: 'failed' }));
      });
    return () => {
      live = false;
    };
  }, [me, tries]);
  const shown: LinksLoad = saved && (load.kind === 'ready' || saved !== before) ? { kind: 'ready', doc: saved } : load;
  const doc = shown.kind === 'ready' ? (sending ?? shown.doc) : null;
  return (
    <Block title="links">
      {shown.kind === 'loading' && <span aria-busy="true" className="block h-8 w-24 rounded-control bg-backgroundTertiary" />}
      {shown.kind === 'failed' && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-textSecondary">could not load your links</span>
          <Button
            id="profile-links-retry"
            size="sm"
            onClick={() => {
              setLoad({ kind: 'loading' });
              setTries((n) => n + 1);
            }}
          >
            try again
          </Button>
        </div>
      )}
      {shown.kind === 'ready' &&
        doc &&
        (editing ? (
          <SocialsEditor name={me} doc={shown.doc} sending={sending} styled bare onDraft={() => undefined} onDone={() => setEditing(false)} />
        ) : (
          <div className="flex flex-col items-start gap-3">
            {doc.links.length > 0 && <Socials id="profile-links" name={me} doc={doc} />}
            <Button id="socials-edit" ref={editRef} size="sm" variant="outline" onClick={() => setEditing(true)}>
              {doc.links.length > 0 ? 'edit links' : 'add links'}
            </Button>
          </div>
        ))}
    </Block>
  );
}

function Rename({ me }: { me: string }) {
  const busy = useAtomValue(renameBusyAtom);
  const status = useAtomValue(renameStatusAtom);
  const left = useAtomValue(renameDaysLeftAtom);
  const hasPassword = useAtomValue(hasPasswordAtom);
  const [next, setNext] = useState(me);
  const [password, setPassword] = useState('');
  const [asking, setAsking] = useState(false);
  const [short, setShort] = useState(0);
  const pw = useRef<HTMLDivElement>(null);

  useEffect(() => {
    clearRenameStatus();
  }, []);

  useEffect(() => {
    const box = pw.current;
    if (!box || !short) return;
    box.style.animation = 'none';
    void box.offsetWidth;
    box.style.animation = '';
  }, [short]);

  const wanted = cleanName(next);
  const locked = left !== null;
  const bad = /[^a-z0-9_-]/.test(wanted);
  const changed = !locked && !bad && isValidName(wanted) && wanted !== me;
  const ready = changed && !busy;
  const cooldown = left === null ? `${RENAME_DAYS} day name cooldown` : `${RENAME_DAYS} day name cooldown, ${left} ${left === 1 ? 'day' : 'days'} left`;
  const renameRef = useSaveShortcut({ dirty: changed, busy, save: rename });

  function reset() {
    setNext(me);
    setPassword('');
    clearRenameStatus();
  }

  function close() {
    setAsking(false);
    setPassword('');
    setShort(0);
    clearRenameStatus();
  }

  async function rename() {
    if (!ready) return;
    if (hasPassword && !asking) {
      clearRenameStatus();
      setAsking(true);
      return;
    }
    if (hasPassword && password.length < 8) {
      setShort((n) => n + 1);
      return;
    }
    const same = sameAccount();
    const turn = startSave('username');
    if (await renameMe(wanted, password)) {
      turn.saved();
      identityChanged();
    } else if (same() && turn.refused()) tellIfTabGone('username', renameStatusAtom);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    await rename();
  }

  return (
    <section className="py-4 first:pt-0 last:pb-0">
      <div className="mb-2 flex items-center gap-1.5">
        <h3 className={SECTION_TITLE}>username</h3>
        <span aria-hidden className="text-xs font-semibold text-textTertiary">
          ·
        </span>
        <Tooltip content={cooldown}>
          <span
            id="profile-rename-cooldown"
            role="img"
            aria-label={cooldown}
            tabIndex={0}
            className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-textTertiary hover:text-textPrimary focus-visible:text-textPrimary"
          >
            {left ?? RENAME_DAYS}
            <RiTimeLine aria-hidden size={14} />
          </span>
        </Tooltip>
      </div>
      <form onSubmit={(e) => void submit(e)}>
        <input type="text" name="username" value={me} autoComplete="username" readOnly tabIndex={-1} aria-hidden className="sr-only" />
        <div className="flex flex-wrap gap-1.5">
          <div className="relative min-w-0 flex-1 basis-40">
            <input
              id="profile-new-name"
              value={locked ? me : next}
              disabled={locked}
              onChange={(e) => {
                setNext(e.target.value);
              }}
              aria-label="name"
              aria-invalid={bad || undefined}
              aria-describedby={bad ? 'profile-rename-error' : undefined}
              placeholder="name"
              maxLength={NAME_MAX}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className={cn(INPUT, 'pr-14', bad && 'border-decrease focus:border-decrease motion-safe:animate-shake')}
            />
            <span id="profile-rename-error" className="sr-only">
              {bad ? 'only a-z 0-9 _ -' : ''}
            </span>
            <span
              id="profile-new-name-count"
              aria-hidden
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs tabular-nums text-textTertiary"
            >
              {`${(locked ? me : next).length}/${NAME_MAX}`}
            </span>
          </div>
          <div className={cn('flex gap-1.5', !changed && 'invisible')}>
            <SaveTip label="rename">
              <Button ref={renameRef} id="profile-rename" type="submit" size="sm" variant="outline" disabled={!ready}>
                rename
              </Button>
            </SaveTip>
            <Button id="profile-rename-cancel" size="sm" onClick={reset}>
              cancel
            </Button>
          </div>
        </div>
      </form>
      {asking && (
        <ConfirmDialog
          id="profile-rename-confirm"
          title={`rename to ${wanted}`}
          closable
          yes="rename"
          no="cancel"
          yesVariant="primary"
          stayOpen
          busy={busy}
          error={status}
          onYes={() => void rename()}
          onNo={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void rename();
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || shouldIgnore(e.nativeEvent) || !(e.target instanceof HTMLInputElement)) return;
              e.preventDefault();
              e.stopPropagation();
              void rename();
            }}
          >
            <input type="text" name="username" value={me} autoComplete="username" readOnly tabIndex={-1} aria-hidden className="sr-only" />
            <div ref={pw} className={cn(short > 0 && 'motion-safe:animate-shake')}>
              <PasswordInput
                id="profile-rename-password"
                value={password}
                onChange={(v) => {
                  setPassword(v);
                  if (short) setShort(0);
                }}
                autoComplete="current-password"
                placeholder="password"
                label="your password"
                invalid={short > 0}
              />
            </div>
          </form>
        </ConfirmDialog>
      )}
      <Status id="profile-rename-status" text={asking ? '' : status} quiet />
    </section>
  );
}

const MAX_BIO_CHARS = 200;
const COUNTER_FROM = 100;
const SAVE_DELAY_MS = 800;
const BUBBLE_LINE = 22;
const PRESS_ENDS = ['pointerup', 'pointercancel', 'contextmenu', 'dragend'];

function fitBubble(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(BUBBLE_LINE * 2, Math.max(BUBBLE_LINE, el.scrollHeight))}px`;
}

function putInOneLine(el: HTMLTextAreaElement) {
  const { words, caret } = bioInOneLine(el.value, el.selectionEnd);
  if (words === el.value) return;
  el.value = words;
  el.setSelectionRange(caret, caret);
}

function BioOnItsWay() {
  const [late, setLate] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), BIO_LATE_MS);
    return () => window.clearTimeout(timer);
  }, [tries]);
  if (!late) return <span aria-hidden className="absolute left-3.5 top-1/2 h-4 w-24 -translate-y-1/2 rounded-control bg-backgroundTertiary" />;
  return (
    <div className="absolute inset-0 flex items-center gap-2 pl-3.5 pr-2">
      <span id="profile-bio-late" role="status" className="min-w-0 flex-1 truncate text-sm text-textSecondary">
        could not load your status
      </span>
      <Button
        id="profile-bio-retry"
        size="sm"
        onClick={() => {
          setLate(false);
          setTries((n) => n + 1);
          void loadMyProfile();
        }}
      >
        try again
      </Button>
    </div>
  );
}

function StatusBubble({ bio, canEdit }: { bio: string; canEdit: boolean }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const pressed = useRef(false);
  const waits = useAtomValue(profileBioWaitsAtom);
  const timer = useRef<number | undefined>(undefined);
  const used = chars(bio.trim());
  const left = MAX_BIO_CHARS - used;
  const live = bio.length > 0 && canEdit;

  useLayoutEffect(() => {
    if (area.current) fitBubble(area.current);
  }, [bio]);

  useEffect(() => {
    const el = area.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const watch = new ResizeObserver(() => fitBubble(el));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (waits && document.activeElement === area.current) area.current?.blur();
  }, [waits]);

  const isPicked = () => area.current !== null && (pressed.current || area.current.selectionStart !== area.current.selectionEnd);

  useEffect(() => {
    const released = () => {
      pressed.current = false;
      takeNewerBio();
    };
    document.addEventListener('selectionchange', takeNewerBio);
    for (const end of PRESS_ENDS) document.addEventListener(end, released, true);
    return () => {
      document.removeEventListener('selectionchange', takeNewerBio);
      for (const end of PRESS_ENDS) document.removeEventListener(end, released, true);
    };
  }, []);

  function flush(left: boolean) {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (left && document.activeElement !== area.current) letGoOfMyBio();
    keepMyBio(left);
  }

  useLayoutEffect(() => {
    openMyBio();
    return closeMyBio;
  }, []);

  useEffect(
    () => () => {
      letGoOfMyBio();
      if ((timer.current !== undefined || myBioWaits()) && store.get(profileForAtom) === store.get(myNameAtom)) flush(true);
    },
    []
  );

  function change(value: string) {
    typeMyBio(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(false), SAVE_DELAY_MS);
  }

  return (
    <div className="group/bubble relative mt-3.5">
      <div className="flex h-16 items-center rounded-control slim:h-12 border border-primaryStroke bg-background pl-3.5 pr-1 focus-within:border-primaryBlue bubble:rounded-card">
        <textarea
          ref={area}
          id="profile-bio"
          rows={1}
          value={bio}
          onChange={(e) => {
            putInOneLine(e.target);
            change(e.target.value);
          }}
          onFocus={() => {
            holdMyBio(isPicked);
            lookAtMyBio();
          }}
          onPointerDown={() => (pressed.current = true)}
          onBlur={() => flush(true)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || shouldIgnore(e.nativeEvent)) return;
            e.preventDefault();
            flush(false);
          }}
          aria-label="status"
          placeholder="status"
          maxLength={MAX_BIO_CHARS}
          disabled={!canEdit || waits}
          aria-busy={waits || undefined}
          autoComplete="off"
          aria-describedby="profile-bio-count"
          className={cn(
            'block min-w-0 flex-1 resize-none overflow-y-auto bg-transparent p-0 text-base leading-[22px] text-textPrimary outline-none [scrollbar-gutter:stable] [scrollbar-width:thin] placeholder:text-textTertiary disabled:cursor-not-allowed max-md:text-[length:max(1rem,16px)]',
            waits && 'placeholder:text-transparent'
          )}
        />
        {waits && <BioOnItsWay />}
        <span
          id="profile-bio-count"
          className={cn('mr-0.5 w-7 shrink-0 text-right text-xs tabular-nums text-textTertiary', left < 20 && 'text-decrease', used < COUNTER_FROM && 'invisible')}
        >
          {left}
        </span>
        <button
          id="profile-bio-clear"
          type="button"
          aria-label="clear"
          disabled={!live}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            change('');
            area.current?.focus();
          }}
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-textSecondary transition-[color,transform] duration-100 hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:active:scale-100 max-md:h-11 max-md:w-11',
            !live && 'invisible'
          )}
        >
          <RiCloseLine aria-hidden size={16} />
        </button>
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute -top-1.5 left-[23px] h-2.5 w-2.5 rotate-45 border-l border-t border-primaryStroke bg-background group-focus-within/bubble:border-primaryBlue"
      />
    </div>
  );
}

const PRESENCE_OPTIONS: readonly {
  choice: PresenceChoice;
  label: string;
  icon: ReactNode;
}[] = [
  {
    choice: 'online',
    label: 'online',
    icon: <RiCheckboxBlankCircleLine aria-hidden size={28} className="text-increase" />
  },
  {
    choice: 'dnd',
    label: 'do not disturb',
    icon: <RiIndeterminateCircleLine aria-hidden size={28} className="text-caution" />
  },
  {
    choice: 'invisible',
    label: 'appear offline',
    icon: <RiEyeOffLine aria-hidden size={28} className="text-textTertiary" />
  }
];

export function ProfileTab() {
  const me = useAtomValue(meAtom);
  const account = useAtomValue(accountAtom);
  const oauthVerified = useAtomValue(oauthVerifiedAtom);
  const oauthProviders = useAtomValue(oauthProvidersAtom);
  useEffect(() => {
    if (me) void loadOAuthProviders();
  }, [me]);
  const name = useAtomValue(myNameAtom);
  const avatar = useAtomValue(myAvatarVersionAtom);
  const customAvatar = useAtomValue(myCustomAvatarAtom);
  const avatarStatus = useAtomValue(profileAvatarStatusAtom);
  const bio = useAtomValue(profileBioAtom);
  const bioStatus = useAtomValue(profileBioStatusAtom);
  const canEdit = useAtomValue(canEditProfileAtom);
  const whyNot = useAtomValue(whyNotEditAtom);
  const badges = useAtomValue(myBadgesAtom);
  const choice = useAtomValue(presenceChoiceAtom);
  const presenceNote = useAtomValue(presenceChoiceNoteAtom);
  const [picking, setPicking] = useState(false);

  useLayoutEffect(() => {
    clearPresenceNote();
    clearAvatarStatus();
    return profileTabUp();
  }, []);

  useEffect(() => {
    void loadMyProfile();
    if (me) void loadGroups();
  }, []);

  const named = isValidName(name);

  return (
    <div className="divide-y divide-primaryStroke">
      <section className="pb-4">
        <div className="flex flex-wrap items-center gap-3">
          {canEdit ? (
            <button
              id="profile-avatar-open"
              type="button"
              aria-label="change picture"
              aria-haspopup="dialog"
              onClick={() => setPicking(true)}
              className="group/avatar relative flex shrink-0 rounded-avatar transition-transform duration-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:active:scale-100"
            >
              <Face name={name} version={avatar} className="h-14 w-14 text-2xl" />
              <span aria-hidden className="absolute inset-0 overflow-hidden rounded-avatar">
                <span className="absolute inset-0 flex items-center justify-center rounded-avatar bg-black/50 text-white opacity-0 transition-opacity duration-150 group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100 group-active/avatar:opacity-100">
                  <RiCameraLine size={12} />
                </span>
              </span>
            </button>
          ) : (
            <div className="flex shrink-0">
              <Face name={name} version={avatar} className="h-14 w-14 text-2xl" />
            </div>
          )}
          {picking && <AvatarDialog name={name} version={avatar} custom={customAvatar} onClose={() => setPicking(false)} />}
          <div className="min-w-0 flex-1 select-none">
            <p className="flex items-center gap-1.5 font-semibold leading-tight slim:flex-wrap">
              <span className={cn('truncate', !name && 'font-normal text-textTertiary')}>{me ?? 'anonymous'}</span>
              {me ? (
                <Tooltip content="logged in: this name is yours">
                  <span role="img" aria-label="logged in" className="shrink-0 text-increase">
                    ✓
                  </span>
                </Tooltip>
              ) : (
                <span className="shrink-0 rounded-control border border-primaryStroke px-1.5 text-xs font-semibold leading-5 text-textTertiary">guest</span>
              )}
              {me && oauthVerified && <OAuthMark id="profile-oauth-verified" size={14} />}
              {me &&
                badges.map((group) => {
                  const words = groupWords(group);
                  return (
                    <Tooltip key={group.name} content={`${words.title}${words.tag ? ` #${words.tag}` : ''}: change it in groups`}>
                      <button type="button" onClick={() => pickTab('groups')} className="shrink-0 slim:relative slim:after:absolute slim:after:inset-x-0 slim:after:-bottom-1 slim:after:-top-4">
                        <Badge group={group} />
                      </button>
                    </Tooltip>
                  );
                })}
            </p>
            {named && (
              <div className="mt-1 flex flex-wrap gap-1.5 slim:mt-2 slim:gap-y-2">
                <Link
                  id="profile-your-page"
                  to={`/profile/${name}`}
                  onClick={leaveUserModal}
                  className={buttonClassName('secondary', 'gap-1.5 whitespace-nowrap', 'sm')}
                >
                  <RiUserLine aria-hidden size={14} />
                  profile
                </Link>
                <Link
                  id="profile-about-me"
                  to={`/about-me/${encodeURIComponent(name)}`}
                  onClick={leaveUserModal}
                  className={buttonClassName('secondary', 'gap-1.5 whitespace-nowrap', 'sm')}
                >
                  <RiUserSmileLine aria-hidden size={14} />
                  about me
                </Link>
              </div>
            )}
            {!canEdit && (
              <p id="profile-why-not" className="truncate text-sm text-textSecondary">
                {whyNot}
              </p>
            )}
            <Status id="profile-avatar-status" text={avatarStatus} quiet />
          </div>
          {me && !oauthVerified && oauthProviders?.length !== 0 && (
            <div aria-hidden={oauthProviders === undefined || undefined} className={cn('flex flex-wrap gap-1.5', oauthProviders === undefined && 'invisible')}>
              <Button id="profile-get-verified" size="sm" variant="outline" onClick={() => pickTab('security')}>
                get verified
              </Button>
            </div>
          )}
        </div>
        <StatusBubble bio={bio} canEdit={canEdit} />
        <p id="profile-bio-status" className="sr-only">
          {bioStatus}
        </p>
      </section>

      <Block title="presence">
        <fieldset disabled={!canEdit} className="relative m-0 border-0 p-0 disabled:opacity-60">
          <legend className="sr-only">presence</legend>
          <div role="presentation" className="grid grid-cols-3 gap-2">
            {PRESENCE_OPTIONS.map(({ choice: c, label, icon }) => (
              <OptionCard
                key={c}
                id={`presence-${c}`}
                name="presence"
                checked={c === choice}
                onChange={() => void setPresenceChoice(name, c).then((settled) => settled || tellIfTabGone('presence', presenceChoiceNoteAtom))}
                picture={icon}
                label={label}
                stacked
              />
            ))}
          </div>
        </fieldset>
        <Status id="presence-note" text={presenceNote} quiet />
      </Block>

      {me && <Links key={`links-${account}`} me={me} />}

      {me ? (
        <Rename key={`rename-${me}`} me={me} />
      ) : (
        <Block title="username">
          <Button id="profile-sign-up" size="sm" variant="outline" onClick={() => openAuthDialog('login')}>
            sign up
          </Button>
        </Block>
      )}
    </div>
  );
}
