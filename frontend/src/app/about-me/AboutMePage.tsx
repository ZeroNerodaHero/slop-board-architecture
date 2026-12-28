import { RiArrowLeftSLine } from '@remixicon/react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { type AboutPage, shownBlocks } from '@/infra/about-blocks';
import { api, isMissingPage } from '@/infra/api';
import { askUntilAnswered } from '@/infra/ask-until-answered';
import { cleanName, isValidName } from '@/infra/names';
import { pageOf } from '@/infra/own-reads';
import { useTabTitle } from '@/infra/use-tab-title';
import { Button, buttonClassName } from '@/shared-components/Button';
import { Face } from '@/shared-components/Face';
import { NoSuchUser } from '@/shared-components/NoSuchUser';
import { PageView } from '@/shared-components/about/PageView';
import { useBarShift } from '@/shared-components/about/useBarShift';

type Load = { kind: 'loading' } | { kind: 'page'; page: AboutPage } | { kind: 'none'; avatar: number | null } | { kind: 'gone' } | { kind: 'failed' };

const GLOW = { backgroundImage: 'radial-gradient(120% 55% at 50% 0%, rgb(var(--primary-color) / 0.16), transparent 70%)' };

function useLivePage(name: string): [Load, () => void] {
  const [load, setLoad] = useState<Load>(isValidName(name) ? { kind: 'loading' } : { kind: 'gone' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!isValidName(name)) return;
    return askUntilAnswered(
      (options) => pageOf(name, () => api.aboutBlocks(name, options)),
      (page) => {
        const shown = shownBlocks(page.blocks, page.socials.links.length);
        setLoad(shown.length > 0 ? { kind: 'page', page } : { kind: 'none', avatar: page.avatar });
      },
      (err) => setLoad(isMissingPage(err) ? { kind: 'gone' } : { kind: 'failed' })
    );
  }, [name, tries]);
  const retry = () => {
    setLoad({ kind: 'loading' });
    setTries((n) => n + 1);
  };
  return [load, retry];
}

function Body({ name }: { name: string }) {
  const [load, retry] = useLivePage(name);
  useBarShift();
  useTabTitle(load.kind === 'gone' ? 'no such user' : `${name} · about`);
  return (
    <div id="about-page" className="min-h-dvh bg-background" style={GLOW}>
      <main className="mx-auto flex w-full flex-col gap-4 px-2 md:w-4/5 md:px-0 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))]">
        <header className="flex items-center gap-3">
          <Link
            id="about-page-profile"
            to={`/profile/${encodeURIComponent(name)}`}
            className={buttonClassName('secondary', 'gap-1 bg-background/60 pl-1.5 focus-visible:border-primaryBlue focus-visible:outline-none', 'sm')}
          >
            <RiArrowLeftSLine size={16} aria-hidden />
            profile
          </Link>
          <span className="ml-auto flex min-w-0 items-center gap-2">
            <span id="about-page-name" className="truncate text-sm font-semibold text-textPrimary">
              {name}
            </span>
            <span id="about-page-face" className="size-8 shrink-0">
              {load.kind === 'page' && <Face name={name} version={load.page.avatar} className="size-8 rounded-avatar text-sm" />}
              {load.kind === 'loading' && <span className="block size-8 rounded-avatar bg-backgroundTertiary motion-safe:animate-pulse" />}
            </span>
          </span>
        </header>
        {load.kind === 'loading' && (
          <div id="about-page-loading" aria-busy="true" className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <span key={i} className="block h-20 rounded-card bg-backgroundTertiary motion-safe:animate-pulse" />
            ))}
          </div>
        )}
        {load.kind === 'page' && (
          <section id={`about-${name}`} aria-label={`about ${name}`}>
            <PageView blocks={load.page.blocks} cols={load.page.cols} meta={load.page} name={name} id={`about-${name}`} />
          </section>
        )}
        {load.kind === 'none' && (
          <div id="about-page-empty" className="flex flex-col items-center gap-3 py-16 text-center">
            <Face name={name} version={load.avatar} className="size-16 rounded-avatar text-2xl" />
            <p className="text-sm text-textSecondary">nothing here yet</p>
          </div>
        )}
        {load.kind === 'gone' && <NoSuchUser id="about-page-gone" />}
        {load.kind === 'failed' && (
          <div id="about-page-failed" className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-textSecondary">could not load this page</p>
            <Button id="about-page-retry" size="sm" onClick={retry}>
              try again
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}

export function AboutMePage() {
  const { name } = useParams<{ name: string }>();
  const clean = cleanName(name);
  return <Body key={clean} name={clean} />;
}
