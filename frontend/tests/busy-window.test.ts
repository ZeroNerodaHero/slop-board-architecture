import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { body, Box, clear, createElement, createRoot, entries, flushSync, nothing, page, type Press, settle } from './fake-dialog.ts';

const { ConfirmDialog } = await import('../src/shared-components/ConfirmDialog.tsx');
const { LinkDialog } = await import('../src/shared-components/shield/LinkDialog.tsx');

let drop = nothing as () => void;
afterEach(async () => {
  drop();
  await settle();
  clear();
});

const WINDOWS = {
  confirm: (busy: boolean, onClose: () => void) => createElement(ConfirmDialog, { id: 'box', title: 'leave?', yes: 'leave', stayOpen: true, busy, onYes: nothing, onNo: onClose }),
  link: (busy: boolean, onClose: () => void) => createElement(LinkDialog, { id: 'box', title: 'new device', busy, onClose } as unknown as Parameters<typeof LinkDialog>[0])
};

for (const [name, draw] of Object.entries(WINDOWS)) {
  const start = async () => {
    const root = createRoot(new Box('div', page) as unknown as Element);
    let closed = 0;
    const show = async (busy: boolean) => {
      flushSync(() => root.render(draw(busy, () => (closed += 1))));
      await settle();
    };
    drop = () => flushSync(() => root.unmount());
    await show(false);
    const dialog = body.all().find((node) => node.nodeName === 'DIALOG')!;
    const pull = async (during: () => Promise<void> = async () => undefined) => {
      const grab = () => dialog.all().find((node) => 'data-sheet-grab' in node.props)!;
      const send = (what: string, y: number, t: number) => (grab().props[what] as Press)({ button: 0, pointerId: 1, clientY: y, timeStamp: t, currentTarget: grab() });
      send('onPointerDown', 0, 0);
      send('onPointerMove', 250, 100);
      await during();
      send('onPointerUp', 250, 200);
      await settle();
    };
    return { dialog, show, pull, closed: () => closed };
  };

  test(`${name}: a drag does nothing while the window works, and closes it after`, async () => {
    const { dialog, show, pull, closed } = await start();
    await show(true);
    await pull();
    assert.equal(dialog.style.transform, undefined);
    assert.equal(closed(), 0);
    await show(false);
    await pull();
    assert.equal(closed(), 1);
  });

  test(`${name}: work that starts under a held drag puts the window back`, async () => {
    const { dialog, show, pull, closed } = await start();
    await pull(() => show(true));
    assert.equal(dialog.style.transform, '');
    assert.equal(closed(), 0);
  });

  test(`${name}: back does nothing while the window works, and closes it after`, async () => {
    const { show, closed } = await start();
    await show(true);
    for (let i = 0; i < 3; i += 1) {
      history.back();
      await settle();
    }
    assert.equal(closed(), 0);
    assert.equal(entries.length, 2);
    await show(false);
    history.back();
    await settle();
    assert.equal(closed(), 1);
    assert.equal(entries.length, 1);
  });
}

test('the picture window tells back and the drag that it works', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/shared-components/AvatarDialog.tsx', import.meta.url)), 'utf8');
  assert.match(source, /useSheetBack\(\(\) => !held && close\(\)\);/);
  assert.match(source, /<SheetGrab onDismiss=\{close\} busy=\{held\} \/>/);
});
