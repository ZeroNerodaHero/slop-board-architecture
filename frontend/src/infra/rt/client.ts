import { atom } from 'jotai';

import { sameViewer } from '@/infra/atoms/auth-atoms';
import { record } from '@/infra/atoms/inspector-atoms';
import { messagesEnabledAtom } from '@/infra/atoms/settings-atoms';
import { BUILD, workerNameOf } from '@/infra/build';
import { socketLink, socketTick } from '@/infra/debug/sockets';
import { report } from '@/infra/report';
import { type FromCore, openBrowserSocket, type Port, RtCore, type ToCore } from '@/infra/rt/core';
import { type Release, TopicRefs } from '@/infra/rt/refs';
import {
  ANSWER_MS,
  type Answer,
  type Ask,
  covers,
  fetchTicket,
  HOLD_MS,
  normalTopic,
  retryDelay,
  type RtFrame,
  type RtPhase,
  rtSocketUrl,
  TAB_PING_MS,
  wildcardOf,
  WORKER_WAIT_MS,
  WORKER_WAIT_STEPS
} from '@/infra/rt/wire';
import { store } from '@/infra/store';

const SOURCE = '/rt';

export const rtPhaseAtom = atom<RtPhase>('off');
export const rtTransportAtom = atom<'worker' | 'tab' | 'none'>('none');

export type RtListener = (frame: RtFrame) => void;

const byTopic = new Map<string, Set<RtListener>>();
const everyFrame = new Set<RtListener>();
const phaseListeners = new Set<(phase: RtPhase) => void>();
const resumeListeners = new Set<(away: boolean) => void>();
const answers = new Map<string, (answer: Answer) => void>();
let rids = 0;
let send: ((msg: ToCore) => void) | null = null;
let started = false;
let held = new Set<string>();
let cut: (() => void) | null = null;
let returns = 0;
let dropped = false;
let away: { timer: ReturnType<typeof setTimeout>; phase: RtPhase; asks: ToCore[] } | null = null;

const refs = new TopicRefs((topics, peek) => send?.({ kind: 'set', topics, peek }));

function deliver(msg: FromCore) {
  switch (msg.kind) {
    case 'phase':
      dropped = false;
      if (away) {
        away.phase = msg.phase;
        if (msg.phase !== 'open') return;
        const { asks } = endAway();
        for (const ask of asks) send?.(ask);
        for (const l of resumeListeners) l(true);
        return;
      }
      socketLink('rt', msg.phase, SOURCE);
      if (msg.phase !== 'open') held = new Set();
      store.set(rtPhaseAtom, msg.phase);
      for (const l of phaseListeners) l(msg.phase);
      return;
    case 'frame': {
      socketTick('rt');
      const frame = msg.frame;
      if (frame.type === 'subbed' && Array.isArray(frame.topics)) held = new Set(frame.topics.filter((t): t is string => typeof t === 'string'));
      const topic = typeof frame.topic === 'string' ? frame.topic : null;
      if (topic !== null) {
        for (const l of byTopic.get(topic) ?? []) l(frame);
        const every = wildcardOf(topic);
        if (every) for (const l of byTopic.get(every) ?? []) l(frame);
      }
      for (const l of everyFrame) l(frame);
      return;
    }
    case 'answer': {
      const done = answers.get(msg.rid);
      answers.delete(msg.rid);
      done?.(msg.answer);
      return;
    }
    case 'tap':
      record(SOURCE, msg.dir, msg.frame);
      return;
    case 'cut':
      dropped = true;
      return;
    case 'resumed':
      dropped = false;
      for (const l of resumeListeners) l(false);
      return;
    case 'gone':
      comeBack();
      return;
    case 'stale':
      return;
  }
}

function endAway() {
  const was = away!;
  clearTimeout(was.timer);
  away = null;
  return was;
}

function nack(rid: string, error: string) {
  deliver({ kind: 'answer', rid, answer: { type: 'nack', rid, error } });
}

function holdPhase() {
  if (store.get(rtPhaseAtom) !== 'open') return;
  const asks = away ? endAway().asks : [];
  const timer = setTimeout(() => {
    const { phase } = endAway();
    deliver({ kind: 'phase', phase });
    for (const ask of asks) if (ask.kind === 'ask') nack(ask.rid, 'chat is down');
  }, HOLD_MS);
  away = { timer, phase: 'closed', asks };
}

function comeBack() {
  returns += 1;
  const turn = returns;
  cut?.();
  cut = null;
  send = null;
  held = new Set();
  const waiting = [...answers.keys()];
  setTimeout(() => {
    for (const rid of waiting) if (answers.has(rid)) nack(rid, 'no answer');
  }, ANSWER_MS);
  holdPhase();
  let failures = 0;
  const ask = async () => {
    const same = await sameViewer();
    if (turn !== returns) return;
    if (same === false) {
      location.reload();
      return;
    }
    if (same) {
      attach();
      return;
    }
    failures += 1;
    setTimeout(() => {
      if (turn === returns) void ask();
    }, retryDelay(failures, Math.random));
  };
  void ask();
}

function tapOn(): boolean {
  return store.get(messagesEnabledAtom);
}

function attachTab(why: string) {
  if (store.get(rtTransportAtom) !== 'tab') report('soft', `rt: ${why}. a socket for this tab instead`, { phase: 'rt' });
  const core = new RtCore({ url: rtSocketUrl(location.href), build: BUILD, open: openBrowserSocket, ticket: () => fetchTicket(location.href) });
  const port: Port = { post: (msg) => deliver(msg), close: () => undefined };
  const handle = core.connect(port);
  send = handle;
  cut = () => core.stop();
  store.set(rtTransportAtom, 'tab');
  handle({ kind: 'attach', build: BUILD });
  handle({ kind: 'debug', on: tapOn() });
  handle({ kind: 'set', topics: refs.topics(), peek: refs.peeked() });
}

function attachWorker(): boolean {
  if (typeof SharedWorker === 'undefined') return false;
  let worker: SharedWorker;
  try {
    worker = new SharedWorker(new URL('../rt.worker.ts', import.meta.url), { type: 'module', name: workerNameOf(BUILD) });
  } catch {
    return false;
  }
  const port = worker.port;
  let heard = false;
  let fellBack = false;
  let gone = false;
  const fallBack = (why: string) => {
    if (fellBack || gone) return;
    fellBack = true;
    try {
      port.postMessage({ kind: 'bye' } satisfies ToCore);
      port.close();
    } catch {
      report('soft', 'rt: the worker port would not close', { phase: 'rt' });
    }
    attachTab(why);
  };
  port.onmessage = (e: MessageEvent<FromCore>) => {
    heard = true;
    if (fellBack || gone) return;
    if (e.data.kind === 'stale') {
      fallBack(`the rt worker is build ${e.data.build}, this page is ${BUILD}`);
      return;
    }
    deliver(e.data);
  };
  worker.onerror = () => fallBack('the rt worker errored');
  port.start();
  const post = (msg: ToCore) => port.postMessage(msg);
  send = post;
  cut = () => {
    gone = true;
    port.close();
  };
  store.set(rtTransportAtom, 'worker');
  post({ kind: 'attach', build: BUILD });
  post({ kind: 'debug', on: tapOn() });
  post({ kind: 'set', topics: refs.topics(), peek: refs.peeked() });
  const wait = (steps: number) => {
    if (heard) return;
    if (steps === 0) fallBack(`the rt worker did not answer in ${WORKER_WAIT_MS}ms`);
    else setTimeout(() => wait(steps - 1), WORKER_WAIT_MS / WORKER_WAIT_STEPS);
  };
  wait(WORKER_WAIT_STEPS);
  return true;
}

function attach() {
  if (store.get(rtTransportAtom) === 'tab' || !attachWorker()) attachTab('no SharedWorker here');
}

export function startRt(): void {
  if (started) return;
  started = true;
  attach();
  setInterval(() => send?.({ kind: 'ping' }), TAB_PING_MS);
  window.addEventListener('pagehide', () => {
    if (store.get(rtTransportAtom) === 'worker') send?.({ kind: 'bye' });
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) comeBack();
  });
  store.sub(messagesEnabledAtom, () => send?.({ kind: 'debug', on: tapOn() }));
  const focus = () => {
    if (document.visibilityState !== 'visible') return;
    send?.({ kind: 'set', topics: refs.topics(), peek: refs.peeked() });
    send?.({ kind: 'focus' });
  };
  window.addEventListener('focus', focus);
  document.addEventListener('visibilitychange', focus);
}

export function acquireTopic(topic: string): Release {
  return refs.acquire(topic);
}

export function pressTopic(topic: string): void {
  refs.peek(topic);
}

export const rtSteady = (): boolean => store.get(rtPhaseAtom) === 'open' && !away && !dropped;

export function rtHolds(topic: string): boolean {
  return store.get(rtPhaseAtom) === 'open' && covers(held, normalTopic(topic));
}

export function listenTopic(raw: string, listener: RtListener): () => void {
  const topic = normalTopic(raw);
  let set = byTopic.get(topic);
  if (!set) {
    set = new Set();
    byTopic.set(topic, set);
  }
  set.add(listener);
  return () => {
    const have = byTopic.get(topic);
    if (!have) return;
    have.delete(listener);
    if (have.size === 0) byTopic.delete(topic);
  };
}

export function onRtFrame(listener: RtListener): () => void {
  everyFrame.add(listener);
  return () => everyFrame.delete(listener);
}

export function onRtPhase(listener: (phase: RtPhase) => void): () => void {
  phaseListeners.add(listener);
  return () => phaseListeners.delete(listener);
}

export function onRtResume(listener: (away: boolean) => void): () => void {
  resumeListeners.add(listener);
  return () => resumeListeners.delete(listener);
}

export function rtAsk(ask: Ask): Promise<Answer> {
  rids += 1;
  const rid = `t${rids}`;
  return new Promise((resolve) => {
    answers.set(rid, resolve);
    if (away) {
      away.asks.push({ kind: 'ask', rid, ask });
      return;
    }
    if (!send) {
      answers.delete(rid);
      resolve({ type: 'nack', rid, error: 'chat is down' });
      return;
    }
    send({ kind: 'ask', rid, ask });
  });
}

export function rtFill(since: Record<string, string>): void {
  if (Object.keys(since).length > 0) send?.({ kind: 'fill', since });
}

export function rtFresh(...topics: string[]): void {
  send?.({ kind: 'fresh', topics });
}

let identifyQueued = false;

export function rtIdentify(): void {
  if (identifyQueued) return;
  identifyQueued = true;
  queueMicrotask(() => {
    identifyQueued = false;
    send?.({ kind: 'identify' });
  });
}
