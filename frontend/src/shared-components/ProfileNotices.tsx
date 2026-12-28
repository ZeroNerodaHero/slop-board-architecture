import { RiErrorWarningLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { createPortal } from 'react-dom';

import { closeBioNotice, profileBioNoticeAtom } from '@/infra/atoms/profile-atoms';
import { closeLate, lateRefusalsAtom, type ProfileSave, settingsTells } from '@/infra/atoms/profile-refusals';
import { NoticeDialog, TextNotice } from '@/shared-components/NoticeDialog';

function BioNotice({ text }: { text: string }) {
  const [asker] = useState(() => document.getElementById('user-modal') ?? document.body);
  const [what] = useState(() => (settingsTells() ? undefined : 'status'));
  return createPortal(<TextNotice id="profile-bio-status-dialog" text={text} what={what} onClose={closeBioNotice} />, asker);
}

export function ProfileNotices() {
  const bio = useAtomValue(profileBioNoticeAtom);
  const late = useAtomValue(lateRefusalsAtom);
  return (
    <>
      {bio && <BioNotice text={bio} />}
      {(Object.keys(late) as ProfileSave[]).map((save) => (
        <NoticeDialog key={save} id={`${save}-refused-dialog`} icon={RiErrorWarningLine} title={`${save} not saved`} message={late[save]} onClose={() => closeLate(save)} />
      ))}
    </>
  );
}
