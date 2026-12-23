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

## Still open

- **The link route is not reliable.** His wortrans links arrived dead or damaged (tokens 255/257 chars against the 256 every link we create has), one-download links die when anything opens them, and most free hosts are behind Cloudflare (unreachable in Egypt) or need an account. The durable answer is our own public token URL in front of the private store, which is not built.
- **wortrans cannot be called from our page**: their API answers with no `Access-Control-Allow-Origin`, so a browser-upload-to-wortrans flow is impossible without a host that sends CORS headers. Choosing a host, and uploading his film to it, is the user's call.
- **Drive**: Google refuses his copy with a per-file quota page; `retry-drive.sh` tries once every half hour while the task agent lives and stops when it expires.
- **Per-piece timing for his phone** is logged (`piece <id> i=<idx> bytes=<n> at=<ms>`) but no real phone upload has been measured since the logging went in. Read Render's logs after his next upload to get his real per-piece time.
- No automated tests. Verification is by hand in a browser at 390x844, as host and as guest.
