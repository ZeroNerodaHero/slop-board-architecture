import react from '@vitejs/plugin-react';
import autoprefixer from 'autoprefixer';
import { transform as minifyCss } from 'lightningcss';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { defineConfig, loadEnv, type Plugin, type ResolvedConfig } from 'vite';

import { repairedVirtuoso } from './scripts/repair-virtuoso.ts';
import { shareShell } from './scripts/share-shell.ts';
import { steadyEntryName } from './scripts/steady-entry-name.ts';
import tailwindConfig from './tailwind.config';

const techDocs = (dir: string): Plugin => ({
  name: 'tech-docs',
  configureServer(server) {
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.txt': 'text/plain; charset=utf-8'
    };
    const pages = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.html')) : []);

    server.middlewares.use('/tech-docs', (req, res, next) => {
      if (req.method !== 'GET') return next();
      if ((req.originalUrl || '').split('?')[0] === '/tech-docs') {
        res.writeHead(302, { location: '/tech-docs/' });
        return res.end();
      }
      const path = decodeURIComponent((req.url || '/').split('?')[0] || '/').replace(/\/$/, '/index.html');
      const file = normalize(join(dir, path));
      if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end(`no such page: docs/tech-docs${path}\n\nthe pages:\n  ${pages().join('\n  ') || '(none yet: the tech-docs skill writes them)'}\n`);
      }
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      if (extname(file) !== '.html') return res.end(readFileSync(file));
      res.end(readFileSync(file, 'utf8').replace('</head>', '<script type="module" src="/@vite/client"></script></head>'));
    });

    server.watcher.add(dir);
    server.watcher.on('all', (_event, changed) => {
      if (!changed.startsWith(dir + sep)) return;
      const hit = changed.endsWith('.html') ? [relative(dir, changed)] : pages();
      for (const page of hit) server.hot.send({ type: 'full-reload', path: `/tech-docs/${page}` });
    });
  }
});

const remixIcons = (): Plugin => {
  const prefix = 'remixicon:';
  const barrel = /import\s*\{([^}]*)\}\s*from\s*['"]@remixicon\/react['"];?/g;
  let icons: Map<string, string> | null = null;
  const iconSource = (name: string) => {
    if (!icons) {
      const file = fileURLToPath(new URL('./node_modules/@remixicon/react/index.mjs', import.meta.url));
      const source = readFileSync(file, 'utf8');
      const react = /^\s*(?:\/\*[\s\S]*?\*\/\s*)?import\s+(\w+)\s+from\s*"react";/.exec(source);
      const tail = source.lastIndexOf('export{');
      if (!react || tail < 0) throw new Error('@remixicon/react changed shape: no react import or export list');
      const starts = [...source.matchAll(/(?<=[\s,;])([\w$]+)=\(\{color:C="currentColor"/g)].map((m) => ({ local: m[1]!, at: m.index }));
      const bodies = new Map<string, string>();
      starts.forEach((start, i) => {
        const end = i + 1 < starts.length ? starts[i + 1]!.at - 1 : source.lastIndexOf(';', tail);
        bodies.set(start.local, source.slice(start.at, end).replace(/^[\w$]+=/, ''));
      });
      icons = new Map();
      for (const pair of source.slice(tail + 'export{'.length, source.lastIndexOf('}')).split(',')) {
        const [local, exported] = pair.split(' as ').map((s) => s.trim());
        const body = local && bodies.get(local);
        if (exported && body) icons.set(exported, `import ${react[1]} from "react";\nconst icon=${body};\nexport default icon;\n`);
      }
    }
    const code = icons.get(name);
    if (!code) throw new Error(`no remix icon named ${name}`);
    return code;
  };
  return {
    name: 'remix-icons-per-module',
    enforce: 'pre',
    resolveId(id) {
      return id.startsWith(prefix) ? `\0${id}` : null;
    },
    load(id) {
      return id.startsWith(`\0${prefix}`) ? iconSource(id.slice(prefix.length + 1)) : null;
    },
    transform(code, id) {
      if (id.includes('node_modules') || !/\.[jt]sx?$/.test(id.split('?')[0]!) || !code.includes('@remixicon/react')) return null;
      const next = code.replace(barrel, (_whole, names: string) =>
        names
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part && !part.startsWith('type '))
          .map((part) => {
            const [imported, local] = part.split(/\s+as\s+/);
            return `import ${local ?? imported} from '${prefix}${imported}';`;
          })
          .join('\n')
      );
      return next === code ? null : { code: next, map: null };
    }
  };
};

type BootParts = Map<'parts' | 'preload' | 'stylesheet', string>;

const BOOT_FILES = ['theme.js', 'prefetch.js'];

const bootScript = (dir: string, boot: BootParts): Plugin[] => {
  let base = '/';
  let emitted: { fileName: string; code: string } | null = null;
  return [
    {
      name: 'boot-script-dev',
      apply: 'serve',
      transformIndexHtml() {
        return BOOT_FILES.map((file) => ({ tag: 'script', attrs: { src: `/src/boot/${file}` }, injectTo: 'head-prepend' as const }));
      }
    },
    {
      name: 'boot-script',
      apply: 'build',
      configResolved(config) {
        base = config.base;
      },
      transformIndexHtml: {
        order: 'post',
        handler(html, ctx) {
          if (!ctx.bundle) return;
          const own = (part: string) => (part.trim() ? `(function(){\n${part.trim()}\n})();\n` : '');
          const once = [...BOOT_FILES.map((file) => readFileSync(join(dir, file), 'utf8')), boot.get('preload') ?? '', boot.get('stylesheet') ?? ''];
          const code = `${own(boot.get('parts') ?? '')}if(!self.__partsOnly){\n${once.map(own).join('')}}\n`;
          const hash = createHash('sha256').update(code).digest('hex').slice(0, 10);
          emitted = { fileName: `assets/boot-${hash}.js`, code };
          const anchor = /<style id="shell-css">[\s\S]*?<\/style>/.exec(html) ?? /<meta name="viewport"[^>]*>/.exec(html);
          if (!anchor) throw new Error('index.html has no viewport meta');
          return html.replace(anchor[0], `${anchor[0]}\n    <script src="${base}${emitted.fileName}"></script>`);
        }
      },
      writeBundle(options) {
        if (!options.dir || !emitted) return;
        mkdirSync(join(options.dir, 'assets'), { recursive: true });
        writeFileSync(join(options.dir, emitted.fileName), emitted.code);
      }
    }
  ];
};

const preloadFirstPage = (boot: BootParts, pages: { path: string; module: string }[]): Plugin => {
  let base = '/';
  return {
    name: 'preload-first-page',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return;
        const chunks = Object.values(bundle).filter((out) => out.type === 'chunk');
        const files = (module: string) => {
          const start = chunks.find((chunk) => chunk.facadeModuleId?.endsWith(module));
          if (!start) throw new Error(`no chunk for ${module}`);
          const seen = new Set<string>();
          const walk = (fileName: string) => {
            const chunk = chunks.find((c) => c.fileName === fileName);
            if (!chunk || chunk.isEntry || seen.has(fileName)) return;
            seen.add(fileName);
            chunk.imports.forEach(walk);
          };
          walk(start.fileName);
          return [...seen].map((file) => base + file);
        };
        const routes = pages.map((page) => [page.path, files(page.module)]);
        const code =
          `(function(){var r=${JSON.stringify(routes)},p=location.pathname;` +
          `for(var i=0;i<r.length;i++)if(new RegExp(r[i][0]).test(p)){r[i][1].forEach(function(h){` +
          `var l=document.createElement('link');l.rel='modulepreload';l.crossOrigin='';l.href=h;document.head.appendChild(l)});break}})()`;
        boot.set('preload', code);
      }
    }
  };
};

const cssTargets = (target: ResolvedConfig['build']['cssTarget']) => {
  const browsers: Record<string, string> = { chrome: 'chrome', edge: 'edge', firefox: 'firefox', safari: 'safari', ios: 'ios_saf', opera: 'opera' };
  const targets: Record<string, number> = {};
  for (const entry of target ? [target].flat() : []) {
    const match = /^([a-z]+)(\d+)(?:\.(\d+))?$/.exec(entry);
    const browser = match?.[1] && browsers[match[1]];
    if (!match || !browser) continue;
    const version = (Number(match[2]) << 16) | (Number(match[3] ?? 0) << 8);
    if (!targets[browser] || version < targets[browser]) targets[browser] = version;
  }
  return Object.keys(targets).length > 0 ? targets : undefined;
};

const deferStylesheet = (boot: BootParts, stylesheet: string, path: string): Plugin => {
  let config: ResolvedConfig;
  return {
    name: 'defer-stylesheet',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    transformIndexHtml: {
      order: 'post',
      async handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return;
        const link = /\s*<link rel="stylesheet" crossorigin href="([^"]+\.css)">/.exec(html);
        if (!link) throw new Error('index.html has no stylesheet link');
        const href = link[1] ?? '';
        const full = bundle[href.slice(config.base.length)];
        if (!full || full.type !== 'asset') throw new Error(`no asset for ${href}`);
        const source = readFileSync(stylesheet, 'utf8').replace(/^@(import|tailwind utilities)\b[^;]*;\s*/gm, '');
        const result = await postcss([
          tailwindcss({ ...tailwindConfig, content: [{ raw: '<body class="bg-background font-sans text-textPrimary antialiased">', extension: 'html' }] }),
          autoprefixer()
        ]).process(source, {
          from: stylesheet
        });
        const shell = new TextDecoder().decode(
          minifyCss({ filename: 'shell.css', code: Buffer.from(result.css), minify: true, targets: cssTargets(config.build.cssTarget) }).code
        );
        if (/<\/style/i.test(shell)) throw new Error('shell css closes its style tag');
        config.logger.info(
          `  shell css: ${(shell.length / 1000).toFixed(2)} kB inlined, ${(full.source.length / 1000).toFixed(2)} kB stylesheet off the critical path on ${path}`
        );
        const loader =
          `(function(){var h=${JSON.stringify(href)};if(new RegExp(${JSON.stringify(path)}).test(location.pathname)){` +
          `var l=document.createElement('link');l.rel='stylesheet';l.crossOrigin='';l.href=h;` +
          `window.__bootCss=new Promise(function(r){l.onload=l.onerror=r});document.head.appendChild(l)}` +
          `else document.write('<link rel="stylesheet" crossorigin href="'+h+'">')})()`;
        boot.set('stylesheet', loader);
        const viewport = /<meta name="viewport"[^>]*>/.exec(html);
        if (!viewport) throw new Error('index.html has no viewport meta');
        return html.replace(link[0], '').replace(viewport[0], `${viewport[0]}\n    <style id="shell-css">${shell}</style>`);
      }
    }
  };
};

const PRELOAD_HELPER = '\0vite/preload-helper.js';
const PRELOAD_FAILED = 'e.payload = err;';
const PRELOAD_START = 'let promise = Promise.resolve();';
const PRELOAD_FILES = `
if (typeof deps === "string") {
  const key = deps;
  deps = [];
  if (!globalThis.__partFiles) return tableAgain().then(() => __vitePreload(baseModule, key, importerUrl), handlePreloadError);
  deps = globalThis.__partFiles(key);
}`;
const TABLE_AGAIN = `
let asking;
const tableAgain = () =>
  (asking ??= new Promise((done, fail) => {
    const script = document.createElement("script");
    script.src = document.querySelector('script[src*="/assets/boot-"]')?.src ?? "/assets/boot.js";
    script.onload = script.onerror = () => {
      asking = undefined;
      if (globalThis.__partFiles) done();
      else fail(new TypeError("Failed to fetch dynamically imported module: " + script.src));
    };
    globalThis.__partsOnly = true;
    document.head.append(script);
  }));
`;
const PRELOAD_MARK = '__VITE_PRELOAD__';

const ASSETS = 'assets/';
const PART_TABLE = `
var nameOf=function(i){return [].concat(files[i])[0]};
self.__part=function(key){var name=nameOf(parts[key]);return (self.__mended||{})['./'+name]||import(base+'${ASSETS}'+name)};
self.__partFiles=function(key){
var seen=new Set(),walk=function(i){if(seen.has(i))return;seen.add(i);[].concat(files[i]).slice(1).forEach(walk)};
if(typeof files[parts[key]]!=='string')walk(parts[key]);
return seen.size?Array.from(seen,nameOf).concat(styles).map(function(name){return '${ASSETS}'+name}):[]};`;

const edited = (code: string, changes: [from: string, to: string][]) =>
  changes.reduce((text, [from, to]) => {
    if (text.split(from).length !== 2) throw new Error(`vite's preload helper changed shape: no single ${from}`);
    return text.replace(from, to);
  }, code);

type Syntax = { type: string; start: number; end: number; name?: string; value?: unknown; source?: Syntax; arguments?: Syntax[] };
type PartImport = { file: string; call: Syntax; mark: Syntax };

const partImports = (node: Syntax, mark?: Syntax): PartImport[] => {
  const files = node.type === 'CallExpression' ? node.arguments?.[1] : undefined;
  const near = files?.name === PRELOAD_MARK ? files : mark;
  const file = node.type === 'ImportExpression' && typeof node.source?.value === 'string' ? /^\.\/(.+\.js)$/.exec(node.source.value)?.[1] : undefined;
  const inner = Object.values(node)
    .flat()
    .filter((child): child is Syntax => typeof (child as Syntax | null)?.type === 'string')
    .flatMap((child) => partImports(child, near));
  return file && near ? [{ file, call: node, mark: near }, ...inner] : inner;
};

type Chunk = { name: string; dynamicImports: string[]; moduleIds: string[]; modules: Record<string, { code: string | null }> };

const onlyStyles = (chunk: Chunk) => chunk.moduleIds.every((id) => /\.css(\?|$)/.test(id) || !chunk.modules[id]?.code);

const partDoors = (boot: BootParts): Plugin => {
  let base = '/';
  const parts = new Map<string, string>();
  const keyOf = (file: string, chunks: Record<string, Chunk>) => {
    const name = chunks[file]!.name;
    const first = (part: string) => chunks[part]?.moduleIds[0] ?? '';
    const same = [...new Set(Object.values(chunks).flatMap((chunk) => chunk.dynamicImports))]
      .filter((part) => chunks[part]?.name === name)
      .sort((a, b) => (first(a) < first(b) ? -1 : 1));
    const at = same.indexOf(file);
    return at > 0 ? `${name}~${at + 1}` : name;
  };
  return {
    name: 'part-doors',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    renderStart() {
      parts.clear();
    },
    transform(code, id) {
      if (id !== PRELOAD_HELPER) return null;
      return {
        code:
          TABLE_AGAIN +
          edited(code, [
            [PRELOAD_FAILED, `${PRELOAD_FAILED} e.files = deps;`],
            [PRELOAD_START, `${PRELOAD_FILES} ${PRELOAD_START}`]
          ]),
        map: null
      };
    },
    renderChunk(code, chunk, _options, meta) {
      if (!code.includes(PRELOAD_MARK)) return null;
      const edits = partImports(this.parse(code) as unknown as Syntax).flatMap(({ file, call, mark }) => {
        const path = chunk.fileName.replace(/[^/]*$/, file);
        const part = meta.chunks[path];
        if (!part || onlyStyles(part)) return [];
        const key = keyOf(path, meta.chunks);
        parts.set(key, path);
        return [
          { at: call, text: `globalThis.__part(${JSON.stringify(key)})` },
          { at: mark, text: JSON.stringify(key) }
        ];
      });
      if (edits.length === 0) return null;
      const next = edits.sort((a, b) => b.at.start - a.at.start).reduce((text, { at, text: now }) => text.slice(0, at.start) + now + text.slice(at.end), code);
      return { code: next, map: null };
    },
    generateBundle(_options, bundle) {
      if (parts.size === 0) throw new Error('no lazy part goes through the boot file');
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || !chunk.isDynamicEntry) continue;
        const from = `from"./${chunk.fileName.split('/').at(-1)}";\n`;
        const source = `export*${from}${chunk.exports.includes('default') ? `export{default}${from}` : ''}`;
        this.emitFile({ type: 'asset', fileName: chunk.fileName.replace(/\.js$/, '.again.js'), source });
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (!ctx.bundle) return;
        const chunks = Object.values(ctx.bundle).filter((file) => file.type === 'chunk');
        const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const needs = (chunk: (typeof chunks)[number]) => [...chunk.imports, ...(chunk.viteMetadata?.importedCss ?? [])];
        const first = new Set<string>();
        const eager = (file: string) => {
          if (first.has(file)) return;
          first.add(file);
          const chunk = byName.get(file);
          if (chunk) needs(chunk).forEach(eager);
        };
        chunks.filter((chunk) => chunk.isEntry).forEach((chunk) => eager(chunk.fileName));

        const at = new Map<string, number>();
        const files: (string | (string | number)[])[] = [];
        const add = (file: string): number => {
          const known = at.get(file);
          if (known !== undefined) return known;
          const name = file.slice(ASSETS.length);
          const mine = files.push(name) - 1;
          at.set(file, mine);
          const chunk = byName.get(file);
          const wanted = chunk ? needs(chunk) : [];
          if (wanted.length > 0) files[mine] = [name, ...wanted.filter((need) => !first.has(need)).map(add)];
          return mine;
        };
        const keys = [...parts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, path]) => {
          const chunk = chunks.find((one) => one.preliminaryFileName === path);
          if (!chunk) throw new Error(`no file for the lazy part ${key}`);
          return [key, add(chunk.fileName)];
        });
        const styles = [...first].filter((file) => file.endsWith('.css')).map((file) => file.slice(ASSETS.length));
        const table = { files, parts: Object.fromEntries(keys), styles, base };
        boot.set('parts', `var ${Object.entries(table).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join(',')};\n${PART_TABLE}`);
      }
    }
  };
};

const buildMeta = (build: string): Plugin => ({
  name: 'build-meta',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'build', content: build }, injectTo: 'head-prepend' }]
});

const versionFile = (build: string, version: string): Plugin => ({
  name: 'version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify(version ? { build, version } : { build })}\n` });
  }
});

const shareShellFile = (): Plugin => ({
  name: 'share-shell',
  apply: 'build',
  enforce: 'post',
  writeBundle(options) {
    const dir = options.dir;
    if (!dir) return;
    writeFileSync(join(dir, 'og-shell.html'), shareShell(readFileSync(join(dir, 'index.html'), 'utf8')));
  }
});

export default defineConfig(({ mode }) => {
  const build = process.env.BUILD || 'dev';
  const tag = process.env.BUILD_VERSION || '';
  const version = /^v[1-9][0-9]{0,6}$/.test(tag) ? tag : '';
  const here = fileURLToPath(new URL('.', import.meta.url));
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const own = loadEnv(mode, here, '');
  const repo = loadEnv(mode, repoRoot, '');
  const backend = (process.env.BACKEND || own.BACKEND || `https://${repo.PUBLIC_IP || '127.0.0.1'}`).replace(/\/$/, '');
  console.log(`  backend: ${backend}   (BACKEND=... to change)`);
  const showDocs = (process.env.SHOW_DOCS ?? repo.SHOW_DOCS) === '1';
  const docsDir = join(repoRoot, 'docs', 'tech-docs');
  console.log(showDocs ? `  tech docs: http://localhost:42069/tech-docs   (SHOW_DOCS=0 in ../.env to hide)` : `  tech docs: off   (SHOW_DOCS=1 in ../.env to serve docs/tech-docs at /tech-docs)`);

  const explain = (proxy: { on: (event: 'error', handler: (err: Error, req: unknown, res: unknown) => void) => void }) => {
    proxy.on('error', (err, _req, res) => {
      const message =
        `backend ${backend} did not answer (${err.message}).\n\n` +
        `  the server:      BACKEND=https://<server ip> npm run dev   (or put it in frontend/.env)\n` +
        `  this machine:    ./scripts/deploy.sh in the repo root, then npm run dev\n`;
      console.error(`\n  ${message}`);
      const r = res as { headersSent?: boolean; writeHead?: (code: number, headers: Record<string, string>) => void; end?: (body: string) => void };
      if (r && typeof r.writeHead === 'function' && !r.headersSent) {
        r.writeHead(502, { 'content-type': 'text/plain' });
        r.end?.(message);
      }
    });
  };

  const boot: BootParts = new Map();
  return {
    plugins: [
      remixIcons(),
      repairedVirtuoso(),
      react(),
      preloadFirstPage(boot, [
        { path: '^/$', module: '/src/app/home/HomePage.tsx' },
        { path: '^/profile/[^/]+/?$', module: '/src/app/profile/ProfilePage.tsx' }
      ]),
      deferStylesheet(boot, join(here, 'src', 'app', 'globals.css'), '^/$'),
      steadyEntryName(),
      partDoors(boot),
      bootScript(join(here, 'src', 'boot'), boot),
      buildMeta(build),
      versionFile(build, version),
      shareShellFile(),
      showDocs && techDocs(docsDir)
    ],
    resolve: {
      alias: [
        { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) }
      ]
    },
    optimizeDeps: {
      exclude: ['react-virtuoso']
    },
    server: {
      port: 42069,
      proxy: {
        '/api': { target: backend, changeOrigin: true, secure: false, configure: explain },
        '/chat': { target: backend.replace(/^http/, 'ws'), ws: true, changeOrigin: true, secure: false, configure: explain },
        '/events': { target: backend.replace(/^http/, 'ws'), ws: true, changeOrigin: true, secure: false, configure: explain },
        '^/rt(/|$)': { target: backend.replace(/^http/, 'ws'), ws: true, changeOrigin: true, secure: false, configure: explain },
        '^/voice$': { target: backend.replace(/^http/, 'ws'), ws: true, changeOrigin: true, secure: false, configure: explain }
      }
    },
    build: {
      outDir: 'dist',
      sourcemap: 'hidden',
      rolldownOptions: {
        output: {
          codeSplitting: { groups: [{ name: 'libs', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] }
        }
      }
    }
  };
});
