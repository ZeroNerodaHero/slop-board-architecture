export function onSize(el: Element, run: () => void) {
  let frame = 0;
  const watcher = new ResizeObserver(() => {
    run();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(run);
  });
  watcher.observe(el);
  return () => {
    watcher.disconnect();
    cancelAnimationFrame(frame);
  };
}

export function onWindowWidth(run: () => void) {
  const line = document.createElement('div');
  line.style.cssText = 'position:fixed;inset:0 0 auto;height:0;pointer-events:none';
  document.body.appendChild(line);
  const stop = onSize(line, run);
  return () => {
    stop();
    document.body.removeChild(line);
  };
}
