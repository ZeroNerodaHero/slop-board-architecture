import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { type AboutPage, isBlank } from '@/infra/about-blocks';
import { ApiError, api } from '@/infra/api';
import { cleanName, isValidName } from '@/infra/names';
import { useTabTitle } from '@/infra/use-tab-title';
import { PageView } from '@/shared-components/about/PageView';
import { Button } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { PageFrame } from '@/shared-components/PageFrame';

const SKIP = new Set(['socials', 'schedule', 'stats']);

type Load = { kind: 'loading' } | { kind: 'page'; page: AboutPage } | { kind: 'none'; avatar: number | null } | { kind: 'failed' };

function usePage(name: string): [Load, () => void] {
  const [load, setLoad] = useState<Load>(isValidName(name) ? { kind: 'loading' } : { kind: 'none', avatar: null });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!isValidName(name)) return;
    let live = true;
    api
      .aboutBlocks(name)
      .then((page) => {
        if (!live) return;
        const blocks = page.blocks.filter((block) => !SKIP.has(block.kind));
        const socials = { ...page.socials, links: [] };
        const shown = blocks.filter((block) => !isBlank(block, 0));
        setLoad(shown.length > 0 ? { kind: 'page', page: { ...page, blocks, socials } } : { kind: 'none', avatar: page.avatar });
      })
      .catch((err: unknown) => {
        if (!live) return;
        setLoad(err instanceof ApiError && err.status >= 400 && err.status < 500 ? { kind: 'none', avatar: null } : { kind: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [name, tries]);
  return [
    load,
    () => {
      setLoad({ kind: 'loading' });
      setTries((n) => n + 1);
    }
  ];
}

function Body({ name }: { name: string }) {
  const [load, retry] = usePage(name);
  useTabTitle(name);
  return (
    <PageFrame title={name} titleId="profile-title" wide>
      <div id="profile-page" className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {load.kind === 'loading' && (
          <div aria-busy="true" className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <span key={i} className="block h-20 rounded-card bg-backgroundTertiary motion-safe:animate-pulse" />
            ))}
          </div>
        )}
        {load.kind === 'page' && (
          <section id={`profile-${name}`} aria-label={name}>
            <PageView blocks={load.page.blocks} cols={load.page.cols} meta={load.page} name={name} id={`profile-${name}`} />
          </section>
        )}
        {load.kind === 'none' && (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <Face name={name} version={load.avatar} className="size-16 rounded-avatar text-2xl" />
            <p className="text-sm text-textSecondary">nothing here yet</p>
          </div>
        )}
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
