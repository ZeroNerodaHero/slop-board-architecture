const byte = (b: Uint8Array, i: number) => b[i] ?? 0;

const ascii = (b: Uint8Array, at: number, text: string) => text.split('').every((c, i) => b[at + i] === c.charCodeAt(0));

const HEAD_BYTES = 30;
const ANIMATED_FLAG = 0x02;
const EXIF_FLAG = 0x08;
const EXIF_START = 'Exif\0\0';
const ORIENTATION_TAG = 0x112;
const SHORT = 3;

export interface TurnedWebp {
  turn: number;
  width: number;
  height: number;
  plain: Blob;
}

function side(b: Uint8Array, at: number): number {
  return 1 + (byte(b, at) | (byte(b, at + 1) << 8) | (byte(b, at + 2) << 16));
}

function isStillWithParts(b: Uint8Array): boolean {
  return b.length >= HEAD_BYTES && ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') && ascii(b, 12, 'VP8X') && !(byte(b, 20) & ANIMATED_FLAG);
}

function exifAt(b: Uint8Array): number | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 12;
  while (at + 8 <= b.length) {
    if (ascii(b, at, 'EXIF')) return at;
    const len = view.getUint32(at + 4, true);
    at += 8 + len + (len & 1);
  }
  return null;
}

export function exifTurn(note: Uint8Array): number {
  const b = ascii(note, 0, EXIF_START) ? note.subarray(EXIF_START.length) : note;
  const little = ascii(b, 0, 'II*\0');
  if (!little && !ascii(b, 0, 'MM\0*')) return 1;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 8) return 1;
  const start = view.getUint32(4, little);
  if (start + 2 > b.length) return 1;
  const entries = view.getUint16(start, little);
  for (let i = 0, at = start + 2; i < entries && at + 12 <= b.length; i += 1, at += 12) {
    if (view.getUint16(at, little) !== ORIENTATION_TAG || view.getUint16(at + 2, little) !== SHORT || view.getUint32(at + 4, little) !== 1) continue;
    const turn = view.getUint16(at + 8, little);
    return turn >= 1 && turn <= 8 ? turn : 1;
  }
  return 1;
}

export async function turnedWebp(file: Blob): Promise<TurnedWebp | null> {
  if (!isStillWithParts(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()))) return null;
  const b = new Uint8Array(await file.arrayBuffer());
  const at = exifAt(b);
  if (at === null) return null;
  const len = new DataView(b.buffer).getUint32(at + 4, true);
  const turn = exifTurn(b.subarray(at + 8, at + 8 + len));
  if (turn === 1) return null;
  b.set([0x4e, 0x4f, 0x54, 0x45], at);
  b[20] = byte(b, 20) & ~EXIF_FLAG;
  return { turn, width: side(b, 24), height: side(b, 27), plain: new Blob([b], { type: 'image/webp' }) };
}

export function turnTransform(turn: number, width: number, height: number): [number, number, number, number, number, number] {
  if (turn === 2) return [-1, 0, 0, 1, width, 0];
  if (turn === 3) return [-1, 0, 0, -1, width, height];
  if (turn === 4) return [1, 0, 0, -1, 0, height];
  if (turn === 5) return [0, 1, 1, 0, 0, 0];
  if (turn === 6) return [0, 1, -1, 0, height, 0];
  if (turn === 7) return [0, -1, -1, 0, height, width];
  if (turn === 8) return [0, -1, 1, 0, 0, width];
  return [1, 0, 0, 1, 0, 0];
}
