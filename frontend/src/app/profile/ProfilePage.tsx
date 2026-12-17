import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { type AboutPage, isBlank } from '@/infra/about-blocks';
import { ApiError, api } from '@/infra/api';
import { canEditProfileAtom, myNameAtom } from '@/infra/atoms/profile-atoms';
import { cleanName, isValidName } from '@/infra/names';
import type { Socials as SocialsDoc } from '@/infra/socials';
import { useTabTitle } from '@/infra/use-tab-title';
import { PageView } from '@/shared-components/about/PageView';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { PageFrame } from '@/shared-components/PageFrame';
import { Socials } from '@/shared-components/Socials';
import { MySocials } from '@/shared-components/SocialsEditor';

type Load = { kind: 'loading' } | { kind: 'page'; page: AboutPage } | { kind: 'none' } | { kind: 'failed' };

function usePage(name: string) {
  const [load, setLoad] = useState<Load>(isValidName(name) ? { kind: 'loading' } : { kind: 'none' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!isValidName(name)) return;
    let live = true;
    api
      .aboutBlocks(name)
      .then((page) => {
        if (live) setLoad({ kind: 'page', page: { ...page, blocks: page.blocks.filter((block) => block.kind !== 'stats') } });
      })
      .catch((err: unknown) => {
        if (!live) return;
        setLoad(err instanceof ApiError && err.status >= 400 && err.status < 500 ? { kind: 'none' } : { kind: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [name, tries]);
  const retry = () => {
    setLoad({ kind: 'loading' });
    setTries((n) => n + 1);
  };
  const saved = (socials: SocialsDoc) => setLoad((now) => (now.kind === 'page' ? { kind: 'page', page: { ...now.page, socials } } : now));
  return { load, retry, saved };
}

function Nothing({ name, avatar }: { name: string; avatar: number | null }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <Face name={name} version={avatar} className="size-16 rounded-avatar text-2xl" />
      <p className="text-sm text-textSecondary">nothing here yet</p>
    </div>
  );
}

function Loaded({ name, page, onSaved }: { name: string; page: AboutPage; onSaved: (socials: SocialsDoc) => void }) {
  const mine = useAtomValue(myNameAtom) === name;
  const canEdit = useAtomValue(canEditProfileAtom);
  const links = page.socials.links.length;
  const shown = page.blocks.filter((block) => !isBlank(block, links));
  const inPage = shown.some((block) => block.kind === 'socials');
  return (
    <>
      {shown.length > 0 && (
        <section id={`profile-${name}`} aria-label={name}>
          <PageView blocks={page.blocks} cols={page.cols} meta={page} name={name} id={`profile-${name}`} />
        </section>
      )}
      {shown.length === 0 && links === 0 && <Nothing name={name} avatar={page.avatar} />}
      {mine && canEdit ? (
        <MySocials name={name} doc={page.socials} list={!inPage} onSaved={onSaved} />
      ) : (
        !inPage && links > 0 && <Socials name={name} doc={page.socials} />
      )}
    </>
  );
}

function Body({ name }: { name: string }) {
  const { load, retry, saved } = usePage(name);
  useTabTitle(name);
  return (
    <PageFrame title={name} titleId="profile-title" wide>
      <div id="profile-page" className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {load.kind === 'loading' && (
          <div aria-busy="true" className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <span key={i} className="block h-20 rounded-card bg-backgroundTertiary" />
            ))}
          </div>
        )}
        {load.kind === 'page' && <Loaded name={name} page={load.page} onSaved={saved} />}
        {load.kind === 'none' && <Nothing name={name} avatar={null} />}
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
