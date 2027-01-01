# media skeletons in chat and dms

## root cause

A chat picture was only ever a bare id (`images: ["<uuid>"]`), in redis, in the archive, in dms and on the wire. Nothing anywhere knew its width or height, so `ChatImages` drew a plain `<img>` with only `max-h-[7.5rem]` / `max-w-full` (and `w-full max-h-[320px]` in a bubble). Before the bytes decoded the img was 0 px tall: the line showed its words, then the picture popped in and pushed everything down. Three things made it worse on a quick group switch:

- `loading="lazy"` and `decoding="async"` on a freshly mounted `<img>` (the virtualized list remounts every row on a switch), so even a picture in the http cache painted a frame late.
- sealed (shield) media showed a one-line `PLACEHOLDER.pending` note while it decrypted, then swapped to the picture or video at its real size.
- `sealed-urls.ts` revoked a decrypted blob url the moment its line unmounted, so switching away and back decrypted it again and showed the note again.

Videos and link cards were mostly fine already (the api stores a video's size, and a link card is a fixed `aspect-video` box), but the video frame still changed shape when its poster loaded for old rows, and a link card lost its picture area when the picture failed.

## what changed

### sizes are stored

- `chat_images` has nullable `width` and `height` (`api/migrations/0001-baseline.sql`).
- `chat_images::store_checked` reads the size of the webp it stores (`pictures::dimensions`) and writes it with the row. That covers chat pictures and video posters. `POST /api/chat-images` also answers `{ id, width, height }`.
- old rows backfill themselves: the first time `GET /api/chat-images/:id` serves a row with no size it reads the size from the bytes it is already sending and writes it in the background. Until then the frontend uses a fallback box (below).

### sizes ride with the line

A line carries `sizes: { "<picture id>": [width, height] }`, only for its own pictures, and leaves the field out when it has none.

- group chat live: `accept` looks the sizes up once and writes them to the redis entry as `dim` (json); `line_from` reads `dim` back, so the room's fan-out frames have them.
- group chat history, search, pins, mod views: `chat::with_sizes` fills any picture still missing a size with one `chat_images` query per page. `with_faces` calls it, so every path that already loads faces gets sizes; `history::json_lines` and the search hits call it directly.
- dms (unsealed): history and search pages go through `dms::with_sizes`; a send answers with them; the live `dm` event carries them as a `sizes` field on the events stream.
- the frontend validates them in `fromWire` and `dm-atoms` `plainLineOf` (`picture-size.ts` `sizesOf`). A picture the sender just uploaded gets its size from the upload answer (or `createImageBitmap` on the compressed blob), so the pending echo is sized too.

### sealed (shield) media

The size belongs inside the encrypted inner message, so the server never learns it. The `MediaRef` in the inner payload already had optional `w`/`h` and `sealPicture` already filled them from the media check's `meta`; it now measures the checked bytes itself when the check did not say. `shown.ts` `mediaOf` turns those refs into the line's `sizes`. Videos keep using the inner video's `w`/`h`.

While a sealed part decrypts, a `SealedMedia` with `shaped` renders its children inside `MediaPending`: `ChatImages`, `ChatVideoPlayer` and `LinkEmbed` draw their final boxes as skeletons and load nothing. A decrypted blob url is now kept for `SEALED_GRACE_MS` (60s) after its last line unmounts, and `SealedMedia` starts as `ok` when every part is already open, so a quick switch back shows the picture at once.

### one component draws it

`shared-components/MediaBox.tsx` is the one place a chat picture is drawn: chat pictures (single, mosaic, in a bubble), video posters, link card pictures and emotes.

- the box: `boxStyle` (in `infra/picture-size.ts`) gives `width` + `aspect-ratio` (+ `max-width: 100%` so it shrinks on a phone) from the stored size, scaled down into the slot's max (`448x120` single, `256x80` small, `240x320` in a bubble, never scaled up). With no stored size it uses a 4:3 fallback filling the max box, and the picture sits in it with `object-cover`, so nothing moves when it loads. Mosaics, video frames, link cards and emotes already had a fixed box; there `MediaBox` fills its parent.
- the skeleton: a flat `bg-backgroundTertiary` tile in the box, clipped by the slot's own shape class (`rounded-card`, `rounded-emote`), with `motion-safe:animate-pulse`. No gradient, shadow or ring.
- the fade: the img sits over the tile at `opacity-0` and goes to `opacity-100` with `transition-opacity duration-150`.
- the small copy: a picture drawn in a small box asks for a small copy of itself (`?thumb=`, `infra/small-copy.ts` and `copyOf` in `infra/thumb.ts`), never one with fewer points than the box has dots. with one dot per point that is the 320 copy where it is large enough, on a sharper screen the 816 one, and the full picture where no copy is enough. no picture is fetched in two sizes when its shape is known: a card brings the shape of its picture (`thumbAspect`), a post that of each picture, an about page the sizes of its pictures (`sizes`), and with it the page knows before it asks whether the copy is enough. a chat picture of unknown shape is looked at in the 816 copy first, which is drawn if it is large enough; if the original came in its place, because it is smaller than the copy, it stays and nothing more is fetched. an about picture of unknown shape is fetched whole, once. a copy that fails gives way to the full picture, and only that one is waited for. a box that grows keeps its copy until the larger one is there. the viewer, the download and the copy button use the full picture; while it loads the viewer shows the copy the row has. sealed pictures (`blob:`) and sensitive ones shown by a press (`?show=1`) have no copies. rows of a thread, pinned messages, both bulletins and the about page (`PlainPicture`, `useBackdrop`) follow the same rule.
- an error: a flat `RiFileDamageLine` centered in the same box, no words (an emote keeps its `:name:` as sr-only text). `ChatImages` still asks why (`whyGone`) and swaps in the sensitive or removed card at the same box size.
- a failed picture comes back: `infra/lost-pictures.ts` holds one entry per address that a box on screen still shows broken, with the growing waits of `ask-again.ts`. each step looks at one address only (`HEAD`), the one tried least. no answer, a 429 or a 5xx ends the step there, so a server that is down gets one small request per tab and step however many pictures are broken. once it answers, the others load at once; an address that failed again after that gets its own look first. any other 4xx is final: the picture is gone and the box hears `onError` once more, so the row asks why. an address is tried 8 times, then once more for every return of the tab, the network or the link. the mark stays drawn until the picture is loaded and then gives way in one frame, in the same box. only addresses under `/api/` are asked for: a sealed picture (`blob:`) and another site never are, and the picture of a link card is our own stored copy, so the linked site hears nothing. an entry ends with its last box and with the account, and nothing is asked while the page is unsure who is signed in. the blurred copy behind a video and the poster of a video link wait the same way (`usePictureBack`). faces, group icons and group banners are plain pictures without a box (`shared-components/PlainPicture.tsx`) and wait the same way: a healthy one holds one empty state and nothing else, a lost one stays drawn as the browser draws it (a card of the phone's home shows the drawn wall), and with a `srcSet` the size the browser picked is the one that is asked for. an address that was refused for good is not looked at again when its row is drawn anew. everyone may see these pictures and those of an about page, so their entries stay when the account is left: the same waits go on for whoever looks next, once the page is sure who that is. the emotes of the picker, of the list while typing, of reactions, of the emote card and of a group's emote settings and the small pictures of the phone's pins are plain pictures too, with `forAnyone={false}`: their waits end with the account, like those of an emote in a message. the picture of an about page is a plain picture too, but stands between the owner's texts and can stretch its cell, so it comes back in the box its mark had (`keepsShape`) and the page does not move, after a log out too; the next visit draws it as usual. the lead pictures of threads on home, boards and lists wait here too, through `app/board/lost-picture.ts` (`frontend/tests/lost-pictures.test.ts`, `test/picture-again.js`).
- the cache: `infra/media-cache.ts` keeps the last 400 loaded urls with a live `Image` each, so the decoded picture stays in the browser's memory cache. A `MediaBox` whose url is in it starts loaded: no skeleton, no fade, `loading="eager"`, `decoding="sync"`, so the words and the picture of a line paint together after a switch.

Scrolling stays pinned because a reserved box never changes height when the picture arrives; `useBottomPin` still resticks on image load and on `MEDIA_SIZED` as before.
