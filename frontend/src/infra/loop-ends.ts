const LOOP_END = 'animationiteration';

export function dropLoopEnds(at: Pick<EventTarget, 'addEventListener'> = EventTarget.prototype): void {
  const add = at.addEventListener;
  at.addEventListener = function (this: EventTarget, type, listener, options) {
    if (type !== LOOP_END) add.call(this, type, listener, options);
  };
}
