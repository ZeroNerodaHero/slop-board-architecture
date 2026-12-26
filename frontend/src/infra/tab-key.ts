let down = false;

export const tabHeld = (): boolean => down;

export function installTabKey() {
  window.addEventListener('keydown', (e) => (down = e.key === 'Tab'), true);
  window.addEventListener('keyup', () => (down = false), true);
  window.addEventListener('blur', () => (down = false));
}
