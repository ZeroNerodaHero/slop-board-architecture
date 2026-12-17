# voice

the voice sfu for group voice channels and dm calls. no decode on the media path. no redis, no database.

- websocket on `VOICE_WS_PORT` (7881) at `/ws`, `GET /health` on the same port (caddy publishes only `/ws`, as `/voice`)
- media on udp `VOICE_UDP_PORT` (7883), advertised as `PUBLIC_IP` (this port is published on the host; it must match inside the container)

`src/voice.rs` is the server. a page brings a grant from the api's join route, and the box redeems it once with the api for who and which room (`<server>/<channel>`); it tells the api `attached`, `left` and a beat every 15s so the api knows who is in voice. a room has 16 seats; each person's offer is one sending audio m-line (their mic) and up to 15 recvonly ones (the others), and joins and leaves swap tracks with `replace_track`, so nobody renegotiates for them. a seat may also show a camera and a screen (VP8): the page offers again to send or to see more, and a picture new to a viewer asks its sender for a keyframe. at most 64 voice peers per address.

`src/media.rs` is the codecs (opus with dtx and fec, vp8) and the interceptors. `src/limits.rs` is the per-address rate limit. `src/timings.rs` is the timings on `:9300`.

env: `API_URL` (`http://api:4000`) and `VOICE_SECRET`, the same secret the api has; with it empty every join is "voice is not open". `VOICE_DEV_OPEN=1` also takes the spike's `{room, user}` join from anyone (`test/voice-spike.js`).

run it locally: `VOICE_DEV_OPEN=1 PUBLIC_IP=127.0.0.1 cargo run -p voice`.
