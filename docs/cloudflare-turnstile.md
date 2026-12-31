# Cloudflare Turnstile

A human check on the three ways an account is made or entered with a password: `POST /api/signup`,
`POST /api/login`, and the oauth name pick `POST /api/oauth/signup`. Off by default. On top of
the api's own limits (rate-limits.md), not instead of them.

- **api**: `api/src/turnstile.rs`. `verify` runs before argon2 and the signup/login counters, so a
  bot with no token spends neither. While on, a missing or bad token is a `403` (`human check
  missing. try again` / `human check failed. try again`), and so is a siteverify that could not
  be reached: it fails closed. `/api/health` counts failed asks and a wrong secret in a row under
  `outside_checks.human`, and stats sends an alert (debugging.md). A live api also asks siteverify
  itself with a made-up token, about every 10 minutes when no visitor does; the widget's analytics
  count those as failed validations.
- **pages**: `frontend/src/shared-components/Turnstile.tsx`. Asks `GET /api/config/turnstile`
  (`{enabled, siteKey}`, never the secret) once per page load. The answer says
  `public, max-age=0, s-maxage=30`: the browser keeps nothing, the edge cache keeps a signed-out
  answer 30 seconds. Off: draws nothing, loads no
  script, the forms work as before. On: loads Cloudflare's script once, renders the widget in the
  log in / sign up dialog (`AuthForm.tsx`) and the
  name pick (`OAuthPage.tsx`), and keeps the submit disabled until it has a token. The token goes
  in the body as `turnstile_token`; it is single-use, so the widget resets after every submit.
- **new thread box**: `frontend/src/app/board/compose.tsx` keeps the widget in a hidden,
  zero-height slot in its footer, like the reply composer below, so the footer stays one row and
  the drafts tab shows no trace of it. When Cloudflare asks for a click, the check opens in the
  `thread-human` dialog over the box.
- **thread page**: the reply composer keeps the widget in a hidden, zero-height slot in the reply
  dock, where it fetches tokens out of sight. When Cloudflare asks for a click, that widget is
  dropped and a fresh one opens in the `ask-human` dialog (a bottom sheet on phones) the next
  time a reply, an upload or an ask needs a token, so nothing ever shows inline and the composer
  never moves. A token from the dialog puts the widget back in the hidden slot.
- **every board wait ends**: `frontend/src/app/board/human-queue.ts` hands out one token per
  write. A wait with no answer from the widget ends after 30 seconds with `human check failed.
  try again`; the clock stops while the person is being asked to click, where Cloudflare's own
  timeout and the dialog's cancel end it. A widget that fails to load or render ends the wait at
  once with `human check did not load`, and the next send mounts a new widget. After a token is
  used the widget is reset; if a send is waiting and no new token comes within 3 seconds, the
  widget is removed and a fresh one rendered, so the next token never depends on reset. Callbacks
  from a removed widget are ignored, and a held token is dropped when its widget goes away or is
  older than 4 minutes. Cancelling the dialog ends only the wait it was opened for. Signing in
  lets every later wait of a send already in flight through. `frontend/tests/human-queue.test.ts`
  runs it.
- **Not gated**: `GET /api/oauth/{provider}/start` and `/callback`. They are redirects the browser
  is sent through, with no page to draw a widget on, and no account exists until the name pick,
  which is gated. A login with a provider already linked is the provider's check.

## 1. The widget

Cloudflare dashboard, **Turnstile**, **Add widget**:

- name: `nodentity`
- hostnames: `nodentity.xyz` (add `localhost` only on a separate test widget, never on prod's)
- widget mode: **Managed**
- pre-clearance: no

It shows a **site key** (public, goes to the pages) and a **secret key** (the api's alone).

## 2. Turn it on

In the box's `.env` (`.env.example` has the three, compose passes them to the api):

```
TURNSTILE_ENABLED=true
TURNSTILE_SITE_KEY=<site key>
TURNSTILE_SECRET=<secret key>
```

Then restart the api: `docker compose up -d api`. Config is read once at boot. The log says
`turnstile: on for signup and login`. `TURNSTILE_ENABLED=true` with either key empty logs an
error and stays off; nothing crashes.

Signed-in pages see it at once; signed-out ones within about 30 seconds (the edge cache). A page
already open keeps the old answer until it is reloaded.

Check: `curl https://nodentity.xyz/api/config/turnstile` answers `{"enabled":true,"siteKey":"..."}`,
and the log in dialog shows the widget.

The pages load `https://challenges.cloudflare.com/turnstile/v0/api.js` and frame
`challenges.cloudflare.com`. A Content-Security-Policy added later must allow both
(`script-src` and `frame-src`). A browser blocking that host gets a line under the form saying the
check did not load, and cannot log in while it is on.

## 3. One rate limiting rule (Free plan)

The Free plan has **one** rate limiting rule. It is for the two password routes. Dashboard:
**Security**, **WAF**, **Rate limiting rules**, **Create rule**:

- name: `login and signup`
- if incoming requests match: field **URI Path**, operator **is in**, value `/api/login`, `/api/signup`
  (expression: `(http.request.uri.path in {"/api/login" "/api/signup"})`)
- with the same characteristics: **IP** (the only one on Free)
- when rate exceeds: requests `10` (a starting point; a person needs two or three), period **10 seconds** (the only one on Free)
- then take action: **Managed Challenge**
- duration: **10 seconds** (the only one on Free)

Free plan limits, at the time of writing (check the dashboard; Cloudflare changes them): one
rule, the URI path field only in the expression, IP as the only characteristic, a 10 second
period and a 10 second mitigation timeout.

A challenge on these routes lands on a `fetch` from the page, not a page load, so the browser
cannot solve it: the form shows `http 403` until the 10 seconds are up. That is the intent, a
burst stops; a person who hits it waits and tries again. If real people hit it, raise the count
before changing the action.

## Testing

Cloudflare's test keys, for a dev box or a test widget (any hostname, `localhost` included):

| key | value | does |
|---|---|---|
| site key | `1x00000000000000000000AA` | always passes, visible widget |
| secret | `1x0000000000000000000000000000000AA` | siteverify always passes |
| secret | `2x0000000000000000000000000000000AA` | siteverify always fails |

`3x00000000000000000000FF` as the site key forces the click, which on a thread opens the
`ask-human` dialog. On `localhost` and `127.0.0.1` the test widgets give no new token after a
reset; a fresh widget does, so each later board token there takes about 3 seconds more.

With the passing pair: log in and sign up work, and a `curl` with no `turnstile_token` gets
`403 human check missing. try again`. Swap in the failing secret and restart the api: every
log in and sign up gets `403 human check failed. try again`. `cargo test turnstile` covers the
config parsing, the public config never carrying the secret, the siteverify answer and the token
bounds.

## Rollback

1. `TURNSTILE_ENABLED=false` in `.env`, then `docker compose up -d api`. The api stops asking for
   a token, `/api/config/turnstile` says off (signed out: within about 30 seconds, the edge cache), and the pages stop
   drawing the widget on their next load. No page deploy needed; a page already open sends a token the api ignores.
2. Delete the rate limiting rule: **Security**, **WAF**, **Rate limiting rules**, the rule's
   menu, **Delete**.

The widget in the Turnstile dashboard can stay; nothing uses it while off.
