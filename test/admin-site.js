const { execFileSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync } = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');

const WEB = path.join(__dirname, '../admin/web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png' };

function built() {
  if (process.env.ADMIN_DIST) return { dist: process.env.ADMIN_DIST, done: () => undefined };
  const dist = mkdtempSync(path.join(tmpdir(), 'admin-dist-'));
  const run = (command, args) => execFileSync(command, args, { cwd: WEB, stdio: ['ignore', 'ignore', 'inherit'] });
  if (!existsSync(path.join(WEB, 'node_modules'))) run('npm', ['ci', '--ignore-scripts']);
  run('node_modules/.bin/vite', ['build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error']);
  return { dist, done: () => rmSync(dist, { recursive: true, force: true }) };
}

async function adminSite() {
  const { dist, done } = built();
  const server = http.createServer((req, res) => {
    const asked = path.join(dist, path.normalize(new URL(req.url, 'http://x').pathname));
    const file = path.extname(asked) && existsSync(asked) ? asked : path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.close();
      done();
    }
  };
}

module.exports = { adminSite };
