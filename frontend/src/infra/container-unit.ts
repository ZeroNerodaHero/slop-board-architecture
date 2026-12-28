const WEBKIT = !!globalThis.CSS?.supports?.('-webkit-nbsp-mode', 'space');
const BLINK = !WEBKIT && /Chrom/i.test(globalThis.navigator?.userAgent ?? '');

export const SLOW_CONTAINER_UNIT = BLINK && !!globalThis.matchMedia?.('(pointer: coarse)').matches;
