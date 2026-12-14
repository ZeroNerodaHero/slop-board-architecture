import { useRef } from 'react';

import { type PresetDoc, presetWord } from '@/infra/about-presets';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

import type { PageMeta } from './BlockView';
import { PresetLive } from './PresetParts';

const PHONE_SHEET = 'max-md:open:flex max-md:flex-col max-md:h-[26rem] max-md:[&>[data-modal-body]]:min-h-0 max-md:[&>[data-modal-body]]:flex-1';

export function ReplacePresetConfirm({
  id = 'about-replace-preset',
  slot,
  doc,
  name,
  meta,
  onConfirm,
  onCancel
}: {
  id?: string;
  slot: number;
  doc: PresetDoc;
  name: string;
  meta: PageMeta;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const said = useRef(false);
  return (
    <ConfirmDialog
      id={id}
      title={`replace ${presetWord(slot)}?`}
      closable
      stayOpen
      footer="split"
      yes="replace"
      yesVariant="primary"
      no="cancel"
      className={PHONE_SHEET}
      onYes={() => {
        if (said.current) return;
        said.current = true;
        onConfirm();
      }}
      onNo={() => {
        if (!said.current) onCancel();
      }}
    >
      <div id={`${id}-hero`} className="flex w-full items-center justify-center max-md:flex-1 max-md:py-6">
        <div className="w-full max-w-72 rounded-card border border-primaryStroke bg-background p-2.5">
          <PresetLive doc={doc} name={name} meta={meta} className="h-32 w-full max-md:h-44" />
        </div>
      </div>
    </ConfirmDialog>
  );
}
