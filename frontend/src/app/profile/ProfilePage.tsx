import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';

import { type AboutPage, isBlank } from '@/infra/about-blocks';
import { ApiError, api } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { myNameAtom } from '@/infra/atoms/profile-atoms';
import { cleanName, isValidName } from '@/infra/names';
import { type SocialLink, socialHref, type Socials as SocialsDoc } from '@/infra/socials';
import { useTabTitle } from '@/infra/use-tab-title';
import { PageView } from '@/shared-components/about/PageView';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { PageFrame } from '@/shared-components/PageFrame';
import { Socials } from '@/shared-components/Socials';
import { SocialsEditor } from '@/shared-components/SocialsEditor';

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

function shownDraft(draft: SocialsDoc, saved: SocialsDoc): SocialsDoc {
  const links = draft.links.flatMap((link): SocialLink[] => {
    const url = socialHref(link.url);
    return url ? [{ ...link, url, label: link.label.trim() }] : [];
  });
  return links.length > 0 ? { ...draft, links } : saved;
}

function Nothing({ name, avatar, children }: { name: string; avatar: number | null; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <Face name={name} version={avatar} className="size-16 rounded-avatar text-2xl" />
      <p className="text-sm text-textSecondary">nothing here yet</p>
      {children}
    </div>
  );
}

function Loaded({ name, page, mine, onSaved }: { name: string; page: AboutPage; mine: boolean; onSaved: (socials: SocialsDoc) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(page.socials);
  const links = page.socials.links.length;
  const shown = page.blocks.filter((block) => !isBlank(block, links));
  const inPage = shown.some((block) => block.kind === 'socials');
  const open = editing && mine;
  const meta = useMemo(() => (open && inPage ? { ...page, socials: shownDraft(draft, page.socials) } : page), [open, inPage, page, draft]);
  const edit = mine && (
    <Button
      id="socials-edit"
      size="sm"
      onClick={() => {
        setDraft(page.socials);
        setEditing(true);
      }}
    >
      {links > 0 ? 'edit links' : 'add links'}
    </Button>
  );
  return (
    <>
      {shown.length > 0 && (
        <section id={`profile-${name}`} aria-label={name}>
          <PageView blocks={page.blocks} cols={page.cols} meta={meta} name={name} id={`profile-${name}`} />
        </section>
      )}
      {open ? (
        <SocialsEditor name={name} doc={page.socials} styled={!inPage} onDraft={setDraft} onSaved={onSaved} onDone={() => setEditing(false)} />
      ) : shown.length === 0 && links === 0 ? (
        <Nothing name={name} avatar={page.avatar}>
          {edit}
        </Nothing>
      ) : (
        <>
          {!inPage && links > 0 && <Socials doc={page.socials} />}
          {edit && <div>{edit}</div>}
        </>
      )}
    </>
  );
}

function Body({ name }: { name: string }) {
  const { load, retry, saved } = usePage(name);
  const me = useAtomValue(meAtom);
  const myName = useAtomValue(myNameAtom);
  const mine = load.kind === 'page' && myName === name && (me === name || load.page.joined === null);
  useTabTitle(name);
  return (
    <PageFrame title={name} titleId="profile-title" wide>
      <div id="profile-page" className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {(load.kind === 'loading' || (load.kind === 'page' && me === undefined)) && (
          <div aria-busy="true" className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <span key={i} className="block h-20 rounded-card bg-backgroundTertiary" />
            ))}
          </div>
        )}
        {load.kind === 'page' && me !== undefined && <Loaded key={String(mine)} name={name} page={load.page} mine={mine} onSaved={saved} />}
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
