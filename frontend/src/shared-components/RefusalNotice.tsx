import { useAtomValue } from 'jotai';

import { awayOf, closeLeft, endingOf, frontAtom, type LeftRefusal } from '@/infra/refusal-told';
import { refusalWords } from '@/infra/unsaved';
import { TextNotice } from '@/shared-components/NoticeDialog';

const stays = () => undefined;

export function RefusalNotice({ refusal: { group, title, unsaved } }: { refusal: LeftRefusal }) {
  return (
    <TextNotice
      id="group-action-error"
      group={title ?? undefined}
      {...refusalWords(unsaved, title !== null)}
      onGone={stays}
      onClose={() => closeLeft(group, endingOf({ unsaved }))}
    />
  );
}

export function RefusalsAway() {
  const away = awayOf(useAtomValue(frontAtom));
  return away ? <RefusalNotice key={`${away.group} ${endingOf(away)}`} refusal={away} /> : null;
}
