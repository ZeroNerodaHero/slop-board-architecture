import { RiPlayLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useEffect, useRef, useState } from 'react';

import {
  customSoundNamesAtom,
  dropCustom,
  keepCustom,
  loadCustomSoundNames,
  setSoundChoice,
  setSoundVolume,
  soundChoiceAtoms,
  soundVolumeAtoms
} from '@/infra/atoms/sound-atoms';
import { BELLS, type SoundChoice, type SoundEvent } from '@/infra/sound-logic';
import { checkCustomFile, previewSound } from '@/infra/sounds';
import { Button } from '@/shared-components/Button';
import { CONTROL_HEIGHT } from '@/shared-components/input';
import { Select, type SelectOption } from '@/shared-components/Select';
import { Slider } from '@/shared-components/Slider';
import { Tooltip } from '@/shared-components/Tooltip';
import { FIELDSET, ROW_LIST, ROW_NAME, SECTION_TITLE, Status } from '@/shared-components/user-modal/parts';
import { HERE } from '@/infra/here';
import { cn } from '@/utils/cn';

const EVENTS: readonly { event: SoundEvent; label: string; id: string }[] = [
  { event: 'notification', label: 'notifications', id: 'notification' },
  { event: 'voiceJoin', label: 'someone joins voice', id: 'voice-join' },
  { event: 'voiceLeave', label: 'someone leaves voice', id: 'voice-leave' }
];

const OPTIONS: readonly SelectOption<SoundChoice>[] = [
  ...BELLS.map((b) => ({ value: b.id, label: b.label })),
  { value: 'custom', label: 'custom' },
  { value: 'none', label: 'none' }
];

export function SoundsSection() {
  useEffect(() => {
    void loadCustomSoundNames();
  }, []);

  return (
    <fieldset id="settings-sounds" className={FIELDSET}>
      <legend className={SECTION_TITLE}>sounds</legend>
      <ul className={cn(ROW_LIST, 'mt-2 gap-3')}>
        {EVENTS.map((row) => (
          <SoundRow key={row.event} {...row} />
        ))}
      </ul>
    </fieldset>
  );
}

function SoundRow({ event, label, id }: { event: SoundEvent; label: string; id: string }) {
  const choice = useAtomValue(soundChoiceAtoms[event]);
  const volume = useAtomValue(soundVolumeAtoms[event]);
  const fileName = useAtomValue(customSoundNamesAtom)[event];
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const silent = choice === 'none' || (choice === 'custom' && !fileName);

  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    setBusy(true);
    setNote('');
    try {
      const refusal = await checkCustomFile(chosen);
      if (refusal) return setNote(refusal);
      await keepCustom(event, chosen, chosen.name);
    } catch {
      setNote(`not saved: ${HERE} would not keep the file`);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setNote('');
    try {
      await dropCustom(event);
    } catch {
      setNote('not removed: file is stuck');
    }
  }

  return (
    <li id={`sound-${id}`} className="flex flex-col gap-3 rounded-card border border-primaryStroke bg-background p-4 slim:flex-row slim:flex-wrap slim:items-center slim:gap-x-2 slim:gap-y-3 slim:p-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 slim:contents">
        <span aria-hidden className={cn(ROW_NAME, 'min-w-0 flex-1 basis-40 text-textPrimary slim:basis-[calc(100%-4rem)] slim:pl-1')}>
          {label}
        </span>
        <div className="flex min-w-0 items-center gap-2 max-md:w-full slim:contents">
          <Select
            id={`sound-${id}-choice`}
            label={`${label} sound`}
            value={choice}
            options={OPTIONS}
            onChange={(next) => {
              setNote('');
              setSoundChoice(event, next);
            }}
            className={cn('w-40 min-w-0 py-0 max-md:flex-1 slim:order-2 slim:w-auto slim:basis-[7.125rem]', CONTROL_HEIGHT)}
          />
          <Tooltip content="preview">
            <Button
              id={`sound-${id}-preview`}
              size="sm"
              aria-label="preview"
              disabled={silent || volume === 0}
              onClick={() => previewSound(event, volume)}
              className={cn('py-0 max-md:min-w-11 slim:order-1 slim:w-9 slim:min-w-0 slim:px-0 slim:after:-inset-x-1', CONTROL_HEIGHT)}
            >
              <RiPlayLine aria-hidden size={16} />
            </Button>
          </Tooltip>
        </div>
      </div>

      <Slider
        id={`sound-${id}-volume`}
        label="volume"
        ariaLabel={`${label} volume`}
        min={0}
        max={100}
        step={1}
        value={volume}
        format={(v) => `${v}%`}
        valueId={`sound-${id}-volume-value`}
        disabled={choice === 'none'}
        className="slim:order-3 slim:flex-1 slim:basis-24"
        onChange={(next) => setSoundVolume(event, next)}
      />

      {choice === 'custom' && (
        <div className="flex flex-col gap-1 slim:order-4 slim:basis-full slim:px-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span id={`sound-${id}-file`} className="min-w-0 flex-1 basis-40 truncate text-sm text-textSecondary">
              {fileName ?? 'no file yet'}
            </span>
            <input
              ref={file}
              id={`sound-${id}-upload`}
              type="file"
              accept="audio/*"
              hidden
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button id={`sound-${id}-upload-button`} size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
              {fileName ? 'replace file' : 'upload file'}
            </Button>
            {fileName && (
              <Button id={`sound-${id}-remove`} size="sm" variant="outline-danger" onClick={() => void remove()}>
                remove
              </Button>
            )}
          </div>
          <p className="text-sm text-textTertiary">audio, 1 mb, 5s max</p>
          <Status id={`sound-${id}-note`} text={note} quiet />
        </div>
      )}
    </li>
  );
}
