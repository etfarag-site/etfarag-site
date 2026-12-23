# اتفرج معايا — private watch-together site

A private watch-together site for one owner. The owner logs in with a password that is
verified on the server; only the owner can create rooms; guests join through a single-use
invite link that is bound to one room. All authorization is enforced server-side.

## What is in this package

```
index.html                  the whole front end (one file)
public/index.html           same file, served by Netlify
netlify/functions/api.js    the backend as one Netlify Function (auth, rooms, state, chat)
netlify.toml                publish dir, functions dir, /api/* redirect, security headers
package.json                one dependency: @netlify/blobs
server/server.js            the same API as a plain Node server for local work (in-memory store)
server/test.sh              16 curl checks against the local server
server/e2e.js               two-session browser test (Puppeteer) against the local server
adapter-test.js             18 checks that run the real Netlify handler against a Blobs-shaped
                            store, reloading the module each call to prove cold-start behaviour
```

## How the privacy works

- Owner password: `OWNER_PASSWORD_HASH` = `salt:scryptHash` in the environment. Never in the page.
- Session: HMAC-SHA256 signed cookie, HttpOnly, Secure on Netlify, 12h expiry.
- Rooms: created only by the owner. Each has a 128-bit `invite` token.
- Guests: a signed guest cookie scoped to `{code, invite}`. They can read that one room and
  chat in it. They cannot create rooms, cannot set playback, cannot read any other room.
- No public relay: room state and chat live in Netlify Blobs and clients poll every 1.5s.

## Run locally

```bash
cd server
node -e "const {makeHash}=require('./server.js');console.log(makeHash('YOUR-PASSWORD'))"
OWNER_PASSWORD_HASH='<the printed value>' SESSION_SECRET='<any long random string>' node server.js
# open http://127.0.0.1:8099
```

Tests:

```bash
cd server && bash test.sh          # 16 authorization checks (needs the server running)
cd .. && node adapter-test.js      # 18 checks of the Netlify function adapter
cd server && node e2e.js           # two separate browser sessions, needs TESTPW in env
```

## LIVE DEPLOYMENT (Cloudflare Workers + Durable Object)

- URL: https://etfarag.amiremad121200.workers.dev
- Worker name: etfarag, account eadda6d1ce3bb4f3b3431d002903563b
- Storage: one Durable Object per room (strongly consistent). Workers KV was tried first and
  dropped: its edge cache made chat and reactions arrive late or not at all.
- Secrets: OWNER_PASSWORD_HASH (PBKDF2-SHA256, 1000 iterations - the free plan allows 10ms CPU per
  request, so a heavy KDF returns 500) and SESSION_SECRET.
- Redeploy: CLOUDFLARE_API_TOKEN=... ./node_modules/.bin/wrangler deploy --name etfarag
- Live checks: SITE_PW=... bash live-test.sh https://etfarag.amiremad121200.workers.dev  (20 checks)
- Verified 2026-12-22: 20/20 live checks, plus a two-session browser run against the live URL.

## Cloudflare Workers route (independent of Netlify)

`worker.js` is the whole app in one file for Cloudflare Workers (Free plan, no card):
- serves the UI and the API, keeps rooms in Workers KV (binding name `ROOMS`), 6h TTL
- secrets: `OWNER_PASSWORD_HASH` (PBKDF2 format: `saltB64url:hex`) and `SESSION_SECRET`
- local test: `npx wrangler dev --port 8787` (reads `.dev.vars`), then `node server/react-test.js`
- deploy needs a Cloudflare account: dashboard paste of worker.js, or `npx wrangler deploy` with a token

Generate the PBKDF2 hash for the Worker:

```bash
node -e 'const c=require("crypto");(async()=>{const pw=process.argv[1],s=c.randomBytes(16);
const k=await c.webcrypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveBits"]);
const b=await c.webcrypto.subtle.deriveBits({name:"PBKDF2",salt:s,iterations:150000,hash:"SHA-256"},k,256);
console.log(s.toString("base64").replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")+":"+Buffer.from(b).toString("hex"))})()' 'YOUR-PASSWORD'
```

## Deploy to Netlify (rejected by the owner - kept for reference)

1. Netlify → Add new site → import this folder (or drag the zip after `netlify deploy`).
2. Site settings → Environment variables:
   - `OWNER_PASSWORD_HASH` — generate with the command above; type it into the Netlify UI.
   - `SESSION_SECRET` — a long random string, also typed into the Netlify UI.
3. Build: none. Publish directory `public`, functions directory `netlify/functions`.
4. After deploy: open the site, log in, create a room, copy the invite link, open it in a
   second browser profile to confirm the guest lands in the room.

## Known limits

- Phone-file mode (host streams his own movie to the guest) was verified browser-to-browser on
  one machine only: no TURN relay, so a strict carrier NAT can fail. Needs a two-phone test.
- YouTube embeds: the page sizes the player to the container's pixel size and calls `setSize` on
  resize (the documented approach). In headless Chrome at devicePixelRatio 2 the player inside
  the iframe draws at about half size; at DPR 1 the same width fills correctly. Needs one real
  phone check; if it reproduces there, the next step is a fixed-size iframe scaled with a CSS
  transform.
- In-page Google search: as of January 2026 new Programmable Search Engines can only use
  "Sites to search" (max 50 domains); whole-web search is closed to new engines, and the
  Custom Search JSON API is closed to new customers. The site therefore opens YouTube search in
  a new tab and plays the pasted link. A domain-restricted engine (e.g. youtube.com) is possible
  if the owner creates one.
- Room state is kept 6 hours and then dropped; there is no persistence of chat beyond that.
- Chat messages carry reactions: tap "+" on a message, pick an emoji; both sides see the counts and
  the reaction is a toggle. Verified host and guest see each other's reactions (react-test.js).
