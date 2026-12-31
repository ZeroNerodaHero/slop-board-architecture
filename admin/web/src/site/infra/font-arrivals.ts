const waiting = new Set<() => void>();
const watched = new WeakSet<FontFace>();
const nothing = () => undefined;
const tell = () => {
  const now = Array.from(waiting);
  for (const run of now) run();
};

function watchFonts(): void {
  for (const face of document.fonts) {
    if (face.status === 'loaded' || watched.has(face)) continue;
    watched.add(face);
    face.loaded.then(tell, nothing);
  }
}

export function onFontArrives(run: () => void): () => void {
  waiting.add(run);
  watchFonts();
  return () => void waiting.delete(run);
}
