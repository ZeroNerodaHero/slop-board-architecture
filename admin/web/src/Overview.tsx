import { useEffect, useState } from 'react';

import { ApiError, getOverview, type Overview as Data, type Range } from './api';
import { Chart, type ChartKind, NoHistory } from './Chart';
import { cn } from './cn';
import { Module, ModuleGrid } from './Grid';
import { readSaved, save } from './saved';
import { Button, ConfirmDialog, Segmented } from './ui';

const RANGE_KEY = 'admin.range';
const RANGES: Range[] = ['24h', '7d', '30d'];

function savedRange(): Range {
  const r = readSaved(RANGE_KEY);
  return r === '24h' || r === '7d' || r === '30d' ? r : '7d';
}

function per(step: number): string {
  if (step >= 86400) return 'per day';
  if (step === 3600) return 'per hour';
  return `per ${step / 3600}h`;
}

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const last = (v: number[]) => v[v.length - 1] ?? 0;

function Tile({ id, label, value, sub }: { id: string; label: string; value: number | null; sub?: string }) {
  return (
    <Module id={id} colSpan={2} rowSpan={1} phoneSpan={1} className="tile justify-center gap-0.5 px-3 py-2">
      <p className="truncate text-xs font-semibold text-textTertiary">{label}</p>
      <p className="text-2xl font-semibold leading-none tabular-nums text-textPrimary">{value == null ? '–' : value.toLocaleString()}</p>
      {sub && <p className="truncate text-xs text-textSecondary">{sub}</p>}
    </Module>
  );
}

type Graph = {
  id: string;
  heading: string;
  sub: string;
  c: number;
  r: number;
  kind: ChartKind;
  unit: string;
  values: number[] | null;
  headline?: string;
  why?: string;
};

function GraphModule({ g, start, step }: { g: Graph; start: number; step: number }) {
  return (
    <Module id={`m-${g.id}`} colSpan={g.c} rowSpan={g.r} className="gap-2 p-3">
      <header className="flex items-baseline gap-2">
        <h2 className="truncate text-sm font-semibold text-textPrimary">{g.heading}</h2>
        <span className="truncate text-xs text-textTertiary">{g.sub}</span>
        {g.values && g.headline !== undefined && <span className="ml-auto shrink-0 text-sm font-semibold tabular-nums text-primaryBlue">{g.headline}</span>}
      </header>
      {g.values ? <Chart id={`chart-${g.id}`} values={g.values} start={start} step={step} kind={g.kind} unit={g.unit} /> : <NoHistory id={`none-${g.id}`} why={g.why ?? 'not recorded yet'} />}
    </Module>
  );
}

function graphs(d: Data): Graph[] {
  const s = d.series;
  const cu = d.cumulative;
  const p = per(d.step);
  const inRange = (v: number[]) => `+${sum(v).toLocaleString()}`;
  return [
    { id: 'users', heading: 'users', sub: 'total signups', c: 6, r: 3, kind: 'line', unit: 'users', values: cu.signups, headline: last(cu.signups).toLocaleString() },
    { id: 'signups', heading: 'signups', sub: p, c: 4, r: 3, kind: 'bar', unit: 'signups', values: s.signups, headline: inRange(s.signups) },
    {
      id: 'messages',
      heading: 'messages',
      sub: d.messages?.floor ? `${p}, recent only` : p,
      c: 6,
      r: 3,
      kind: 'bar',
      unit: 'messages',
      values: d.messages?.per ?? null,
      headline: d.messages ? inRange(d.messages.per) : undefined,
      why: 'chat is not answering'
    },
    { id: 'groups-total', heading: 'groups', sub: 'total', c: 4, r: 3, kind: 'line', unit: 'groups', values: cu.groups, headline: last(cu.groups).toLocaleString() },
    { id: 'follows', heading: 'follows', sub: p, c: 5, r: 2, kind: 'bar', unit: 'follows', values: s.follows, headline: inRange(s.follows) },
    { id: 'joins', heading: 'group joins', sub: p, c: 5, r: 2, kind: 'bar', unit: 'joins', values: s.joins, headline: inRange(s.joins) },
    { id: 'members-total', heading: 'memberships', sub: 'total', c: 5, r: 2, kind: 'line', unit: 'memberships', values: cu.joins, headline: last(cu.joins).toLocaleString() },
    { id: 'follows-total', heading: 'follows', sub: 'total', c: 5, r: 2, kind: 'line', unit: 'follows', values: cu.follows, headline: last(cu.follows).toLocaleString() },
    { id: 'groups', heading: 'groups made', sub: p, c: 3, r: 2, kind: 'bar', unit: 'groups', values: s.groups, headline: inRange(s.groups) },
    { id: 'channels', heading: 'channels made', sub: p, c: 3, r: 2, kind: 'bar', unit: 'channels', values: s.channels, headline: inRange(s.channels) },
    { id: 'emotes', heading: 'emotes added', sub: p, c: 4, r: 2, kind: 'bar', unit: 'emotes', values: s.emotes, headline: inRange(s.emotes) },
    { id: 'links', heading: 'logins linked', sub: p, c: 5, r: 2, kind: 'bar', unit: 'links', values: s.links, headline: inRange(s.links) },
    { id: 'bans', heading: 'group bans', sub: p, c: 5, r: 2, kind: 'bar', unit: 'bans', values: s.bans, headline: inRange(s.bans) }
  ];
}

export function Overview({ onRefused, hidden }: { onRefused: () => void; hidden?: boolean }) {
  const [range, setRange] = useState<Range>(savedRange);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (hidden) return;
    let live = true;
    setError(null);
    setBusy(true);
    getOverview(range)
      .then((d) => {
        if (!live) return;
        setData(d);
        setFailed(false);
        setBusy(false);
      })
      .catch((err: unknown) => {
        if (!live) return;
        setBusy(false);
        if (err instanceof ApiError && err.status === 403) return onRefused();
        setError(err instanceof ApiError ? err.message : 'overview failed');
        setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [range, tries, hidden, onRefused]);

  const pick = (r: Range) => {
    save(RANGE_KEY, r);
    setRange(r);
  };

  const t = data?.totals;
  const newUsers = data ? sum(data.series.signups) : null;
  const lines = data?.messages ? sum(data.messages.per) : null;
  const shownRange = data?.range ?? range;
  const retry = () => {
    setFailed(false);
    setTries((n) => n + 1);
  };

  return (
    <div id="overview" className={cn(hidden ? 'hidden' : 'flex', 'min-w-0 flex-col gap-3')}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">overview</h2>
        <span className="ml-auto" />
        <Segmented id="range" label="range" value={range} options={RANGES} onPick={pick} />
      </div>
      <ModuleGrid id="overview-tiles" className={cn('transition-opacity', busy && data && 'opacity-50')}>
        <Tile id="tile-users" label="users" value={t?.users ?? null} />
        <Tile id="tile-new" label={`new in ${shownRange}`} value={newUsers} />
        <Tile id="tile-active" label="active today" value={t?.active_24h ?? null} sub={t ? `${t.active_7d} this week` : undefined} />
        <Tile id="tile-groups" label="groups" value={t?.groups ?? null} sub={t ? `${t.joins} memberships` : undefined} />
        <Tile id="tile-messages" label={`messages in ${shownRange}`} value={lines} sub={data?.messages?.floor ? 'at least' : undefined} />
        <Tile id="tile-dms" label="dms" value={t?.dms ?? null} sub="all time" />
        <Tile id="tile-follows" label="follows" value={t?.follows ?? null} />
        <Tile id="tile-emotes" label="emotes" value={t?.emotes ?? null} sub={t ? `${t.channels} channels` : undefined} />
      </ModuleGrid>
      {data ? (
        <ModuleGrid id="overview-graphs" className={cn('transition-opacity', busy && 'opacity-50')}>
          {graphs(data).map((g) => (
            <GraphModule key={g.id} g={g} start={data.start} step={data.step} />
          ))}
        </ModuleGrid>
      ) : error ? (
        <div id="overview-load-error" className="flex flex-col items-center justify-center gap-3 py-10">
          <p className="text-sm text-decrease">{error}</p>
          <Button id="overview-retry" onClick={retry}>
            retry
          </Button>
        </div>
      ) : (
        <p id="overview-loading" className="text-sm text-textSecondary">
          loading
        </p>
      )}
      <ConfirmDialog
        id="overview-error"
        open={failed && data !== null}
        heading="couldn't load overview"
        text={error ?? undefined}
        yes="retry"
        no="close"
        busy={false}
        onYes={retry}
        onNo={() => setFailed(false)}
      />
    </div>
  );
}
