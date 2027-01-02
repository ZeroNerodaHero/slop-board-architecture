# Image moderation

Every picture someone uploads is checked by OpenAI's moderation endpoint before the api keeps it.
The code is `api/src/moderate.rs`, the tables are in `api/migrations/0001-baseline.sql`, and the
page side is `ChatImages` (ChatPanel.tsx) and `ChatVideoPlayer.tsx`.

## How it works

- `POST https://api.openai.com/v1/moderations`, model `omni-moderation-latest`, with one input:
  `{"type":"image_url","image_url":{"url":"data:<mime>;base64,..."}}`. Each call has a 5 second
  timeout, from connect to the last byte. The key comes from `OPENAI_API_KEY` and is never logged.
- **Turning it on:** `MODERATION_ENABLED` is read once, and `true`, `1`, `yes` or `on` turns it on.
  Anything else, unset included, is off: nothing is asked and nothing is written. When it is on
  and `OPENAI_API_KEY` is empty, the api logs a `warn` at startup (the key itself is never logged)
  because every picture upload would then be refused with 503. The two lines in `.env.example`
  and `docker-compose.yml` default it to off.
- **The http client:** if reqwest cannot build the client with the timeout, the check does not
  fall back to a client without one. It fails closed: 503 like any other outage.
- **Size:** a picture over 20,000,000 bytes (`MAX_ASK_BYTES`) is never sent to OpenAI. `check`
  answers 413 `picture too big to check. 20 mb at most` before the count or the call. Every upload route has a smaller limit of
  its own today, so this is a guard for later routes.
- **The bytes checked are the bytes kept.** Every picture is turned into a webp first
  (`pictures::to_webp`, see "Stored as webp" below) and the webp is what gets checked. An emote is
  checked after `redraw` makes it 128 px. A chat video is checked by its sampled frames (below).
  Audio is never checked.
- **Animations and videos are checked frame by frame.** A still picture is one call. An animated
  GIF, WebP or PNG (`moderate::is_animated`) is decoded in `pictures::sample_animation`: 12
  frames or fewer are all sent; a longer one sends 8 frames spread evenly from the first to the
  last, plus up to 4 scene changes (the frames that differ most from the one before, on a 16x16
  grey signature, at least 8% apart), 12 at most (`MAX_SAMPLES`). A chat video, and an about page
  video, is sampled by ffmpeg (`chat_videos::sample_frames`): one frame every eighth of its length
  (a quarter second at least, 8 at most) plus up to 4 frames where the scene changes by more than
  0.3. Every frame is a JPEG of 640 px at most, sent as its own call; no grids, because the model
  shrinks big inputs and a tile of a grid loses the detail that matters. The answers are merged
  (`moderate::combine`): a category is true if it is true on any frame, a score is the highest
  on any frame, and the merged answer goes through the same policy as one picture. So one flagged
  frame refuses a public upload, or marks a chat upload `nsfw`. Any frame that could not be checked
  (no key, timeout, busy, a bad answer) fails the whole upload closed with 503, and a file whose
  frames cannot all be read (`could not read every frame of that picture`, `could not read that
  video`), or that is too long or too big to decode (over 1000 frames, 150 million pixels across
  all frames, or 4096 px a side: `that animation is too long or too big`), is refused with 422.
- **At most 16 calls at once, 4 per upload:** one api process sends at most `MAX_ASKS_AT_ONCE` (16)
  moderation calls to OpenAI at the same time (a tokio `Semaphore` in `ask`), and one upload's
  frames go at most `ASKS_PER_UPLOAD` (4) at a time, so a 12-frame video takes 3 rounds and leaves
  room for other uploads. A call that waits more than 3 seconds (`QUEUE_WAIT`) for a turn fails
  closed with the usual 503 `image checks are down, try again later`, and the log says how many
  were running. This bounds what a burst of uploads costs and keeps us under OpenAI's per-minute
  limits.
- **The sha256 is computed once per upload.** Chat pictures, video posters and emotes hash the
  bytes once and pass it to `check` (`Upload.sha`), which uses it for the log and the `uploads`
  row, and the caller uses it for its own table. Other kinds pass `None` and `check` hashes the
  bytes itself, only when moderation is on.
- **The api acts only on OpenAI's `categories` booleans.** There are no score thresholds of our
  own. `category_scores` is stored as it came back, on the `uploads` row.
- **Rate limit:** before each upload's check, a per-uploader count in redis (`rl:moderate:acct:<id>`, or the
  address): 40 uploads per 10 minutes, across every kind of upload. An animation or a video
  counts once however many frames it sends, and the count comes before any frame is decoded. Past it the upload gets 429 `too many
  uploads, slow down`. This count is separate from the route tiers in docs/rate-limits.md. It is
  above chat pictures' own 30 per 10 minutes, so a person sending pictures never meets it, but a
  script spending our moderation quota does.
- **Who the uploader is:** the logged-in account. For a profile or about page write made with the
  name's password and no login, it is the name's own row.
- **`uploads` table:** every checked picture gets a row with key, kind, uploader, address,
  sha256, size, mime, `nsfw` (`sexual`), `graphic` (`violence/graphic`), `categories` (OpenAI's
  booleans as sent), `scores` (`category_scores` as sent), and `accepted` or `rejected`. The flags
  are written for refused pictures too, so a rejected row says why. `key` is the bucket key of a
  kept picture; a refused one was never stored and has none. For a picture whose key is only
  known after the put (an about file, an emote, a chat picture), the key
  is filled in afterwards. Writing the row is best effort: if the insert fails, the api logs it
  and the decision still stands.
- **`uploads.uploader_name`:** a snapshot of the uploader's name, filled in by the insert from
  `users`. `uploader_id` is `ON DELETE SET NULL`, so when an account is deleted the id goes
  but the name stays on the row, and the evidence still says who sent it.
- **XFF:** the address on the row and in the logs comes from `ratelimit::forwarded_ip`. Trusting
  `X-Forwarded-For` only from our own proxy was fixed in #177, so this PR adds nothing for it.
- **Logs:** a refusal, or an accepted picture with a flag worth noting, is logged at `warn` with
  its sha256, the uploader's address and the categories. The bytes are never logged.

### Answers

| what happened | status | words |
| --- | --- | --- |
| refused by policy | 422 | `image rejected by moderation` (nothing stored) |
| an animation or video whose frames cannot all be read | 422 | `could not read every frame of that picture` / `could not read that video` |
| an animation over 1000 frames, 150 million pixels in all, or 4096 px a side | 422 | `that animation is too long or too big` |
| over 20,000,000 bytes | 413 | `picture too big to check. 20 mb at most` |
| a line in a group channel without adult content naming a picture that was never checked | error frame | `this picture was never checked, send it again` |
| no key, timeout, 429 from OpenAI, 5xx, any other non-2xx, unreadable answer, no free slot within 3 s | 503 | `image checks are down, try again later` |
| `GET` of a sexual picture posted in a group whose adult content is now off | 403 | `hidden` |
| over the per-uploader count | 429 | `too many uploads, slow down` |

When moderation is on, any failure of the check refuses the upload (fail closed). `/api/health` counts
the failures in a row under `outside_checks.picture`, and stats sends an alert (debugging.md). The pages
already show the api's `error` words where an upload fails: the avatar status line, the about page status, the group picture errors, the emote
dialog, the pictures of MakeGroupDialog and the chat notice. That dialog stays open with the group already made,
and its room offers the picture again too.

### OpenAI's own rate limits

The numbers are not copied into the code or into this doc, because they change by account tier.
See the model page, which has the per-tier RPM/RPD/TPM table:
<https://developers.openai.com/api/docs/models/omni-moderation-latest>, and the general guide:
<https://platform.openai.com/docs/guides/rate-limits>. The endpoint sends no rate-limit headers,
according to reports on OpenAI's developer forum. A 429 from OpenAI is handled like any other
outage: 503, and the upload is refused.

## Policy

| kind (`uploads.kind`) | where it is put | `sexual` | `violence/graphic` | `violence`, `self-harm*` |
| --- | --- | --- | --- | --- |
| `avatar` | profile.rs `put_avatar` | block | block | log |
| `about_file` (pictures only) | about_files.rs `put_file` | block | block | log |
| `group_icon`, `group_banner` | group_mod.rs `write_picture` | block | block | log |
| `emote` | emotes.rs `screen` | block | block | log |
| `board_image`, `board_video` on a **board**, `nsfw` off (the default), or no board named | boards.rs `upload_image`, board_files.rs | block | block | log |
| `board_image`, `board_video` on a **board**, `nsfw` on | the same, and `claim_image`, `hold_file` | allowed, `nsfw=true`, covered | allowed, `graphic=true`, covered | log |
| `board_pdf`, `board_text`, `board_card`, `news_image` | boards.rs, board_files.rs, board_cards.rs, news_pictures.rs | block | block | log |
| `chat_image`, `video_poster` in a **group channel**, adult content off (the default) | chat.rs `accept` | block | log, blurred | log |
| `chat_image`, `video_poster` in a **group channel**, adult content on | chat.rs `accept` | allowed, `nsfw=true`, blurred | log, blurred | log |
| `chat_image`, `video_poster` in a **DM** | dms.rs `send` | allowed, `nsfw=true`, blurred | log, blurred | log |

`sexual/minors` is refused on every board, whatever the switch says, and so is a file whose hash is
known as bad (`moderate::known_bad`). Both are refused at the upload, before anything is stored, and
leave their `uploads` row (`moderate::decide_for`).

**Boards.** `boards.nsfw` is false for every board unless an admin turned it on. The old
`boards.strict_sfw` decides nothing. The page names the board on the upload (`?board=<slug>` on
`POST /api/board-images` and `/api/board-files`). An upload that names no board, or one that is unknown or
archived, follows the strict rule. The post is checked again with the board it really goes to, under
that board's row lock: a flagged picture posted on a board with the switch off is refused with 422
`no nsfw on this board` (code `no_nsfw`), the same words as at the upload. When the check is down the
upload is refused on both kinds of board.

A chat picture is uploaded before the api knows where it will be posted. So the upload keeps it
with `chat_images.nsfw` (sexual) and `chat_images.graphic` (violence/graphic) set, and the check
happens when a line names it (`moderate::may_post`). The place decides the policy
(`moderate::place_policy`):

- A group channel refuses a sexual picture, like the public kinds, unless the group's owner
  turned adult content on (`groups.adult_content`, read by `moderate::group_place` on every line
  with a picture). With it on, sexual pictures are accepted with `nsfw` and blurred.
- A DM accepts both flags, and the picture is blurred.

`violence/graphic` is only logged (and blurred) in group channels and DMs, either way. The
refusal goes back over the socket as the room's error frame, or as the 422 of `POST` on a DM,
with the words `image rejected by moderation`.

The say's check is chat.rs `pictures_allowed` (a group channel) and the same
call in dms.rs `send`. A line with no picture and no video skips it. It covers the line's pictures and its video's poster. If postgres cannot
answer, a group line is refused with `chat is busy, try again`.

**Blur.** `GET /api/chat-images/:id` answers 409 `sensitive` for a picture with `nsfw` or
`graphic` set, unless the request has `?show=1` or comes from the uploader. DMs, group
channels and boards with `nsfw` on can have such a picture. On a board the uploader gets the 409 too. In a chat, when a picture
fails to load, the page asks why (`whyGone` in `chat-video.ts`) and draws a plain `sensitive`
box with a `show` button in its place (`ChatImages` in ChatPanel.tsx). The box is a placeholder,
not the picture blurred by CSS: no byte of the picture reaches the browser before the click, so
it cannot be pulled out of the page, the cache or devtools. On click it loads the `?show=1`
address (`shownSrc`) and draws it like any other picture, full-size view included. In the
full-size view (`PictureView`), a flagged picture not shown yet is the same box, with its own
`show` button, when the arrows reach it. A video's poster works the same way
(`ChatVideoPlayer.tsx`): the player is replaced by the box until `show` is pressed, and no poster
is loaded before. The player is measured again after that, so the chat scroll stays right.

**Cover on boards.** A board never asks for a flagged picture to find out that it is flagged. The thread,
list, feed and search answers carry `cover` next to the picture (`thumbCover` next to `thumb`): a data
address of a webp of at most 32 by 32 pixels, drawn by the api from 8 by 8 averages (`board_nsfw.rs`,
kept in `chat_images.cover`). The page draws that large with the word `nsfw` on it
(`NsfwCover.tsx`) in the picture's own size, and asks for `?show=1` only after a press. The page keeps
what it learned in `frontend/src/infra/covered-pictures.ts`; a picture stays shown until the person leaves the
thread. A video's poster has the cover, and its bytes answer 409 without `?show=1` as well. Everything
of a flagged picture is `private, no-store`.

**Flagged on a board that is off.** The switch was turned off later, or a race. Every address of the
picture, with and without `show=1` and in every size, answers 200 with a drawn placeholder that says
`oops nsfw`, in the picture's own size and `private, no-store`. A video's poster is that placeholder and
the video answers 403 `hidden`. Nothing is deleted: with the switch on again the picture is there again.

**Hidden.** A group without adult content can still hold `graphic` pictures (blurred, as above),
and `nsfw` ones posted while adult content was on. Turning adult content off (by the owner or by
a site admin) refuses new ones and hides the old ones: `GET /api/chat-images/:id` answers 403
`hidden` for a picture with `nsfw` set, posted in a group (`posted_kind = 'group'`) whose
`adult_content` is false now, even with `?show=1`. The uploader and the site admins
(`ADMIN_NAMES`) still get it. Nothing is deleted: turning adult content back on shows them again
(blurred). A group that no longer exists counts as off. A chat video whose poster is such a
picture is hidden the same way on `GET /api/chat-videos/:id`. The page reads the 403's `error`
(`whyGone` asks again with a `GET`, since a `HEAD` has no body) and draws `hidden: adult content is
off in this group` in the picture's or the video's place (`MediaGoneNote`). The rule is
`moderate::hidden`. The ignored DB test `the_adult_lock_holds_and_hides_old_pictures` (group_mod.rs) runs the
real query (`chat_images::shown_facts`) and the lock's update against a throwaway postgres:
`TEST_DATABASE_URL=... cargo test -- --ignored the_adult_lock_holds`.

**Animated pictures.** Animated GIF, WebP and PNG are accepted for chat pictures,
about files and emotes, and stay animated (as an animated webp). Their frames are sampled and
checked as above. `moderate::is_animated` sniffs the bytes:

- GIF: it walks the blocks (header, global color table, extensions and their sub-blocks, image
  descriptors with their local color table and data). More than one image descriptor means
  animated. A `0x2C` byte inside a color table or frame data is not counted. It fails closed:
  only the `0x3B` trailer is a clean end. Any other byte where a block should start, and any
  file that runs out once the first frame has begun, counts as animated, because a decoder may
  skip the junk and find more frames after it. A file that runs out before any frame is not
  animated (it has nothing to show).
- WebP: the `VP8X` animation flag (`0x02`), or an `ANIM` or `ANMF` chunk.
- PNG: an `acTL` chunk before the first `IDAT`. An `acTL` after `IDAT` is ignored, as the APNG
  spec says.

An animated avatar, group icon or group
banner skips the crop dialog on the page and goes up as picked; the api cuts it instead (centre
square 96 px for an avatar, centre square 256 px for an icon, centre 4:1 shrunk to fit 1280x320
for a banner) and keeps every frame. A still still goes through the crop dialog as a JPEG.

**Stored as webp.** Every new picture is kept as a webp (`pictures::to_webp`, encoded with
libwebp through `libwebp-sys`, built into the api binary, so the image needs no new package).
A still is decoded (EXIF rotation applied) and encoded lossy at quality 82, with alpha only when
it has see-through pixels; a still that is already a webp and needs no resizing keeps its pixels as
sent, without its EXIF, XMP and unknown parts (`pictures::bare_webp`). Chrome ignores a rotation
note in a webp, so a still webp with one is decoded, turned and encoded again without the note, its
colour profile kept (`pictures::encode_upright`). The page turns such a file itself where it draws
it: the crop dialog, a chat picture over 1 MB, an about-page picture (`frontend/src/infra/webp-turn.ts`).
An animated webp keeps its frames and its rotation note, so a turned one still lies on its side in Chrome.
An animation is decoded frame by frame and encoded as an animated webp at quality 75, every frame
kept with its timing (a GIF delay under 20 ms plays as 100 ms, as browsers do), looping forever;
an animated webp that needs no resizing is kept the same way. A webp that was cut off (its own
length, or a part that is drawn, runs past the end of the file) is refused with the 400 of any
unreadable picture, `not a png, jpeg, gif or webp`, without decoding it (`pictures::is_cut_webp`);
bytes after its end are dropped. A whole webp whose own length says up to 8 bytes too much (a writer
that counts the 8 byte file head, or a last pad byte it did not write) is taken and stored with the
right length: every part in it is whole, a picture part is there, and 8 bytes are too few to hold
another frame. The page looks first and says `can't read that picture` (`isCutWebp` in
`frontend/src/infra/animated.ts`). Chat animations are shrunk to fit 640x240 (the box a chat picture
is drawn in), emotes are cut square to 128 px, everything else
keeps its size. Avatars (96 px), group icons and banners (and the
banner's cut sizes), chat video posters and link preview pictures are webp too. Their bucket keys
keep the old `.jpg` names, so pictures stored before stay where they are and are served as
they are: the content type is read from the first bytes (`pictures::mime_of`), so an old JPEG goes
out as `image/jpeg` and a new webp as `image/webp`. About files and chat pictures keep
their mime on their row, so old rows keep their old key and type. Nothing old is rewritten.

Limits: a still chat picture may be up to 10 MB as sent and 1 MB once it is a webp, kept at its full
size (quality 82, then 70, 55 and 40 until it fits: `picture too big. 1 mb at most once it is a webp`); an animated one may be up to 4 MB as sent and
1 MB once it is a webp (`animation too big. 1 mb at most once it is a webp`). About
images stay 2 MB, before and after. Emotes stay 512 KB. An animated avatar, group icon or banner
may be up to 4 MB as sent (`pictures::MAX_ANIMATED_SOURCE_BYTES`, also the body limit of those
routes) and, once a webp, 512 KB (avatar), 1 MB (icon) or 2 MB (banner); a still JPEG keeps its
old 256 KB / 256 KB / 1 MB cap. Decoding stops past 4096 px a side, 1000 frames or 150 M pixels
summed over the frames. An animated banner has no cut sizes: every `?w=` / `?sq=` asks get the
animation itself.

**The `moderated` flag.** `chat_images.moderated` is set to true when the check ran on the upload.
Rows made while moderation was off stay false. While moderation is
on, a line in a group channel without adult content that names a picture (or a video poster) with
`moderated = false` is refused with `this picture was never checked, send it again`, since an
unchecked picture could be sexual. So a picture uploaded while moderation was off cannot be posted
there later without a check. DMs and groups with adult content on do not look at the flag.

**About page videos.** While moderation is on, `PUT` of `type=video` on the about page has its
frames sampled by ffmpeg like a chat video (`chat_videos::sample_upload`, sharing the two ffmpeg
slots of chat videos) and checked as a public upload (`about_file`): one sexual or graphic frame
refuses it. A video whose length cannot be read is refused. Sounds are still accepted unchecked.

**Emotes.** emotes.rs `screen` is the only moderation hook for emotes, and every emote upload
goes through it. It has to fail closed: a check that errors, times out or cannot be reached
refuses the upload.

Not done specially: `sexual/minors`. It is stored with the other categories and nothing extra
happens. `omni-moderation-csam-latest` is never called. CSAM detection is Cloudflare's job, see
the next section.

## Adult content in groups

Each group has `groups.adult_content`, false by default.
`PUT /api/groups/:group/adult` `{"adult": true|false}` changes it and answers
`{"adult": ..., "locked": ...}`. 401 for nobody, 404 for no such group. Who may do what
(`moderate::adult_change`):

- An owner turns it on or off, unless a site admin locked it (below).
- A site admin (`ADMIN_NAMES`) who is not an owner can only turn it off: 403 `site admins can only
  turn adult content off` for on. Turning it off records the admin's id in
  `groups.adult_locked_by` (uuid, no foreign key, so the lock stays if that account goes).
- While `adult_locked_by` is set, turning it on is refused for everyone with 403 `a site admin
  turned adult content off for this group, so it can't be turned back on`. The update checks the
  lock in the same statement, so a race with the admin cannot slip past it. Owners can still
  turn it off (it already is). The answer's `locked` is read back from that same update
  (`RETURNING`), so it is never a stale value read before it.
- A site admin lifts a lock with `DELETE /api/groups/:group/adult/lock` (`lift_adult_lock`). It
  answers `{"adult": ..., "locked": false}` and tells the room the `adult` fact. 403 `only a site
  admin lifts the lock` for anyone else, owners included. It does not turn adult content on; an
  owner can do that afterwards. The manage dialog shows a `lift lock` button to site admins while
  the group is locked.
- An owner who is also a site admin turns it on and off like an owner, but turning it off still
  records the lock, like any site admin.
- Anyone else: 403 `only an owner changes this`.

Turning it off, by anyone, hides the sexual pictures already posted (see Hidden). The room's
members hear it as the `adult` fact (`{adult, locked}`), and `GET /api/groups/:group` says `adult`
and `adult_locked`. The page's switch is the `nsfw` row of the manage dialog's about tab
(ServerRoom.tsx `PrivacySection`, under `server privacy`), drawn for owners and site admins, with
an info button whose tooltip says what it does. When a change is not allowed, the switch is
disabled and a line under it says why (locked by a site admin, or site admins can only turn it
off). While it is on, the `server privacy` toggle shows private and is disabled; turning it off
shows the stored `public` again (`group-privacy.ts`).

While it is on:

- sexual pictures are accepted in the group's channels, marked `nsfw` and blurred (see Policy);
- the group is left off every list and search for anyone not in it, whatever its `public` says:
  `GET /api/groups` (the groups tab of the user settings) and `GET /api/explore` (`discover`,
  which the explore page, the home page's groups and the friends panel's search read). Members
  still see it in their own lists (`yours`). These two are the only api routes that list groups; there is no sitemap.
  Anyone with the address or an invite can open the room and join, as with a private group.
- the member list is not public, whatever `public` says (`moderate::roster_public`: public only
  when `public && !adult_content`). The room's `roster`, `GET /api/groups/:group/members` and
  `GET /api/groups/:group/members/:name` (`sees_roster`) answer it only to members and site admins.
  The group's emotes (`GET /api/groups/:group/emotes`) and the pictures, videos and voice messages
  in its channels do too (`media::access`: 403 `nsfw. join to see`).
  The room's `voice` (who is in which voice channel) follows the same rule
  (`moderate::sees_group`): `{}` for anyone else.
- the group's events topic follows the same rule, below.
- its badge is never worn on public surfaces. `groups::badges_of` (chat lines in every chat,
  chat.rs) and `groups::badges_by_name` / `badge_of` (the names on board posts, boards.rs, and a
  name's card, main.rs) skip groups with adult content on: a member whose primary group is one
  wears their next group's badge (primary first, then by join date), or none. `badges_named`
  (the inbox's channel rows, notify.rs) is only shown to members and still includes it.

### Who hears a group's facts

The events socket's `group:<name>` topic carries the room's facts (`groups::tell`: joined, left,
banned, held, unheld, owner, voice, the `adult` and `access` changes and the rest). The gateway lets a socket
hear it only while `moderate::sees_group` holds: the member list is public
(`roster_public(public, adult)`), or the socket's login is a member or a site admin. A guest or
logged-out socket only hears a public group without adult content. The events process reads
`ADMIN_NAMES` for this, the same way the api and the chat do (docker-compose.yml passes it).
A fact that names a channel kept to roles goes to fewer still (docs/groups.md "the facts").

A `watch` of the topic is always remembered, but the socket only joins the fan-out once the check
passes (`Gateway::regate`). The check runs again for every socket that asked for the topic:

- before the `access` (made public), `adult` and `joined` facts are sent, so a socket that no longer
  qualifies (adult content turned on) does not hear the fact, and someone who just joined does;
- after the `access` (made private), `left`, `banned` and `deleted` facts are sent, so the person
  leaving still hears their own fact, a page open on a group made private hears that it was, and
  nothing after it.

If postgres cannot answer, or the group is gone, nobody qualifies (fail closed) until the next
check. A site admin lifting a lock sends the `adult` fact too, so the check runs then as well.
The check and the fan-out changes are serialized by one lock, so a `watch` checked against the
old state cannot be added after the change's own check ran.

The group's own icon and banner are public kinds and stay blocked for sexual and graphic
pictures either way.

## Cloudflare CSAM Scanning Tool (a step for Billy)

1. Cloudflare dashboard → the zone → **Caching → Configuration → CSAM Scanning Tool**. Turn it on
   with Billy's email as the notification address, and accept the terms. Accepting them brings
   NCMEC reporting duties: a hit has to be reported to NCMEC by us (see the workflow below).
2. It only sees media that Cloudflare **caches**, which means **public** pictures: avatars,
   group pictures, emotes and about files
   (`public, max-age=86400`). The cache rules have to cover those paths, or nothing gets scanned.
3. Known gap, accepted: DM and group channel pictures are `private, no-store`, so the tool never
   sees them. That includes groups with adult content on. It also does not scan video.

## Rollback

Set `MODERATION_ENABLED=false` (or unset it) in `.env` and restart the api. The checks, the
count, the frame sampling, the `moderated` gate, and the
`uploads` rows all stop, and every upload is kept as before. Flags already set
stay: `nsfw` and `graphic` pictures are still blurred in DMs and groups, and the say still refuses flagged
pictures in groups without adult content. A group's `adult_content` stays
as its owner set it, so it stays off the lists, and an admin's lock (`adult_locked_by`) stays too
until a site admin lifts it (`DELETE /api/groups/:group/adult/lock`). To clear the flags too:
`UPDATE chat_images SET nsfw = false, graphic = false`. The migration is additive, so it can stay.

## Follow-ups (not in this PR)

- **CSAM-hit admin workflow:** keep the evidence for 1 year in a locked-down store, add a
  `csam_reports` row, delete the object and purge the Cloudflare cache, add a `site_bans` entry
  for the uploader, and have Billy file the NCMEC report.
- **A `Report image` button** on pictures, feeding the same admin queue.
- **Animated emotes on the page:** the api takes them, but the emote picker accepts no GIF and
  its crop dialog draws a still.
- **Blur polish:** a per-viewer "always show" setting, and blur in the pins list's full view.

## Pending Mod Guard sign-off

- Billy's calls to confirm: DM pictures are blurred, not refused; group pictures follow the
  group's adult content switch (off by default: sexual refused); violence/graphic in DMs and
  groups is only logged and blurred.
- Is 40 checks per uploader per 10 minutes right?
- Should a `sexual/minors` true get special handling (an alert, holding the evidence) before
  the CSAM workflow lands?
- How long to keep `uploads` rows, which include addresses.
