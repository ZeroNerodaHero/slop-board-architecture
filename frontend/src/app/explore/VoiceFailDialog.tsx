import { type MouseEvent, type PointerEvent, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { useIsMobile } from '@/infra/mobile';
import { failTitle } from '@/infra/voice-call';
import { plainWords } from '@/infra/unreached';
import { voiceFailWords } from '@/infra/voice-mic';
import { Button } from '@/shared-components/Button';
import { SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { type Move, NoticeRoom, useBeside, useNoticePlace } from '@/shared-components/NoticeRoom';
import { cn } from '@/utils/cn';

interface VoiceFailDialogProps {
  error: string;
  ended: boolean;
  onClose: () => void;
  onRetry: () => void;
}

export function VoiceFailDialog(props: VoiceFailDialogProps) {
  const { anchor, host, beside, move } = useNoticePlace('typing');
  return (
    <>
      <span ref={anchor} hidden />
      {host && createPortal(<FailBox {...props} beside={beside} onMove={move} />, host)}
    </>
  );
}

function FailBox({ error, ended, onClose, onRetry, beside, onMove }: VoiceFailDialogProps & { beside: boolean; onMove: Move }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const retrying = useRef(false);
  const pressedBackdrop = useRef(false);
  const mobile = useIsMobile();

  const close = () => {
    leave();
    dialogRef.current?.close();
  };
  const { room, told, show, leave } = useBeside({
    move: onMove,
    focus: (dialog) => dialog.querySelector<HTMLElement>('#voice-fail-close')?.focus(),
    close: () => close()
  });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    show(dialog);
    return () => {
      leave();
      if (dialog.open) dialog.close();
    };
  }, []);

  useSheetBack(close);
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget;
  };
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) close();
  };

  const box = (
    <dialog
      ref={dialogRef}
      id="voice-fail"
      data-sheet={mobile ? '' : undefined}
      aria-labelledby="voice-fail-title"
      aria-describedby="voice-fail-reason"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={(event) => {
        event.stopPropagation();
        if (retrying.current) onRetry();
        else onClose();
      }}
      className={cn(
        'm-auto w-[min(420px,calc(100vw-3rem))] md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-6 text-base text-textPrimary backdrop:bg-black/60',
        SHEET_DIALOG
      )}
    >
      <SheetGrab onDismiss={close} />
      <h2 id="voice-fail-title" className="border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight">
        {failTitle(ended)}
      </h2>
      <p id="voice-fail-reason" className="mt-5 text-center text-sm text-textPrimary">
        {voiceFailWords(error)}
      </p>
      <p id="voice-fail-raw" className="mt-2 break-words text-center font-mono text-xs text-textTertiary">
        {plainWords(error)}
      </p>
      <div className="mt-5 flex items-center justify-end gap-3">
        <Button id="voice-fail-close" variant="secondary" className="px-4 py-2 max-md:flex-1" onClick={close}>
          close
        </Button>
        <Button
          id="voice-fail-retry"
          variant="primary"
          className="px-4 py-2 max-md:flex-1"
          onClick={() => {
            retrying.current = true;
            close();
          }}
        >
          retry
        </Button>
      </div>
    </dialog>
  );
  if (!beside) return box;
  return (
    <NoticeRoom
      id="voice-fail"
      room={room}
      onDown={() => {
        pressedBackdrop.current = true;
      }}
      onPress={() => {
        if (pressedBackdrop.current) close();
      }}
      told={told}
      said={`${failTitle(ended)} ${voiceFailWords(error)}`}
    >
      {box}
    </NoticeRoom>
  );
}
