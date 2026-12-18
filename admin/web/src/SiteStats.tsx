import { useEffect, useState } from 'react';

import { getSite, type SiteStats as Stats } from './api';
import { cn } from './cn';
import { HereDot, Tooltip } from './ui';

const EVERY_MS = 20_000;

function Stat({ n, word, tip, loaded, down }: { n: number | null; word: string; tip: string; loaded: boolean; down: boolean }) {
  const gone = down || n == null;
  return (
    <Tooltip content={!loaded ? 'loading' : gone ? `${word} not reachable` : tip}>
      <span tabIndex={0} className="site-stat whitespace-nowrap">
        <b className="inline-grid font-semibold tabular-nums text-textPrimary [&>*]:col-start-1 [&>*]:row-start-1">
          <span className={cn(gone && 'invisible')}>{n ?? '–'}</span>
          {gone && <span className="text-center">–</span>}
        </b>{' '}
        {word}
      </span>
    </Tooltip>
  );
}

export function SiteStats() {
  const [s, setS] = useState<Stats | null>(null);
  const [down, setDown] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () => {
      if (document.hidden) return;
      getSite()
        .then((v) => {
          if (!live) return;
          setS(v);
          setDown(false);
        })
        .catch(() => live && setDown(true));
    };
    load();
    const t = window.setInterval(load, EVERY_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      live = false;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);

  return (
    <p id="site-stats" className="flex h-8 min-w-0 items-center gap-2 overflow-hidden rounded-control max-md:order-last max-md:w-full border border-primaryStroke bg-backgroundSecondary px-2.5 text-xs text-textSecondary">
      <HereDot label="signed in, on the site now" />
      <Stat n={s?.online ?? null} word="online" tip="signed-in people on the site now" loaded={Boolean(s) || down} down={down} />
      <span aria-hidden className="text-textTertiary">·</span>
      <Stat n={s?.voice ?? null} word="voice" tip="people seated in voice" loaded={Boolean(s) || down} down={down} />
    </p>
  );
}
