import { RiArrowRightUpLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';

import { openInspector, openTimings } from '@/infra/atoms/inspector-atoms';
import {
  messagesEnabledAtom,
  perfModeAtom,
  setMessagesEnabled,
  setPerfMode,
  setTimingsEnabled,
  timingsEnabledAtom
} from '@/infra/atoms/settings-atoms';
import { PERF_MODES } from '@/infra/debug-flag';
import { Button } from '@/shared-components/Button';
import { Segmented } from '@/shared-components/Segmented';
import { Tooltip } from '@/shared-components/Tooltip';
import { Block, Checkbox, Info } from '@/shared-components/user-modal/parts';
import { HERE } from '@/infra/here';

const ROWS = [
  {
    id: 'inspector',
    switchId: 'inspector',
    word: 'log messages',
    tip: `every socket message, sent and heard. the box keeps them in the background, the arrow opens the window. never leaves ${HERE}`,
    enabled: messagesEnabledAtom,
    set: setMessagesEnabled,
    open: openInspector
  },
  {
    id: 'timings',
    switchId: 'timings-switch',
    word: 'timings',
    tip: `chat, say and every api call, the last 100 of each. the box keeps them in the background, the arrow opens the window. never leaves ${HERE}`,
    enabled: timingsEnabledAtom,
    set: setTimingsEnabled,
    open: openTimings
  }
] as const;

const PERF_OPTIONS = PERF_MODES.map((mode) => ({ value: mode, label: mode }));

function PerfRow() {
  const mode = useAtomValue(perfModeAtom);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-1.5">
      <span className="flex items-center gap-2 text-sm font-semibold text-textPrimary">
        <span>perf overlay</span>
        <Info tip={`fps, main thread busy, memory and network, top right until you drag it somewhere else. extended adds a graph of the last minute above each. never leaves ${HERE}`} />
      </span>
      <Segmented id="perf-mode" label="perf overlay" options={PERF_OPTIONS} value={mode} onChange={setPerfMode} />
    </div>
  );
}

function DebugRow({ row }: { row: (typeof ROWS)[number] }) {
  const on = useAtomValue(row.enabled);
  const open = () => {
    row.set(true);
    row.open();
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-1.5">
      <span className="flex items-center gap-2 text-sm font-semibold text-textPrimary">
        <label htmlFor={row.switchId}>{row.word}</label>
        <Info tip={row.tip} />
      </span>
      <span className="flex items-center gap-1.5">
        <Checkbox id={row.switchId} checked={on} onChange={(e) => row.set(e.target.checked)} />
        <Tooltip content={`open ${row.word}`}>
          <Button id={`${row.id}-open-settings`} size="sm" aria-label={`open ${row.word}`} onClick={open} className="h-7 w-7 p-0">
            <RiArrowRightUpLine aria-hidden size={16} />
          </Button>
        </Tooltip>
      </span>
    </div>
  );
}

export function AdvancedTab() {
  return (
    <div className="divide-y divide-primaryStroke">
      <Block title="debug">
        {ROWS.map((row) => (
          <DebugRow key={row.id} row={row} />
        ))}
        <PerfRow />
      </Block>
    </div>
  );
}
