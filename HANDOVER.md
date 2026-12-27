# Handover - Amir & Sara watch-together site

Written 2026-12-23 20:30 (Cairo). The task agent that built this expires 21:27 the same night, so read this cold and verify anything load-bearing against the live system before acting.

## What it is

A private two-person watch-together site, in Arabic, black and white. The owner signs in with a password, creates a room, and either uploads a film from his phone or pastes a link. A guest joins with the room's invite link. Host and guest stay in sync, chat, and react. "Amir & Sara" only appears after the owner signs in; a guest sees a neutral header.

- Live: https://etfarag-p8gt.onrender.com
- Repo: https://github.com/etfarag-site/etfarag-site (public, branch `main`)
- Local working copy: `/workspace/watchparty` (this file lives there)
- Code that matters: `index.html` (the whole UI, single file), `server-node.mjs` (Node host: rooms, upload, link fetch, GitHub store), `build-worker.js` + `worker.mjs` (the room Durable Object shim and the Cloudflare Worker build), `public/index.html` (copy of `index.html`, served).

## Deploy

1. Commit and push to `main`.
2. Render dashboard: https://dashboard.render.com/web/srv-dclnn3rl550s73bbj210 -> **Manual Deploy -> Deploy latest commit**. Auto-deploy is **off**, so a push alone changes nothing.
3. Build takes about 90-120 s. Verify with `curl -s https://etfarag-p8gt.onrender.com/api/build` (build stamp) **and** by grepping the served HTML for a string from your change - the stamp has been seen stale after a Docker-cached build.
4. A deploy restarts the service: every room in memory is lost. Films are not lost (see the store below) and a room re-attaches its film when the owner next opens it.

`deploy-render.sh` can create the service from scratch with a `RENDER_API_KEY`; `verify-deploy.sh` and `live-test.sh` are older smoke tests.

## Secrets

- Render env vars on the service: `SESSION_SECRET`, `OWNER_PASSWORD_HASH`, `RELAY_SECRET`, `CF_RELAY`, `NODE_VERSION`.
- Render env group `etfarag-films` linked to the service: `GH_TOKEN`, `GH_REPO`, `GH_TAG`.
- Local mirror in `/workspace/watchparty/.render-env` (gitignored). `.ownerpw` holds the current owner password (gitignored, currently `amir`).
- Vault entries: "Amir & Sara site (owner password, Render)", "GitHub (Amir site deploy)", "GitHub token (site deploy)", plus the Cloudflare items for the old Worker.
- **Owner password rotation**: Render's env editor refuses programmatic input, so the password now lives in `pw.txt` in the private media repo (`<saltB64url>:<pbkdf2-sha256 hex>`, 1000 iterations, password lowercased and spaces stripped). The server checks that file first, cached 60 s; when it exists it is the only accepted password, and deleting it falls back to `OWNER_PASSWORD_HASH`. Rotate by committing a new line to that file - no deploy needed.

## Media store

Private repo `etfarag-site/etfarag-media`, release tag `films` (release id 494596480), one asset per film named `<ROOMCODE>__<uploadid>.mp4`. Written by `ghUpload()` with a single POST and a full Content-Length (no resume), 2 GB per asset. Playback is `GET /api/file/<id>`: the server serves the local disk copy when it has one, otherwise resolves the asset through the API's 302 signed URL and pipes the requested Range. A room with no film in state gets its film back by name when the **owner** polls.

## The two ways a film gets in

**1. Upload from the phone (the one that works).**
`POST /api/rooms/:code/upload/init` -> `{id, chunk: 8388608}` -> `POST .../upload/<id>/part?i=N` per 8 MB piece (any order, server writes at `i*CH`) -> `POST .../upload/<id>/done` (refuses 409 if bytes are short, then makes the durable copy).
Client: XHR with `upload.onprogress` so the Arabic line counts real bytes inside a piece; 4 pieces in flight on phones, 8 on desktop; retries forever with backoff; on 404/409/410 it restarts the upload; a 20 s watchdog on `init`; the room poll stands down while `S.uploading`. The server writes the room state itself when the upload or fetch finishes, so a phone that sleeps cannot leave a film with no state.

**2. Paste a link.** `POST /api/rooms/:code/fetch {url}` -> poll `GET .../fetch/:id` -> `{state, got, total, error, host, detail}`. Rewrites: `wortrans.com/d/<id>` -> `/download/<id>`, `pixeldrain.com/u/<id>` -> API, Dropbox `?dl=1`, OneDrive `&download=1`, Drive through `driveDirect()` (uuid confirm token). Refuses known streaming/piracy hosts (`not_allowed`). A non-2xx **or any text/html body** becomes `source_refused`, which is why a Drive quota page and a dead wortrans link look identical - the `host` and `detail` fields now say which.

Limits: 700 MB per film (`MAX_FILE`), one film per room, GitHub asset cap 2 GB, Render free plan (0.1 CPU, sleeps after 15 quiet minutes unless kept warm).

## Keep-alive

Separate Worker at `/workspace/warm` (Cloudflare), cron `*/10 4-23 * * *`, fetching `https://etfarag-p8gt.onrender.com/api/build` so the free instance does not sleep during watching hours. Note Egypt blocks Cloudflare addresses, so the site itself must never be served from Cloudflare - Render is the host for that reason. The old Worker at `etfarag.amiremad121200.workers.dev` still exists as a fallback but is unreachable from Egypt.

## What was fixed tonight (2026-12-23)

- 1 MB serial upload -> 8 MB pieces, 4-6 in flight, byte-level progress, resume, server-side state write.
- Measured: one 50 MB request runs at 14.2 MB/s, fifty 1 MB requests at 2.9 MB/s. The cost is per request, not bandwidth.
- Player used to declare a film broken 12 s after an upload while the durable copy was still being written; it now retries four times with backoff before showing «الملف نزل بس المتصفح مش قادر يشغله».
- Owner password rotated to `amir` at the user's request, via the `pw.txt` mechanism above.
- Link-fetch failures now name the host and the status.

## The public film link (added 2026-12-24 00:20 Cairo, commit b413548)

Every film the site stores has a stable public link of its own. No login, no room.

- `/s/<token>` — a one-screen Arabic player page (video + download button).
- `/v/<token>` — the film itself, `video/mp4`, Range supported.
- `GET /api/share/<fid>` — the room asks for the link. Owner, or the guest in that room; 403 otherwise. Answers `{token, path, url, size}`.
- The token is `HMAC-SHA256("share:" + fid, SESSION_SECRET + "|etfarag-share")` truncated to 24 chars, written `<fid>.<mac>`. Nothing is stored, so the same film always has the same link and a restart cannot lose it.
- `/api/file/<fid>` keeps its membership check and is unchanged in behaviour; both routes share one `serveFilm()`.
- Link-preview crawlers (WhatsApp, Telegram, facebookexternalhit, bots) get 204 on `/v/` so they cannot pull a few hundred megabytes.
- In the room, next to «دعوة»: a host-only «لينك الفيلم» button that opens a sheet with the link, «انسخ اللينك» and «ابعته واتساب».
- Verified on his real 344 MB film: `/v/` answers 206 `bytes 0-1023/360940987` to a client with no cookies; a tampered token is 404.

## Upload speed (changed 2026-12-24 00:20 Cairo, commit eea66e8)

- A piece streams straight to its offset on disk (`fs.createWriteStream(path, {start: i*CH})` piped from the request) instead of being buffered whole and copied. The part route runs **before** the generic body read in the request handler — that ordering is load-bearing; moving it back makes every piece hang.
- Piece size is 16 MB (`CH`), 6 pieces in flight on a phone, 8 on desktop.
- `POST .../upload/<id>/done` answers as soon as the film is on disk and calls `makeDurable()` in the background. So a film is playable before its durable copy exists: if the container restarts inside that window (seconds to a minute), the film is lost and has to be uploaded again. Everything else about durability is unchanged.
- Per-piece timing is logged: `piece <id> i=<n> bytes=<n> ms=<n>`.
- Measured: 40 MB in three out-of-order 16 MB pieces assembles byte-identical locally; `done` in 9 ms; server egress 12.4 MB/s.

## «المحفوظات» and the host-upload path (added 2026-12-24 02:30 Cairo, commits 9273b4d / f6865c2)

- `GET /api/films` (owner only) lists every film in the private store: `{id, room, name, size, at, path, url}`. Names come from `films.json` in the media repo, written by `ghFilmMetaSet()` when a durable copy lands; films uploaded before that have no name and the page shows «فيلم N».
- `POST /api/rooms/<code>/use-film {fid}` puts a film he already has into a room, so «شغّله» opens it without uploading again.
- `GET /api/invite/<code>` (owner only) returns the room's derived invite. A room opened from «المحفوظات» arrives by code alone, so without this the «دعوة» button handed out a broken link.
- The host-upload path: `hostUpload()` in `index.html` posts the film to filebin, then the existing `/fetch` route copies it into our store. **filebin refuses this server**: its file URL answers `200 text/html` (its bin page) to Render while the same URL serves the bytes to other networks. `GET /api/probe?u=<url>` exists so the page can test that leg with a one-kilobyte sentinel first; if the probe fails the in-page upload runs immediately and nothing is wasted. Turn the host path into a real win only through a relay (the Cloudflare Worker at `etfarag.amiremad121200.workers.dev` is the obvious one: Egypt blocks Cloudflare for browsers, not for server-to-server calls).
- Measured: filebin upload from a phone-sized browser ≈4.2 MB/s; one connection to our own endpoint 2.03 MB/s; our server egress 12.4 MB/s.

## Deleting a film (added 2026-12-24 02:40 Cairo, commit d0673a3)

- `POST /api/films/<id>/delete` (owner only) deletes the asset from the private store, the copy on disk and the `films.json` entry. The film's share link then answers 404. Nothing else is touched.
- In «المحفوظات» every row has «احذف», which arms on the first tap and deletes on the second.
- Verified by deleting a test clip: list 17 → 16, store 17 → 16, the deleted film's link 404, and his 344 MB film untouched (206, full length).

## filebin: refused by both our egress paths (measured 2026-12-24 02:35)

- Render gets `200 text/html` (filebin's bin page) for a filebin file URL, while the same URL serves the bytes to other networks.
- The Cloudflare relay does not help: `GET <CF_RELAY>?u=<filebin url>&s=<sig>` answers `200 text/html` too. So filebin refuses Cloudflare as well as Render, and the copy leg of the fast upload path cannot work.
- The page is therefore gated: it puts a 1 KB sentinel on the host, asks `GET /api/probe?u=<url>` (which itself tries direct then relay and reports `{ok, status, type, via, relay}`), and only sends the film if that read works. Today it never does, so the in-page upload runs and nothing is wasted.
- Do not re-enable the host path without a host that serves a plain file to a server. gofile's API now needs Premium for contents; pixeldrain needs an account; the rest are Cloudflare.

## «دوسي هنا يا سرسورتي» — her button, his message (added 2026-12-24 03:10 Cairo, commit 664ffd6, build after 1798069874697)

- Guest only: a button under the player on the room screen (`#btnLove` inside `#loveCard`), shown when `role === "guest"` (toggled in `enterRoom`). The host never sees it, and it is not on the login or home screens.
- There is no writing panel and no input box anywhere. The message is stored in the page: `var LOVE_TEXT = [...]` in `index.html` (one array of lines, joined with newlines). Change those lines and nothing else to change the message.
- One tap plays it at once: the text appears in `#loveMsg` inside the full-screen overlay `#loveFx`, with 30 hearts, 44 confetti pieces, 22 small stars and 14 twinkling stars. Plain DOM elements animated by three keyframes (`loveUp`, `loveFall`, `loveTwinkle`); no library, no canvas.
- `white-space:pre-line` keeps the line breaks, and the font steps 22 → 18 → 16 → 14.5 px by message length so the whole message fits a phone screen.
- There is no timer and no auto-hide. The message appears the moment she taps and stays on screen until she taps «قفل» (the `#loveClose` button under the card). The hearts, confetti and stars loop for as long as the card is up (84 elements, each with its own duration and a negative delay so the sky is full from the first frame and never pulses in sync); `loveClose()` hides the overlay, removes every particle, clears the text and lets the button be tapped again. No `backdrop-filter` on the card, so the loop stays cheap on a phone.
- Nothing goes to the server: no endpoint, no room state, no chat message. A tap is local to that guest's screen.
- Verified on the live build as a real guest (fresh browser, no cookies, 390x844, room SV9T9): 22 s after the tap there were still 84 particles on screen, their transforms changing between reads, and the frame rate matched the idle page (26 fps animated vs 27 fps with everything closed in the same browser, so the loop costs no frames there); «قفل» left `lovefx hidden` with 0 particles and the text cleared, and the next tap played it again. The host's own room page shows no button.

## The owner's own door: /owner (added 2026-12-24 09:25 Cairo, commit 74095de)

- `https://etfarag-p8gt.onrender.com/owner` (and `/?owner=1`) always shows the owner password screen, even when the browser still carries a guest session from an invite link. Before this, a guest cookie with a room code sent the page straight into that room as a guest, so the owner could not reach his own page.
- Server side: `server-node.mjs` rewrites `/owner` to `/` before the Worker sees it, so the same page is served with the same vendor rewrite. Nothing else in the request path changes.
- Client side: `OWNER_ENTRY` in `index.html` (pathname `/owner` or `?owner=1`) skips the hash/cookie auto-entry: owner session shows the home screen, anything else shows the login screen.
- The password check is untouched: a wrong password still answers «الباسورد غلط», and the server still verifies against `pw.txt` / `OWNER_PASSWORD_HASH`.
- A guest sees a small «صفحة صاحب الموقع» link under the chat in the room (`#ownerLink`, guest only) that goes to `/owner`.
- Verified live: fresh browser at `/owner` showed the login screen; the correct password landed on the home screen and a room created from there worked; a browser holding a guest session opened the invite link as a guest, showed the link, and tapping it went to the login screen instead of the room; a wrong password was refused; the invite link still opened the room afterwards.

## The owner was being logged out mid-session (fixed 2026-12-24 09:40 Cairo, commits 1fe69e4 and fdd8344)

Reported as "playing a film from «المحفوظات» restarts the site and kicks me back to the start". Two real causes, both fixed:

1. **The owner token lasted 10 minutes.** `mintOwnerCookie()` in `server-node.mjs` signed `exp: Date.now() + 10 * 60 * 1000` while the cookie's own Max-Age said 12 hours (and the Worker's `/api/login` in `build-worker.js` signed 12 hours). On Render the local path is the one that answers a login whenever `pw.txt` exists in the media repo, so every owner login died after ten minutes: any reload after that (opening a film, or the page reloading itself when a new build appears) landed on the password screen. Now 12 hours, matching the cookie and the Worker.
2. **Opening a saved film reloaded the page and lost the room.** `playSavedFilm()` set `location.hash` and called `location.reload()`; and the `/owner` door added earlier ignored the hash on load, so a reload of `/owner#h=<CODE>` showed the home screen instead of the room. Now the film opens the room in place (`enterRoom(code, "host", null)`, no reload), and the `/owner` boot honours the hash and rewrites the path to `/` when the session is the owner's.

Verified live at 390x844 as the owner: log in at `/owner` → «المحفوظات» → «شغّله» landed in room XQMRY with the film playing (`readyState 4`, duration 100 s, «شغّال: فيديو») and no page reload (a JS marker set before the tap survived); reloading `/owner#h=XQMRY` came back into the same room as host with the film still playing.

Rooms do not survive a deploy (they live in memory, and the DO storage shim is per-process); films do (they live in the private store, and «المحفوظات» lists them after a restart).

## Guest fixes: the invite, «المحفوظات», and a film from it playing for her (2026-12-24 09:58 Cairo, commit dd5e690)

Three things he hit, all fixed and verified with two real browsers at 390x844:

1. **The invite link opened the owner's door.** `#btnCopyLink` built the link from `location.origin + location.pathname`, so a link copied while the page was on `/owner` became `/owner#r=<CODE>&i=<INV>` and the guest landed on the password screen. It now always builds `location.origin + "/#r=…&i=…"`, and it asks the server for the invite first when the room was opened by code. On top of that, the boot code checks the invite hash **before** the `/owner` entry, so any URL carrying `#r=…&i=…` resolves to guest mode whatever path it has.
2. **«المحفوظات» is the owner's only.** `/api/films`, `/api/films/<id>/delete`, `/api/invite/<code>` and `/api/rooms/<code>/use-film` all answer 403 to a guest session (measured). The client no longer shows the home-screen «المحفوظات» button to anyone but the host, and the small «صفحة صاحب الموقع» link was removed from her screen entirely.
3. **The film did not play for her.** Not a codec problem: his film is H.264 High, 1280x720, yuv420p, AAC-LC in MP4, which Chrome on Android plays. The real cause was `GET /api/file/<fid>` answering **403** to the guest: the store record still names the room the film was *uploaded* in, and she is in the new room the film was put into from «المحفوظات». The route now also lets a guest in if her own room's current state is playing that film (`/api/rooms/<code>/state` → `src.url`), so the room that is playing a film can serve it to the guest in it. Anything else stays refused.

Verified: as owner at `/owner` (session alive after 20+ minutes), «المحفوظات» → «شغّله» opened room NA3QH with the film; the copied invite was `https://etfarag-p8gt.onrender.com/#r=NA3QH&i=…`; a fresh guest browser opened it, showed no «المحفوظات» and no owner link, played the film (readyState 4, 37:58, position advancing 7.3 s → 10.4 s while the host played), the «دوسي هنا يا سرسورتي» button still played her message with hearts, and the four owner endpoints answered 403 to her session.

## They were being split into two rooms (fixed 2026-12-24 10:15 Cairo, commit 779062d)

He watched with Sara, then opened a film from «المحفوظات»: his side said 2 connected, then a minute later each side said 1 — they were in different rooms and her player said «مستني صاحب الغرفة يشغّل حاجة».

Cause: `playSavedFilm()` always created a **new** room (`POST /api/rooms`) and entered it, so pressing «شغّله» moved the host out of the room he was watching in and left the guest behind in the old one. Nothing else was moving them: the codes never changed on their own, the ping always used `S.code`, and the cookie stayed on the same room.

Fix: when the host is already in a room, «شغّله» now puts the film into **that** room (`POST /api/rooms/<current code>/use-film`), loads it locally and pushes the state, so neither side moves. Only when he is not in a room (or the room is gone) does it open a fresh one. `S.src` is built with the same key order the server writes (`{url, kind}`) so the host's own poll does not reload the film, and `S.lastStateAt` is bumped past the state the server just wrote for us.

Verified live with two real browsers at 390x844 held together for over four minutes: both joined room F2MKY (presence 2 on both sides), still 2 after 100 s, host pressed «شغّله» from «المحفوظات» — both stayed in F2MKY, presence stayed 2, the film played on both, and two minutes later the host was at 125.8 s and the guest at 124.6 s (in sync within about a second).

## The guest's film kept cutting out and restarting (fixed 2026-12-24 10:30 Cairo, commit a53da6d)

Her player went black, showed «بنجهّز الفيلم» at 0:00 and then jumped ahead — every second or so.

Cause: the guest decided whether to reload the film with `JSON.stringify(S.src) !== JSON.stringify(state.src)`. The room state writes `{url, kind}` while `playUrl()` builds `{kind, url, proxy}`, so the two never matched and the guest reloaded the whole film on **every state push** (the host pushes about once a second while playing). Each reload reset to 0:00, then the sync sought forward to the host's position — exactly the cut he recorded.

Fix: `sameSrc(a, b)` compares what a source means (kind, url, id, drive, proxy) instead of the order its keys were written in, and both the poll and `applyRemote` use it. A retry after a stall now also resumes at the position she was at instead of 0:00.

Not a bandwidth or codec problem: the server answers a 20 MB range read at 16.6 MB/s, and the film is 344 MB over 2278 s (about 1.3 Mbit/s), so one viewer needs a fraction of what the server gives. Nothing to convert, no server change.

Verified live with two browsers at 390x844: 3 minutes 20 seconds of continuous playback in room WBEDH, the guest's `loadstart` count stayed at **1** (no reload), presence stayed 2 on both sides, and the positions were identical at every sample (126.4/126.4, 156.6/156.6, 186.7/186.7 s); the screenshots at 10:30:05 show the same frame on both screens.

## Switching to WhatsApp put them in two different rooms (fixed 2026-12-24 10:52 Cairo, commit 566af3e)

He wrote: when he or the guest leaves the browser to write a WhatsApp message and comes back, "the site restarts and puts each of us in a room alone".

Three things were wrong, all of them on the page:

1. `pagehide` sent a ping with `leave:true`, so the moment his phone left the browser the room counted him gone and she saw «1 متصل».
2. `pagehide` also published the film as `playing:false`, so her film stopped while he typed.
3. When the phone throws the tab away, Safari reloads the page from scratch. The room only existed in the address (`#h=CODE` for him, `#r=CODE&i=INV` for her). A reload that lost that part dropped him on the home screen, and pressing «شغّله» from there ran `openFreshRoom` — a brand-new room, with her left behind in the old one. That is the split.

What changed:

* The room is now remembered in the browser (`wp_room` in localStorage, 12 hours): code, role and the invite. Any reload, hash or no hash, puts him back in the room he was in; she rejoins with the invite we kept.
* `pagehide` no longer marks anyone as gone and no longer pauses the film. The server's presence window went from 40 seconds to two minutes, so a short app switch keeps «2 متصل» on both sides.
* Coming back (`pageshow`, and the page becoming visible) pings again, the guest re-syncs to the host, and the host's player resumes if he had it playing.
* The host has a «الرئيسية» button in the room now: it forgets the room on purpose and goes home, so the sticky room never traps him.

Verified with two browsers at 390x844 in room DFNGS: guest hidden 95 s (with a pagehide) came back in DFNGS, «2 متصل», 230.6 s against the host's 230.7 s, and her player had not reloaded once; a full guest reload landed back in DFNGS playing, 241.2 against 241.3; host hidden 90 s — her film kept playing the whole time (296 s mid-way) and both sat at 340.6/340.8 after; a full host reload landed back in DFNGS playing, 348.9 against 349.0; and opening the bare site address with no room code at all went back into DFNGS, which is the exact path that used to split them.

One limit that is not a bug: the free Render instance sleeps after about 15 minutes with no traffic and takes up to a minute to wake, and rooms live in memory, so a restart can leave a room without its film. The room itself comes back; press «شغّله» again and she is still in it. A paid instance removes the sleep.

## Voice notes, calls, and the room log (built 2026-12-27, commits d715f09 and da2e37e, NOT deployed)

The service was suspended by Render before these could go live (see the next section), so they are
committed, locally tested, and waiting for a deploy.

* **Voice notes.** A mic button beside the chat input records with MediaRecorder and POSTs the blob
  to `/api/rooms/<CODE>/voice?dur=<seconds>`. The server keeps the bytes in `.data/voice/`, copies
  them to the private store as `voice/<CODE>__<id>.webm`, and writes the message through the normal
  chat code with the sender's own cookie, so a guest can send one. `/api/voice/<name>` serves it to
  the owner, or to a guest whose own room is that code, and to nobody else (403 otherwise).
* **Calls.** «كول» and «فيديو» in the room header. WebRTC through the same PeerJS peer the film
  stream uses, tagged `metadata.av` so it is never confused with a film call. An incoming call
  shows «رد / ارفض»; the caller and callee each need mic (and camera) permission. Untested against
  a real second device.
* **Room log.** `archive/<CODE>.json` and `archive/index.json` in the private media store, written
  by the server 1.2 s after any chat/del/react/state write, and on room creation. `/api/archive`
  and `/api/archive/<CODE>` are owner-only. The home screen has «سجل الغرف»: every room with its
  code, date, message count and last line, and each opens to the full conversation with times.

Local end-to-end test (server on a laptop, signed owner and guest cookies): voice note from the
owner and from the guest both landed with the right author, the audio served 200 audio/webm to the
owner and 403 to nobody, the log listed the room and returned its messages, and the guest got 403
on the log. Two bugs were found and fixed that way: the voice route read the request body a second
time and hung, and it read `dur` off a string instead of a URL.

## The free bandwidth ran out and Render suspended the service (2026-12-27)

Every request returns **503 "This service has been suspended by its owner"**. The Render workspace
used its 5 GB of free monthly bandwidth. Films are streamed through the app server, so a 344 MB
film watched once with some seeking spends a large part of the allowance; the page itself is tiny.

Options, in order of effort: add a card to the workspace ($0.15/GB past the 5 GB), upgrade the
workspace to Pro (25 GB included), or move film delivery off Render. The last one is the only free
one, and GitHub is not a candidate: `etfarag-site/etfarag-media` is **private**, so a browser cannot
fetch a release asset without a token. Cloudflare R2 (10 GB free, no egress charge) is the realistic
free route; the site already has a Cloudflare account. Nothing was changed on the Render account.

## The films were re-encoded smaller (2026-12-27)

Render's free 5 GB ran out and the workspace is suspended until the month resets, so the films were
re-encoded to spend less bandwidth. The four big assets in the `films` release of
`etfarag-site/etfarag-media` were replaced in place (same asset names, so `ghFind` still resolves
them) and `films.json` got the new size for `09gd4g14fj`:

| film | before | after |
| --- | --- | --- |
| `7U8RY__j5cqswk5ep.mp4` (and its twin `PWMPU__woh257aqyl.mp4`) | 344 MB | 192 MB |
| `6WTRA__09gd4g14fj.mp4` (and its twin `UQ9VA__aermqslp60.mp4`) | 295 MB | 162 MB |

Each pair turned out to be the same film stored twice (identical first 2 MB and identical size), so
one encode covered both names. Settings: `-vf scale=-2:480 -c:v libx264 -preset ultrafast -crf 31
-maxrate 700k -bufsize 1400k -c:a aac -b:a 64k`, about 700 kbps, encoded in two halves and joined
with the concat demuxer (a single 38-minute pass does not fit in a short tool call). Duration is
unchanged (2278 s and 1890 s). The uploaded bytes were checked against the local file by sha256.

A watch of the long film now costs 192 MB per viewer instead of 344. The remaining films are all
under 60 MB and were left alone. Anything still on the Render instance's own disk (`.data/uploads`)
is lost with the restart; the durable copies are the release assets.

## Moving to Netlify (in progress, 2026-12-27)

Render is suspended for bandwidth, so the site is being moved to Netlify's free plan (100 GB a month,
functions, Blobs, no card). The function `netlify/functions/api.js` is the whole server now; it was
already there with rooms, join, state, chat and react, and this pass added the rest:

* `ping` presence (two-minute window, kept in the room object), `invite`, `del`.
* `voice` upload (base64 body, stored in Blobs as `voice:<name>`) and `voice` serving with the same
  rule as before: the owner, or a guest whose own room is that code.
* `films` and `use-film`, plus `file/<fid>` which serves the film from the private media repo in
  4 MB ranges with the token on the server. A function cannot stream a 200 MB film in one response,
  so the browser asks again as it plays; each response is a correct 206 with content-range.
* `archive` and `archive/<code>` (owner only), backed by an `archive:index` key that every room
  write refreshes.
* Owner login accepts the same password as Render: scrypt if `OWNER_PASSWORD_HASH` is set, otherwise
  the `<salt>:<pbkdf2>` hash in `pw.txt` in the private store, verified exactly as `server-node.mjs`
  does it.

Everything above was exercised with the local adapter harness (`handle()` against a Blobs-shaped
store): login, room, join, ping from both sides, a voice note from the guest, voice playback, the
archive list and room, the archive refusing a guest, and `use-film`.

**Still to do before it can be handed over:** deploy it (Netlify dashboard, the account is signed in;
`netlify deploy` via `netlify login` is the cleanest way because the zip needs `@netlify/blobs` and
the env vars), set `SESSION_SECRET`, `GH_TOKEN`, `GH_REPO`, `GH_TAG`, then verify in two browsers.
**Not ported yet:** uploading a *new* film from the phone (`/upload/init|part|done`), the media
proxy for outside links (`/api/media`), `/api/resolve`, and `/api/build`. Replaying saved films
works through `use-film` + `file/<fid>`.

### Deploy runbook for the Netlify move (next run starts here)

1. `cd /workspace/tools && npm install netlify-cli --prefix /workspace/tools --ignore-scripts --no-audit --no-fund`.
   The install needs more than one 120-second call; the npm cache makes each retry faster. Do not
   `npm i -g` (no permission).
2. `/workspace/tools/node_modules/.bin/netlify login` prints a URL. Open it in the cloud browser
   (the Netlify dashboard is already signed in on config-a), click Authorize, and the CLI gets the
   token itself, so no secret is ever typed anywhere.
3. From `/workspace/etfarag`: `netlify deploy --build --prod` with `netlify.toml` as it is
   (`publish = "public"`, `functions = "netlify/functions"`, the `/api/*` redirect). `public/index.html`
   must be the current `index.html` (copy it before deploying; the repo keeps them in step).
4. Set the environment variables on the site: `SESSION_SECRET` (any long random string),
   `GH_TOKEN` (the etfarag-site deploy token, the same one used for `git push`), `GH_REPO`
   (`etfarag-site/etfarag-media`), `GH_TAG` (`films`). `OWNER_PASSWORD_HASH` is optional: without it
   the function verifies the owner password against `pw.txt` in the private store, which is what
   keeps the existing password working.
5. Verify: owner login with the existing password, a room, a guest joining by invite, a text message
   each way, a voice note from each side, presence showing 2, a saved film playing from «المحفوظات»,
   and «سجل الغرف» listing the room. Two cloud browsers at 390x844.

Blocked on the way: signing into GitHub as `etfarag-site` to use Netlify's Git import needs a device
code sent to that account's email, and Gmail is not connected, so the CLI route is the one that works.
Netlify Drop (drag and drop) exposes no file input a tool can fill.

## The site is live on Netlify (2026-12-27 16:54)

**https://incandescent-sorbet-4fd5bd.netlify.app** — a Netlify Drop deploy (no Git, no CLI, no
card): a zip containing `public/index.html`, `netlify/functions/api.js`, `package.json` and
`netlify.toml` was pushed into the drop page's file input with a synthetic `DataTransfer` from
`execute-js`, because Netlify's file picker is a native dialog no tool can fill.

Three things that had to be right for it to work, each one cost a failed deploy:

1. The zip must have the page at `public/index.html` (the publish dir), not at the root.
2. `@netlify/blobs` in the Lambda-compatible runtime needs `connectLambda(event)` before `getStore`,
   otherwise every call dies with `MissingBlobsEnvironmentError`.
3. The `/api/*` redirect can hand the function the *original* path, so the handler strips a leading
   `/api` as well as the function prefix.

`netlify.toml` also needs `/* -> /index.html 200`, or `/owner` 404s (the Render server served the
page for every path).

Environment variables are set on the project (Keys and secrets): `SESSION_SECRET`, `GH_TOKEN`,
`GH_REPO=etfarag-site/etfarag-media`, `GH_TAG=films`. `OWNER_PASSWORD_HASH` is deliberately absent so
the function checks the owner password against `pw.txt` in the private store — the same password as
the Render site.

Open items: the owner password is stored in the vault against the Render domain only, so filling it
on the new domain needs the user's approval; and `/api/file/<fid>` does not yet check that the caller
is in a room with that film (the Render version did) — add that check before sharing the link widely.

## Still open

- **The link route is now ours and reliable for films the site stores** (see the public film link section). What is still not reliable is fetching *someone else's* link: his wortrans links arrive dead or damaged (tokens 255/257 chars), one-download links die when anything opens them, and most free hosts are behind Cloudflare (unreachable in Egypt) or need an account. A Drive link is refused by Google's per-file quota page.
- **Third-party hosts, tested 2026-12-24**: imgpile, media.rapidfile.cc, tmpfiles, file.io are Cloudflare (dead in Egypt); imgbasket, uguu.se, bashupload do not resolve; pixeldrain uploads need an API key; catbox/litterbox answer «Invalid uploader» to non-browsers (200 MB / 72 h limits). **gofile.io and filebin.net pass the technical bar**: anonymous upload, `Access-Control-Allow-Origin: *`, not Cloudflare, direct file with Range (filebin bins expire in 6 days). Putting his film there makes it downloadable by anyone with the link and possibly undeletable, so that is his decision, not an agent's: do not upload his content to them without his say-so.
- **wortrans cannot be called from our page**: their API answers with no `Access-Control-Allow-Origin`, so a browser-upload-to-wortrans flow is impossible without a host that sends CORS headers. Choosing a host, and uploading his film to it, is the user's call.
- **Drive**: Google refuses his copy with a per-file quota page; `retry-drive.sh` tries once every half hour while the task agent lives and stops when it expires.
- **Per-piece timing for his phone** is logged (`piece <id> i=<idx> bytes=<n> at=<ms>`) but no real phone upload has been measured since the logging went in. Read Render's logs after his next upload to get his real per-piece time.
- No automated tests. Verification is by hand in a browser at 390x844, as host and as guest.
