import { type RemixiconComponentType, RiCameraOffLine, RiErrorWarningLine, RiMicOffLine } from '@remixicon/react';

import { ConfirmDialog } from '@/shared-components/ConfirmDialog';

interface NoticeDialogProps {
  id: string;
  title: string;
  message?: string;
  more?: string;
  icon?: RemixiconComponentType;
  keeps?: (by: 'press' | 'back') => boolean;
  onGone?: () => void;
  onClose: () => void;
}

const NOTICE_ICONS: readonly [RegExp, RemixiconComponentType][] = [
  [/^(\d+ changes|join|leave|kick|ban|unban|time out|extend|lift|give|take|approve|deny|add|delete|save|remove|rename|make|revoke|transfer|cancel|mute|unmute|disconnect|pin|unpin|hide|favorite|unfavorite)( .*)?: ./, RiErrorWarningLine],
  [/\b(mic|microphone)\b/, RiMicOffLine],
  [/\bcamera\b/, RiCameraOffLine],
  [/^not\b|^(join|leave) group\b|\b(did|does|do|could|would) not\b|\bcannot\b|\bcan't\b|\bfailed\b|\bblocked\b|\bbroke\b/, RiErrorWarningLine]
];

export function noticeIcon(title: string, message?: string): RemixiconComponentType | undefined {
  const text = `${title}: ${message ?? ''}`.toLowerCase();
  return NOTICE_ICONS.find(([words]) => words.test(text))?.[1];
}

export function noticeParts(text: string): { title: string; message?: string } {
  const at = text.indexOf(': ');
  if (at <= 0) return { title: text };
  return { title: text.slice(0, at), message: text.slice(at + 2) || undefined };
}

export function NoticeDialog({ id, title, message, more, icon, keeps, onGone, onClose }: NoticeDialogProps) {
  const hero = icon ?? noticeIcon(title, message);
  return (
    <ConfirmDialog
      id={id}
      title={title}
      icon={hero ? undefined : <RiErrorWarningLine aria-hidden size={20} />}
      heroIcon={hero}
      closable
      alone
      message={
        more ? (
          <>
            {message}
            <br />
            {more}
          </>
        ) : (
          message
        )
      }
      yes="ok"
      late="cursor"
      keeps={keeps}
      onGone={onGone}
      onYes={onClose}
      onNo={onClose}
    />
  );
}

export function TextNotice({
  id,
  text,
  what,
  lead,
  group,
  more,
  keeps,
  onGone,
  onClose
}: Pick<NoticeDialogProps, 'id' | 'more' | 'keeps' | 'onGone' | 'onClose'> & { text: string; what?: string; lead?: string; group?: string }) {
  if (!text) return null;
  const { title, message } = noticeParts(text);
  const named = lead ?? (what && title === 'not saved' ? `${what} not saved` : title);
  const words = group ? `${group} · ${named}` : named;
  return <NoticeDialog id={id} title={words} message={message} more={more} icon={noticeIcon(title, message)} keeps={keeps} onGone={onGone} onClose={onClose} />;
}
