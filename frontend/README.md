# nodentity frontend

The nodentity web app: boards, groups, chat, voice and profiles.

## run

```
npm install
npm run dev
```

http://localhost:42069. `/api` and the websockets are proxied to `BACKEND` (env var or `frontend/.env`), which defaults to `https://$PUBLIC_IP` from the repo root `.env`.

`SHOW_DOCS=1` in the repo root `.env` serves `docs/tech-docs` at http://localhost:42069/tech-docs.

## scripts

- `npm run dev` — vite on port 42069
- `npm run build` — word guard, shape checks, `tsc --noEmit`, vite build
- `npm run lint` — the same checks, then oxlint
- `npm run test` — node tests in `tests/`
- `npm run typecheck` — `tsc --noEmit`
- `npm run format` / `format:check` — oxfmt

## layout

- `src/router.tsx` — routes and the shell
- `src/app/` — pages: home, board, explore, people, profile, about-me, join, auth, admin
- `src/contracts/` — board, thread and feed requests
- `src/infra/` — api client, events and rt workers, atoms, chat, voice, uploads
- `src/shared-components/` — ui, including `about/` and `user-modal/`
- `Caddyfile` — bind-mounted into the `frontend` container; not in the pages image
- `Dockerfile` — builds the pages, then a tiny image that copies them into a volume (`publish-pages.sh`)

## conventions

Read `.cursor/rules` before changing tsx: no comments, no box shadows, the site `Select` instead of a native `<select>`, `Tooltip` on icon-only controls, and every window on the shared window stack.
