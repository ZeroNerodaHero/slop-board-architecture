# frontend build files

what the comments in the frontend's build and config files said (`index.html`, `vite.config.mts`, `tailwind.config.ts`, `Dockerfile`, `publish-pages.sh`, `scripts/`, `.env.example`), moved here when those files lost their comments (`.cursor/rules/no-comments.mdc`). the files are the truth; check a detail against them before trusting it.

## `frontend/scripts/precompress.mjs`

Brotli at its best (quality 11) beside every built asset that shrinks, as `<file>.br`, after
`vite build` (`npm run build`). caddy serves the .br to a browser that takes br (Caddyfile
`precompressed br` on /assets) and compresses on the fly as before for the rest. on the fly is
gzip or zstd at a fast level: the main bundle is ~23% bigger that way, and on a cold load it
is downloaded in tcp slow start, so every 14kB is part of a round trip. index.html is left alone: publish-pages.sh renames it into place
last, and a .br beside it could go in first and serve the new page early.

## `frontend/tailwind.config.ts`

`export default`: The same token names as Axiom-Frontend, fed by the css variables in src/app/globals.css.

Hard edges: the theme has no border radius at all (only `rounded-none` exists, so a stray
`rounded-xl` produces no css) and no box shadow at all (an empty scale, so a stray `shadow-md`
produces none either; .cursor/rules/no-box-shadow.mdc). A box is a 1px stroke.

## `frontend/vite.config.mts`

`export default defineConfig`: `npm run dev` serves the pages from here and forwards /api and the sockets (/chat, /events, /rt, /voice) to a running
backend. Which one, in order:
  1. BACKEND in the shell or in frontend/.env      e.g. BACKEND=https://<server ip>
  2. https://<PUBLIC_IP> from the repo's .env        the docker stack on this machine
  3. https://127.0.0.1
The backend's cert is self-signed, so `secure: false`. Voice packets go straight to
the backend's udp 7883 the same way they would from its own pages.

**Lazy parts** (`partDoors`): a file's name is a hash of its content, so a file that spells out the name of a lazily loaded part changes with that part, and so does every file that loads it by name. One changed page used to rename `index`, `room-atoms` and `dm-atoms`, and with them 150 kB of the first load. So the code holds a fixed key (`__part("ServerRoom")`) and the boot file, whose name changes anyway, holds the table: each part's file, and what it needs that the first load does not bring.

- the rewrite runs in `renderChunk`, before the names are hashed. vite adds its own preload list (`__vite__mapDeps`) after that, so a list left in the code would give one name two contents.
- the key is the chunk's name. two parts with one name get `~2`, `~3` in the order of their modules.
- vite's preload helper asks the table for the files, so preloads, `vite:preloadError` and the `.again.js` doors of `chunk-reload.ts` work as before. a page whose boot file did not come asks for it once more, for the table only (`__partsOnly`). if it stays away, the part fails like a missing file, and the page reloads once.
- vite's own `build.chunkImportMap` does the same with an inline import map, which the content rules refuse (`docs/csp.md`).
- a lazy import of only a stylesheet stays with vite, which drops such a file from the build.
- `tests/release-files.test.ts` builds twice with one changed word and compares the names, and checks every part's file, exports, list and stylesheet.

**The entry's name** (`scripts/steady-entry-name.ts`): vite's `css-post` plugin mixes the stylesheet's name into the hash of every file that imports a stylesheet, because the loader of that file names it. Here only the boot file names the page's stylesheet, so one new class gave `index`, 125 kB gzip, a new name for the same bytes, and with it 80 parts that import it. The plugin leaves that out for the entry file. Other files keep it.

- a stylesheet the entry's code does name, through a lazy import or `?url`, is in its content before the names are hashed, so its name still follows it.
- it wraps an inside part of vite. when the step is gone, or adds anything but the names of the stylesheets, the build stops with "css-post changed shape": read `augmentChunkHash` in the new vite, then change or drop the plugin.
- `tests/release-files.test.ts` builds a copy of the code with one new class, on disk because tailwind reads the disk, and expects only the page, the stylesheet and the boot file to have a new name.

**React's own file** (`codeSplitting.groups`, `libs`): `index` spells out the hashed name of every shared file it imports, so a change to one nearly everything imports, like `api.ts`, gives `index` a new name. React sat in `index` and was loaded again with it, 55 kB. `libs` holds react, react-dom and scheduler and imports nothing of ours, so its name changes only when React or vite's helper does.

- add a package to the group only when every page needs it on the first load: the whole file is loaded at the start.
- `tests/release-files.test.ts` builds a copy of the code with one changed word in `api.ts` and expects the file with React, the only copy of it, to keep its name.

## `frontend/index.html`

- the theme and the size this browser keeps, before first paint: the css variables the appearance setting derived (src/infra/atoms/settings-atoms.ts writes them under settings.themeVars) and the root font size as a percentage (settings.textSize; 100 is the browser's own and sets nothing), applied inline on <html> so a light or custom theme does not flash dark, nor a smaller page large, while the bundle loads. vite keeps a classic inline script as it is. nor may this comment spell the end-of-head tag out: vite's build injects the bundle before the first one it finds, and would put it inside the comment. (at `<script>`)
- the sizes the appearance tab offers, less 100: TEXT_SIZES in src/infra/atoms/settings-atoms.ts, which reads anything else as 100, so a size painted here is the one the bundle keeps (change the two lists together) (at `var size = JSON.parse(localStorage.getItem('settings.textSize') || 'null');`)
- the site icon. ?v= so a browser that kept the old one asks again after a change: bump it with the files (at `<link rel="icon" href="/favicon.ico?v=3" sizes="any" />`)

## `frontend/Dockerfile`

- stage 1: build the react pages with node. no node needed on the machine. (at `FROM node:24-alpine AS build`)
- the build's own checks (no-box-shadow.sh, no-native-select.sh) (at `COPY scripts ./scripts`)
- served as they are, under their own names: the about tab's sample media (docs/about.md) (at `COPY public ./public`)
- the commit, from deploy.sh. vite writes it into `index.html` as `<meta name="build">` and into `version.json`, never into a file in `assets/`: a name there is a hash of the content, so an id in the code would give most files a new name at every release and make returning visitors load them again. the page reads it through `src/infra/build.ts`, the shared worker from its own name `rt-<build>`; every error report carries it. `tests/release-files.test.ts` builds the same code under two ids and compares the files. (at `ARG BUILD=dev`)
- stage 2: a tiny image whose only job is to copy the built pages into the volume caddy serves from. it runs once per deploy. caddy itself never restarts, so open websockets stay up while the pages change under them. (at `FROM alpine:3.20`)

## `frontend/publish-pages.sh`

- Publish the build in /dist into /srv, the volume caddy serves, so a page loaded mid-deploy never meets a half-written index.html or one that points at js that is not there yet: 1. copy the build into a temp dir on the same volume, so every step below is a rename, never a write caddy could read halfway through 2. rename everything but index.html into place, assets first, a folder at a time. assets carry a hash in the name, so these are new files; the old build's stay for whoever is on it 3. rename index.html over the old one. rename is atomic: old page or new page 4. then remove what the new build no longer has: assets that none of the last 20 releases in `.releases` lists, and other files this build lacks. one awk reads the lists once, so the number of programs started doesn't grow with the files kept; one grep per file made this step 96% of a publish. lists that name no asset remove none (at `set -e`)

## `frontend/scripts/no-box-shadow.sh`

- The site has no box shadows (.cursor/rules/no-box-shadow.mdc). This fails when the pages' source has one: a tailwind `shadow-*` class behind any variant prefix (`drop-shadow-*` is not one, see the rule), a css `box-shadow:` declaration, or a `boxShadow:` with a value in a style object. Code forms only: prose may name the rule file or quote a class in backticks. `npm run lint` and `npm run build` run it over the tree; the cursor hook (.cursor/hooks/no-box-shadow.sh) runs it over one edit's text with `-`, read from stdin. Prints the offending lines; exit 1 when there are any. (at `set -u`)
- the api's hand-written pages (monitor.html) wear the same look. not in the frontend's docker build context, so only when it is there (at `[ -d ../api/src ] && set -- "$@" ../api/src`)

## `frontend/scripts/no-native-select.sh`

- The site draws its own pickers (.cursor/skills/no-native-select/SKILL.md): a list to pick one option from is `Select` (src/shared-components/Select.tsx), never the browser's, whose open list is the operating system's and takes no css. This fails when the pages' source has the browser's: a `select`, `option`, `optgroup` or `datalist` tag, or one made with createElement. Code forms only: prose may name the tag without its bracket. `npm run lint` and `npm run build` run it over the tree; the cursor hook (.cursor/hooks/no-native-select.sh) runs it over one edit's text with `-`, read from stdin. Prints the offending lines; exit 1 when there are any. (at `set -u`)

## `frontend/.env.example`

- where `npm run dev` sends /api and the sockets. copy to frontend/.env (gitignored). leave it out to use the docker stack on this machine (PUBLIC_IP from the repo's .env). (at `BACKEND=https://<server ip>`)
