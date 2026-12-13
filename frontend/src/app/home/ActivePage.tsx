import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { matching } from '@/app/home/arrange';
import { LiveWall, useLiveStreams } from '@/app/home/LiveWall';
import { HoverPreviews } from '@/app/home/live-cards';
import { useTabTitle } from '@/infra/use-tab-title';
import { PageFrame } from '@/shared-components/PageFrame';
import { SearchInput } from '@/shared-components/SearchInput';

const SEARCH_MS = 100;

function ActiveSearch() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const [text, setText] = useState(query);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const put = (next: string) => {
    setParams(
      (was) => {
        const now = new URLSearchParams(was);
        if (next) now.set('q', next);
        else now.delete('q');
        return now;
      },
      { replace: true }
    );
  };

  const change = (next: string) => {
    setText(next);
    window.clearTimeout(timer.current);
    if (next.trim() === '') put('');
    else timer.current = window.setTimeout(() => put(next), SEARCH_MS);
  };

  return (
    <SearchInput
      id="active-search"
      label="search active streams"
      value={text}
      onChange={(event) => change(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || text === '') return;
        event.preventDefault();
        change('');
      }}
      onClear={() => change('')}
      autoComplete="off"
      spellCheck={false}
      className="min-h-[37px] w-60 shrink-0 max-md:min-h-10 max-md:w-full"
    />
  );
}

export function ActivePage() {
  useTabTitle('active streams');
  const live = useLiveStreams();
  const { ranked, namesKey } = live;
  const [params] = useSearchParams();
  const query = params.get('q') ?? '';
  const shown = useMemo(() => matching(ranked, query), [ranked, query]);

  return (
    <PageFrame wide section="live" titleEnd={<ActiveSearch />} titleId="active-title" title="active streams">
      <section id="active" aria-labelledby="active-title">
        <LiveWall live={live} streams={shown} cap={Infinity} />
      </section>
      <HoverPreviews names={namesKey} playing={shown?.[0]?.name ?? ''} />
    </PageFrame>
  );
}
