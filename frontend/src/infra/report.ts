import { BUILD } from './build.ts';

export type ReportKind = 'crash' | 'error' | 'rejection' | 'soft' | 'api';

export type Extra = Record<string, string | number | boolean | null | undefined>;

interface ReportOptions extends Extra {
  phase?: string;
  componentStack?: string;
}

const ENDPOINT = '/api/errors';
const DEDUPE_MS = 30_000;
const MAX_PER_LOAD: Record<ReportKind, number> = { crash: 20, error: 20, rejection: 20, soft: 20, api: 5 };
const MAX_MESSAGE = 500;
const MAX_STACK = 8000;
const MAX_FOREIGN = 120;
const STATS_WAIT_MS = 300;

const lastSent = new Map<string, number>();
const sent: Record<ReportKind, number> = { crash: 0, error: 0, rejection: 0, soft: 0, api: 0 };

const SECRET_KEYS = /^(sealed|sealedMedia|env|text|key|iv|token|phrase|seed|ct|prf|prfOut|prf_out|prf_salt|wk|link|epk)$/i;

export const redactShield = (key: string, value: unknown): unknown => (SECRET_KEYS.test(key) ? '…' : value);

const MARK = "(?:(?!['’])[`´\\p{QMark}]|\\B['’]|['’]\\B)";
const QUOTED = new RegExp(`${MARK}(?:[^]*${MARK}|[^]*)`, 'u');
const IP = /\d{1,3}(?:\.\d{1,3}){3}|(?:[\da-f]{1,4}:){3}|::[\da-f]|[\da-f]::/i;
const KEY = /[a-z]{19}|[A-Z]{19}|(?:\d-?){8}|(?=[a-z]*\d)[a-z\d]{12}|(?=[A-Z]*\d)[A-Z\d]{12}/;

function hasKey(word: string): boolean {
  const jumbled = (run: string) => run.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g)!.length * 3 > run.length;
  return KEY.test(word) || !!word.match(/[A-Za-z\d][\w-]{11,}/g)?.some(jumbled);
}

function plainWord(word: string): string {
  const site = /[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/?#]*/i.exec(word)?.[0].replace(/\/\/.*@/, '//');
  if (site) return IP.test(site) || site.length > MAX_FOREIGN ? '…' : site;
  return /[/\\?#=@%&]|^\W*(?:data|blob):|\S{32}/i.test(word) || IP.test(word) || hasKey(word) ? '…' : word;
}

function foreignOf(err: object): string {
  const tag = Object.prototype.toString.call(err).slice(8, -1);
  const { name, message, constructor: made } = err as { name?: unknown; message?: unknown; constructor?: { name?: unknown } };
  const failure = /(?:Error|Exception)$/.test(tag);
  const said = failure ? name : tag === 'Object' ? made?.name : tag;
  const kind = typeof said === 'string' && /^[\w$]{1,40}$/.test(said) ? said : tag;
  if (!failure || typeof message !== 'string') return kind;
  const words = message
    .replace(QUOTED, '…')
    .split(/\s+/, MAX_FOREIGN)
    .filter(Boolean)
    .map((word) => plainWord(word.slice(0, MAX_MESSAGE)))
    .join(' ');
  return words ? `${kind}: ${words.length > MAX_FOREIGN ? `${words.slice(0, MAX_FOREIGN)}…` : words}` : kind;
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === 'string') return err;
  try {
    const text = JSON.stringify(err, redactShield) ?? String(err);
    return text === '{}' ? foreignOf(err as object) : text;
  } catch {
    return '[unprintable]';
  }
}

function stackOf(err: unknown): string | undefined {
  return err instanceof Error ? err.stack : undefined;
}

function send(body: string): void {
  if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(ENDPOINT, body)) return;
  fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => undefined);
}

export function report(kind: ReportKind, err: unknown, options: ReportOptions = {}): void {
  try {
    const message = messageOf(err).slice(0, MAX_MESSAGE);
    if (!message) return;
    const key = `${kind}:${message}`;
    const now = Date.now();
    const last = lastSent.get(key);
    if (last !== undefined && now - last < DEDUPE_MS) return;
    if (sent[kind] >= MAX_PER_LOAD[kind]) return;
    lastSent.set(key, now);
    sent[kind] += 1;

    const { phase, componentStack, ...rest } = options;
    const stack = [stackOf(err), componentStack && `component stack:${componentStack}`].filter(Boolean).join('\n\n');
    const extra = Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== undefined && !SECRET_KEYS.test(k)));
    send(
      JSON.stringify({
        kind,
        message,
        stack: stack ? stack.slice(0, MAX_STACK) : undefined,
        page: location.pathname,
        phase,
        build: BUILD,
        ua: navigator.userAgent,
        extra: Object.keys(extra).length ? extra : undefined
      })
    );
  } catch {
  }
}

export function installReporting(): void {
  addEventListener('error', (e) => {
    if (!(e instanceof ErrorEvent) || e.message.startsWith('ResizeObserver loop')) return;
    report('error', e.error ?? e.message, { source: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined });
  });
  addEventListener('unhandledrejection', (e) => report('rejection', e.reason));
}

type Stat = Record<string, unknown>;

function num(v: unknown): number | undefined {
  return typeof v === 'number' ? v : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

export async function peerSnapshot(pc: RTCPeerConnection | null): Promise<Extra> {
  if (!pc) return {};
  const snap: Extra = {
    connection: pc.connectionState,
    ice: pc.iceConnectionState,
    gathering: pc.iceGatheringState,
    signaling: pc.signalingState
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const stats = await Promise.race([
      pc.getStats(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), STATS_WAIT_MS);
      })
    ]);
    if (!stats) return snap;
    const all = new Map<string, Stat>();
    let selectedId: string | undefined;
    let pairs = 0;
    stats.forEach((s: Stat) => {
      all.set(String(s.id), s);
      if (s.type === 'transport' && str(s.selectedCandidatePairId)) selectedId = str(s.selectedCandidatePairId);
      if (s.type === 'candidate-pair') pairs += 1;
      if (s.type === 'inbound-rtp') {
        snap[`${str(s.kind) ?? 'rtp'}In`] = num(s.packetsReceived);
        if (s.kind === 'video') snap.framesDecoded = num(s.framesDecoded);
      }
      if (s.type === 'outbound-rtp') snap[`${str(s.kind) ?? 'rtp'}Out`] = num(s.packetsSent);
    });
    snap.pairs = pairs;
    const pair =
      (selectedId && all.get(selectedId)) ||
      [...all.values()].find((s) => s.type === 'candidate-pair' && (s.nominated === true || s.state === 'succeeded')) ||
      [...all.values()].find((s) => s.type === 'candidate-pair');
    if (pair) {
      snap.pairState = str(pair.state);
      snap.bytesIn = num(pair.bytesReceived);
      snap.bytesOut = num(pair.bytesSent);
      const rtt = num(pair.currentRoundTripTime);
      snap.rttMs = rtt === undefined ? undefined : Math.round(rtt * 1000);
      const local = all.get(String(pair.localCandidateId));
      const remote = all.get(String(pair.remoteCandidateId));
      snap.local = local && `${str(local.candidateType) ?? '?'}/${str(local.protocol) ?? '?'}`;
      snap.remote = remote && `${str(remote.candidateType) ?? '?'}/${str(remote.protocol) ?? '?'}:${num(remote.port) ?? '?'}`;
    }
  } catch {
  } finally {
    clearTimeout(timer);
  }
  return snap;
}
