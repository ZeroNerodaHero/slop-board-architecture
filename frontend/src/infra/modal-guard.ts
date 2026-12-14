export interface Grip {
  contains(other: Grip | null): boolean;
}

export interface ModalHost extends Grip {
  matches(selector: string): boolean;
}

export interface GrabEvent {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
}

export const MODAL_LAYER = '[data-modal-layer]';
const MODAL_HOSTS = 'dialog, ' + MODAL_LAYER;

export function isModal(host: ModalHost): boolean {
  if (host.matches(MODAL_LAYER)) return true;
  try {
    return host.matches(':modal');
  } catch {
    return false;
  }
}

export function underModal(el: Grip, hosts: Iterable<ModalHost>): boolean {
  let open = false;
  for (const host of hosts) {
    if (!isModal(host)) continue;
    if (host.contains(el)) return false;
    open = true;
  }
  return open;
}

export function grabBlocked(target: Grip | null, handle: Grip, hosts: Iterable<ModalHost>): boolean {
  return !handle.contains(target) || underModal(handle, hosts);
}

export function cantGrab(e: GrabEvent): boolean {
  const handle = e.currentTarget as Element | null;
  if (!handle?.ownerDocument) return true;
  return grabBlocked(e.target as Node | null, handle, handle.ownerDocument.querySelectorAll(MODAL_HOSTS));
}
