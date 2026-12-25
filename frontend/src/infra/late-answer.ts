export const LATE_OK: Readonly<Record<string, string>> = { 'x-late-ok': '1' };

const SPACE = 32;
const LINE_END = 10;
export const CUT_SHORT = 502;
const CUT = { status: CUT_SHORT, type: '', cut: true } as const;

type Heard = Pick<XMLHttpRequest, 'status' | 'getResponseHeader'>;

export interface Answer<T> {
  status: number;
  type: string;
  body: T;
  cut?: boolean;
}

function headOf(line: string): Omit<Answer<never>, 'body'> {
  try {
    const { status, type } = JSON.parse(line) as { status?: unknown; type?: unknown };
    if (typeof status === 'number') return { status, type: typeof type === 'string' ? type : '' };
  } catch {
    return CUT;
  }
  return CUT;
}

export const isLate = (xhr: Heard) => xhr.getResponseHeader('x-late') === '1';

export function answerText(xhr: Heard, text: string): Answer<string> {
  if (!isLate(xhr)) return { status: xhr.status, type: xhr.getResponseHeader('content-type') ?? '', body: text };
  const said = text.trimStart();
  const end = said.indexOf('\n');
  return end < 0 ? { ...CUT, body: '' } : { ...headOf(said.slice(0, end)), body: said.slice(end + 1) };
}

export function answerBytes(xhr: Heard, bytes: ArrayBuffer): Answer<ArrayBuffer> {
  if (!isLate(xhr)) return { status: xhr.status, type: xhr.getResponseHeader('content-type') ?? '', body: bytes };
  const said = new Uint8Array(bytes);
  const start = said.findIndex((byte) => byte !== SPACE);
  const end = said.indexOf(LINE_END);
  if (start < 0 || end < start) return { ...CUT, body: new ArrayBuffer(0) };
  return { ...headOf(new TextDecoder().decode(said.subarray(start, end))), body: bytes.slice(end + 1) };
}
