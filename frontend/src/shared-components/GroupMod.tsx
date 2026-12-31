import {
  type RemixiconComponentType,
  RiAddLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiForbidLine,
  RiInformationLine,
  RiMicLine,
  RiMicOffLine,
  RiLogoutBoxRLine,
  RiTimerLine,
  RiUserUnfollowLine
} from '@remixicon/react';
import { atom, useAtomValue } from 'jotai';
import { type MouseEvent, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { api, type GroupMember, type GroupRoom, type MemberLine, messageOf } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { mayRecover, meAtom, sameAccount } from '@/infra/atoms/auth-atoms';
import { type ChatLine, lineKey, serverChat } from '@/infra/atoms/chat-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { roomAtom } from '@/infra/atoms/room-atoms';
import { rowPressedTwice } from '@/infra/double-press';
import { memberRoles, type Pending, settled } from '@/infra/member-roles';
import { type ModPowers, modPowers, NONE, readsLog, voiceSeatOf } from '@/infra/mod-powers';
import { plainEmotes } from '@/infra/emotes';
import { Overtaken } from '@/infra/press';
import { tellAfterLeaving, tellEnd } from '@/infra/refusal-told';
import { store } from '@/infra/store';
import { undone } from '@/infra/unsaved';
import { BoundText } from '@/shared-components/BoundText';
import { Button } from '@/shared-components/Button';
import { DeletedMessage, type LineMenuItem, quoteWords, when } from '@/shared-components/ChatLine';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { Face } from '@/shared-components/Face';
import { INPUT } from '@/shared-components/input';
import { MenuButton } from '@/shared-components/MenuButton';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import type { CardAction } from '@/shared-components/peek';
import { Tooltip } from '@/shared-components/Tooltip';
import { signPieces } from '@/shared-components/direction-marks';
import { useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';

export type ModKind = 'delete' | 'kick' | 'timeout' | 'ban' | 'mute' | 'disconnect';

export interface ModAsk {
  kind: ModKind;
  name: string;
  line?: { id: string; channel: string };
}

export const modAskAtom = atom<ModAsk | null>(null);
export const memberInfoAtom = atom<string | null>(null);

export function askMod(ask: ModAsk): void {
  store.set(modAskAtom, ask);
}

export function openMemberInfo(name: string): void {
  store.set(memberInfoAtom, name);
}

export const TIMEOUT_PICKS: { seconds: number; label: string }[] = [
  { seconds: 60, label: '1m' },
  { seconds: 300, label: '5m' },
  { seconds: 600, label: '10m' },
  { seconds: 3600, label: '1h' },
  { seconds: 86400, label: '1d' },
  { seconds: 604800, label: '1w' }
];

export { type ModPowers, modPowers };

export function useCardMod(name: string, close: () => void): CardAction[] | null {
  const room = useAtomValue(roomAtom);
  const me = useAtomValue(meAtom);
  const can = modPowers(room, me, name);
  if (!can.any) return null;
  const seat = voiceSeatOf(room, name);
  const pick = (kind: ModKind) => () => {
    close();
    askMod({ kind, name });
  };
  const actions: CardAction[] = [];
  if (seat && can.voice) {
    actions.push(
      seat.muted
        ? {
            key: 'unmute',
            label: 'unmute',
            icon: <RiMicLine aria-hidden size={14} />,
            onPick: () => {
              close();
              void setVoiceMute(name, false);
            }
          }
        : { key: 'mute', label: 'mute', icon: <RiMicOffLine aria-hidden size={14} />, onPick: pick('mute') },
      { key: 'disconnect', label: 'disconnect', icon: <RiLogoutBoxRLine aria-hidden size={14} />, onPick: pick('disconnect') }
    );
  }
  if (can.kick) {
    actions.push({ key: 'kick', label: 'kick', icon: <RiUserUnfollowLine aria-hidden size={14} />, danger: true, onPick: pick('kick') });
    actions.push({ key: 'timeout', label: 'time out', icon: <RiTimerLine aria-hidden size={14} />, danger: true, onPick: pick('timeout') });
  }
  if (can.ban) actions.push({ key: 'ban', label: 'ban', icon: <RiForbidLine aria-hidden size={14} />, danger: true, onPick: pick('ban') });
  actions.push({
    key: 'info',
    label: 'info',
    icon: <RiInformationLine aria-hidden size={14} />,
    onPick: () => {
      close();
      openMemberInfo(name);
    }
  });
  return actions;
}

export function lineModItems(room: GroupRoom | null, me: string | null | undefined, channel: string, line: ChatLine): LineMenuItem[] {
  if (!room || !me) return [];
  const mine = line.verified && line.from === me;
  const can = line.verified ? modPowers(room, me, line.from) : { ...NONE, kick: room.perms.kick };
  const items: LineMenuItem[] = [];
  if (mine || can.kick) {
    items.push({ key: 'delete', label: 'delete message', danger: true, onPick: () => askMod({ kind: 'delete', name: line.from, line: { id: line.id, channel } }) });
  }
  if (!mine && line.verified) {
    const first = items.length;
    if (can.kick) {
      items.push({ key: 'kick', label: 'kick', danger: true, onPick: () => askMod({ kind: 'kick', name: line.from }) });
      items.push({ key: 'timeout', label: 'time out', danger: true, onPick: () => askMod({ kind: 'timeout', name: line.from }) });
    }
    if (can.ban) items.push({ key: 'ban', label: 'ban', danger: true, onPick: () => askMod({ kind: 'ban', name: line.from }) });
    const head = items[first];
    if (head) items[first] = { ...head, divider: true };
  }
  return items;
}

async function ends(server: string, doing: string, what: string, work: () => Promise<unknown>): Promise<void> {
  const same = sameAccount();
  try {
    await work();
  } catch (err) {
    if (same()) tellEnd(server, doing, what, err);
  }
}

async function setVoiceMute(name: string, muted: boolean): Promise<void> {
  const server = store.get(roomAtom)?.name;
  if (server) await ends(server, muted ? 'muted' : 'unmuted', name, () => presses.voiceMute(server, name, muted));
}

export function GroupModHost({ server }: { server: string }) {
  const ask = useAtomValue(modAskAtom);
  const info = useAtomValue(memberInfoAtom);
  useEffect(
    () => () => {
      store.set(modAskAtom, null);
      store.set(memberInfoAtom, null);
    },
    [server]
  );
  return (
    <>
      {info && <MemberInfo key={info} server={server} name={info} onClose={() => store.set(memberInfoAtom, null)} />}
      {ask && <ModConfirm key={`${ask.kind}-${ask.name}-${ask.line?.id ?? ''}`} server={server} ask={ask} onDone={() => store.set(modAskAtom, null)} />}
    </>
  );
}

const TITLES: Record<ModKind, (name: string) => { title: string; yes: string; heroIcon?: RemixiconComponentType; heroDanger?: boolean }> = {
  delete: () => ({ title: 'delete message?', yes: 'delete', heroIcon: RiDeleteBinLine, heroDanger: true }),
  kick: (name) => ({ title: `kick ${name}?`, yes: 'kick', heroIcon: RiUserUnfollowLine, heroDanger: true }),
  timeout: (name) => ({ title: `time out ${name}?`, yes: 'time out' }),
  ban: (name) => ({ title: `ban ${name}?`, yes: 'ban' }),
  mute: (name) => ({ title: `mute ${name}?`, yes: 'mute', heroIcon: RiMicOffLine }),
  disconnect: (name) => ({ title: `disconnect ${name}?`, yes: 'disconnect', heroIcon: RiLogoutBoxRLine })
};

function ModConfirm({ server, ask, onDone }: { server: string; ask: ModAsk; onDone: () => void }) {
  const [seconds, setSeconds] = useState(600);
  const [reason, setReason] = useState('');
  const words = TITLES[ask.kind](ask.name);
  const run = async () => {
    const { kind, name, line } = ask;
    if (kind === 'mute') return setVoiceMute(name, true);
    if (kind === 'disconnect') return ends(server, 'disconnected', name, () => presses.voiceDisconnect(server, name));
    if (kind === 'timeout') return ends(server, 'saved', `timeout of ${name}`, () => presses.timeout(server, name, seconds, { reason: reason.trim() }));
    if (kind === 'delete') {
      if (!line) return;
      return ends(server, 'deleted', 'message', async () => {
        await presses.deleteMessage(server, line.channel, line.id);
        serverChat(server).removeLine(line.id, line.channel);
      });
    }
    await ends(server, kind === 'kick' ? 'kicked' : 'banned', name, async () => {
      await (kind === 'kick' ? presses.kick(server, name) : presses.ban(server, name, reason.trim()));
      if (store.get(memberInfoAtom) === name) store.set(memberInfoAtom, null);
    });
  };
  return (
    <ConfirmDialog
      id={`mod-${ask.kind}`}
      title={words.title}
      heroIcon={words.heroIcon}
      heroDanger={words.heroDanger}
      yes={words.yes}
      onYes={() => {
        onDone();
        void run();
      }}
      onNo={onDone}
    >
      {ask.kind === 'timeout' && (
        <div className="flex flex-col gap-1 self-stretch text-left">
          <span id="mod-timeout-for" className="text-xs font-semibold text-textSecondary">
            for
          </span>
          <div
            role="group"
            aria-labelledby="mod-timeout-for"
            className="grid divide-x divide-primaryStroke overflow-hidden rounded-control border border-primaryStroke"
            style={{ gridTemplateColumns: `repeat(${TIMEOUT_PICKS.length}, minmax(0, 1fr))` }}
          >
            {TIMEOUT_PICKS.map((pick) => (
              <button
                key={pick.seconds}
                id={`mod-timeout-${pick.label}`}
                type="button"
                aria-pressed={seconds === pick.seconds}
                onClick={() => setSeconds(pick.seconds)}
                className={cn(
                  'py-1.5 text-sm font-semibold focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue max-md:min-h-11',
                  seconds === pick.seconds ? 'bg-primaryBlue/10 text-primaryBlue' : 'text-textTertiary hover:text-textPrimary'
                )}
              >
                {pick.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {(ask.kind === 'timeout' || ask.kind === 'ban') && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-textSecondary">reason</span>
          <input id={`mod-${ask.kind}-reason`} className={INPUT} placeholder="reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
    </ConfirmDialog>
  );
}

function joinedWords(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const ROLE_CHIP = 'flex items-center gap-1 rounded-control border px-2 py-0.5 text-xs font-semibold';

function MemberInfo({ server, name, onClose }: { server: string; name: string; onClose: () => void }) {
  const room = useAtomValue(roomAtom);
  const me = useAtomValue(meAtom);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);
  const [member, setMember] = useState<GroupMember | null>(null);
  const [missing, setMissing] = useState('');
  const [lines, setLines] = useState<MemberLine[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const logs = readsLog(room);
  const [busy, setBusy] = useState(logs);
  const [resting, setResting] = useState(false);
  const [again] = useState(() =>
    askAgain(
      () => setResting(false),
      () => true
    )
  );
  const asked = useRef<object | null>(null);
  const loadKey = `${server}\n${name}\n${logs}`;
  const [loadedKey, setLoadedKey] = useState(loadKey);
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setBusy(logs);
    setResting(false);
  }
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending>({});
  const [inflight, setInflight] = useState<string[]>([]);
  const [roleError, setRoleError] = useState('');
  const [seenHeld, setSeenHeld] = useState('');
  const end = useRef<HTMLLIElement | null>(null);
  const here = useWindowUp();
  const turns = useRef<Record<string, number>>({});

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);
  const close = () => dialogRef.current?.close();
  useSheetBack(close);

  useEffect(() => {
    let live = true;
    api.groupMember(server, name).then(
      (m) => live && setMember(m),
      (err: unknown) => live && setMissing(messageOf(err))
    );
    return () => {
      live = false;
    };
  }, [server, name]);

  const fromRoster = room?.roster?.find((m) => m.name === name);
  const shown = fromRoster ?? member;

  const page = (before: string | null) => {
    const mine = {};
    asked.current = mine;
    return api
      .groupMemberMessages(server, name, before)
      .then((got) => {
        if (asked.current !== mine) return;
        if (!Array.isArray(got?.lines)) throw new Error('messages did not load');
        again.stop();
        setLines((had) => (before ? [...had, ...got.lines] : got.lines));
        setNext(got.next);
        setError('');
        setBusy(false);
      })
      .catch((err: unknown) => {
        if (asked.current !== mine) return;
        setError(messageOf(err));
        setBusy(false);
        if (!before) return;
        setResting(true);
        again.missed(mayRecover(err) ? err : null);
      });
  };
  const more = (before: string) => {
    setBusy(true);
    again.asking();
    void page(before);
  };
  useEffect(() => {
    if (!logs) return;
    void page(null);
    return () => {
      asked.current = null;
      again.stop();
    };
  }, [server, name, logs]);

  useEffect(() => {
    const el = end.current;
    if (!el || !next || busy || resting) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void more(next);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [next, busy, resting]);

  const can = modPowers(room, me, name);
  const seat = voiceSeatOf(room, name);
  const row = memberRoles(room, shown?.roles ?? [], !!shown?.owner, pending);
  const heldNow = (shown?.roles ?? []).map((r) => r.id).join(',');
  if (seenHeld !== heldNow) {
    setSeenHeld(heldNow);
    setPending((was) => settled(shown?.roles ?? [], was));
  }
  const toggle = async (id: string, on: boolean) => {
    const same = sameAccount();
    const turn = (turns.current[id] ?? 0) + 1;
    turns.current[id] = turn;
    setRoleError('');
    setInflight((was) => [...was, id]);
    setPending((was) => ({ ...was, [id]: on }));
    try {
      await presses.holdRole(server, id, name, on);
      setMember((m) => {
        if (!m) return m;
        const role = room?.roles.find((r) => r.id === id);
        const roles = on && role ? [...m.roles.filter((r) => r.id !== id), { id: role.id, name: role.name, color: role.color }] : m.roles.filter((r) => r.id !== id);
        return { ...m, roles };
      });
    } catch (err) {
      if (turns.current[id] === turn)
        setPending((was) => {
          const { [id]: _, ...rest } = was;
          return rest;
        });
      if (!same() || err instanceof Overtaken) return;
      if (here.current) setRoleError(messageOf(err));
      else tellAfterLeaving(server, undone('saved', `roles of ${name}`, err));
    } finally {
      setInflight((was) => was.filter((_, i) => i !== was.indexOf(id)));
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget;
  };
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) close();
  };
  const act = (kind: ModKind) => askMod({ kind, name });

  return createPortal(
    <dialog
      ref={dialogRef}
      id="member-info"
      data-sheet=""
      aria-labelledby="member-info-name"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        'm-auto flex max-h-[min(720px,calc(100dvh-3rem))] w-[min(560px,calc(100vw-3rem))] flex-col md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-0 text-base text-textPrimary backdrop:bg-black/60 [&:not([open])]:hidden',
        SHEET_DIALOG
      )}
    >
      <SheetGrab onDismiss={close} />
      <div className="flex items-start gap-3 border-b border-primaryStroke p-4">
        <Face name={name} version={shown?.avatar ?? null} className="h-14 w-14 shrink-0 text-xl" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="member-info-name" className="truncate text-lg font-semibold leading-tight">
            {name}
          </h2>
          <p id="member-info-joined" className="text-xs text-textTertiary">
            {shown?.joined ? `joined ${joinedWords(shown.joined)}` : missing || ' '}
          </p>
        </div>
        <button
          type="button"
          aria-label="close"
          onClick={close}
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-transparent text-textTertiary hover:border-primaryStroke hover:text-textPrimary',
            SHEET_CLOSE
          )}
        >
          ×
        </button>
      </div>
      <div className="flex flex-col gap-3 border-b border-primaryStroke p-4">
        {(row.chips.length > 0 || row.offers.length > 0) && (
          <div id="member-info-roles" className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-textTertiary">roles:</span>
            {row.chips.length > 0 && (
              <ul aria-label="roles" className="contents">
                {row.chips.map(({ role, removable }) => (
                  <li
                    key={role.id}
                    data-role={role.name}
                    style={{ color: role.color, borderColor: role.color }}
                    className={cn(ROLE_CHIP, inflight.includes(role.id) && 'opacity-50')}
                  >
                    {role.name}
                    {removable && (
                      <Tooltip content="remove">
                        <button
                          type="button"
                          aria-label={`take ${role.name} from ${name}`}
                          disabled={inflight.includes(role.id) || !shown}
                          onClick={(e) => !rowPressedTwice(e.nativeEvent) && void toggle(role.id, false)}
                          className="-mr-1 flex h-4 w-4 items-center justify-center rounded-control text-textTertiary transition-[color,transform] duration-100 hover:text-textPrimary focus-visible:text-textPrimary focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100 disabled:opacity-50"
                        >
                          <RiCloseLine aria-hidden size={12} />
                        </button>
                      </Tooltip>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {shown && (
              <MenuButton
                id="member-info-add-role"
                menuId="member-info-role-menu"
                label={`give ${name} a role`}
                items={row.offers.map((role) => ({
                  key: role.id,
                  label: role.name,
                  icon: <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-avatar" style={{ background: role.color }} />,
                  onPick: () => void toggle(role.id, true)
                }))}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-avatar border border-primaryStroke text-textTertiary transition-[border-color,color,transform] duration-100 hover:border-primaryBlue hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100 max-md:h-8 max-md:w-8"
              >
                <RiAddLine aria-hidden size={14} />
              </MenuButton>
            )}
          </div>
        )}
        <TextNotice id="member-info-roles-error" text={roleError} onClose={() => setRoleError('')} />
        {can.any && (
          <div id="member-info-actions" className="flex flex-wrap gap-1.5">
            {seat && can.voice && (
              <>
                {seat.muted ? (
                  <Button size="sm" onClick={() => void setVoiceMute(name, false)}>
                    unmute
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => act('mute')}>
                    mute
                  </Button>
                )}
                <Button size="sm" onClick={() => act('disconnect')}>
                  disconnect
                </Button>
              </>
            )}
            {can.kick && (
              <>
                <Button size="sm" variant="outline-danger" onClick={() => act('kick')}>
                  kick
                </Button>
                <Button size="sm" variant="outline-danger" onClick={() => act('timeout')}>
                  time out
                </Button>
              </>
            )}
            {can.ban && (
              <Button size="sm" variant="outline-danger" onClick={() => act('ban')}>
                ban
              </Button>
            )}
          </div>
        )}
      </div>
      {logs && (
        <ol id="member-info-lines" aria-label="messages" className="flex min-h-40 flex-1 flex-col overflow-y-auto overscroll-contain">
          {lines.map((line) => (
            <LogLine key={lineKey(line.channel, line.id)} server={server} line={line} />
          ))}
          {lines.length === 0 && next !== undefined && !busy && <li className="p-4 text-sm text-textTertiary">no messages</li>}
          <li ref={end} aria-hidden className="h-px shrink-0" />
          {(busy || error) && (
            <li id="member-info-lines-status" role="status" className={cn('p-4 text-sm', busy ? 'text-textTertiary' : 'text-decrease')}>
              {busy ? 'loading…' : error}
            </li>
          )}
        </ol>
      )}
    </dialog>,
    document.body
  );
}

function LogLine({ server, line }: { server: string; line: MemberLine }) {
  const deleted = useAtomValue(serverChat(server).deletedAtom);
  const words = plainEmotes(line.text) || quoteWords({ text: '', images: line.images?.length ?? 0, video: !!line.video, audio: !!line.audio });
  return (
    <li data-id={line.id} data-channel={line.channel} className="flex flex-col gap-0.5 border-b border-primaryStroke/60 px-4 py-2 text-sm">
      <span className="flex items-center gap-2 text-xs text-textTertiary">
        <span className="font-semibold text-textSecondary">#{line.channel}</span>
        <time dateTime={new Date(line.at).toISOString()} title={new Date(line.at).toLocaleString()}>
          {when(line.at)}
        </time>
      </span>
      {line.reply && (
        <span data-reply-quote className="flex min-w-0 items-center gap-1 border-l-2 border-primaryStroke pl-1.5 text-xs leading-4">
          {line.reply.gone || deleted.has(lineKey(line.channel, line.reply.id)) ? (
            <DeletedMessage />
          ) : (
            <>
              <Face name={line.reply.from ?? ''} version={line.reply.avatar ?? null} className="h-4 w-4 shrink-0 text-[9px]" />
              <span className="shrink-0 font-semibold text-textPrimary">{line.reply.from}</span>
              <span className="min-w-0 truncate text-textSecondary">
                {signPieces(quoteWords({ text: line.reply.text ?? '', images: line.reply.images ?? 0, video: line.reply.video, audio: line.reply.audio }))}
              </span>
            </>
          )}
        </span>
      )}
      <span className="whitespace-pre-wrap break-words">
        <BoundText text={words} />
      </span>
    </li>
  );
}
