let covered = () => false;
let opening = false;

export const chatOpensUnasked = () => opening;

export function chatCoveredWhen(ask: () => boolean) {
  covered = ask;
}

export function openChatUnasked(open: () => void) {
  if (covered()) return;
  opening = true;
  try {
    open();
  } finally {
    opening = false;
  }
}
