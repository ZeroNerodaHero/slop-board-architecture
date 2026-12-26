import { useAtomValue } from 'jotai';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { KeepPlace } from '@/app/profile/KeepPlace';
import { PhoneProfile, PhoneProfileLoading, ProfileEmpty } from '@/app/profile/PhoneProfile';
import { PhoneProfileBar } from '@/app/profile/PhoneProfileBar';
import { ProfileHeader } from '@/app/profile/ProfileHeader';
import { type AboutPage, shownBlocks, withoutSocials } from '@/infra/about-blocks';
import { deskHold, type DeskHold } from '@/infra/about-desk';
import { api, isMissingPage } from '@/infra/api';
import { askUntilAnswered } from '@/infra/ask-until-answered';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { usePhoneBack } from '@/infra/back-trail';
import { useIsMobile } from '@/infra/mobile';
import { cleanName, isValidName } from '@/infra/names';
import { useTabTitle } from '@/infra/use-tab-title';
import { About } from '@/shared-components/About';
import { AboutBar } from '@/shared-components/about/AboutBar';
import { useBarShift } from '@/shared-components/about/useBarShift';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { NoSuchUser } from '@/shared-components/NoSuchUser';
import { PageFrame } from '@/shared-components/PageFrame';
import { profilePath } from '@/shared-components/ProfileLink';
import { useProfileCard } from '@/shared-components/ProfilePopup';
import { WindowKeeper } from '@/shared-components/WindowKeeper';
import { cn } from '@/utils/cn';

type Load = { kind: 'loading' } | { kind: 'page'; page: AboutPage } | { kind: 'gone' } | { kind: 'failed' };

const shownOf = (page: AboutPage) => JSON.stringify({ ...page, changed: undefined, cut: undefined, version: undefined, owner: undefined });

function usePage(name: string) {
  const [load, setLoad] = useState<Load>(isValidName(name) ? { kind: 'loading' } : { kind: 'gone' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!isValidName(name)) return;
    return askUntilAnswered(
      (options) => api.aboutBlocks(name, options),
      (page) => setLoad({ kind: 'page', page }),
      (err) => setLoad(isMissingPage(err) ? { kind: 'gone' } : { kind: 'failed' })
    );
  }, [name, tries]);
  const retry = () => {
    setLoad({ kind: 'loading' });
    setTries((n) => n + 1);
  };
  const rereads = useRef(0);
  const published = (page: AboutPage) => {
    rereads.current += 1;
    setLoad({ kind: 'page', page });
  };
  const reread = useCallback(() => {
    const nth = ++rereads.current;
    api
      .aboutBlocks(name)
      .then((page) => {
        if (rereads.current === nth) setLoad((was) => (was.kind === 'page' && shownOf(was.page) === shownOf(page) ? was : { kind: 'page', page }));
      })
      .catch(() => undefined);
    return () => {
      rereads.current += 1;
    };
  }, [name]);
  return { load, retry, published, reread };
}

function PageBody({ phone, tab, name, mine, editing, children }: { phone: boolean; tab: boolean; name: string; mine: boolean; editing: boolean; children: ReactNode }) {
  const peek = useProfileCard(name, phone);
  if (phone && !mine && !peek.card && !peek.failed && !peek.gone) return <PhoneProfileLoading mine={false} tab={tab} />;
  return (
    <PhoneProfile phone={phone} tab={tab} name={name} mine={mine} editing={editing} peek={peek}>
      {children}
    </PhoneProfile>
  );
}

function Nothing({ name, avatar }: { name: string; avatar: number | null }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <Face name={name} version={avatar} className="size-16 rounded-avatar text-2xl" />
      <p className="text-sm text-textSecondary">nothing here yet</p>
    </div>
  );
}

function Loaded({
  name,
  page,
  mine,
  editing,
  setEditing,
  setPending,
  onPage,
  held
}: {
  name: string;
  page: AboutPage;
  mine: boolean;
  editing: boolean;
  setEditing: (on: boolean) => void;
  setPending: (on: boolean) => void;
  onPage: (page: AboutPage) => void;
  held: DeskHold;
}) {
  const mobile = useIsMobile();
  if (!mine && shownBlocks(page.blocks, page.socials.links.length).length === 0) return mobile ? <ProfileEmpty /> : <Nothing name={name} avatar={page.avatar} />;
  return (
    <About
      name={name}
      start={page}
      edit={mine}
      editing={mine && editing}
      onEditing={setEditing}
      onPending={setPending}
      onPage={onPage}
      id={`profile-${name}`}
      hideSocials={mobile && !mine}
      held={held}
    />
  );
}

function InTab({ phoneBar, children }: { phoneBar: ReactNode; children: ReactNode }) {
  return (
    <>
      {phoneBar}
      {children}
    </>
  );
}

const wantsEditor = (state: unknown) => (state as { edit?: boolean } | null)?.edit === true;

function Body({ name, tab = false }: { name: string; tab?: boolean }) {
  const { load, retry, published, reread } = usePage(name);
  useBarShift();
  const me = useAtomValue(meAtom);
  const mine = me === name;
  const mobile = useIsMobile();
  const back = usePhoneBack();
  const navigate = useNavigate();
  const { state: asked } = useLocation();
  const [editing, setEditing] = useState(!tab && wantsEditor(asked));
  const [pending, setPending] = useState(false);
  const [held] = useState(deskHold);
  useEffect(() => {
    if (!tab && wantsEditor(asked)) void navigate(profilePath(name), { replace: true, state: null, preventScrollReset: true });
  }, [tab, asked, name, navigate]);
  const edit = () => {
    if (tab) return void navigate(profilePath(name), { state: { edit: true } });
    held.set(null);
    setEditing(true);
  };
  const inEditor = editing && mine;
  const wasInEditor = useRef(false);
  useEffect(() => {
    const left = wasInEditor.current && !inEditor;
    wasInEditor.current = inEditor;
    return left ? reread() : undefined;
  }, [inEditor, reread]);
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const [note, setNote] = useState<HTMLElement | null>(null);
  const bar = useMemo(() => ({ start, end, note, compact: mobile }), [start, end, note, mobile]);
  const [wasMine, setWasMine] = useState(mine);
  if (wasMine !== mine) {
    setWasMine(mine);
    if (!mine) setEditing(false);
  }
  const waiting = load.kind === 'loading' || (load.kind === 'page' && me === undefined);
  useTabTitle(tab ? null : load.kind === 'gone' ? 'no such user' : name);
  const Frame = tab ? InTab : PageFrame;
  return (
    <Frame
      title={name}
      titleId="profile-title"
      wide
      phoneBar={
        <PhoneProfileBar
          name={name}
          back={tab ? null : back}
          state={load.kind}
          known={me !== undefined}
          mine={mine}
          avatar={load.kind === 'page' ? load.page.avatar : null}
          pending={pending}
          editing={editing && mine}
          onEdit={edit}
          startRef={setStart}
          endRef={setEnd}
          noteRef={setNote}
        />
      }
      deskBar={
        <ProfileHeader
          name={name}
          mine={me === undefined ? undefined : mine}
          state={load.kind}
          pageAvatar={load.kind === 'page' ? load.page.avatar : null}
          editing={editing && mine}
          pending={pending}
          onEdit={edit}
          startRef={setStart}
          endRef={setEnd}
          noteRef={setNote}
        />
      }
    >
      <div className="max-md:px-4 max-md:pb-8">
        <div id="profile-page" className={cn('mx-auto flex w-full flex-col gap-4 md:w-4/5', editing && mine && 'overflow-x-clip max-md:-mx-4 max-md:w-auto max-md:px-4')}>
          {waiting && mobile && <PhoneProfileLoading mine={me === undefined ? undefined : mine} tab={tab} />}
          {waiting && !mobile && (
            <div aria-busy="true" className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <span key={i} className="block h-20 rounded-card bg-backgroundTertiary" />
              ))}
            </div>
          )}
          {load.kind === 'page' && me !== undefined && (
            <AboutBar key={String(mine)} value={bar}>
              <PageBody phone={mobile} tab={tab} name={name} mine={mine} editing={editing && mine}>
                <Loaded
                  name={name}
                  page={mine || !mobile ? load.page : withoutSocials(load.page)}
                  mine={mine}
                  editing={editing && mine}
                  setEditing={setEditing}
                  setPending={setPending}
                  onPage={published}
                  held={held}
                />
              </PageBody>
            </AboutBar>
          )}
          {load.kind === 'gone' && <NoSuchUser id="profile-gone" />}
          {load.kind === 'failed' && (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <p className="text-sm text-textSecondary">could not load this page</p>
              <Button size="sm" onClick={retry}>
                try again
              </Button>
            </div>
          )}
        </div>
      </div>
      <KeepPlace editing={editing && mine} />
    </Frame>
  );
}

export function ProfilePage() {
  const { name } = useParams<{ name: string }>();
  const clean = cleanName(name);
  return (
    <WindowKeeper key={clean}>
      <Body name={clean} />
    </WindowKeeper>
  );
}

export function ProfileTab({ name }: { name: string }) {
  return <Body key={name} name={name} tab />;
}
