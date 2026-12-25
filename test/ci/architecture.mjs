import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DOCS, load, problemsOf, servicesOf, slotsOf } from '../../scripts/architecture.mjs';

const real = load(fileURLToPath(new URL('../..', import.meta.url)));
const changed = (change) => {
  const f = { ...structuredClone({ ...real, exists: null }), exists: real.exists };
  change(f);
  return problemsOf(f);
};
const says = (bad, re) => assert.ok(bad.some((b) => re.test(b)), `nothing says ${re}: ${bad.join(' | ') || 'no problem at all'}`);
const EXTRA = '\n  queue:\n    image: queue:1\n';

test('the repo and the architecture file agree', () => assert.deepEqual(problemsOf(real), []));

test('every compose file is read', () => {
  assert.ok(Object.keys(real.compose).length >= 10);
  for (const f of ['docker-compose.yml', 'admin/docker-compose.yml', 'blog/docker-compose.yml', 'fleet/slots.yml', 'monitor/docker-compose.yml']) assert.ok(f in real.compose, f);
  assert.ok(servicesOf(real.compose['docker-compose.yml']).some((s) => s.name === 'api' && s.defined));
});

test('a new service fails, in every compose file', () => {
  for (const f of Object.keys(real.compose)) {
    says(changed((x) => { x.compose[f] = x.compose[f].replace(/^services:\s*\n/m, (m) => `${m.trimEnd()}${EXTRA}`); }), new RegExp(`${f}:queue runs, but no box`));
  }
});

test('a new compose file fails', () => says(changed((x) => { x.compose['new/docker-compose.yml'] = `services:${EXTRA}`; }), /new\/docker-compose\.yml:queue runs/));

test('a service that is gone fails, for every service', () => {
  for (const [f, text] of Object.entries(real.compose)) {
    for (const s of servicesOf(text).filter((x) => x.defined)) {
      says(changed((x) => { x.compose[f] = text.replace(new RegExp(`^  ${s.name}:`, 'm'), '  renamed:'); }), new RegExp(`says ${f}:${s.name} runs, but`));
    }
  }
});

test('a change to a service nobody starts fails', () => says(changed((x) => { x.compose['fleet/edge.yml'] += '\n  ghost:\n    restart: always\n'; }).concat(changed((x) => { x.compose['x.yml'] = 'services:\n  ghost:\n    restart: always\n'; })), /changes ghost/));

test('a box that is gone fails', () => {
  says(changed((x) => { delete x.map.services.cache; }), /cache runs, but no box/);
  says(changed((x) => { delete x.map.services.cache; }), /which is no box/);
});

test('a new slot and a slot that is gone fail', () => {
  const more = changed((x) => { x.slots.push('delta'); x.previews.push('delta'); });
  says(more, /the slot delta is in/);
  says(more, /the preview delta has no box/);
  says(more, /the preview delta has no address/);
  const less = changed((x) => { x.slots = x.slots.filter((s) => s !== 'charlie'); x.previews = x.previews.filter((s) => s !== 'charlie'); });
  says(less, /has the slot charlie, but/);
  says(less, /has a box for the preview charlie, but/);
  says(less, /has an address for the preview charlie, but/);
  says(changed((x) => { x.slots = []; x.previews = []; }), /no slots found/);
});

test('slots are read from the code', () => {
  assert.deepEqual(slotsOf('pub(crate) const SLOTS: [&str; 2] = ["main", "beta"];', 'SLOTS'), ['main', 'beta']);
  assert.deepEqual([...real.slots].sort(), ['alpha', 'beta', 'charlie', 'main']);
  assert.deepEqual([...real.hosts].sort(), ['alpha', 'beta', 'charlie']);
});

test('missing words and loose ends fail', () => {
  says(changed((x) => { x.map.services.api.down = ''; }), /api: down is empty/);
  says(changed((x) => { x.map.services.api.used = []; }), /api: used is empty/);
  says(changed((x) => { x.map.edges[0].about = ' '; }), /about is empty/);
  says(changed((x) => { x.map.edges[0].to = 'nobody'; }), /ends at nobody/);
  says(changed((x) => { x.map.paths[0].steps.push({ from: 'certs', to: 'openai', say: 'no' }); }), /goes from certs to openai/);
  says(changed((x) => { x.map.services.backup.file = 'scripts/gone.sh'; }), /which does not exist/);
  says(changed((x) => { x.map.checked = {}; }), /needs a day and a version/);
});

test('an address or an email in the file fails', () => {
  says(changed((x) => { x.map.services.api.description += ' at 203.0.113.7'; }), /IP address/);
  says(changed((x) => { x.map.services.api.description += ' ask a@example.com'; }), /email/);
});

test('the docs carry every box, arrow and path', () => {
  const words = DOCS['docs/architecture.md'](real.map), pictures = DOCS['docs/architecture-picture.md'](real.map);
  for (const b of Object.values(real.map.services)) assert.ok(words.includes(`### ${b.name}\n`) && words.includes(b.down) && pictures.includes(`["${b.name}"]`), b.name);
  for (const e of real.map.edges) assert.ok(words.includes(`(${e.what})`), e.what);
  for (const p of real.map.paths) for (const s of p.steps) assert.ok(pictures.includes(s.say), s.say);
});
