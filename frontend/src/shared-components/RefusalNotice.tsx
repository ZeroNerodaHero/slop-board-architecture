import { useAtomValue } from 'jotai';

import { closeRefusal, type Refusal, refusalsAtom } from '@/infra/late-refusals';
import { namesOf, unsavedText } from '@/infra/unsaved';
import { TextNotice } from '@/shared-components/NoticeDialog';

const stays = () => undefined;

export function RefusalNotice({ refusal: { group, title, unsaved } }: { refusal: Refusal }) {
  return (
    <TextNotice
      id="group-action-error"
      group={title ?? undefined}
      text={unsavedText(unsaved)}
      what={namesOf(unsaved.whats)}
      onGone={stays}
      onClose={() => closeRefusal(group)}
    />
  );
}

export function RefusalsAway() {
  const away = useAtomValue(refusalsAtom).find((one) => one.title !== null);
  return away ? <RefusalNotice key={away.group} refusal={away} /> : null;
}
