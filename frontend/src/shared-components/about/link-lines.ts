export function markLines(words: HTMLElement): void {
  const line = parseFloat(getComputedStyle(words).lineHeight);
  words.closest('[data-link]')?.toggleAttribute('data-lines', words.offsetHeight > line * 1.5);
}
