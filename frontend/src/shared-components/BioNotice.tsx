import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { createPortal } from 'react-dom';

import { closeBioNotice, profileBioNoticeAtom } from '@/infra/atoms/profile-atoms';
import { TextNotice } from '@/shared-components/NoticeDialog';

function Notice({ text }: { text: string }) {
  const [asker] = useState(() => document.getElementById('user-modal') ?? document.body);
  return createPortal(<TextNotice id="profile-bio-status-dialog" text={text} onClose={closeBioNotice} />, asker);
}

export function BioNotice() {
  const text = useAtomValue(profileBioNoticeAtom);
  return text ? <Notice text={text} /> : null;
}
