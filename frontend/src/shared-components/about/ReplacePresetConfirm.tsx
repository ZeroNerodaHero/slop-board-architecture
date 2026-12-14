import type { PresetDoc } from '@/infra/about-presets';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

import { PresetThumb } from './PresetParts';

export function ReplacePresetConfirm({ index, doc, onCancel, onReplace }: { index: number; doc: PresetDoc; onCancel: () => void; onReplace: () => void }) {
  return (
    <span className="contents" onKeyDown={(e) => e.stopPropagation()}>
      <ConfirmDialog
        id="about-replace-preset"
        title={`replace preset ${index + 1}?`}
        closable
        stayOpen
        footer="split"
        yes="replace"
        no="cancel"
        yesVariant="primary"
        onYes={onReplace}
        onNo={onCancel}
      >
        <div className="flex aspect-video w-full max-w-64 items-center justify-center rounded-card border border-primaryStroke bg-background p-3 max-md:my-6">
          <PresetThumb doc={doc} className="size-full" />
        </div>
      </ConfirmDialog>
    </span>
  );
}
