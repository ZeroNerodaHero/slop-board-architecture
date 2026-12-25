import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri');
const conf = JSON.parse(readFileSync(join(root, 'tauri.conf.json'), 'utf8'));
const main = JSON.parse(readFileSync(join(root, 'capabilities', 'main.json'), 'utf8'));
const players = readFileSync(join(root, '..', '..', 'frontend', 'src', 'shared-components', 'player-hosts.ts'), 'utf8').match(/https:\/\/[^']+/g) ?? [];
const bad = [];

const urls = main.remote?.urls ?? [];
if (urls.length === 0) bad.push('capabilities/main.json has no remote.urls');
for (const url of urls) {
  const match = /^https:\/\/([^/*]+)(\/.*)?$/.exec(url);
  if (!match || match[1] !== 'nodentity.xyz') bad.push(`remote url ${url} is not pinned to https://nodentity.xyz`);
}

const csp = conf.app?.security?.csp;
if (typeof csp !== 'string' || !csp.includes("default-src 'self'")) bad.push('app.security.csp is missing');
else {
  const script = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src ')) ?? '';
  if (!script) bad.push('app.security.csp has no script-src');
  if (/'unsafe-eval'|'unsafe-inline'|\*/.test(script)) bad.push(`script-src is too loose: ${script}`);
  const frames = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('frame-src '))?.split(/\s+/).slice(1) ?? [];
  const wanted = ['https://challenges.cloudflare.com', ...players];
  if (players.length === 0) bad.push('player-hosts.ts names no hosts');
  if ([...frames].sort().join(' ') !== [...wanted].sort().join(' ')) bad.push(`frame-src must be exactly: ${wanted.join(' ')}`);
  if (!/object-src 'none'/.test(csp)) bad.push("app.security.csp needs object-src 'none'");
}
if (conf.app?.security?.freezePrototype !== true) bad.push('app.security.freezePrototype must be true');

if (bad.length > 0) {
  console.error(bad.join('\n'));
  process.exit(1);
}
console.log('desktop config: remote urls pinned, csp set, prototype frozen');
