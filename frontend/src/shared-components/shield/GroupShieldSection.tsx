import { RiLockLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useRef, useState } from 'react';

import { type GroupRoom, messageOf } from '@/infra/api';
import { presses } from '@/infra/atoms/group-presses';
import { roomAtom } from '@/infra/atoms/room-atoms';
import { makePrivate, shieldGroupsOnAtom } from '@/infra/atoms/shield-group-atoms';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { type Run, useLateError } from '@/shared-components/late-error';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { KeeperPicker } from '@/shared-components/shield/KeeperPicker';

type Step = 'ask' | 'keepers' | null;

export function GroupShieldSection({ server, room, run }: { server: string; room: GroupRoom; run: Run }) {
  const on = useAtomValue(shieldGroupsOnAtom);
  const [step, setStep] = useState<Step>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const closes = useRef(0);
  const late = useLateError(run);
  const shield = room.shield;
  if (!room.owner || (!shield && !on)) return null;

  const close = () => {
    closes.current += 1;
    setStep(null);
    setError('');
  };

  const flip = async () => {
    const at = closes.current;
    const toldLate = late('saved', 'privacy');
    setBusy(true);
    setError('');
    const failed = await makePrivate(server, picked).catch((err: unknown) => err);
    setBusy(false);
    if (failed) {
      if (!toldLate(failed)) setError(messageOf(failed));
    } else if (at === closes.current) close();
  };

  const saveKeepers = async (stay = false) => {
    const at = closes.current;
    const toldLate = late('saved', 'keepers');
    setBusy(true);
    setError('');
    try {
      const saved = await presses.setKeepers(server, picked);
      const now = store.get(roomAtom);
      if (now?.name === server && now.shield) store.set(roomAtom, { ...now, shield: { ...now.shield, keepers: saved.keepers } });
      if (!stay && at === closes.current) close();
    } catch (err) {
      if (!toldLate(err)) setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div id="group-shield" className="flex flex-col gap-2">
      <div className="flex min-h-[34px] items-center justify-between gap-4 max-md:min-h-10 slim:min-h-9">
        <span className="text-sm font-semibold text-textPrimary">{shield ? 'keepers' : 'end-to-end encryption'}</span>
        {shield ? (
          <Button
            id="group-keepers-edit"
            size="sm"
            onClick={() => {
              setPicked(shield.keepers);
              setStep('keepers');
            }}
          >
            change keepers
          </Button>
        ) : (
          <Button
            id="group-make-private"
            size="sm"
            variant="outline"
            onClick={() => {
              setPicked([]);
              setStep('ask');
            }}
          >
            make private
          </Button>
        )}
      </div>
      {shield && shield.keepers.length > 0 && (
        <p id="group-keepers" className="text-xs text-textTertiary">
          {shield.keepers.join(', ')}
        </p>
      )}
      {step === 'ask' && (
        <ConfirmDialog
          id="group-shield-confirm"
          title="make this group private?"
          heroIcon={RiLockLine}
          message="it can't go public again."
          yes="next"
          no="cancel"
          onYes={() => setStep('keepers')}
          onNo={close}
        />
      )}
      {step === 'keepers' && (
        <ConfirmDialog
          id="group-shield-keepers"
          title="pick keepers"
          yes={shield ? 'save' : 'make private'}
          no="cancel"
          stayOpen
          busy={busy}
          error={error}
          onSave={shield ? () => saveKeepers(true) : undefined}
          dirty={!!shield && (picked.length !== shield.keepers.length || picked.some((name) => !shield.keepers.includes(name)))}
          onYes={() => void (shield ? saveKeepers() : flip())}
          onNo={close}
        >
          <KeeperPicker id="group-keeper-picker" members={(room.roster ?? []).filter((m) => !m.owner)} picked={picked} onPick={setPicked} />
        </ConfirmDialog>
      )}
      {step !== 'keepers' && <TextNotice id="group-shield-error-dialog" text={error} onClose={() => setError('')} />}
    </div>
  );
}
