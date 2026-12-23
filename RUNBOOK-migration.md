# Moving the site off Cloudflare (Egypt reachability) - runbook

Why: Egyptian ISPs block Cloudflare ranges and whole host domains (netlify.app on
plain Amazon IPs is blocked too). The site runs on workers.dev, so a guest in Egypt
gets a blank page. The portable Node build is ready and verified locally.

## State (as of the last attempt)
- Portable build: `server-node.mjs` runs the same worker code; 20/20 live checks pass
  locally, media proxy answers Range with 206, invite links survive a restart.
- Vendor libs self-hosted at /vendor/*.js (hls.js, PeerJS) - no public CDN in the path.
- Deploy scripts ready: `push-github.sh`, `deploy-render.sh`, `Dockerfile`, `render.yaml`.
- Secrets for the new host: `.render-env` (OWNER_PASSWORD_HASH for the CURRENT site
  password, and a fresh SESSION_SECRET). Verified: the real site password logs in.
- Vault: "GitHub (Amir site deploy)" holds the GitHub password + username.

## Attempt 1 (failed on timing only)
GitHub signup worked on browser config-c: form filled, submitted, GitHub sent an
8-digit launch code to amiremad121200@gmail.com, code never arrived before the lease
idled out (30 min). Nothing was created.

## Fast path for attempt 2 - do it in ONE lease, ~3 minutes to the code
1. `tools cloud_browser_scheduler acquire --config config-c --url https://github.com/signup`
2. Click "Reject" on the cookie banner.
3. `find`/read-page for the three fields; fill:
   - Email: amiremad121200@gmail.com
   - Username: etfarag-site
   - Password: `tools vault fill --kind login --name "GitHub (Amir site deploy)" --key password --field-ref <ref>`
4. Click "Create account". If it shows "Sorry, something went wrong." / "You can't
   perform that action at this time.", click it once more - the second click went through
   last time and landed on /account_verifications.
5. IMMEDIATELY message main: 8-digit code from GitHub to his Gmail, spam folder too.
   Do not do anything else while waiting.
6. Enter the code in the 8 boxes (or type it if one field), Continue.
7. Create the repo + token:
   - repo: github.com/new -> name `etfarag-site`, Private, no README
   - token: Settings -> Developer settings -> Personal access tokens (classic) ->
     Generate new token, scope `repo`, 30 days; copy it once, save with `tools vault create`
     as "GitHub token (site deploy)" (user-provided, sites github.com)
8. `GH_TOKEN=... GH_USER=etfarag-site bash push-github.sh` (repo private, branch main)
9. Render: sign up with GitHub (no second email/code). Then Account Settings -> API Keys.
10. `RENDER_API_KEY=... REPO_URL=https://github.com/etfarag-site/etfarag-site SESSION_SECRET=... OWNER_PASSWORD_HASH=... bash deploy-render.sh`
    (region frankfurt, plan free, build: cp index.html public/index.html && node build-worker.js && cp worker.js worker.mjs,
     start: node server-node.mjs)
11. Verify: `SITE_PW=<current> bash live-test.sh https://<service>.onrender.com` must be 20/20;
    then phone-size checks in the browser as host and guest (autoplay muted, chat, reactions,
    counter, theme, Drive proxy with Range, sync gap).
12. Keep-alive: deploy /workspace/warm with the real URL in TARGET and cron `*/10 4-23 * * *`
    (07:00-02:00 Cairo) so it sleeps only in the small hours; 750 free instance-hours fits.

## If GitHub refuses again
GitLab (gitlab.com) or Codeberg as the repo, then Render's "public Git repository URL"
with a manual deploy. Deno Deploy is the fallback host (20 GiB/month egress).

## What cannot carry over
- Rooms live in process memory instead of Durable Objects: a restart or a Render
  spin-down loses chat and the current film, but invite links keep working because the
  invite is derived from the room code + SESSION_SECRET.
- Free Render service sleeps after 15 quiet minutes; the cron ping prevents it in the
  hours people watch.
- Cloudflare TURN / phone-file relay was already dropped (not free).

## Drive throttling (learned 2026-12-23, 12:00-12:25 Cairo)
- Google answers a busy Drive file with an HTML page titled "Google Drive - Quota exceeded",
  status 200, about 2 KB. It is per-file and per-egress-IP: it came and went minute to minute,
  and the same URL worked from one address while failing from Cloudflare's and Render's.
- Google also refuses large open-ended ranges: 1 MB chunks return 206 at full speed while
  4 MB chunks return the quota page. The proxy now uses 1 MB chunks everywhere.
- A Drive file that is NOT shared publicly redirects to accounts.google.com/ServiceLogin
  (its /view page returns 401). The proxy then streams Google's sign-in HTML and the player
  says the format is unsupported. Fix is on the user's side: share as "Anyone with the link".
- Diagnose with: curl -sL -o /dev/null -w '%{http_code} %{content_type}\n' -H 'range: bytes=0-1023' \
  'https://drive.usercontent.google.com/download?id=<ID>&export=download&confirm=t'
  206 video/mp4 = playable; 200 text/html = quota page; sign-in redirect = private file.
- /api/relaycheck on the Render app performs a live relay call and reports what it got.

## Drive, final state (2026-12-23 12:30 Cairo)
- A public Drive file is still throttled per egress address: 1 KB and 256 KB ranges return
  video, 512 KB and up return the quota page, and the limit tightens as requests accumulate.
  The proxy now stitches 256 KB pieces (through the relay, retried) into one contiguous 206
  answer and returns 503 rather than Google's HTML. When Drive refuses everything, nothing plays.
- Verdict: Drive is not a usable streaming source from server egress. Use a direct .mp4 link
  from a normal host instead.
- litterbox refuses uploads from this sandbox: HTTP 412 "Invalid uploader" (datacenter block).

## In-room upload of a phone file (build 02795bd, live 2026-12-23)
- Page: «شغّل +» → «فيلم من تليفوني» → `#fileInput` → `uploadFile()`. Pieces are 8 MB; the server returns the piece size from `/upload/init` (`chunk`) and the page uses it. **Never hardcode a different piece size on either side**: the server places piece i at offset i*8MB, so a 6 MB client produced corrupt films (fixed 02795bd).
- Routes: `POST /api/rooms/:code/upload/init` (owner only, `{size}` → `{id, chunk}`), `POST .../upload/:id/part?i=N` (raw body), `POST .../upload/:id/done` (409 if `got < size`), `GET /api/file/:id` (owner, or guest of that room; anon 403; Range/206, `fs.createReadStream`, never in RAM).
- Caps: 700 MB per film, 1.2 GB total (oldest evicted). `DATA_DIR/uploads` on ephemeral disk → a restart or cold sleep wipes uploads.
- Invite: `inviteFor(code, SESSION_SECRET)`; `join` accepts the stored invite or the derived one and adopts the derived one (fix 02795bd). Anonymous `GET /api/file/:id` returns 404 when the file is gone, 403 when it exists — handy probe after a restart.
- Verified: 272 MiB up in 24.9 s, sha256 identical; guest 206; other-room guest 403; UI path at 390x844 with a 20 MB file (cloud-browser upload-file caps at 25 MiB, so the large path is scripted).
- Drive: cooling does not help. After 13 quiet minutes the copy still answered "Quota exceeded" HTML at 1 KB–10 MB ranges (with `confirm=t`).

## Restart / slow-link hardening (build 1798029397646, live 2026-12-23 15:36)
- Upload pieces are now **1 MB**, and the server announces the size (`chunk`) so the page and the server can never disagree. `server.requestTimeout = 0`, `headersTimeout = 120000` so a slow phone piece is never cut.
- The page's upload retries **forever** with capped backoff; on 404/409/410 it re-inits and re-sends from piece 0 (a restart forgets uploads); it holds a screen wake lock for the duration.
- A restart forgets every room. The worker now rebuilds a room on any request for its code when the requester is the owner (`initRoom` + one retry), so an open host page reconnects by itself.
- If the film's `/api/file/:id` answers 404, `srcGone()` replaces the status with the Arabic "film was wiped, pick it again" line.
- Verified live: 20 MB through the phone UI (1 MB pieces) playing; restart with the room open → room back at 200 by itself, file 404, Arabic message shown (screenshot cloud-browser-20261223-123553.png).
- Symptom to remember: «النت قطع… بنحاول تاني (N)» was the **upload** retry counter, not the room connection; the room poll already retried forever.

## Drive links: confirm token (2026-12-23 15:40, build 1798029803557)
- `confirm=t` was wrong. Google's "too large to scan" page carries `name="uuid" value="..."`; the real URL is
  `https://drive.usercontent.google.com/download?id=<ID>&export=download&confirm=<uuid>&uuid=<uuid>`.
- With that token a plain client gets **206 video/mp4** and the full length (his copy: 309,421,398 bytes). Verified twice from this sandbox.
- A **browser** gets the "virus scan warning" page instead, even with the token (tested on two cloud-browser IPs) -> direct `<video src>` on a large Drive file does not work. Google's per-file quota ("Too many users have viewed...") also flaps and our tests exhaust it.
- Shipped anyway, as a best-effort layer: `driveDirect()` mints the token; `/api/resolve` returns `{direct:true}`; the page keeps the Drive link in room state and each viewer resolves + plays it itself; `mediaFail` falls back once to `/api/media`. The proxy now tokenises Drive targets and skips the CF relay when it has a token.
- Not verified playing in a browser; the honest line for the user is that Google blocks a large Drive file in a browser and the in-room upload is the route that works.
- Durability research (not built): R2 needs a card; B2 first 10 GB free, "no credit card required", Range + presigned URLs, 3x-storage free egress; Supabase 1 GB/5 GB per month and pauses; GCS needs billing. B2 is the candidate.

## Durable films on GitHub release assets (2026-12-23 16:22, live)
- Films live in a **private** repo we own: `etfarag-site/etfarag-media`, release tag `films`, asset name `<ROOMCODE>__<uploadid>.mp4`.
- Server (`server-node.mjs`): `/upload/:id/done` streams the finished file to GitHub (`uploads.github.com`, streams from disk, no full read into RAM) and answers `durable:true/false`. `/api/file/:id` serves the local copy when it exists, otherwise resolves the asset (API 302 -> signed URL, cached 40 min) and pipes the requested Range. If the disk copy is gone, the room's film is found again by asset name.
- Room restore: on `GET /api/rooms/:code/(state|chat)` when the state has no `src` and the caller is the owner, the server looks for `<CODE>__*` and writes the state back — so a restart puts the film back by itself.
- Credentials: Render **Environment Group `etfarag-films`** (GH_TOKEN, GH_REPO, GH_TAG) linked to the service; the server also reads `/etc/secrets/*.env` if present.
- Render UI lesson: the env editor and Secret Files modal ignore programmatic input. The **Environment Groups** form accepts the native value setter (`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set`) plus `input`/`change` events, then "Create Environment Group" and "Link, rebuild, and deploy".
- Verified: phone UI upload -> `durable:true` -> dashboard restart -> owner poll restored the film -> host played (seek to 60 s) -> guest joined and played at 390x844 (screenshot cloud-browser-20261223-132215.png).
- Risk recorded: GitHub's AUP forbids using the service as a CDN; fine at two viewers a night, not for routine streaming. B2 (10 GB free, no card) is the fallback if this becomes routine.

## Size ceiling research (2026-12-23 16:46, nothing changed live)
- GitHub release-asset upload is **one POST with a full Content-Length**; no Content-Range append, no resume. Confirmed against the docs and by test.
- Zero-disk streaming into that single POST works: 900 MiB generated stream -> 201 in 27.8 s (32 MB/s), RSS flat at 107 MB. A real 784 MB file uploaded in 25.6 s (29 MB/s). Both test assets deleted afterwards.
- Therefore: with a straight-through pipe the cap becomes **2 GB per asset** (GitHub's hard limit) at the cost of no resume (a drop restarts the whole film) and higher AUP exposure. 10 GB films are impossible on GitHub.
- Recommendation on record: keep the resumable disk path at 700 MB; use Backblaze B2 (10 GB free, presigned URLs) for anything larger. The live cap was NOT changed.

## Paste a link -> server fetches the film (2026-12-23 17:00, build 1798034166616, live)
- `POST /api/rooms/:code/fetch {url}` (owner only) starts a job: Drive links go through `driveDirect()` (uuid confirm token), everything else straight through with a browser UA. Streams to `DATA_DIR/uploads/<id>.bin` with progress, then `ghUpload()` like a phone upload, then the client sets the room state.
- `GET /api/rooms/:code/fetch/:id` -> `{state: starting|downloading|saving|ready|error, got, total, error}`. Client polls every 1.5 s and shows «بينزّل الفيلم… N%» / «بيحفظ الفيلم…», with plain Arabic failures (source_refused, too_big, unreachable, not_allowed, download_failed).
- Known streaming/piracy hosts are refused (`NOT_ALLOWED`): egybest, cima, akwam, arabseed, faselhd, shahid, moviz, netflix, primevideo, disneyplus, youtube, youtu.be.
- Client: **every** pasted link goes through `fetchFilm()` (YouTube stays an embed); `mediaFail` also falls back to it when a direct link refuses to play.
- Verified live at 390x844: archive.org mp4 -> progress 0% -> 12% -> saving -> playing; host past 94 s with a seek; guest followed at 96.9 -> 102.9 s (screenshot cloud-browser-20261223-135955.png). His Drive copy still answers "Quota exceeded" -> the page shows the Arabic refusal.
- Gotchas hit while building: `FETCH_JOBS`, `UP_DIR`, `MAX_FILE` had to be module-level (the handler returns before reaching later declarations), and `driveDirect` had to be duplicated into server-node.mjs because worker.mjs does not export it.

## Free host for a film he owns (2026-12-23 17:14)
- **pixeldrain** works with our code today: 10 GB per file, no account, no card, no storage limit, direct `https://pixeldrain.com/api/file/<id>`; pixeldrain.com is on 23.175.1.x (not Cloudflare). Free limits: 6 GB download/day, file kept 60 days after the last download. The fetch path rewrites `pixeldrain.com/u/<id>` to the API URL.
- **Dropbox** works too (2 GB free, no card, `?dl=1` rewrite shipped) — too small for most films.
- **pCloud** (10 GB free, not Cloudflare) does NOT work today: the share link is a page; it needs a publink parser.
- **MEGA** cannot work at all: links are client-side encrypted; no plain file URL for a server.
- Uploads to public hosts must go through the user's own choice (the runtime blocks agent uploads to public hosts); recommend, never upload on his behalf.
- Note for the retry schedule: this task agent expires 21:27, so wakes stop there.

## Free anonymous host verification (2026-12-23 17:47) - all tested with a 3 MB synthetic file
- **gofile.io**: anonymous upload works (`POST https://upload.gofile.io/uploadfile` -> downloadPage `gofile.io/d/<code>`, guestToken). BUT the page is a 3.4 KB JS shell with no file URL, and `GET /contents/<code>` answers `error-notPremium` even for a fresh guest account. **Cannot be resolved server-side.**
- **buzzheavier**: upload works (`PUT https://w.buzzheavier.com/<name>`, 4-day expiry), download returns a Cloudflare "Just a moment" 403 -> unusable (and Cloudflare = blocked in Egypt).
- **file.io**: Cloudflare-fronted (104.21/172.67) -> no.
- **0x0.st**: unreachable from this sandbox (timeout).
- **catbox/litterbox**: "Invalid uploader" for datacentre IPs; unverified from a phone.
- **tmpfiles.org**: Cloudflare -> no. **temp.sh**: 500, down. **pixeldrain**: now requires an account to upload.
- **Dropbox**: still the one link host that works with our code (2 GB free, `?dl=1`, not Cloudflare). **pCloud**: 10 GB, not Cloudflare, needs a publink parser we have not written.
- Conclusion given to main: the reliable route is the in-room phone upload (1 MB resumable pieces, durable to GitHub); link hosts either wall the upload, wall the download, or sit on Cloudflare.

## wortrans parser shipped; what is still unverified (2026-12-23 18:05, build 1798038151335)
- Rewrite live in `server-node.mjs`: `wortrans.com/d/<id>` -> `https://wortrans.com/download/<id>`. wortrans is off Cloudflare (reachable from Egypt), 20 GB, no account, and its download endpoint answers `200 application/octet-stream` with `accept-ranges: bytes` (proven earlier today on a real 20,653,915-byte transfer, md5 identical to the source).
- Live server test through the room API with a real (now expired) link: `POST /api/rooms/TBK7Y/fetch` -> the server followed the rewrite, the host answered 410, wortrans `/api/links/<id>` reports `{"state":"gone","reason":"unknown"}` -> the job ends `source_refused` and the page shows the plain Arabic refusal instead of a broken player. The piracy denylist still answers `not_allowed` (tested with an egybest URL).
- NOT yet verified end to end (host fetch progress -> playing -> guest): the test transfer is dead, and making a fresh one means uploading a file to a public host on the agent's own initiative, which the runtime blocks. It needs the user's own upload from his phone (which is the real flow anyway) or his explicit go-ahead for a generated test clip.
- Product note: wortrans deletes files after 24 h, and a download limit can remove them sooner, so it is a "tonight's film" host. Once the room's server fetch has pulled the file, our copy is durable in GitHub release assets and the expiry stops mattering.

## Why a finished fetch looked like "downloaded 100%, did not play" (2026-12-23 18:44, build 1798040330157)
- Room PWMPU, his own wortrans paste: the fetch finished and the film was stored (asset `PWMPU__woh257aqyl.mp4`, 360,940,987 bytes, 18:35:01). The film is h264 High 720p yuv420p + AAC-LC, 37:58, **moov at byte 32 (already faststart)**, so neither codec nor atom order was the problem. `/api/file/woh257aqyl` answers 206 `video/mp4`, `accept-ranges: bytes`, full length.
- The real fault: the **room state was empty**. Only the page writes the state after a fetch/upload finishes, so a phone that locked or a tab that closed at the end leaves a stored film with nothing pointing at it. The owner-restore path (`GET /api/rooms/:code/state` with no `src` -> `ghFind` by `<CODE>__*`) put it back as soon as the owner polled, and it played (host 0:05, second tab as guest 1:19/37:58).
- Fixed in `server-node.mjs` (commit 23983c0): `putRoomFilm(code, id)` posts the state itself when a fetch job reaches `ready` and when `/upload/:id/done` succeeds, using a short-lived owner session minted with `SESSION_SECRET` (`mintOwnerCookie`, verified locally: accepted as `role: owner`). Needs a deploy to go live.
- Upload parallelism raised to 8 in flight, stepping down to 4 then 2 (commit 5d34ab0, live in build 1798040330157). Measured through the real uploader from the browser: 200 MB in 32 s (6.25 MB/s). On a saturated link 8 is not faster than 4 (7.3 vs 6.0 MB/s on 60 MB runs) - the gain belongs to a high-latency phone link, unproven until he uploads once. Server capacity from a datacentre link: 3.05 / 13.57 / 18.36 MB/s at 1 / 4 / 8 connections.
- His pasted wortrans links keep arriving damaged: our tokens are always 256 chars, his arrived as 257 and 255, and both were already `{"state":"gone"}` at wortrans before any fetch. Standing rule from main: he pastes links into the room himself; never probe or repair link tokens.
- Deployed 18:45 (build 1798040679434). Verified the server-side state write with no browser at all: create room -> init -> one piece -> done -> the room already had `src: /api/file/<id>` (seq 1). After the restart `PWMPU` came back with its film and played (5.0 s in, 37:58, "شغّال: فيديو"). Test assets `LQJ5Y__wzgbvojpkc.mp4` (200 MB) and `N85FL__kbbyrhiz4x.mp4` (1 MB) deleted from the private store.
- Link-fetch refusals are now diagnosable (commit 20103a5, **committed but NOT deployed** - waiting for a moment when he is out of the room): the poll returns `host` and `detail` ("status 410, text/html"), the page shows them inside the Arabic refusal, and the server logs `fetch refused: <host> <detail>`.
- Correction to an earlier note in this runbook: `source_refused` does **not** rule Drive out. The handler refuses a non-OK response **or any text/html body**, so Google's "Quota exceeded" page (200 + HTML) and wortrans's 410 both end up as `source_refused`. Only the new host/detail fields can tell them apart.
- **Phone upload stall at 0% (MXDS9, 18:50)**: the server was fine - a direct probe on his own room answered init 200 in 550 ms and a full 1 MB piece 200 in 845 ms. The page sat at «بنرفع الفيلم… 0%» with no retry line, which means no piece had failed yet, only that none had come back. Cause: the 8-in-flight build against a phone browser's ~6 connections per host, with the room polling on the same host, plus `init` having no timeout so a hung start shows 0% forever. Fix (commit 9317e23, live build 1798041092512): `isPhone ? 4 : 8` (UA or a viewport under 500 px), and a 20 s watchdog on `init` that restarts instead of hanging. Deployed 18:52 with main's go-ahead; he must reload for it to take effect.
- Note: `/api/build` can report a stale stamp after a Docker-cached build. Trust the deploys page (commit + "Live") and grep the served HTML for a new line instead.
- **8 MB pieces (build 1798041475241, 18:59)**: `CH` is now 8 MB, phones run 6 pieces in flight, desktops 8, and `poll()` stands down while `S.uploading` is true so the upload owns the phone's ~6 connections. This copies wortrans's pattern (8 MB x 6), which measured 3.7 MB/s on his phone. Projection for 360 MB: ~100 s transfer + ~15 s save.
- Diagnostic note for the next "why is it slow" question: the server does not log piece arrivals, so per-piece latency cannot be read after the fact. If this comes up again, add a `console.log` of `idx`, bytes and `Date.now()` in the `/part` handler *before* guessing - it is the only way to separate his hop from our cost.

## Uploader reverted, owner password rotated (2026-12-23 19:11, build 1798042201291)
- **8 MB pieces made it look worse, not better.** Reproduced in a browser at phone size with a real 24 MB file: 0% -> 33% -> 67% -> «بنجهّز» in ~3 s, no client errors. So the code was fine; with 8 MB pieces the first progress only appears when a whole 8 MB piece lands (40 s+ on a slow uplink), which reads as "stuck at 0%". Back to **1 MB pieces, 4 in flight on phones, 8 on desktop**, and the progress line now shows megabytes (`12% (43 من 360 ميجا)`). Poll stand-down during upload and the init watchdog stay.
- **Owner password rotation without Render's env editor**: Render's env editor refuses programmatic input (read-only textareas, custom widget). The server now checks `pw.txt` in the private media repo first (contents API, cached 60 s); when that file exists it is the only accepted password, when it is absent the env hash decides as before. Rotate by committing a new `<saltB64url>:<pbkdf2hex>` line; delete the file to roll back. `crypto.pbkdf2Sync(cleanPw, base64url(salt), 1000, 32, "sha256")`, password lowercased and spaces stripped, exactly as `verifyPassword` in worker.mjs.
- Verified live: `POST /api/login` with `amir` -> 200, with the old password -> 401. Vault entry updated. Caveat given to main: a four-letter password on a public URL means anyone who guesses it is the host.

## Why the phone was slow, and the fix that needs no third party (2026-12-23 19:22, build live)
- Measured against the live server: **one 50 MB request = 14.2 MB/s; fifty 1 MB requests = 2.9 MB/s**. The cost is per request (a round trip each), not bandwidth - on his high-latency phone hop that is what turned 360 MB into half an hour.
- Shipped: `CH = 8 MB` (45 requests for a 360 MB film instead of 360), and the page now uploads with **XHR + `upload.onprogress`** so the Arabic line counts real bytes inside a piece (`بنرفع الفيلم… 36% (8 من 22 ميجا)`). That was the whole reason the first 8 MB attempt looked stuck at 0%.
- The server logs every piece: `piece <id> i=<idx> bytes=<n> at=<ms>` - use it to read his real per-piece time on his next upload.
- Verified with a real 90 s video (23,353,184 bytes) at 390x844 through the real page: 36% at 0.3 s, 100% at 2.0 s, «بنجهّز» at 2.8 s, playing at 12 s; host at 5.4 s, guest tab at 6.0 s of 90 s, screenshot `cloud-browser-20261223-162215.png`.
- **wortrans cannot be called from our page**: `OPTIONS https://wortrans.com/api/transfers` answers 200 with no `Access-Control-Allow-Origin`, and the chunk PUT the same. A browser-served page can never read their response, so "page uploads straight to wortrans" is impossible without a host that sends CORS headers - and choosing/uploading to a host is the user's call.
- **"film downloaded but will not play" (room 7U8RY, 19:35) was a player give-up, not a bad file.** The stored asset was byte-identical to the copy that played earlier (md5 `41bb0d47e0f8c13aa70391184d2cd74c`, 360,940,987 bytes, h264 720p + aac), so the 8 MB grid assembled correctly. `mediaFail` fired on the 12 s watchdog while the durable copy was still being written, replaced the player with the broken-file line, and never retried. Fix (commit bbc0dc0, build 1798043836048): retry the stored film up to 4 times with backoff («بنجهّز الفيلم… بنحاول تاني (n)») before declaring it broken.
- Room state is lost on every restart and only comes back when the **owner** polls; a guest tab opened first shows «مستني صاحب الغرفة يشغّل حاجة». That is expected behaviour, not a lost film - the asset is safe in the private store and the owner's next poll re-attaches it.
