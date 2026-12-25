import { quietly, type RequestOptions } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { Stay } from '@/infra/ask-beside';
import { onEvents } from '@/infra/events';

export function askUntilAnswered<T>(
  ask: (options: RequestOptions) => Promise<T>,
  answered: (answer: T) => void,
  failed: (err: unknown) => void,
  worth: (err: unknown) => boolean = () => true
): () => void {
  let left = false;
  const stay = new Stay();
  let linkReturned = false;
  const load = () => {
    const options = asks.missing() ? quietly(true) : { beside: stay };
    linkReturned = false;
    asks.asking();
    ask(options).then(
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
    stay.leave();
    asks.stop();
    unhear();
  };
}
