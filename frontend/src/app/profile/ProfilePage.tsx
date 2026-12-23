import { RiPencilLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';

import { PhoneProfile, PhoneProfileLoading, ProfileEmpty } from '@/app/profile/PhoneProfile';
import { ProfileHeader } from '@/app/profile/ProfileHeader';
import { type AboutPage, shownBlocks } from '@/infra/about-blocks';
import { api, isMissingPage } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { usePhoneBack } from '@/infra/back-trail';
import { useIsMobile } from '@/infra/mobile';
import { cleanName, isValidName } from '@/infra/names';
import { useTabTitle } from '@/infra/use-tab-title';
import { About } from '@/shared-components/About';
import { AboutBar } from '@/shared-components/about/AboutBar';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { NoSuchUser } from '@/shared-components/NoSuchUser';
import { PageFrame } from '@/shared-components/PageFrame';
import { PhoneBar } from '@/shared-components/PhoneBar';
import { useProfileCard } from '@/shared-components/ProfilePopup';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

type Load = { kind: 'loading' } | { kind: 'page'; page: AboutPage } | { kind: 'gone' } | { kind: 'failed' };

function usePage(name: string) {
  const [load, setLoad] = useState<Load>(isValidName(name) ? { kind: 'loading' } : { kind: 'gone' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!isValidName(name)) return;
    let live = true;
    api
      .aboutBlocks(name)
      .then((page) => {
        if (live) setLoad({ kind: 'page', page });
      })
      .catch((err: unknown) => {
        if (!live) return;
        setLoad(isMissingPage(err) ? { kind: 'gone' } : { kind: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [name, tries]);
  const retry = () => {
    setLoad({ kind: 'loading' });
    setTries((n) => n + 1);
  };
  const published = (page: AboutPage) => setLoad({ kind: 'page', page });
  return { load, retry, published };
}

function PhoneBody({ name, mine, editing, page, children }: { name: string; mine: boolean; editing: boolean; page: AboutPage; children: ReactNode }) {
  const peek = useProfileCard(name);
  if (!peek.card && !peek.failed && !peek.gone && !editing) return <PhoneProfileLoading />;
  return (
    <PhoneProfile
      name={name}
      mine={mine}
      editing={editing}
      peek={peek}
      avatar={peek.card?.avatar ?? page.avatar}
      joined={page.joined}
      followers={page.followers}
      socials={page.socials}
    >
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
  pending,
  setPending,
  onPage
}: {
  name: string;
  page: AboutPage;
  mine: boolean;
  editing: boolean;
  setEditing: (on: boolean) => void;
  pending: boolean;
  setPending: (on: boolean) => void;
  onPage: (page: AboutPage) => void;
}) {
  const mobile = useIsMobile();
  const editRef = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  if (!mine && shownBlocks(page.blocks, page.socials.links.length).length === 0) return mobile ? <ProfileEmpty /> : <Nothing name={name} avatar={page.avatar} />;
  return (
    <>
      {mobile && mine && !editing && (
        <div className="flex justify-end pb-3">
          <Tooltip content={pending ? 'draft not published' : null}>
            <Button
              id="about-edit"
              ref={editRef}
              size="sm"
              className="relative gap-1.5"
              aria-label={pending ? 'edit about, draft waiting' : 'edit about'}
              onClick={() => setEditing(true)}
            >
              <RiPencilLine size={14} aria-hidden />
              edit about
              {pending && (
                <span id="about-edit-draft" aria-hidden className="absolute -right-1 -top-1 size-2.5 rounded-control border-2 border-background bg-amber-400" />
              )}
            </Button>
          </Tooltip>
        </div>
      )}
      <About name={name} start={page} edit={mine} editing={mine && editing} onEditing={setEditing} onPending={setPending} onPage={onPage} id={`profile-${name}`} />
    </>
  );
}

function Body({ name }: { name: string }) {
  const { load, retry, published } = usePage(name);
  const me = useAtomValue(meAtom);
  const mine = me === name;
  const mobile = useIsMobile();
  const back = usePhoneBack();
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const [note, setNote] = useState<HTMLElement | null>(null);
  const bar = useMemo(() => ({ start, end, note, compact: false }), [start, end, note]);
  const [wasMine, setWasMine] = useState(mine);
  if (wasMine !== mine) {
    setWasMine(mine);
    if (!mine) setEditing(false);
  }
  const waiting = load.kind === 'loading' || (load.kind === 'page' && me === undefined);
  useTabTitle(load.kind === 'gone' ? 'no such user' : name);
  return (
    <PageFrame
      title={name}
      titleId="profile-title"
      wide
      phoneBar={
        <PhoneBar back={back}>
          <span className="ml-auto font-code text-[10.5px] text-textTertiary">{mine ? 'your profile' : 'profile'}</span>
        </PhoneBar>
      }
      deskBar={
        <ProfileHeader
          name={name}
          mine={me === undefined ? undefined : mine}
          state={load.kind}
          pageAvatar={load.kind === 'page' ? load.page.avatar : null}
          editing={editing && mine}
          pending={pending}
          onEdit={() => setEditing(true)}
          startRef={setStart}
          endRef={setEnd}
          noteRef={setNote}
        />
      }
    >
      <div className="max-md:px-4 max-md:pb-8">
        <div id="profile-page" className={cn('mx-auto flex w-full flex-col gap-4 md:w-4/5', editing && mine && 'overflow-x-clip max-md:-mx-4 max-md:w-auto max-md:px-4')}>
          {waiting && mobile && <PhoneProfileLoading />}
          {waiting && !mobile && (
            <div aria-busy="true" className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <span key={i} className="block h-20 rounded-card bg-backgroundTertiary" />
              ))}
            </div>
          )}
          {load.kind === 'page' &&
            me !== undefined &&
            (mobile ? (
              <PhoneBody key={String(mine)} name={name} mine={mine} editing={editing && mine} page={load.page}>
                <Loaded name={name} page={load.page} mine={mine} editing={editing && mine} setEditing={setEditing} pending={pending} setPending={setPending} onPage={published} />
              </PhoneBody>
            ) : (
              <AboutBar key={String(mine)} value={bar}>
                <Loaded name={name} page={load.page} mine={mine} editing={editing && mine} setEditing={setEditing} pending={pending} setPending={setPending} onPage={published} />
              </AboutBar>
            ))}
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
    </PageFrame>
  );
}

export function ProfilePage() {
  const { name } = useParams<{ name: string }>();
  const clean = cleanName(name);
  return <Body key={clean} name={clean} />;
}
