import { useAtomValue } from 'jotai';

import { closeLeft, type LeftRefusal, leftRefusalsAtom } from '@/infra/refusal-told';
import { namesOf, unsavedText } from '@/infra/unsaved';
import { TextNotice } from '@/shared-components/NoticeDialog';

const stays = () => undefined;

export function RefusalNotice({ refusal: { group, title, unsaved } }: { refusal: LeftRefusal }) {
  return (
    <TextNotice
      id="group-action-error"
      group={title ?? undefined}
      text={unsavedText(unsaved)}
      what={namesOf(unsaved.whats)}
      onGone={stays}
      onClose={() => closeLeft(group)}
    />
  );
}

export function RefusalsAway() {
  const away = useAtomValue(leftRefusalsAtom).find((one) => one.title !== null);
  return away ? <RefusalNotice key={away.group} refusal={away} /> : null;
}
