export interface CopyPlace {
  clipboard?: Pick<Clipboard, 'writeText'> | null;
  document?: Document | null;
  host?: Element | null;
}

function here(host?: Element | null): CopyPlace {
  return {
    host,
    clipboard: typeof navigator === 'undefined' ? null : navigator.clipboard,
    document: typeof document === 'undefined' ? null : document
  };
}

export function copyByCommand(text: string, doc: Document | null | undefined, host?: Element | null): boolean {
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
  const back = doc.activeElement as HTMLElement | null;
  (host ?? doc.body).appendChild(area);
  let ok = false;
  try {
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, text.length);
    ok = doc.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  back?.focus?.({ preventScroll: true });
  return ok;
}

export function copyInside(text: string, host: Element | null): Promise<boolean> {
  return copyText(text, here(host));
}

export function copyText(text: string, place: CopyPlace = here()): Promise<boolean> {
  const write = place.clipboard?.writeText;
  if (!write) return Promise.resolve(copyByCommand(text, place.document, place.host));
  let sent: Promise<void>;
  try {
    sent = write.call(place.clipboard, text);
  } catch {
    return Promise.resolve(copyByCommand(text, place.document, place.host));
  }
  return Promise.resolve(sent).then(
    () => true,
    () => copyByCommand(text, place.document, place.host)
  );
}
