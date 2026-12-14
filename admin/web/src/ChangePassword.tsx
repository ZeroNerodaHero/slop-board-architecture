import { type FormEvent, useEffect, useState } from 'react';

import { ApiError, changePassword } from './api';
import { Button, FIELD, Modal, Notice } from './ui';

export function ChangePassword({ open, user, onClose, onRefused }: { open: boolean; user: string; onClose: () => void; onRefused: () => void }) {
  const [old, setOld] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setOld('');
    setNext('');
    setAgain('');
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    changePassword(old, next, again)
      .then(() => {
        onClose();
        setNotice('password changed');
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 403 && err.need === 'login') {
          onClose();
          onRefused();
          return;
        }
        setNotice(err instanceof ApiError ? err.message : 'something went wrong');
      })
      .finally(() => setBusy(false));
  };

  const field = (id: string, label: string, placeholder: string, value: string, set: (v: string) => void, auto: string) => (
    <label className="relative">
      <span className="sr-only">{label}</span>
      <input id={id} type="password" autoComplete={auto} placeholder={placeholder} value={value} onChange={(e) => set(e.target.value)} className={FIELD} />
    </label>
  );

  return (
    <>
      <Modal
        id="password-change"
        open={open}
        heading="change password"
        busy={busy}
        onClose={onClose}
        footer={
          <>
            <Button id="password-change-cancel" size="md" disabled={busy} onClick={onClose}>
              cancel
            </Button>
            <Button id="password-change-save" size="md" variant="primary" type="submit" form="password-change-form" disabled={busy}>
              save
            </Button>
          </>
        }
      >
        <form id="password-change-form" onSubmit={submit} className="flex flex-col gap-3">
          <input type="text" autoComplete="username" value={user} readOnly hidden />
          {field('password-change-old', 'current password', 'current', old, setOld, 'current-password')}
          {field('password-change-new', 'new password', 'new', next, setNext, 'new-password')}
          {field('password-change-again', 'new password again', 'again', again, setAgain, 'new-password')}
        </form>
      </Modal>
      <Notice id="password-notice" open={notice !== null} text={notice ?? ''} onClose={() => setNotice(null)} />
    </>
  );
}
