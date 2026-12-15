export type ImageGroup = { images: HTMLImageElement[]; blocks: HTMLElement[] };

const imagesOnly = (el: Element): HTMLImageElement[] | null => {
  if (el.tagName !== 'P') return null;
  const imgs: HTMLImageElement[] = [];
  for (const node of [...el.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.textContent ?? '').trim() !== '') return null;
      continue;
    }
    if (node instanceof HTMLImageElement) {
      imgs.push(node);
      continue;
    }
    if (node instanceof HTMLBRElement) continue;
    return null;
  }
  return imgs.length > 0 ? imgs : null;
};

export function groupImages(root: HTMLElement): ImageGroup[] {
  const groups: ImageGroup[] = [];
  let run: ImageGroup | null = null;
  for (const child of [...root.children]) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.classList.contains('blog-image-row')) {
      run = null;
      continue;
    }
    const imgs = imagesOnly(child);
    if (!imgs) {
      run = null;
      continue;
    }
    if (run) {
      run.images.push(...imgs);
      run.blocks.push(child);
    } else {
      run = { images: [...imgs], blocks: [child] };
      groups.push(run);
    }
  }
  for (const group of groups) {
    if (group.images.length < 2) {
      for (const img of group.images) img.classList.add('blog-image');
      continue;
    }
    const row = document.createElement('div');
    row.className = 'blog-image-row';
    const first = group.blocks[0]!;
    first.before(row);
    for (const img of group.images) {
      img.classList.add('blog-image');
      row.append(img);
    }
    for (const block of group.blocks) block.remove();
  }
  return groups;
}

export function rowOf(img: HTMLImageElement): HTMLImageElement[] {
  const row = img.closest('.blog-image-row');
  if (!row) return [img];
  return [...row.querySelectorAll('img')];
}
