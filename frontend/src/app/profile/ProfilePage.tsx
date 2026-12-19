import { RiPencilLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';

import { type AboutPage, shownBlocks } from '@/infra/about-blocks';
import { api, isMissingPage } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { cleanName, isValidName } from '@/infra/names';
import { useTabTitle } from '@/infra/use-tab-title';
import { About } from '@/shared-components/About';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { NoSuchUser } from '@/shared-components/NoSuchUser';
import { PageFrame } from '@/shared-components/PageFrame';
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
  onPage
}: {
  name: string;
  page: AboutPage;
  mine: boolean;
  editing: boolean;
  setEditing: (on: boolean) => void;
  onPage: (page: AboutPage) => void;
}) {
  const [pending, setPending] = useState(false);
  const editRef = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  if (!mine && shownBlocks(page.blocks, page.socials.links.length).length === 0) return <Nothing name={name} avatar={page.avatar} />;
  return (
    <>
      {mine && !editing && (
        <div className="flex justify-end px-3">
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
  const [editing, setEditing] = useState(false);
  const [wasMine, setWasMine] = useState(mine);
  if (wasMine !== mine) {
    setWasMine(mine);
    if (!mine) setEditing(false);
  }
  useTabTitle(load.kind === 'gone' ? 'no such user' : name);
  return (
    <PageFrame title={name} titleId="profile-title" wide>
      <div id="profile-page" className={cn('mx-auto flex w-full flex-col gap-4 md:w-4/5', editing && mine && 'overflow-x-clip max-md:-mx-4 max-md:w-auto max-md:px-4')}>
        {(load.kind === 'loading' || (load.kind === 'page' && me === undefined)) && (
          <div aria-busy="true" className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <span key={i} className="block h-20 rounded-card bg-backgroundTertiary" />
            ))}
          </div>
        )}
        {load.kind === 'page' && me !== undefined && (
          <Loaded key={String(mine)} name={name} page={load.page} mine={mine} editing={editing && mine} setEditing={setEditing} onPage={published} />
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
    </PageFrame>
  );
}

export function ProfilePage() {
  const { name } = useParams<{ name: string }>();
  const clean = cleanName(name);
  return <Body key={clean} name={clean} />;
}
