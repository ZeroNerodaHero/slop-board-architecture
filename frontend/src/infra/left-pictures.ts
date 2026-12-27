export function forgetLeftPictures(): void {
  const drawn = [...document.querySelectorAll('img[srcset]')];
  if (drawn.length === 0) return;
  setTimeout(() => {
    const left = new Set(drawn.filter((img) => !img.isConnected).map((img) => img.getRootNode()));
    const nowhere = document.createDocumentFragment();
    for (const top of left) {
      if (!(top instanceof Element)) continue;
      nowhere.append(top);
      top.remove();
    }
  }, 0);
}
