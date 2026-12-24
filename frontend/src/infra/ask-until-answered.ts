import { askAgain } from '@/infra/ask-again';
import { onEvents } from '@/infra/events';

const AGAIN_WAIT_MS = 30_000;

export function askUntilAnswered<T>(
  ask: (again: boolean, timeoutMs?: number) => Promise<T>,
  answered: (answer: T) => void,
  failed: (err: unknown) => void,
  worth: (err: unknown) => boolean = () => true
): () => void {
  let left = false;
  let linkReturned = false;
  const load = () => {
    const again = asks.missing();
    linkReturned = false;
    asks.asking();
    ask(again, again ? AGAIN_WAIT_MS : undefined).then(
      (answer) => {
        if (left) return;
        asks.stop();
        answered(answer);
      },
      (err: unknown) => {
        if (left) return;
        if (!worth(err) || !asks.missed(err)) asks.stop();
        else if (linkReturned) asks.returned();
        failed(err);
      }
    );
  };
  const asks = askAgain(load, () => !left);
  const unhear = onEvents((event) => {
    if (event.type !== 'link' || event.phase !== 'open') return;
    linkReturned = true;
    asks.returned();
  });
  load();
  return () => {
    left = true;
    asks.stop();
    unhear();
  };
}
