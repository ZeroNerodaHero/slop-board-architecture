import { useAtomValue } from 'jotai';
import { useEffect, useLayoutEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { type InviteError, inviteError } from '@/app/join/invite-error';
import { messageOf, statusOf } from '@/infra/api';
import { meAtom, onAccountLeft, openAuthDialog, sameAccount } from '@/infra/atoms/auth-atoms';
import { reconnectChat } from '@/infra/atoms/chat-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { showIpBan } from '@/infra/atoms/ip-ban-atoms';
import { groupPath } from '@/infra/group-slugs';
import { surelyNotDone } from '@/infra/press';
import { nameGroup, tellEnd } from '@/infra/refusal-told';
import { samePage } from '@/infra/same-page';
import { groupApi, type InvitePreview } from '@/infra/shield/group-api';
import { useTabTitle } from '@/infra/use-tab-title';
import { Button } from '@/shared-components/Button';
import { GroupMark } from '@/shared-components/GroupMark';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { PageFrame } from '@/shared-components/PageFrame';

export function JoinPage() {
  const { code = '' } = useParams<{ code: string }>();
  const me = useAtomValue(meAtom);
  const navigate = useNavigate();
  const [got, setGot] = useState<{ code: string; tries: number; preview: InvitePreview | null; error: '' | InviteError } | null>(null);
  const [tries, setTries] = useState(0);
  const [joinError, setError] = useState('');
  const current = got?.code === code && got.tries === tries;
  const preview = current ? got.preview : null;
  const error = current ? got.error : '';
  const [busy, setBusy] = useState(false);
  const [sentAs, setSentAs] = useState<string | null>(null);
  const sent = !!me && sentAs === me;
  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        setError('');
        setBusy(false);
      }),
    []
  );

  useEffect(() => {
    let live = true;
    groupApi
      .preview(code)
      .then((answer) => live && setGot({ code, tries, preview: answer, error: '' }))
      .catch((err: unknown) => live && setGot({ code, tries, preview: null, error: inviteError(statusOf(err)) }));
    return () => {
      live = false;
    };
  }, [code, tries, me]);

  async function join() {
    if (!preview) return;
    const here = samePage();
    const same = sameAccount();
    setBusy(true);
    setError('');
    try {
      const answer = await presses.joinByCode(preview.group, code, preview.auto_approve);
      if (answer?.pending) {
        setSentAs(me ?? null);
        return;
      }
      reconnectChat();
      if (same() && here()) navigate(groupPath(preview.group));
    } catch (err) {
      if (!same() || showIpBan(err, preview.group, preview.title)) return;
      if (statusOf(err) !== undefined && surelyNotDone(err)) setError(messageOf(err));
      else {
        nameGroup(preview.group, title);
        tellEnd(preview.group, 'joined', undefined, err);
      }
    } finally {
      if (same()) setBusy(false);
    }
  }

  const title = preview?.title || preview?.group || 'invite';
  useTabTitle(title);
  return (
    <PageFrame title={title} titleId="join-title">
      {!preview && !error && <p className="text-textTertiary">loading…</p>}
      {error === 'missing' && (
        <p id="join-error" className="text-sm text-textSecondary">
          invite not found
        </p>
      )}
      {error === 'login' && (
        <div className="flex flex-col items-start gap-3">
          <p id="join-error" className="text-sm text-textSecondary">
            log in to see this invite
          </p>
          <Button id="join-login" variant="primary" size="sm" onClick={() => openAuthDialog('login')}>
            log in
          </Button>
        </div>
      )}
      {error === 'failed' && (
        <div className="flex flex-col items-start gap-3">
          <p id="join-error" className="text-sm text-textSecondary">
            could not load invite
          </p>
          <Button id="join-retry" size="sm" onClick={() => setTries((n) => n + 1)}>
            try again
          </Button>
        </div>
      )}
      <TextNotice id="join-error-dialog" text={joinError} onClose={() => setError('')} />
      {preview && (
        <div id="join-preview" className="flex max-w-md items-center gap-4 rounded-card border border-primaryStroke p-4">
          <GroupMark name={preview.group} color="#5865f2" icon={preview.icon} className="h-14 w-14 shrink-0 rounded-control text-xl" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{title}</p>
            <p className="text-sm text-textTertiary">{preview.members === 1 ? '1 member' : `${preview.members} members`}</p>
          </div>
          {sent ? (
            <span id="join-sent" className="text-sm text-textSecondary">
              request sent
            </span>
          ) : me === null ? (
            <Button id="join-login" variant="primary" className="px-3 py-1.5 text-sm max-md:min-h-11" onClick={() => openAuthDialog('login')}>
              log in to join
            </Button>
          ) : (
            <Button id="join-go" variant="primary" className="px-3 py-1.5 text-sm max-md:min-h-11" disabled={busy || !me} onClick={() => void join()}>
              {preview.auto_approve ? 'join' : 'ask to join'}
            </Button>
          )}
        </div>
      )}
    </PageFrame>
  );
}
