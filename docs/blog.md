# blog.nodentity.xyz

A small tech blog on the stack: Rust `blog-api`, Vite React `blog-web`, Postgres database `blog`, SeaweedFS bucket `blog`, own compose project `blog/`. Posts are Markdown in the database; pictures live in S3 and are served at `/media/<key>` on the blog host.

## public site

```
browser ─ Cloudflare (blog CNAME, proxied) ─ edge caddy ─ wg ─ data node :4701 blog-web (caddy) ─ blog-api :4800 ─ database.blog, s3 bucket blog
```

- `frontend/Caddyfile.edge`: `https://blog.nodentity.xyz` → `{$BLOG_UPSTREAM:10.66.7.2:4701}`.
- `blog/docker-compose.yml`: `blog-web` listens on `BLOG_BIND` (tunnel address); `blog-api` has no published port, on `nodentity_default` with `database` and `s3`.
- Routes: `/` post index, `/<slug>` post (SPA), `/feed.xml` RSS, `/api/posts`, `/media/*`.
- `/api/health` asks Postgres (`SELECT 1`) and storage (`HEAD` of the bucket) side by side, 1.5 s at most: 200 `ok`, or 503 `database not answering` or `storage not answering`. At an outside `BLOG_S3_ENDPOINT` a 403 counts as an answer, since a key may be allowed to use pictures but not to look at the bucket. Docker's health checks and `scripts/blog.sh` read it. Docker does not restart or stop an unhealthy container, so a pause shows as `unhealthy` and clears by itself.
- Without storage the posts, the list and the feed are served; only pictures and uploads answer 503. That is also so after a restart: `blog-api` opens its port at once and looks for its bucket every 2 s in the background, and makes it if it is missing.
- An uploaded picture is saved clean, as on the main site (`blog/api/src/clean.rs`): only the parts a browser draws are kept, and their bytes are not re-encoded, so pixels, turn, drawn size, colour profile and animation stay the same. Pictures saved earlier are not touched. A webp, gif or png that was cut off (a part of it runs past the end of the file) is refused with 400 `not an image` (`clean::is_cut`); bytes after its end are fine. A whole webp whose own length says up to 8 bytes too much is taken and saved with the right length.
- Each query waits up to 3 s for a database connection, then the request answers 503 `database busy`. A save makes two in turn, and only the second one writes. At startup `blog-api` still waits up to 30 s for Postgres before it exits and docker starts it again.

## admin

The **blog** tab on admin.nodentity.xyz (editors only): list, Markdown editor with side preview, toolbar, autosave, image upload (file, drag, paste). It calls `/api/blog/*` on admin-api, which proxies to `blog-api` with `BLOG_ADMIN_TOKEN`.

How the editor keeps text (`admin/web/src/blog-saves.ts`, tests in `admin/web/tests/`):

- Each post has one line of requests: read, save, publish, delete. A save waits for the one before it and then sends the newest text, also after a failure or after 60 s without an answer (admin-api gives up on `blog-api` after 30 s).
- Opening a post reads it again (10 s at most). Fields the author already changed stay, the others follow the server. Saves wait for that read.
- Publish sends unsaved text first, and does not publish when that save fails.
- Leaving a post or the blog tab saves at once. Hiding or closing the page, and logging out, replace a running older save with the newest text. Up to 60 KB of it outlives the page (`keepalive`); a longer text may not arrive when the page closes at that moment.
- Text that could not be saved stays in the memory of the page, for the same account only, and is back when the post is opened again. It is sent by itself only if nobody changed the same field since.
- Two people with the same post open still overwrite each other: the server does not check what a save started from.

A PNG upload is also made into a lossless WebP (`blog/api/src/webp.rs`), and the smaller of the two is stored, so its address may end in `.webp`. The WebP has the same pixels, colours hidden under full transparency included, and the same colour profile; `blog-api` decodes it again and compares before storing it. It is made from the cleaned file and carries nothing besides the picture and its profile. One picture is converted at a time, off the async threads, and waiting plus converting takes about 8 s at most. The cleaned PNG is stored when that time runs out, when anything fails, and when the picture:

- is not smaller as a WebP, is animated, has 16 bits per channel, is wider or taller than 16383 px, or has more than 10 million pixels (a 3840x2400 picture takes about 2 s and 350 MB while it is converted);
- has half-transparent pixels, which Chrome rounds up to one level differently in a WebP than in a PNG;
- has colours a WebP can't repeat: a profile that is not RGB, or `gAMA`, `cHRM` or `cICP` without an sRGB block or a profile;
- is shown turned or at another size by the EXIF or XMP block the cleaning keeps, or holds any other block the code doesn't know.

Pictures stored before this stay as they are.

Env on **admin** and **blog** must share the same `BLOG_ADMIN_TOKEN`. On admin-api set `BLOG_API_URL=http://blog-api:4800` when both stacks run on the same Docker network.

## deploy (current box)

On the data node, from the repo:

```
./scripts/deploy.sh blog deploy
./scripts/deploy.sh admin
```

`blog.sh` creates `BLOG_DB_PASSWORD` and `BLOG_ADMIN_TOKEN` in `.env` if missing, creates database `blog` and role `blog`, builds `blog-api` and `blog-web`, starts the stack. `deploy` and `rollback` then ask `/api/posts` and `/api/health` on `BLOG_BIND:BLOG_PORT` up to 60 times, 2 s apart, and exit 1 with the last log lines when the two never answer 200 in the same try; an empty list counts as an answer. So a blog without storage serves its posts, but its deploy or promote counts as failed. Nothing is stopped or put back when that happens. `test/fleet/blog-wait-test.sh` checks this with a fake docker. Reload edge caddy after `Caddyfile.edge` changes.

## moving to another host

1. **Postgres**: `pg_dump -Fc -U blog -d blog > blog.dump` on the old host; on the new host create role and database as in `scripts/blog.sh`, then `pg_restore -U blog -d blog blog.dump`.
2. **Bucket**: `rclone sync old:blog new:blog` or `aws s3 sync s3://old/blog s3://new/blog` (same keys; post Markdown keeps `/media/...` urls).
3. Copy `.env` lines: `BLOG_*`, `S3_*` / `BLOG_S3_*`, `BLOG_PUBLIC_URL`, `BLOG_ADMIN_TOKEN`.
4. On the new host: `./scripts/deploy.sh blog deploy`; point DNS / `BLOG_UPSTREAM` on the edge at the new tunnel IP and port.
5. Redeploy admin on the data node if only the blog moved (set `BLOG_API_URL` to the new internal URL or tunnel).

## env (repo `.env.example` names)

| Variable | Role |
|----------|------|
| `BLOG_BIND` | Tunnel IP for `blog-web` (like `ADMIN_BIND`) |
| `BLOG_PORT` | Default `4701` |
| `BLOG_DB_PASSWORD` | Postgres role `blog` |
| `BLOG_DB_HOST` | Default `database` |
| `BLOG_ADMIN_TOKEN` | Shared secret; admin proxy and `blog-api` |
| `BLOG_API_URL` | On admin-api, default `http://blog-api:4800` |
| `BLOG_PUBLIC_URL` | Canonical site URL for RSS/OG, default `https://blog.nodentity.xyz` |
| `BLOG_S3_BUCKET` | Default `blog` |
| `BLOG_S3_ENDPOINT` | Falls back to `S3_ENDPOINT` |
| `BLOG_UPSTREAM` | On edge, `host:4701` for the blog web caddy |

## outside the repo

- Cloudflare: proxied CNAME `blog` → `nodentity.xyz` (or A record), SSL mode **Full**.
- Edge: `BLOG_UPSTREAM` aimed at the home machine's (or new host's) tunnel IP.
- First deploy: empty `blog` database and bucket created by `blog.sh` / `blog-api` startup (local S3).