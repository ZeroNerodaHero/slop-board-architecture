export interface CopyPlace {
  clipboard?: Pick<Clipboard, 'writeText'> | null;
  document?: Document | null;
}

function here(): CopyPlace {
  return {
    clipboard: typeof navigator === 'undefined' ? null : navigator.clipboard,
    document: typeof document === 'undefined' ? null : document
  };
}

function takesFocus(area: HTMLTextAreaElement, doc: Document): boolean {
  return [doc.body, ...[...doc.querySelectorAll('dialog[open]')].reverse()].some((host) => {
    host.appendChild(area);
    area.focus({ preventScroll: true });
    return doc.activeElement === area;
  });
}

function keepsPlace(doc: Document): () => void {
  const back = doc.activeElement as HTMLInputElement | null;
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = doc.getSelection() ?? {};
  return () => {
    back?.focus?.({ preventScroll: true });
    if (typeof back?.selectionStart === 'number') return;
    const selection = doc.getSelection();
    if (anchorNode?.isConnected && focusNode?.isConnected) selection?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    else selection?.removeAllRanges();
  };
}

export function copyByCommand(text: string, doc: Document | null | undefined): boolean {
  if (!doc?.body) return false;
  const area = doc.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '0';
  area.style.width = '1px';
  area.style.height = '1px';
  area.style.opacity = '0';
  area.style.pointerEvents = 'none';
  const putBack = keepsPlace(doc);
  let ok = false;
  try {
    if (takesFocus(area, doc)) {
      area.select();
      area.setSelectionRange(0, text.length);
      ok = doc.execCommand('copy');
    }
  } catch {
    ok = false;
  }
  area.remove();
  putBack();
  return ok;
}

export function copyText(text: string, place: CopyPlace = here()): Promise<boolean> {
  const write = place.clipboard?.writeText;
  if (!write) return Promise.resolve(copyByCommand(text, place.document));
  let sent: Promise<void>;
  try {
    sent = write.call(place.clipboard, text);
  } catch {
    return Promise.resolve(copyByCommand(text, place.document));
  }
  return Promise.resolve(sent).then(
    () => true,
    () => copyByCommand(text, place.document)
  );
}
