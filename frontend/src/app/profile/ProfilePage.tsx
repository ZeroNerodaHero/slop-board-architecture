import { useAtomValue } from 'jotai';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { KeepPlace } from '@/app/profile/KeepPlace';
import { PhoneProfile, PhoneProfileLoading, ProfileEmpty } from '@/app/profile/PhoneProfile';
import { PhoneProfileBar } from '@/app/profile/PhoneProfileBar';
import { ProfileHeader } from '@/app/profile/ProfileHeader';
import { useDoneLeaves } from '@/app/profile/useDoneLeaves';
import { useSwapGuard } from '@/app/profile/useSwapGuard';
import { type AboutPage, shownBlocks, withoutSocials } from '@/infra/about-blocks';
import { deskHold, type DeskHold, type DeskPress, heldDesk, heldWaits, openDesk } from '@/infra/about-desk';
import { dropPage, heldPage, onLive, readPage } from '@/infra/about-held';
import { isMissingPage, messageOf } from '@/infra/api';
import { askUntilAnswered } from '@/infra/ask-until-answered';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { usePhoneBack } from '@/infra/back-trail';
import { type Spot } from '@/infra/block-spot';
import { useIsMobile } from '@/infra/mobile';
import { cleanName, isValidName } from '@/infra/names';
import { savesData, whenIdle } from '@/infra/spare-time';
import { useTabTitle } from '@/infra/use-tab-title';
import { About } from '@/shared-components/About';
import { AboutBar } from '@/shared-components/about/AboutBar';
import { EditorPart } from '@/shared-components/about/editor-part';
import { useBarShift } from '@/shared-components/about/useBarShift';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { NoSuchUser } from '@/shared-components/NoSuchUser';
import { PageFrame } from '@/shared-components/PageFrame';
import { profilePath } from '@/shared-components/ProfileLink';
import { WindowKeeper } from '@/shared-components/WindowKeeper';
import { cn } from '@/utils/cn';

type Stuck = { why: string; retry: () => void; close: () => void };
type Load = { kind: 'loading' } | { kind: 'page'; page: AboutPage } | { kind: 'gone' } | { kind: 'failed' };

function usePage(name: string) {
  const [load, setLoad] = useState<Load>(() => {
    if (!isValidName(name)) return { kind: 'gone' };
    const page = heldPage(name);
    return page ? { kind: 'page', page } : { kind: 'loading' };
  });
  const show = useCallback((page: AboutPage) => setLoad((was) => (was.kind === 'page' && was.page === page ? was : { kind: 'page', page })), []);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!isValidName(name)) return;
    return askUntilAnswered(
      (options) => readPage(name, options),
      show,
      (err) => {
        const missing = isMissingPage(err);
        if (missing) dropPage(name);
        setLoad((was) => (missing ? { kind: 'gone' } : was.kind === 'page' ? was : { kind: 'failed' }));
      }
    );
  }, [name, tries, show]);
  const retry = () => {
    setLoad({ kind: 'loading' });
    setTries((n) => n + 1);
  };
  const rereads = useRef(0);
  const published = useCallback(
    (page: AboutPage) => {
      rereads.current += 1;
      show(page);
    },
    [show]
  );
  useEffect(() => onLive(name, published), [name, published]);
  const reread = useCallback(() => {
    const nth = ++rereads.current;
    readPage(name)
      .then((page) => {
        if (rereads.current === nth) show(page);
      })
      .catch(() => undefined);
    return () => {
      rereads.current += 1;
    };
  }, [name, show]);
  return { load, retry, published, reread };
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
  onDone,
  setPending,
  onPage,
  held,
  stuck,
  seen
}: {
  name: string;
  page: AboutPage;
  mine: boolean;
  editing: boolean;
  onDone: (press: DeskPress) => void;
  setPending: (on: boolean) => void;
  onPage: (page: AboutPage) => void;
  held: DeskHold;
  stuck: Stuck | null;
  seen: boolean;
}) {
  const mobile = useIsMobile();
  if (!mine && shownBlocks(page.blocks, page.socials.links.length).length === 0) return mobile ? <ProfileEmpty /> : <Nothing name={name} avatar={page.avatar} />;
  return (
    <About
      name={name}
      start={page}
      edit={mine}
      editing={editing}
      onDone={onDone}
      onPending={setPending}
      onPage={onPage}
      id={`profile-${name}`}
      hideSocials={mobile && !mine}
      held={held}
      stuck={stuck}
      seen={seen}
    />
  );
}

function InTab({ children }: { children: ReactNode }) {
  return children;
}

function useEditor(name: string, mine: boolean, asked: boolean) {
  const [held] = useState(deskHold);
  const openNow = () => {
    const desk = EditorPart.here() ? heldDesk(name) : null;
    held.set(desk);
    return desk !== null;
  };
  const [stage, setStage] = useState<'shut' | 'opening' | 'open'>(() => (!asked ? 'shut' : mine && openNow() ? 'open' : 'opening'));
  const [failed, setFailed] = useState<string | null>(null);
  const leave = () => {
    setFailed(null);
    setStage('shut');
  };
  useEffect(() => {
    if (!mine) held.set(null);
  }, [mine, held]);
  const opening = stage === 'opening' && mine && failed === null;
  useEffect(() => {
    if (!opening) return;
    let live = true;
    Promise.all([openDesk(name, () => live), EditorPart.load()]).then(
      ([desk]) => {
        if (!live) return;
        held.set(desk);
        setStage('open');
      },
      (err: unknown) => {
        if (live) setFailed(err instanceof Error && err.message ? messageOf(err) : 'could not open the editor');
      }
    );
    return () => {
      live = false;
    };
  }, [opening, name, held]);
  return {
    held,
    editing: stage === 'open' && mine,
    opening,
    stuck: failed !== null && mine ? { why: failed, retry: () => setFailed(null), close: leave } : null,
    edit: () => {
      setFailed(null);
      if (stage === 'shut') setStage(openNow() ? 'open' : 'opening');
    },
    leave
  };
}

function useEditorAhead(on: boolean) {
  useEffect(() => {
    if (!on || EditorPart.here() || savesData()) return;
    return whenIdle(() => void EditorPart.load().catch(() => undefined));
  }, [on]);
}

type Asked = { edit?: boolean; spot?: Spot | null } | null;
const wantsEditor = (state: unknown) => (state as Asked)?.edit === true;

function Body({ name, tab = false, seen = true, onDraft }: { name: string; tab?: boolean; seen?: boolean; onDraft?: (waits: boolean) => void }) {
  const { load, retry, published, reread } = usePage(name);
  useBarShift();
  const me = useAtomValue(meAtom);
  const mine = me === name;
  const mobile = useIsMobile();
  const back = usePhoneBack();
  const navigate = useNavigate();
  const { state: asked } = useLocation();
  const [from] = useState(() => (asked as Asked)?.spot ?? null);
  const { held, editing: ready, opening, stuck, edit, leave } = useEditor(name, mine, !tab && wantsEditor(asked));
  const editing = ready && load.kind === 'page';
  useSwapGuard(editing);
  const done = useDoneLeaves(back, editing && mobile, leave);
  const [pending, setPending] = useState(() => heldWaits(name) === true);
  useEditorAhead(mine && seen && load.kind === 'page');
  useEffect(() => {
    if (!tab && wantsEditor(asked)) void navigate(profilePath(name), { replace: true, state: null, preventScrollReset: true });
  }, [tab, asked, name, navigate]);
  const inEditor = editing;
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
    if (!mine) leave();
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
          back={back}
          state={load.kind}
          known={me !== undefined}
          mine={mine}
          avatar={load.kind === 'page' ? load.page.avatar : null}
          pending={pending}
          editing={editing}
          opening={opening}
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
          editing={editing}
          opening={opening}
          pending={pending}
          onEdit={edit}
          startRef={setStart}
          endRef={setEnd}
          noteRef={setNote}
        />
      }
    >
      <div className="max-md:px-4 max-md:pb-8 max-md:has-[[data-fills]]:pb-0">
        <div id="profile-page" className={cn('mx-auto flex w-full flex-col gap-4 md:w-4/5', editing && 'overflow-x-clip max-md:-mx-4 max-md:w-auto max-md:px-4 md:w-[calc(80%+3rem)] md:px-6')}>
          {waiting && mobile && <PhoneProfileLoading known={me !== undefined} />}
          {waiting && !mobile && (
            <div aria-busy="true" className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <span key={i} className="block h-20 rounded-card bg-backgroundTertiary" />
              ))}
            </div>
          )}
          {load.kind === 'page' && me !== undefined && (
            <AboutBar key={String(mine)} value={bar}>
              <PhoneProfile phone={mobile} editing={editing}>
                <Loaded
                  name={name}
                  page={mine || !mobile ? load.page : withoutSocials(load.page)}
                  mine={mine}
                  editing={editing}
                  onDone={done}
                  setPending={onDraft ?? setPending}
                  onPage={published}
                  held={held}
                  stuck={stuck}
                  seen={seen}
                />
              </PhoneProfile>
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
      <KeepPlace name={name} editing={editing} from={from} />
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

export function ProfileTab({ name, seen, onDraft }: { name: string; seen: boolean; onDraft: (waits: boolean) => void }) {
  return <Body key={name} name={name} tab seen={seen} onDraft={onDraft} />;
}
