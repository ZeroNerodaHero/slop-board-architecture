import { RiCloseLine, RiKey2Line, RiQrCodeLine, RiShieldLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type MouseEvent, type PointerEvent, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { addShieldPasskey, type PasskeyUnlock, removeShieldPasskey, shieldBusyAtom, unlockPasskey } from '@/infra/atoms/shield-atoms';
import {
  closeUnlockSheet,
  loadShieldPasskeys,
  shieldLinkOnAtom,
  shieldPasskeysAtom,
  shieldPasskeysOnAtom,
  shieldStateAtom,
  shieldUnlockOnAtom,
  unlockSheetAtom
} from '@/infra/atoms/shield-state';
import { SHIELD_REMEMBER } from '@/infra/shield/flags';
import { dismissNudge, nudgeDue, PASSKEY_WORDS, type PrfSupport, prfSupport } from '@/infra/shield/passkey';
import { isPhone, probeDevice, sheetOptions, type UnlockOption } from '@/infra/shield/unlock-logic';
import { TOOL } from '@/shared-components/about/tool';
import { Button } from '@/shared-components/Button';
import { lazyPart } from '@/shared-components/lazy-part';
import { focusOnOpen, SHEET_ACTIONS, SHEET_DIALOG, SHEET_PINNED, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { type Move, NoticeRoom, useBeside, useNoticePlace } from '@/shared-components/NoticeRoom';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { FaceIdHero } from '@/shared-components/shield/FaceIdHero';
import { PasskeyUnsupported } from '@/shared-components/shield/PasskeyUnsupported';
import { RememberCheck } from '@/shared-components/shield/RememberCheck';
import { WORDS_SIDE, WordsUnlock } from '@/shared-components/shield/WordsUnlock';
import { cn } from '@/utils/cn';

const SHEET = 'open:flex flex-col h-[25rem] max-h-[calc(100dvh-2rem)] max-md:h-[29.5rem]';
const REMEMBER_SHEET = 'h-[27.25rem] max-md:h-[31.75rem]';
const BODY = 'mt-4 flex min-h-0 flex-1 flex-col';
const ZONE = 'relative flex min-h-0 flex-1 flex-col';

const LinkReceiver = lazyPart(() => import('@/shared-components/shield/LinkReceiver').then((m) => ({ default: m.LinkReceiver })));

export function ShieldUnlockSheet() {
  return useAtomValue(unlockSheetAtom) ? <SheetPlace /> : null;
}

function SheetPlace() {
  const { anchor, host, beside, move } = useNoticePlace('typing');
  return (
    <>
      <span ref={anchor} hidden />
      {host && createPortal(<Sheet beside={beside} onMove={move} />, host)}
    </>
  );
}

function Sheet({ beside, onMove }: { beside: boolean; onMove: Move }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);
  const state = useAtomValue(shieldStateAtom);
  const busy = useAtomValue(shieldBusyAtom);
  const passkeysOn = useAtomValue(shieldPasskeysOnAtom);
  const unlockOn = useAtomValue(shieldUnlockOnAtom);
  const linkOn = useAtomValue(shieldLinkOnAtom);
  const passkeys = useAtomValue(shieldPasskeysAtom);
  const phone = useMemo(() => isPhone(probeDevice()), []);
  const [probed, setSupport] = useState<PrfSupport | null>(null);
  const support = passkeysOn ? probed : 'no';
  const [words, setWords] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [said, setSaid] = useState<{ result: PasskeyUnlock; cred: string | null } | null>(null);
  const [nudge, setNudge] = useState<'ask' | 'busy' | PasskeyUnlock | null>(null);
  const [nope, setNope] = useState(false);
  const tried = useRef<string | null>(null);
  const nudgeWanted = useRef(false);

  useStackedWindow(dialogRef, 'shield-unlock');

  useEffect(() => {
    let live = true;
    if (passkeysOn) {
      void prfSupport().then((s) => live && setSupport(s));
      void loadShieldPasskeys();
    }
    return () => {
      live = false;
    };
  }, [passkeysOn]);

  useEffect(() => {
    nudgeWanted.current = passkeysOn && support === 'maybe' && passkeys !== null && passkeys.length === 0 && nudgeDue();
  }, [passkeysOn, support, passkeys]);

  useEffect(() => {
    if (state !== 'ready' || nudge || scanning) return;
    if (tried.current && nudgeWanted.current) setNudge('ask');
    else closeUnlockSheet();
  }, [state, nudge, scanning]);

  useEffect(
    () => () => {
      tried.current = null;
    },
    []
  );

  const close = () => {
    leave();
    dialogRef.current?.close();
  };
  const { room, told, show, leave } = useBeside({
    move: onMove,
    focus: (dialog) => focusOnOpen(dialog, '[data-first]'),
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

  const options = unlockOn ? sheetOptions({ phone, passkeysOn, passkeyShown: support === 'maybe', linkOn }) : (['words'] satisfies UnlockOption[]);
  const hasPasskey = options.includes('passkey') && passkeys !== null && passkeys.length > 0;
  const pending = passkeysOn && unlockOn && (support === null || (support === 'maybe' && passkeys === null));
  const view = pending ? 'pending' : hasPasskey ? 'passkey' : 'words';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog?.matches(':modal') && view !== 'pending') focusOnOpen(dialog, '[data-first]');
  }, [view]);

  async function tap() {
    setSaid(null);
    const out = await unlockPasskey();
    if (out.result === 'unsupported') setNope(true);
    setSaid(out.result === 'ok' || out.result === 'cancelled' || out.result === 'unsupported' ? null : out);
  }

  async function turnOn() {
    setNudge('busy');
    const result = await addShieldPasskey(tried.current ?? undefined);
    tried.current = null;
    if (result === 'ok') closeUnlockSheet();
    else if (result === 'unsupported') {
      setNope(true);
      setNudge('ask');
    } else setNudge(result === 'cancelled' ? 'ask' : result);
  }

  const stuck = said && (said.result === 'stale' || said.result === 'gcm') && said.cred;
  const centered = view === 'passkey' && !words;
  const remember = SHIELD_REMEMBER && <RememberCheck id="shield-remember" className="mt-1" />;

  const back = () => {
    setWords(false);
    setSaid(null);
    requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>('#shield-sheet-passkey')?.focus());
  };

  const passkey = (
    <Button
      id="shield-sheet-passkey"
      data-first={options[0] === 'passkey' || undefined}
      variant="primary"
      className="h-12 w-full shrink-0"
      disabled={busy}
      onClick={() => void tap()}
    >
      <span className="flex items-center justify-center gap-2">
        <RiKey2Line aria-hidden size={18} />
        unlock with passkey
      </span>
    </Button>
  );
  const row = view !== 'passkey';
  const scan = options.includes('scan') && (
    <Button
      id="shield-sheet-scan"
      data-first={options[0] === 'scan' || undefined}
      size={row ? 'sm' : 'md'}
      aria-label="scan qr code"
      className={row ? WORDS_SIDE : 'h-12 w-full shrink-0 gap-2'}
      onClick={() => setScanning(true)}
    >
      <RiQrCodeLine aria-hidden size={row ? 16 : 18} />
      scan
    </Button>
  );

  const box = (
    <dialog
      ref={dialogRef}
      id="shield-unlock-sheet"
      data-sheet=""
      data-phone={phone || undefined}
      aria-labelledby="shield-unlock-title"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={(event) => {
        event.stopPropagation();
        tried.current = null;
        closeUnlockSheet();
      }}
      className={cn(
        'm-auto w-[min(27rem,calc(100vw-3rem))] md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-5 text-base text-textPrimary backdrop:bg-black/60',
        SHEET_DIALOG,
        SHEET,
        SHIELD_REMEMBER && REMEMBER_SHEET,
        SHEET_PINNED
      )}
    >
      <SheetGrab onDismiss={close} />
      <h2 id="shield-unlock-title" className="flex items-center gap-2 border-l-4 border-primaryBlue pl-3 pr-10 text-xl font-semibold leading-tight">
        <RiShieldLine aria-hidden size={20} />
        {nudge ? 'fingerprint or face' : 'unlock private messages'}
      </h2>
      <button id="shield-sheet-close" type="button" aria-label="close" onClick={close} className={cn(TOOL, 'absolute right-3.5 top-3.5')}>
        <RiCloseLine size={14} aria-hidden />
      </button>
      {scanning ? (
        <div className={cn(BODY, 'gap-2')}>
          <div id="shield-sheet-scan-zone" className={cn(ZONE, 'justify-end max-md:justify-center')}>
            <Suspense fallback={null}>
              <LinkReceiver entry={null} onDone={closeUnlockSheet} />
            </Suspense>
          </div>
          {(state !== 'ready' || remember) && (
            <div className={SHEET_ACTIONS}>
              {state !== 'ready' && (
                <Button id="shield-sheet-back" size="sm" className="self-center" onClick={() => setScanning(false)}>
                  back
                </Button>
              )}
              {remember}
            </div>
          )}
        </div>
      ) : nudge ? (
        <div className={cn(BODY, 'gap-2')}>
          <div id="shield-nudge-zone" className={ZONE}>
            {nudge !== 'ask' && nudge !== 'busy' && (
              <p id="shield-nudge-status" role="status" className="absolute inset-x-0 bottom-0 text-center text-sm text-textSecondary">
                {PASSKEY_WORDS[nudge === 'ok' ? 'cancelled' : nudge]}
              </p>
            )}
          </div>
          <div className={SHEET_ACTIONS}>
            <Button id="shield-nudge-on" data-first variant="primary" className="h-12 w-full" disabled={nudge === 'busy'} onClick={() => void turnOn()}>
              set up
            </Button>
            <Button
              id="shield-nudge-later"
              size="sm"
              onClick={() => {
                dismissNudge();
                closeUnlockSheet();
              }}
            >
              not now
            </Button>
            {remember}
          </div>
        </div>
      ) : centered ? (
        <div className={cn(BODY, 'mt-0')}>
          <div id="shield-sheet-hero" className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden py-8 max-md:[container-type:size]">
            <FaceIdHero className="size-28 max-md:size-[min(8rem,100cqh)]" />
            {(said || stuck) && (
              <div className="absolute inset-x-0 bottom-1 flex flex-col items-center gap-1.5">
                {said && (
                  <p id="shield-sheet-status" role="status" className="text-center text-sm text-textSecondary">
                    {PASSKEY_WORDS[said.result === 'ok' ? 'cancelled' : said.result]}
                  </p>
                )}
                {stuck && (
                  <Button
                    id="shield-sheet-remove"
                    size="sm"
                    variant="outline-danger"
                    disabled={busy}
                    onClick={() => void removeShieldPasskey(said.cred ?? '').then(() => setSaid(null))}
                  >
                    remove
                  </Button>
                )}
              </div>
            )}
          </div>
          <div className={SHEET_ACTIONS}>
            {passkey}
            {scan}
            <button
              id="shield-sheet-words"
              type="button"
              className="relative h-5 shrink-0 self-center rounded-control px-3 text-sm leading-5 text-textSecondary underline-offset-2 hover:text-textPrimary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue before:absolute before:inset-x-0 before:-inset-y-2 before:content-['']"
              onClick={() => {
                setWords(true);
                setSaid(null);
                requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>('#shield-sheet-word-1')?.focus());
              }}
            >
              use secret phrase
            </button>
            {remember}
          </div>
        </div>
      ) : (
        <div id="shield-sheet-words-slot" className={cn(BODY, 'gap-2')}>
          <WordsUnlock
            idPrefix="shield-sheet"
            className="min-h-0 flex-1"
            tall
            hidden={view === 'pending'}
            first={view === 'words' && options[0] === 'words'}
            onBack={view === 'passkey' ? back : undefined}
            start={view === 'words' && scan}
            onTry={(phrase) => {
              tried.current = phrase;
            }}
          />
        </div>
      )}
      {SHIELD_REMEMBER && !scanning && !nudge && !centered && <RememberCheck id="shield-remember" className="mt-3" />}
      {nope && <PasskeyUnsupported id="shield-passkey-unsupported" onClose={() => setNope(false)} />}
    </dialog>
  );
  if (!beside) return box;
  return (
    <NoticeRoom
      id="shield-unlock-sheet"
      room={room}
      onDown={() => {
        pressedBackdrop.current = true;
      }}
      onPress={() => {
        if (pressedBackdrop.current) close();
      }}
      told={told}
      said="unlock private messages"
    >
      {box}
    </NoticeRoom>
  );
}
