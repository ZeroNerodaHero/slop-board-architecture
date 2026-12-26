export interface WhileHidden {
  putOff: () => boolean;
  drop: () => void;
}

export function whileHidden(run: () => void): WhileHidden {
  let owed = false;
  const drop = () => {
    if (owed) document.removeEventListener('visibilitychange', shown);
    owed = false;
  };
  const shown = () => {
    if (document.visibilityState === 'hidden') return;
    drop();
    run();
  };
  return {
    putOff: () => {
      if (document.visibilityState !== 'hidden') return false;
      if (!owed) document.addEventListener('visibilitychange', shown);
      owed = true;
      return true;
    },
    drop
  };
}
