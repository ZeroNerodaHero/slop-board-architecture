# motion

What moves on the site, what it costs, and the rules that keep it cheap. `frontend/tests/cheap-motion.test.ts` reads the sources and fails on anything outside the rules; a new exception goes in one of its lists with a reason.

## the rules

- A movement changes `transform` or `opacity`, or a colour. A bar that grows is laid out at its new size at once and scaled from the old one, a thing that changes place is translated from the old place (`useFlip`). At rest nothing is left on the element.
- A transition names what it moves. `transition-all` is never used.
- What has to be laid out while it moves is short, contained, and stands in `MOVES_LAYOUT` with its reason.
- Nothing runs without an end unless it tells something: a wait, a recording, a download, a mood face. Such a movement stops when nobody sees it and goes on when somebody does.
- A loop that draws (a level, a sound's place) draws only when its picture changes and stops out of sight. No `requestAnimationFrame` loop waits for something: a `MutationObserver` or a `ResizeObserver` does.
- No `will-change` that stays on. Two exceptions: the about block in the hand, and the 6 px bar under the phone home's tabs, whose ends are drawn differently without its own layer.
- No blur on something that slides or scrolls, or on what lies over it: a blur of the page behind (`backdrop-blur`) is made again for every picture the screen shows while either of the two moves. A plain colour does the same work once. The blurs that are left stand in `BLURS` with their reasons.
- Under reduced motion nothing slides, grows or pulses.

## how an endless movement rests

- `infra/endless.ts` hears `animationstart` once for the whole page. An endless animation is watched by an `IntersectionObserver`: more than 100 px out of the window, in a folded panel or on another page of the phone's home it is paused. Back in sight it goes on at the place it would have had, so placeholders side by side keep pulsing together.
- The mood faces (`Mascot.tsx`) rest by the same rule with `data-off`, since each is made of up to ten small animations.
- Under a window, a drawer or a sheet everything endless on the page behind rests (`globals.css`, the rules on `html:has(dialog:modal, …)`). What is inside the window goes on.
- The browser stops all of them itself in a hidden tab.
- An endless animation of `transform` or `opacity` runs beside the page's own work. But React listens for `animationiteration` on every root and portal, and while anybody listens the browser wakes the page at the end of every loop: 40 times a second for five mood faces. Nothing here uses that event, so `infra/loop-ends.ts` drops the listener before React starts. An `onAnimationIteration` would never be called.
- `infra/draw-loop.ts` is for what a script draws: `drawWhileSeen(el, draw)`. `draw` says whether the picture changed. After 15 draws without a change it looks 16 times a second instead of 30, and out of sight it stops.

## moving pictures behind a window

A gif or a moving webp costs more behind a window than without one: the window blurs and dims the page, so every new frame of every picture makes the browser blur the page again. So they hold still while a window, a drawer or a sheet covers the page, and go on when it closes. The code is `infra/held-pictures.ts` (when), `infra/still-frame.ts` (how) and `infra/moving-pictures.ts` (which pictures move).

- **When.** The same rule as for endless animations: `html:has(dialog:modal, [data-drawer-open], [data-sheet-open])`. That rule also starts `page-covered`, an empty and paused animation, so `animationstart` and `animationcancel` say when the page is covered and nothing watches the page the rest of the time. With one window over another, only what is inside the top one moves.
- **Which.** Pictures and backgrounds in sight, by an `IntersectionObserver`. A still picture is left alone and remembered, so a page of still pictures gets nothing. Chromium reads the first 64 bytes out of its cache (`only-if-cached`, never the network; a gif up to its second frame). WebKit compares the frame on screen with the first one, at most three times.
- **How.** The picture wears a still copy of itself as `content` (`background-image` for a background). Up to six are copied at once, or 2 million pixels: one after the other took two seconds for 14 pictures on a slow processor, each stopping at its own time. A copy has at most 1.5 million pixels, is decoded before it is worn, so nothing flashes, and is thrown away when the window closes.
- **WebKit** holds the frame on screen, because `createImageBitmap` of an `<img>` gives that one. While the copy is made the picture may move on: then a second copy is made, and if that one is late too it is worn all the same, and changed for a copy of the frame that was on screen just before. That frame is taken before the copy is worn, never after: WebKit throws the frames of a covered picture away, and the next take decodes it from the start. A picture that is not drawn rests by itself, so it goes on from there. A background is held the same way, through an `Image` with the same address: while the page shows a picture, WebKit gives that one, with the frame on screen, at once. The `Image` is `loading="lazy"` and never put on the page, so when the picture is not there (still on its way, or failed) it asks for nothing; it is looked for again a few times while the window is open. Do not read it with `fetch` and `only-if-cached`: WebKit on Linux then goes to the network, and a private window on a Mac finds nothing.
- **Very large pictures in WebKit** (more than 1.5 million pixels; about pages keep pictures of up to 4096 px a side in full size). Every take of such a picture is decoded and read at full size, 20 to 300 ms each. Six of them on one page stopped it for up to 1.1 seconds. So they go one at a time with a pause for a frame between two takes, and make one try instead of two: a look, the copy, the check, then only the check again as the second copy. Do not take them smaller with `resizeWidth`, and do not compare them on a canvas without `willReadFrequently`: both give other pixels, and still pictures then count as moving.
- **Chromium** holds the first frame, for a background from a cache-only read of the file: canvas, bitmap, WebGL and video frame all give only that one. A picture whose first frame is one plain colour or empty keeps moving, or it would look like a hole. Afterwards a picture goes on where it would have been without the window. An svg filter with the picture as its `feImage` shows the frame on screen, but it flickers between two frames as soon as another picture on the page moves, and large ones were drawn by half. Do not try it again.
- **Other browsers** keep moving.

`test/held-pictures.js` checks it on a thread, a board and an about page, on a computer and a phone, in both engines.

## what stays laid out, and why

| what | why |
| --- | --- |
| the desktop sidebar's width | it opens over the page in 100 ms. Its inside has a fixed width, so only the edge is laid out |
| a folded list in the sidebar | the lists under it move up; contained in the sidebar |
| the phone chat's and the phone sheet's height | the text box and the foot have to stay at the bottom |
| the previews under the picture viewer | the one you go to grows; each stands alone |
| the rings around an upload and in the update window | one small drawing, only while something is on its way |
| the dots of the password steps | three dots of 6 px, once per step |

## where a blur is left, and why

| what | why |
| --- | --- |
| the page behind log in, a profile, settings and the update window | the window stands still and the page under it rests |
| the small pills over a picture or a video's still, and on the big card of the groups page | a few small boxes that go along with their picture. The controls of a playing video stand under it, not on it |
| a picture that is covered until you press it | the picture itself is blurred, once, and then moved along |

The strip beside the phone's account page was the page blurred by 3 px, and the blur was made again on every frame of the slide. It is the page itself now, sharp, under a black shade of 35% that lies still over the whole screen and fades by `opacity` alone.

Looked at and kept: the dim behind a window changes its background colour, not its opacity, because Safari takes the tint of its bars from it (`tests/scrim-tint.test.ts`). The shade beside the account page may fade by opacity because its black is see-through to begin with: Safari reads that colour and leaves its bars light. The performance overlay counts frames, so it has to run per frame; it is off unless switched on. Dragging near an edge scrolls per frame until the release.
