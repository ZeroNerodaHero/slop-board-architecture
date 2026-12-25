import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAP = 'api/src/architecture.json';
const SLOTS = 'api/src/slots.rs';
const EDGE = 'frontend/Caddyfile.edge';
const OUTSIDE = ['people', 'front', 'outside'];
const NOT_RUN = /^(\.github|test)\//;

export function servicesOf(text) {
  const out = [];
  let inside = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inside = /^services:\s*$/.test(line);
    if (!inside) continue;
    const name = /^ {2}(["']?)([\w.-]+)\1:\s*$/.exec(line);
    if (name) out.push({ name: name[2], defined: false });
    else if (out.length && /^ {4}(image|build):/.test(line)) out[out.length - 1].defined = true;
  }
  return out;
}

export function slotsOf(text, name) {
  const found = new RegExp(`const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`).exec(text);
  return found ? [...found[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
}

export function problemsOf({ map, compose, slots, previews, hosts, exists }) {
  const bad = [];
  const boxes = Object.entries(map.services);
  const ids = new Set(boxes.map(([id]) => id));
  const places = new Set(map.places.map((p) => p.id));

  const defined = new Set();
  const names = new Set();
  const changed = [];
  for (const [file, text] of Object.entries(compose)) {
    for (const s of servicesOf(text)) {
      if (s.defined) {
        defined.add(`${file}:${s.name}`);
        names.add(s.name);
      } else changed.push([file, s.name]);
    }
  }
  const named = new Set(boxes.flatMap(([, b]) => b.runs || []));
  for (const s of defined) if (!named.has(s)) bad.push(`${s} runs, but no box in ${MAP} has it under "runs"`);
  for (const s of named) if (!defined.has(s)) bad.push(`${MAP} says ${s} runs, but that file has no such service`);
  for (const [file, name] of changed) if (!names.has(name)) bad.push(`${file} changes ${name}, but no compose file starts it`);

  const drawn = map.slots.map((s) => s.id);
  for (const s of slots) if (!drawn.includes(s)) bad.push(`the slot ${s} is in ${SLOTS}, but not under "slots" in ${MAP}`);
  for (const s of drawn) if (!slots.includes(s)) bad.push(`${MAP} has the slot ${s}, but ${SLOTS} does not`);
  const slotBoxes = boxes.map(([, b]) => b.slot).filter(Boolean);
  for (const s of previews) if (!slotBoxes.includes(s)) bad.push(`the preview ${s} has no box in ${MAP}`);
  for (const s of slotBoxes) if (!previews.includes(s)) bad.push(`${MAP} has a box for the preview ${s}, but ${SLOTS} does not`);
  for (const s of previews) if (!hosts.includes(s)) bad.push(`the preview ${s} has no address in ${EDGE}`);
  for (const s of hosts) if (!previews.includes(s)) bad.push(`${EDGE} has an address for the preview ${s}, but ${SLOTS} does not`);
  if (!slots.length || !previews.length) bad.push(`no slots found in ${SLOTS}`);

  const text = (where, value) => { if (typeof value !== 'string' || !value.trim()) bad.push(`${where} is empty`); };
  for (const [id, b] of boxes) {
    for (const k of ['name', 'description', 'down']) text(`${id}: ${k}`, b[k]);
    if (!b.used?.length) bad.push(`${id}: used is empty`);
    if (!places.has(b.place)) bad.push(`${id} is in the place ${b.place}, which does not exist`);
    if (!(b.group in map.groups)) bad.push(`${id} is in the group ${b.group}, which does not exist`);
    if (b.file && !exists(b.file)) bad.push(`${id} comes from ${b.file}, which does not exist`);
    if (!b.runs && !b.file && !OUTSIDE.includes(b.place)) bad.push(`${id} has no "runs" and no "file", so nothing shows it exists`);
  }
  const arrows = new Set();
  for (const e of map.edges) {
    const id = `${e.from} to ${e.to}`;
    for (const end of [e.from, e.to]) if (!ids.has(end)) bad.push(`the arrow ${id} ends at ${end}, which is no box`);
    if (arrows.has(id)) bad.push(`the arrow ${id} is there twice`);
    arrows.add(id);
    for (const k of ['what', 'about', 'down']) text(`the arrow ${id}: ${k}`, e[k]);
    if (!e.used?.length) bad.push(`the arrow ${id}: used is empty`);
  }
  for (const s of map.slots) for (const id of s.boxes) if (!ids.has(id)) bad.push(`the slot ${s.id} has ${id}, which is no box`);
  for (const p of map.paths) {
    for (const s of p.steps) {
      if (!arrows.has(`${s.from} to ${s.to}`) && !arrows.has(`${s.to} to ${s.from}`)) bad.push(`the path "${p.name}" goes from ${s.from} to ${s.to}, but no arrow does`);
      text(`the path "${p.name}": a step`, s.say);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(map.checked?.on || '') || !/^v\d+$/.test(map.checked?.version || '')) bad.push(`"checked" in ${MAP} needs a day and a version, like 2026-12-25 and v1423`);
  const all = JSON.stringify(map);
  if (/\b\d{1,3}(\.\d{1,3}){3}\b/.test(all)) bad.push(`${MAP} has an IP address in it`);
  if (/[\w.+-]+@[\w-]+\.\w+/.test(all)) bad.push(`${MAP} has an email address in it`);
  return bad;
}

const NOTE = (map) => `this file is written by \`node scripts/architecture.mjs write\` from \`${MAP}\`, the same file the architecture view on the stats page shows. change that file, not this one. last checked ${map.checked.on} at ${map.checked.version}.`;

export function wordsDoc(map) {
  const name = (id) => map.services[id].name;
  const out = ['# architecture', '', NOTE(map), '', 'what runs, where, and what breaks without it. the pictures are in `architecture-picture.md`.', ''];
  out.push('## copies of the site', '');
  for (const s of map.slots) out.push(`- **${s.name}**: ${s.about}`);
  out.push('');
  for (const p of map.places) {
    out.push(`## ${p.name}`, '');
    if (p.about) out.push(p.about, '');
    for (const [id, b] of Object.entries(map.services).filter(([, x]) => x.place === p.id)) {
      out.push(`### ${b.name}`, '');
      if (b.runs) out.push(`in the code: \`${b.service || id}\`${b.spare ? '. a spare, not part of the normal setup' : ''}`, '');
      out.push(b.description, '', `- when it is down: ${b.down}`, `- used by: ${b.used.join(', ')}`);
      const to = map.edges.filter((e) => e.from === id);
      if (to.length) out.push(`- talks to: ${to.map((e) => `${name(e.to)} (${e.what})`).join(', ')}`);
      out.push('');
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

export function pictureDoc(map) {
  const key = new Map(Object.keys(map.services).map((id, i) => [id, `b${i}`]));
  const label = (id) => `${key.get(id)}["${map.services[id].name}"]`;
  const machines = (ids) => {
    const out = [];
    for (const p of map.places) {
      const mine = ids.filter((id) => map.services[id].place === p.id);
      if (mine.length) out.push(`  subgraph ${p.id}["${p.name}"]`, ...mine.map((id) => `    ${label(id)}`), '  end');
    }
    return out;
  };
  const out = ['# architecture, in pictures', '', NOTE(map), '', 'the words are in `architecture.md`.', '', '## what runs where', '', '```mermaid', 'flowchart TB', ...machines(Object.keys(map.services)), '```', ''];
  for (const p of map.paths) {
    const ids = [...new Set(p.steps.flatMap((s) => [s.from, s.to]))];
    out.push(`## ${p.name}`, '', '```mermaid', 'flowchart LR', ...machines(ids), ...p.steps.map((s, i) => `  ${key.get(s.from)} -->|${i + 1}| ${key.get(s.to)}`), '```', '', ...p.steps.map((s, i) => `${i + 1}. ${s.say}`), '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

export const DOCS = { 'docs/architecture.md': wordsDoc, 'docs/architecture-picture.md': pictureDoc };

export function load(root) {
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const files = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '*.yml', '*.yaml'], { encoding: 'utf8' }).split('\n').filter((f) => f && !NOT_RUN.test(f) && existsSync(join(root, f)));
  const compose = Object.fromEntries(files.map((f) => [f, read(f)]).filter(([, text]) => /^services:\s*$/m.test(text)));
  const rust = read(SLOTS);
  return {
    map: JSON.parse(read(MAP)),
    compose,
    slots: slotsOf(rust, 'SLOTS'),
    previews: slotsOf(rust, 'PREVIEW'),
    hosts: [...read(EDGE).matchAll(/^https:\/\/([\w-]+)\.[\w.-]+ \{\n\timport slot_preview /gm)].map((m) => m[1]),
    exists: (file) => existsSync(join(root, file)),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const found = load(root);
  const bad = problemsOf(found);
  if (process.argv[2] === 'write' && !bad.length) for (const [file, make] of Object.entries(DOCS)) writeFileSync(join(root, file), make(found.map));
  if (!bad.length) for (const [file, make] of Object.entries(DOCS)) if (readFileSync(join(root, file), 'utf8') !== make(found.map)) bad.push(`${file} is older than ${MAP}: run node scripts/architecture.mjs write`);
  for (const b of bad) console.log(process.env.GITHUB_ACTIONS ? `::error::${b}` : b);
  if (bad.length) process.exit(1);
  console.log(`${Object.keys(found.map.services).length} boxes, ${found.map.edges.length} arrows, ${found.slots.length} slots and ${Object.keys(found.compose).length} compose files agree`);
}
