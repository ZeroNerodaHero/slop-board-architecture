# videos

every new video, on a board (new thread, reply) and in a chat (group, direct message, and a private one where media is on), is made into one kind of file: an mp4 of H.264 (8 bit, yuv420p) and AAC, its index at the front. `api/src/video_convert.rs` makes it, `api/src/chat_videos.rs` checks the upload before and runs ffmpeg, `api/src/late.rs` keeps the page waiting. videos posted before 2026-12-25 are as they were.

## what is taken

| | |
|---|---|
| file | mp4, mov, m4v, webm |
| picture | H.264 or HEVC, 8 or 10 bit, HLG, PQ or Dolby Vision with one of those under it (what an iPhone writes); VP8 or VP9 in a webm. up to 4096x2304 |
| sound | AAC, ALAC, plain PCM, or none; Opus in a webm. an iPhone's spatial track is left out, the plain one next to it is kept |
| boards | 25 mb and 2 minutes |
| chats | 10 mb and 30 seconds |

refused with: `not an mp4, mov or webm`, `can't use that kind of video` (prores, av1), `can't use that video's sound`, `no video in that file`, `video too large. 4k at most`, `that video needs another file`, `could not tell how long that video is`, `could not read that video`, `that video took too long to convert`, and the size and length words.

## what is done to it

1. the file's own header is walked by our code (`probe`): container, codecs, length, and whether a track points at another file. nothing has run yet.
2. ffprobe, the demuxer named, local files only, references to other files off: codecs again, picture size, length by the packets.
3. H.264 that every browser plays (8 bit, 4:2:0, baseline to high, not HDR) is put in a new mp4 as it is (`repacked`). if the length allows it, it is also encoded, and that one is kept only when it is at least 15% smaller (`made smaller`). for a video over 8 seconds two samples of 2 seconds say first whether that is worth it, and the whole try has 90 seconds.
4. anything else is encoded (`converted`), in 10 minutes at most.
5. an encode is x264, preset medium, crf 21, 2 threads. same width, height and frame times (an uneven frame rate stays uneven), turned upright, an odd side loses one line.
6. HLG and PQ colours become BT.709 with a table (`light_table`): the light of paper white (203 nits) lands near white, brighter light is rolled off, black stays black. debian's ffmpeg has no `zscale`, so the table is made here.
7. an encode may use twice the bits of the upload's busiest second and never more than fits the size limit, so what is kept is never refused for its size.
8. all metadata, chapters and extra tracks go: place, camera, time.

two run at once on a machine, over all its apis (`machine_turn.rs`), at the lowest priority with a memory and a cpu limit. the others wait up to 10 minutes. it stops when the sender leaves.

each job works in a folder of its own, `chat-video-<id>` in the temp folder, and removes it when it ends. an api that is killed cannot, so one that starts removes the folders left there. it takes only folders with such a name that are its own user's, never a link, that nothing has written to for an hour, and whose `held` file nobody holds a lock on: a running api keeps that lock for as long as the job lasts, so several apis may share a temp folder. a folder without a `held` file, made before 2026-12-26, stays.

## the page while it waits

cloudflare drops a request that says nothing for 100 seconds, and the page gives up after 180. so the page asks for a late answer (`x-late-ok: 1`): after 5 seconds the api answers 200 with `x-late: 1` and sends a space every 10 seconds, then `{"status":201,"type":"application/json"}`, a line end and the real body. an old page does not ask and gets the plain answer.

an api that a deploy replaces has 48 seconds to finish. a conversion that takes longer is cut off: the page has heard `x-late` and then loses the line. it sends the same video once more by itself (`againIfCut` in `api.ts`), still saying `converting...`, unless the video was taken out or the account changed. on a board (`upload-once.ts`) that holds while writing and after post, with a fresh human check for the second try when signed out, and a draft that is thrown away stops it too. a line lost before `x-late`, a 524 or 180 silent seconds is never sent again by itself. chrome tells a page nothing of an answer whose kind it still guesses, so the late answer says `x-content-type-options: nosniff`. the api that was cut off holds its place among the two for up to 30 seconds more, so the second try may wait that long before it starts.

the picked video says how far the upload is (`42%`), then `converting...`. post waits for it, as for a slow upload. a refusal is said in the words above and the text stays.

## why the video is converted before it is posted

the other way, posting the repacked video at once and swapping in the smaller one later, is not safe under one id: browsers and the edge keep a board video for an hour with no etag, and a player asks for it in parts, so a player open during the swap would mix two files. uploads start when the video is picked in a chat, and with the draft's autosave on a board, so most of the time passes while the words are typed.

## why H.264

it plays in every browser and on every phone still in use. measured on 1080p clips sent as HEVC, 10 seconds (5 for the last two), quality is VMAF against the upload (above 95 nobody sees a difference, 100 is the same), time on 2 threads of a github runner:

| clip | upload | H.264 crf 22 | VP9 crf 30 | AV1 crf 30 |
|---|---|---|---|---|
| outdoors, camera moving | 10.9 mb | 9.1 mb, 95.4, 20 s | 7.8 mb, 94.9, 51 s | 4.7 mb, 95.4, 23 s |
| dark with grain | 10.6 mb | 4.3 mb, 91.8, 19 s | 2.5 mb, 90.5, 55 s | 1.3 mb, 91.2, 16 s |
| water, the worst case | 12.4 mb | 27.5 mb, 92.7, 30 s | 36.3 mb, 97.5, 68 s | 24.9 mb, 96.8, 41 s |
| fast motion | 4.5 mb | 7.1 mb, 99.9, 12 s | 6.9 mb, 100, 25 s | 5.2 mb, 99.9, 13 s |
| screen recording with text | 10.1 mb | 6.3 mb, 98.6, 7 s | 8.8 mb, 98.8, 19 s | 7.0 mb, 99.0, 31 s |

AV1 is the smallest, but safari plays it only on an iPhone 15 pro or newer. VP9 needs a recent iOS, takes two to three times as long and is hardly smaller. keeping a second copy for those who can play it was ruled out.

## what comes out

the api's own code with debian's ffmpeg, on github runners, board limits:

| clip | before | after | quality | time |
|---|---|---|---|---|
| outdoors, HEVC, 10 s | 11.1 mb | 11.4 mb | 96.1 | 22 s |
| dark with grain, HEVC, 10 s | 10.7 mb | 5.8 mb | 92.5 | 16 s |
| fast motion, HEVC, 10 s | 9.4 mb | 14.9 mb | 100 | 26 s |
| water, HEVC, 10 s | 12.1 mb | 22.9 mb | 89.6 | 20 s |
| screen recording, HEVC, 5 s | 7.1 mb | 7.8 mb | 98.7 | 7 s |
| screen recording, H.264, 5 s | 8.4 mb | 3.8 mb | 98.7 | 4 s |
| fast motion, H.264, 10 s | 19.9 mb | 15.0 mb | 100 | 36 s |
| water, H.264, 10 s | 21.3 mb | as sent | same | 10 s |
| HDR 1080p, HEVC, 10 s | 11.0 mb | 13.3 mb | | 20 s |
| HDR 4k, HEVC, 8 s | 21.0 mb | 22.6 mb | | 55 s |
| HDR 4k 60 fps, HEVC, 4 s | 20.4 mb | 21.5 mb | | 54 s |
| 1080p HEVC, 30 s | 24.4 mb | 24.0 mb | | 60 s |
| 1080p HEVC, 2 minutes | 24.4 mb | 24.2 mb | | 139 s |
| two of 30 s at once | 23.7 mb each | 24.0 mb each | | 74 s each |

an HEVC video may grow, because HEVC is the tighter codec: from nothing to 60% here, 90% for the water, which hits the size limit and loses some detail. a 4k video near 2 minutes would need more than the 10 minutes, but one that long does not fit in 25 mb at a phone's settings.

## how long a phone's video may be

at an iPhone's own settings, by its size (apple's figures for a minute of video):

| recorded as | in 10 mb | in 25 mb |
|---|---|---|
| 1080p 30 fps, HEVC (60 mb a minute) | 10 s | 25 s |
| 1080p 30 fps, H.264 (130 mb a minute) | 4 s | 11 s |
| 4k 30 fps, HEVC (170 mb a minute) | 3 s | 9 s |
| 4k 60 fps, HEVC (400 mb a minute) | 1 s | 3 s |
