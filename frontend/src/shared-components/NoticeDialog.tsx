import { RiErrorWarningLine } from '@remixicon/react';
import type { ReactNode } from 'react';

import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

interface NoticeDialogProps {
  id: string;
  title: string;
  message?: string;
  icon?: ReactNode;
  hero?: boolean;
  onClose: () => void;
}

export function noticeParts(text: string): { title: string; message?: string } {
  const at = text.indexOf(': ');
  if (at <= 0) return { title: text };
  return { title: text.slice(0, at), message: text.slice(at + 2) || undefined };
}

export function NoticeDialog({ id, title, message, icon, hero = false, onClose }: NoticeDialogProps) {
  if (hero)
    return (
      <ConfirmDialog id={id} title={title} closable alone yes="ok" onYes={onClose} onNo={onClose}>
        <div className="flex flex-col items-center gap-3 self-center max-md:min-h-56 max-md:self-stretch">
          <span id={`${id}-icon`} className="flex items-center justify-center text-decrease max-md:flex-1 max-md:py-8">
            {icon ?? <RiErrorWarningLine aria-hidden className="size-10 max-md:size-24" />}
          </span>
          {message && (
            <p id={`${id}-message`} className="text-sm text-textSecondary">
              {message}
            </p>
          )}
        </div>
      </ConfirmDialog>
    );
  return (
    <ConfirmDialog
      id={id}
      title={title}
      icon={icon ?? <RiErrorWarningLine aria-hidden size={20} />}
      closable
      alone
      message={message}
      yes="ok"
      onYes={onClose}
      onNo={onClose}
    />
  );
}

export function TextNotice({ id, text, onClose }: { id: string; text: string; onClose: () => void }) {
  if (!text) return null;
  const { title, message } = noticeParts(text);
  return <NoticeDialog id={id} title={title} message={message} onClose={onClose} />;
}
