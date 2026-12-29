import { useAtomValue } from 'jotai';

import { awayOf, closeLeft, frontAtom, type LeftRefusal } from '@/infra/refusal-told';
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
  const away = awayOf(useAtomValue(frontAtom));
  return away ? <RefusalNotice key={away.group} refusal={away} /> : null;
}
