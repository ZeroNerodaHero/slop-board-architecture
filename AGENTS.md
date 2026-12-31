# Agent rules

Read and follow every file in `.cursor/rules/`. Most important: never write code comments (`.cursor/rules/no-comments.mdc`).

Every floating or draggable window registers with the shared window stack (`useStackedWindow`) and comes to the front on pointerdown; never hardcode a z-index for a window (`.cursor/rules/window-stacking.mdc`).

User-facing UI text is 8 words or fewer, with no explainer sentences; anything longer needs Billy's OK first; a button is the bare action, no "it" (`.cursor/rules/ui-copy-length.mdc`).

Every setting, button and label says what it does on its own and passes the 6-word-memory test (makes sense within 6 words; show, don't tell), with no jargon; if a label can't explain it, redesign the control, and never show one action twice on a screen (`.cursor/rules/self-explaining-labels.mdc`).

Once a component has rendered, nothing is added inline that shifts the layout: notices, errors, "copied" or "saved" go in a modal or a fixed reserved slot, and confirms open a modal (`.cursor/rules/layout-stability.mdc`).

Modal body content is centered horizontally and vertically on desktop; on phone bottom sheets only the hero icon is vertically centered (and big) while actions and their text sit near the bottom; the title and footer keep their alignment, and inputs and lists span the full width (`.cursor/rules/modal-centering.mdc`).

A pull request that adds, changes or removes something a visitor or Billy can see updates its line in `api/src/monitor-built.json`, the "what's built" list on the stats page: `entries` for what exists, `removed` with the date for what is gone. Each line is true on main, in short plain sentences, with no addresses, machine names, emails or tokens, because the repo is public.

If the pull request title is technical, add a plain one under `titles` in the same file, keyed by the pull request number; "changed lately" shows it. After reading the whole list against the code, set `checked` to that version and commit.

Live takes new versions only on a release train, every 2 hours at the even hours in Chicago; beta gets them minutes after the merge (`docs/slots.md`, "building for release trains"). Both run on the same database, so a migration must work with the version still on live: new columns nullable or with a default, no rename or drop until the old version is gone, and live must be able to read whatever beta writes.

A merged change that is not live yet is not a fault. Before you say so, read `live_train` at `https://stats.nodentity.xyz/health` and compare with `next_at`; never raise after a fixed number of minutes.

Put the `hotfix` label on a pull request only for a broken live site, lost data or a security hole, and say so in the room: its train leaves early.
