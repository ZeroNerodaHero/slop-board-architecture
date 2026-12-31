import { onViewerChange } from '@/infra/atoms/auth-atoms';
import { shieldStateAtom } from '@/infra/atoms/shield-state';
import { noWipeSince } from '@/infra/shield/db';
import { forgetGroup, keepOnlyGroups, noteLeave } from '@/infra/shield/group-kept';
import { store } from '@/infra/store';

let told: { mine: ReadonlySet<string>; still: () => boolean } | null = null;

const ready = () => store.get(shieldStateAtom) === 'ready';

function tidy() {
  if (told && ready()) void keepOnlyGroups(told.mine, told.still).catch(() => undefined);
}

store.sub(shieldStateAtom, tidy);
onViewerChange(() => {
  told = null;
});

export function ownGroupsTold(names: string[]) {
  told = { mine: new Set(names), still: noWipeSince() };
  tidy();
}

export function groupWent(group: string) {
  noteLeave(group);
  if (told) told = { ...told, mine: new Set([...told.mine].filter((name) => name !== group)) };
  if (ready()) void forgetGroup(group).catch(() => undefined);
}
