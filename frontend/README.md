# boards frontend proto

A copy of the site frontend. `npm run dev` serves it on port **63891**. `GET /api` is proxied to https://nodentity.xyz. Other methods are refused. Board data is mocked in `src/contracts/`. Blog news is `GET /blog-api/api/posts`.

## run

```
npm install
npm run dev
```

http://localhost:63891.

The copied app notes below still describe the original frontend tree.

`SHOW_DOCS=1` in the **repo root** `.env` serves `docs/tech-docs` at http://localhost:42069/tech-docs. only vite does this.

## scripts

- `npm run build` — no-box-shadow and no-native-select checks, `tsc --noEmit`, vite build
- `npm run lint` — the same two checks, then oxlint
- `npm run format` / `format:check` — oxfmt

## layout

- `src/router.tsx` — routes and the shell (sidebar, players, modal)
- `src/app/` — pages: home, live, watch, groups, auth, admin
- `src/infra/` — api client, events worker, atoms, face/model/scene
- `src/shared-components/` — ui, including `live/` and `user-modal/`
- `Caddyfile` — bind-mounted into the `frontend` container; not in the pages image
- `Dockerfile` — build the pages, then a tiny image that copies them into a volume (`publish-pages.sh`)

## conventions

read `.cursor/rules` before changing tsx: no box shadows, text for small actions, a relative parent around `absolute` / `sr-only`, tooltips on icon-only controls, the site `Select` instead of a native `<select>`. hooks will refuse an edit that breaks the first and the last.
