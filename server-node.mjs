/* Runs the watch-party app as a plain Node server (for hosts outside Cloudflare).
   The Cloudflare Worker code in worker.mjs is reused as-is; this file supplies the
   pieces Cloudflare used to provide: the Durable Object namespace (in-memory rooms),
   the secrets, and the HTTP listener.

   Run: WP_BUILD=... node build-worker.js && cp worker.js worker.mjs && node server-node.mjs
*/
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const HERE = path.dirname(new URL(import.meta.url).pathname);

function loadVars() {
  const out = {};
  const file = path.join(HERE, ".dev.vars");
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const i = line.indexOf("=");
      if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  // Render "Secret Files" land in /etc/secrets; read ours from there so the GitHub
  // token never has to sit in the repo or in the env editor.
  const secDir = process.env.SECRETS_DIR || "/etc/secrets";
  try {
    for (const f of fs.readdirSync(secDir)) {
      if (!/\.(env|txt|vars)$/i.test(f)) continue;
      for (const line of fs.readFileSync(path.join(secDir, f), "utf8").split("\n")) {
        const t = line.trim();
        if (!t || t.startsWith("#")) continue;
        const i = t.indexOf("=");
        if (i > 0) out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
      }
    }
  } catch (e) { /* no secret files */ }
  for (const k of ["OWNER_PASSWORD_HASH", "SESSION_SECRET", "DATA_DIR", "PORT", "TURN_KEY_ID", "TURN_KEY_SECRET", "TURN_URL", "TURN_USER", "TURN_PASS", "CF_RELAY", "RELAY_SECRET", "GH_TOKEN", "GH_REPO", "GH_TAG"]) {
    if (process.env[k]) out[k] = process.env[k];
  }
  return out;
}
const VARS = loadVars();
const DATA_DIR = VARS.DATA_DIR || path.join(HERE, ".data");
const PORT = Number(VARS.PORT || 8080);

/* ---------- room storage: in memory, snapshotted to disk ---------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
const SNAP = path.join(DATA_DIR, "rooms.json");
const rooms = new Map(); // code -> { data, instance }
const uploads = new Map(); // id -> { code, path, size, got, ready, at }
const UP_DIR = path.join(DATA_DIR, "uploads");
const CH = 16 * 1024 * 1024;             // upload piece size (announced to the page). Bigger pieces mean fewer round trips; safe now that a piece is streamed to disk instead of held in memory
const MAX_FILE = 700 * 1024 * 1024;      // one film
const MAX_TOTAL = 1200 * 1024 * 1024;    // all films on local disk together
const FETCH_JOBS = new Map(); // id -> { code, state, got, total, error }
const NOT_ALLOWED = /(egybest|cima|akwam|arabseed|faselhd|shahid|moviz|netflix|primevideo|disneyplus|youtube\.com|youtu\.be|hbonmax)/i;
try {
  const saved = JSON.parse(fs.readFileSync(SNAP, "utf8"));
  for (const [code, data] of Object.entries(saved.rooms || {})) rooms.set(code, { data });
  console.log("restored rooms:", [...rooms.keys()].join(",") || "(none)");
} catch (e) { /* first boot */ }

let dirty = false;
function snapshot() {
  if (!dirty) return;
  dirty = false;
  try {
    const obj = { at: Date.now(), rooms: Object.fromEntries([...rooms].filter(([, h]) => h.data).map(([c, h]) => [c, h.data])) };
    const tmp = SNAP + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, SNAP);
  } catch (e) { console.error("snapshot failed", e.message); }
}
setInterval(snapshot, 5000).unref();

function jsonOut(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-length": b.length });
  res.end(b);
}

/* ---------- durable film store: GitHub release assets ----------
   The phone uploads to this server as before; the finished film is pushed to a release
   in a private repo we already own, so it survives a restart. Playback streams back from
   GitHub with Range, and a local copy is used while it is still on disk. */
const GH_TOKEN = String(VARS.GH_TOKEN || "").trim();
const GH_REPO = String(VARS.GH_REPO || "etfarag-site/etfarag-media").trim();
const GH_TAG = String(VARS.GH_TAG || "films").trim();
let GH_RELEASE = null;
const ghUrlCache = new Map(); // assetId -> { url, exp }

async function ghRelease() {
  if (GH_RELEASE && Date.now() < GH_RELEASE.exp) return GH_RELEASE.id;
  const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/tags/${GH_TAG}`, {
    headers: { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag" }
  });
  if (!r.ok) return null;
  const j = await r.json();
  GH_RELEASE = { id: j.id, exp: Date.now() + 10 * 60 * 1000 };
  return j.id;
}

function ghUpload(filePath, name) {
  return new Promise(async (resolve) => {
    const rid = await ghRelease();
    if (!rid) return resolve(null);
    const size = fs.statSync(filePath).size;
    const req = https.request({
      method: "POST",
      host: "uploads.github.com",
      path: `/repos/${GH_REPO}/releases/${rid}/assets?name=${encodeURIComponent(name)}`,
      headers: {
        authorization: "token " + GH_TOKEN,
        "content-type": "video/mp4",
        "content-length": size,
        "user-agent": "etfarag"
      }
    }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { const j = JSON.parse(body); return resolve({ id: j.id, size: j.size, name: j.name }); } catch (e) {}
        }
        console.error("gh upload failed", res.statusCode, body.slice(0, 200));
        resolve(null);
      });
    });
    req.on("error", (e) => { console.error("gh upload error", e.message); resolve(null); });
    const st = fs.createReadStream(filePath);
    st.on("error", () => { try { req.destroy(); } catch (e) {} resolve(null); });
    st.pipe(req);
  });
}

// What a film is called. The store names an asset "<ROOM>__<id>.mp4", which is no use in
// a list, so the name the phone sent is kept in one small file next to the films.
let META_CACHE = { at: 0, value: null };
async function ghFilmMeta() {
  if (Date.now() - META_CACHE.at < 60000) return META_CACHE.value;
  try {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/films.json`, {
      headers: { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag" }
    });
    if (!r.ok) { META_CACHE = { at: Date.now(), value: {} }; return {}; }
    const j = await r.json();
    const obj = JSON.parse(Buffer.from(String(j.content || ""), "base64").toString("utf8") || "{}");
    META_CACHE = { at: Date.now(), value: obj && typeof obj === "object" ? obj : {} };
    return META_CACHE.value;
  } catch (e) { return {}; }
}
async function ghFilmMetaDelete(fid) {
  try {
    const url = `https://api.github.com/repos/${GH_REPO}/contents/films.json`;
    const hdr = { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag", "content-type": "application/json" };
    const r = await fetch(url, { headers: hdr });
    if (!r.ok) return;
    const j = await r.json();
    let cur = {};
    try { cur = JSON.parse(Buffer.from(String(j.content || ""), "base64").toString("utf8") || "{}") || {}; } catch (e) { cur = {}; }
    if (!cur[fid]) return;
    delete cur[fid];
    await fetch(url, { method: "PUT", headers: hdr, body: JSON.stringify({ message: "remove film " + fid, content: Buffer.from(JSON.stringify(cur)).toString("base64"), sha: j.sha }) });
    META_CACHE = { at: 0, value: null };
  } catch (e) { console.error("film meta delete failed", e && e.message); }
}

async function ghFilmMetaSet(fid, info) {
  try {
    const url = `https://api.github.com/repos/${GH_REPO}/contents/films.json`;
    const hdr = { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag", "content-type": "application/json" };
    let cur = {}, sha = null;
    const r = await fetch(url, { headers: hdr });
    if (r.ok) {
      const j = await r.json();
      sha = j.sha;
      try { cur = JSON.parse(Buffer.from(String(j.content || ""), "base64").toString("utf8") || "{}") || {}; } catch (e) { cur = {}; }
    }
    cur[fid] = Object.assign({}, cur[fid] || {}, info, { at: (cur[fid] && cur[fid].at) || new Date().toISOString() });
    const body = { message: "film " + fid, content: Buffer.from(JSON.stringify(cur)).toString("base64") };
    if (sha) body.sha = sha;
    await fetch(url, { method: "PUT", headers: hdr, body: JSON.stringify(body) });
    META_CACHE = { at: 0, value: null };
  } catch (e) { console.error("film meta write failed", e && e.message); }
}

async function ghContentsGetB64(p) {
  try {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/${p}`, {
      headers: { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag" }
    });
    if (r.status !== 200) return null;
    const j = await r.json();
    return { sha: j.sha, b64: String(j.content || "").replace(/\s+/g, "") };
  } catch (e) { return null; }
}
async function ghContentsGet(p) {
  const g = await ghContentsGetB64(p);
  if (!g) return null;
  return { sha: g.sha, text: Buffer.from(g.b64, "base64").toString("utf8") };
}
async function ghContentsPutB64(p, b64, sha, msg) {
  try {
    const body = { message: msg || ("update " + p), content: b64 };
    if (sha) body.sha = sha;
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/${p}`, {
      method: "PUT",
      headers: { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag", "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    return (j && j.content && j.content.sha) || null;
  } catch (e) { return null; }
}
async function ghContentsPut(p, text, sha, msg) {
  return ghContentsPutB64(p, Buffer.from(text, "utf8").toString("base64"), sha, msg);
}

/* ---------- the room log ----------
   The rooms live in memory, so a restart would take the chat with it. Every room's chat is
   copied to the private store as archive/<CODE>.json, and archive/index.json lists them, so
   the owner can open the home screen and see every room he ever had, with what was said and
   when. Writes are debounced: a burst of messages costs one commit. */
const ARCH_SHA = new Map();
const ARCH_TIMER = new Map();
async function archiveRoom(code) {
  try {
    const u = new URL("http://local/api/rooms/" + code + "/chat?since=0");
    const r = await worker.fetch(new Request(u.toString(), { headers: { cookie: mintOwnerCookie() } }), env);
    if (r.status !== 200) return;
    const j = await r.json().catch(() => null);
    if (!j || !Array.isArray(j.messages)) return;
    const rec = { code: code, updatedAt: Date.now(), messages: j.messages };
    const sha = await ghContentsPut("archive/" + code + ".json", JSON.stringify(rec), ARCH_SHA.get(code), "room log " + code);
    if (sha) ARCH_SHA.set(code, sha);
    const idx = await ghContentsGet("archive/index.json");
    let list = [];
    try { list = idx ? JSON.parse(idx.text) : []; } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    const last = j.messages[j.messages.length - 1];
    const entry = {
      code: code, updatedAt: rec.updatedAt, count: j.messages.length,
      first: j.messages[0] ? j.messages[0].at : rec.updatedAt,
      last: last ? (last.kind === "voice" ? "فويس نوت" : String(last.text || "").slice(0, 80)) : "",
      who: last ? last.who : ""
    };
    const at = list.findIndex((x) => x && x.code === code);
    if (at >= 0) list[at] = entry; else list.push(entry);
    list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    await ghContentsPut("archive/index.json", JSON.stringify(list.slice(0, 300)), idx && idx.sha, "room log index");
  } catch (e) {}
}
function scheduleArchive(code) {
  if (!code) return;
  clearTimeout(ARCH_TIMER.get(code));
  ARCH_TIMER.set(code, setTimeout(() => { archiveRoom(code); }, 1200));
}

async function ghAssets() {
  const out = [];
  const rid = await ghRelease();
  if (!rid) return out;
  let page = 1;
  for (;;) {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/${rid}/assets?per_page=100&page=${page}`, {
      headers: { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag" }
    });
    if (!r.ok) break;
    const j = await r.json();
    if (!Array.isArray(j) || !j.length) break;
    out.push(...j);
    if (j.length < 100) break;
    page++;
  }
  return out;
}

// Signed download URL for an asset, cached until shortly before it expires.
async function ghAssetUrl(assetId) {
  const c = ghUrlCache.get(assetId);
  if (c && Date.now() < c.exp) return c.url;
  const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/assets/${assetId}`, {
    method: "GET", redirect: "manual",
    headers: { authorization: "token " + GH_TOKEN, accept: "application/octet-stream", "user-agent": "etfarag" }
  });
  const loc = r.headers.get("location");
  if (!loc) return null;
  ghUrlCache.set(assetId, { url: loc, exp: Date.now() + 40 * 60 * 1000 });
  return loc;
}

// Drive needs the real confirm token from its "too large to scan" page before any
// non-browser client can read a public file.
async function driveDirect(link) {
  const dm = String(link).match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*?&)?id=)([A-Za-z0-9_-]{20,})/);
  if (!dm) return null;
  const id = dm[1];
  let token = "";
  try {
    const w = await fetch("https://drive.usercontent.google.com/download?id=" + id + "&export=download", {
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" }
    });
    const html = await w.text();
    const m = html.match(/name="uuid"\s+value="([^"]+)"/);
    if (m && m[1]) token = m[1];
  } catch (e) {}
  const base = "https://drive.usercontent.google.com/download?id=" + id + "&export=download";
  return token ? (base + "&confirm=" + encodeURIComponent(token) + "&uuid=" + encodeURIComponent(token)) : (base + "&confirm=t");
}

// Some hosts answer this server's address with a web page instead of the file (filebin does).
// The Cloudflare Worker we already run can read them, so a fetch that comes back as a page is
// retried through the signed relay. One request carries the whole file: an explicit range end
// is passed through untouched, while a bare range is chunked by the relay for Drive.
const RELAY_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
function relayFor(target) {
  const base = String(VARS.CF_RELAY || "").trim();
  const sec = String(VARS.RELAY_SECRET || "").trim();
  if (!base || !sec) return null;
  const sig = crypto.createHmac("sha256", sec).update("relay:" + target).digest("base64url");
  return base + "?u=" + encodeURIComponent(target) + "&s=" + sig;
}
const isPage = (r) => !r || !r.ok || String(r.headers.get("content-type") || "").toLowerCase().indexOf("text/html") >= 0;
async function fetchFilmSource(target, wholeFile) {
  const hdr = { "user-agent": RELAY_UA, accept: "*/*" };
  if (wholeFile) hdr.range = "bytes=0-2147483647";
  let r = null;
  try { r = await fetch(target, { redirect: "follow", headers: hdr }); } catch (e) { r = null; }
  if (!isPage(r)) return { r: r, via: "direct" };
  const ru = relayFor(target);
  if (!ru) return { r: r, via: "direct" };
  let r2 = null;
  try { r2 = await fetch(ru, { headers: hdr }); } catch (e) { r2 = null; }
  if (isPage(r2)) return { r: r, via: "direct", relay: (r2 ? r2.status + " " + String(r2.headers.get("content-type") || "") : "failed") };
  try { if (r && r.body) await r.body.cancel(); } catch (e) {}
  console.log("relayed", String(target).slice(0, 70));
  return { r: r2, via: "relay" };
}

// A film is stored as "<ROOMCODE>__<uploadid>.mp4" so a room can find its film again.
async function ghFind(id, code) {
  const list = await ghAssets();
  if (id) {
    const hit = list.find((a) => String(a.name).endsWith("__" + id + ".mp4"));
    if (hit) return hit;
  }
  if (code) {
    const mine = list.filter((a) => String(a.name).indexOf(code + "__") === 0);
    if (mine.length) return mine.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  }
  return null;
}

/* ---------- the public film link ----------
   A film the site stores gets a link of its own: /s/<token> is a one-screen player page
   and /v/<token> is the film itself with Range. No login, no room - whoever holds the
   link can watch, and nobody who does not hold it can guess it. The token is derived
   from the film id (<id>.<hmac>), so the same film always has the same link and a
   restart cannot lose it: there is no table to keep. */
const SHARE_SECRET = String(VARS.SESSION_SECRET || "") + "|etfarag-share";
function shareToken(fid) {
  const mac = crypto.createHmac("sha256", SHARE_SECRET).update("share:" + fid).digest("base64url").slice(0, 24);
  return fid + "." + mac;
}
function shareFid(token) {
  const m = /^([a-z0-9]{4,24})\.([A-Za-z0-9_-]{24})$/.exec(String(token || ""));
  if (!m) return null;
  const want = Buffer.from(shareToken(m[1]));
  const got = Buffer.from(m[0]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return m[1];
}

function sharePageHtml(token, size) {
  if (!token) {
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
      + '<title>الفيلم مش موجود</title><style>body{background:#0b0b0b;color:#eee;font-family:system-ui,sans-serif;'
      + 'display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center}'
      + 'p{opacity:.75;font-size:15px;line-height:1.8}</style></head><body><div><h2>الفيلم مش موجود</h2>'
      + '<p>اللينك غلط أو الفيلم اتشال من السيرفر.<br>اطلب لينك جديد من صاحب الفيلم.</p></div></body></html>';
  }
  const mb = size ? Math.round(size / (1024 * 1024)) : 0;
  const sizeLine = mb ? (mb + " ميجا") : "";
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="robots" content="noindex">'
    + '<meta property="og:title" content="فيلم">'
    + '<meta property="og:description" content="اضغط وشغّل الفيلم. مش محتاج حساب.">'
    + '<meta property="og:type" content="video.other">'
    + '<title>فيلم</title><style>'
    + 'html,body{margin:0;background:#0b0b0b;color:#eee;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}'
    + '.wrap{max-width:900px;margin:0 auto;padding:10px 10px 28px}'
    + 'video{width:100%;max-height:78vh;background:#000;border-radius:14px;display:block}'
    + 'h1{font-size:17px;font-weight:600;margin:14px 4px 4px}'
    + '.muted{opacity:.6;font-size:13px;margin:0 4px 14px}'
    + 'a.dl{display:inline-block;color:#0b0b0b;background:#eee;text-decoration:none;font-size:14px;'
    + 'padding:11px 18px;border-radius:999px;margin:0 4px}'
    + '</style></head><body><div class="wrap">'
    + '<video id="v" controls playsinline preload="metadata" src="/v/' + token + '"></video>'
    + '<h1>الفيلم</h1>'
    + '<p class="muted">' + (sizeLine ? sizeLine + " · " : "") + 'شغّله من الزرار اللي تحت، أو حمّله.</p>'
    + '<a class="dl" href="/v/' + token + '" download>حمّل الفيلم</a>'
    + '</div></body></html>';
}

// A film record this process can serve: the local disk copy when it still has one,
// otherwise the durable GitHub asset with the same id.
async function filmRec(fid) {
  const rec = uploads.get(fid);
  if (rec && rec.ready) return rec;
  let asset = null;
  try { asset = await ghFind(fid, null); } catch (e) { asset = null; }
  if (!asset || !asset.id) return null;
  const made = { code: String(asset.name || "").split("__")[0], size: asset.size, ready: true, asset: asset.id, at: Date.now() };
  uploads.set(fid, made);
  return made;
}

// Serve a film with the Range the caller asked for, from disk or from the store.
async function serveFilm(req, res, rec) {
  const total = Number(rec.size) || 0;
  const rg = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || "").trim());
  let start = 0, end = total - 1;
  if (rg) { start = Number(rg[1]); if (rg[2]) end = Math.min(Number(rg[2]), total - 1); }
  if (!total) return jsonOut(res, 404, { error: "no_file" });
  if (start >= total) { res.writeHead(416, { "content-range": "bytes */" + total }); return res.end(); }
  const head = {
    "content-type": "video/mp4",
    "content-length": String(end - start + 1),
    "accept-ranges": "bytes",
    "content-range": "bytes " + start + "-" + end + "/" + total,
    "cache-control": "no-store",
  };
  if (!fs.existsSync(rec.path || "")) {
    const gid = rec.asset;
    const loc = gid ? await ghAssetUrl(gid) : null;
    if (!loc) return jsonOut(res, 404, { error: "no_file" });
    let up;
    try { up = await fetch(loc, { headers: { range: "bytes=" + start + "-" + end } }); }
    catch (e) { return jsonOut(res, 502, { error: "upstream" }); }
    if (up.status !== 206 && up.status !== 200) { ghUrlCache.delete(gid); return jsonOut(res, 502, { error: "upstream" }); }
    res.writeHead(rg ? 206 : 200, head);
    if (req.method === "HEAD") { try { up.body?.cancel(); } catch (e) {} return res.end(); }
    return pipeline(Readable.fromWeb(up.body), res).catch(() => { try { res.end(); } catch (e) {} });
  }
  res.writeHead(rg ? 206 : 200, head);
  if (req.method === "HEAD") return res.end();
  const stream = fs.createReadStream(rec.path, { start: start, end: end });
  stream.on("error", () => { try { res.end(); } catch (e) {} });
  return stream.pipe(res);
}

/* ---------- Durable Object shim ---------- */
class MemStorage {
  constructor(holder) { this.holder = holder; }
  async get(k) { return k === "room" ? (this.holder.data || undefined) : undefined; }
  async put(k, v) { if (k === "room") { this.holder.data = v; dirty = true; } }
  async deleteAll() { this.holder.data = null; dirty = true; }
}
class Stub {
  constructor(holder) { this.holder = holder; }
  async fetch(request) { return this.holder.instance.fetch(request); }
}

const { default: worker, Room } = await import(path.join(HERE, "worker.mjs"));

// The page is what used to write the room state after a fetch or an upload finished, so a phone
// that slept or a tab that closed right at the end left a finished film with no state at all.
// The server now writes it itself, with a short-lived owner session it mints here.
function mintOwnerCookie() {
  try {
    // 12 hours, the same life the Worker's own login gives and the same Max-Age the cookie
    // carries. A 10-minute token here logged the owner out mid-session: any reload after ten
    // minutes (opening a film from «المحفوظات», or the page updating itself on a new build)
    // landed him back on the password screen.
    const body = Buffer.from(JSON.stringify({ role: "owner", exp: Date.now() + 12 * 3600 * 1000 })).toString("base64url");
    const mac = crypto.createHmac("sha256", env.SESSION_SECRET || "").update(body).digest("base64url");
    return "sid=" + body + "." + mac;
  } catch (e) { return ""; }
}
// The owner password can be rotated without touching Render's env editor (which ignores
// programmatic input): the hash lives in a file in the private media repo. When that file
// exists it is the only accepted password; when it does not, the env hash decides as before.
let PW_CACHE = { at: 0, value: null };
async function ghPasswordHash() {
  if (Date.now() - PW_CACHE.at < 60000) return PW_CACHE.value;
  try {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/pw.txt`, {
      headers: { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json" }
    });
    if (!r.ok) { PW_CACHE = { at: Date.now(), value: null }; return null; }
    const j = await r.json();
    const txt = Buffer.from(String(j.content || ""), "base64").toString("utf8").trim();
    PW_CACHE = { at: Date.now(), value: txt || null };
    return PW_CACHE.value;
  } catch (e) { return null; }
}
function verifyLocalPassword(pw, stored) {
  const parts = String(stored || "").split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const clean = String(pw || "").replace(/\s+/g, "").toLowerCase();
  const hex = crypto.pbkdf2Sync(clean, Buffer.from(parts[0], "base64url"), 1000, 32, "sha256").toString("hex");
  return hex === parts[1];
}

// The durable copy: the film is pushed to the private store so it survives a restart.
// Runs after the page has already been told the film is ready.
async function makeDurable(rec, code, fid) {
  if (rec.asset || rec.uploading) return;
  rec.shownName = rec.shownName || rec.name || "";
  rec.uploading = true;
  try {
    const already = await ghFind(fid, null).catch(() => null);
    const up = already && already.id ? already : await ghUpload(rec.path, code + "__" + fid + ".mp4");
    if (up && up.id) {
      rec.asset = up.id; rec.name = up.name;
      console.log("durable copy ok", fid, up.size);
      ghFilmMetaSet(fid, { name: rec.shownName || "", size: up.size, room: code }).catch(() => {});
    }
    else console.error("durable copy failed", fid);
  } catch (e) { console.error("durable copy failed", fid, e && e.message); }
  rec.uploading = false;
}

async function putRoomFilm(code, fid) {
  try {
    const u = new URL("http://local/api/rooms/" + code + "/state");
    const st = { src: { url: "/api/file/" + fid, kind: "video" }, t: 0, playing: false };
    const r = await worker.fetch(new Request(u.toString(), {
      method: "POST",
      headers: { "content-type": "application/json", cookie: mintOwnerCookie() },
      body: JSON.stringify(st)
    }), env);
    return r.status === 200;
  } catch (e) { return false; }
}

const holderFor = (code) => {
  if (!rooms.has(code)) rooms.set(code, { data: null });
  const h = rooms.get(code);
  if (!h.instance) h.instance = new Room({ storage: new MemStorage(h) }, env);
  return h;
};
const env = {
  SESSION_SECRET: VARS.SESSION_SECRET || "",
  OWNER_PASSWORD_HASH: VARS.OWNER_PASSWORD_HASH || "",
  TURN_KEY_ID: VARS.TURN_KEY_ID, TURN_KEY_SECRET: VARS.TURN_KEY_SECRET,
  TURN_URL: VARS.TURN_URL, TURN_USER: VARS.TURN_USER, TURN_PASS: VARS.TURN_PASS,
  CF_RELAY: VARS.CF_RELAY, RELAY_SECRET: VARS.RELAY_SECRET,
  ROOMS_DO: {
    idFromName: (name) => String(name),
    get: (name) => new Stub(holderFor(String(name))),
  },
};

/* ---------- HTTP <-> fetch bridge ---------- */
const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || "localhost";
    const earlyPath = (req.url || "").split("?")[0];
    const proto = req.headers["x-forwarded-proto"] || "http";
    const url = `${proto}://${host}${req.url}`;
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers[k] = v;
    // A film piece goes straight to its offset on disk. This runs before the generic body
    // read below, so a 16 MB piece is never held in memory in full (and never twice): that
    // buffering was the reason a phone's upload crawled on a small instance.
    const earlyPart = earlyPath.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/upload\/([a-z0-9]+)\/part$/);
    if (earlyPart && req.method === "POST") {
      const rec = uploads.get(earlyPart[2]);
      if (!rec || rec.code !== earlyPart[1]) return jsonOut(res, 404, { error: "no_upload" });
      const idx = Number(new URL(req.url, "http://local").searchParams.get("i") || 0);
      const at = Date.now();
      const ws = fs.createWriteStream(rec.path, { flags: "r+", start: idx * CH });
      const hardStop = setTimeout(() => { try { req.destroy(); } catch (e) {} }, 180000);
      try { await pipeline(req, ws); }
      catch (e) {
        clearTimeout(hardStop);
        try { ws.destroy(); } catch (e2) {}
        console.error("piece failed", earlyPart[2], "i=" + idx, e && e.message);
        return jsonOut(res, 500, { error: "piece_failed" });
      }
      clearTimeout(hardStop);
      // Pieces arrive in parallel and out of order: count what is actually here, so a
      // late first piece can never make the film look complete.
      rec.parts = rec.parts || new Map();
      rec.parts.set(idx, ws.bytesWritten);
      let sum = 0;
      for (const v of rec.parts.values()) sum += v;
      rec.got = sum;
      rec.at = Date.now();
      console.log("piece", earlyPart[2], "i=" + idx, "bytes=" + ws.bytesWritten, "ms=" + (Date.now() - at));
      return jsonOut(res, 200, { ok: true, got: rec.got, pieces: rec.parts.size });
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;

    // Owner login: a hash kept in the private media repo, when present, is the password.
    if (earlyPath === "/api/login" && req.method === "POST") {
      const stored = await ghPasswordHash();
      if (stored) {
        let pw = "";
        try { pw = String(JSON.parse(body ? body.toString("utf8") : "{}").password || ""); } catch (e) {}
        if (!verifyLocalPassword(pw, stored)) return jsonOut(res, 401, { error: "bad_password" });
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "set-cookie": mintOwnerCookie() + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200", "cache-control": "no-store" });
        return res.end(JSON.stringify({ ok: true, role: "owner" }));
      }
    }
    // /owner is the owner's own door: the same page, served so the page never auto-joins a
    // room as a guest. A guest session left in his browser can then never lock him out.
    // Only the routing changes here; the password check is untouched.
    const ownerEntry = (earlyPath === "/owner" || earlyPath === "/owner/") && (req.method === "GET" || req.method === "HEAD");
    const reqUrl = ownerEntry ? url.replace(earlyPath, "/") : url;
    const init = { method: req.method, headers, redirect: "manual" };
    if (req.method !== "GET" && req.method !== "HEAD" && body) init.body = body;
    const r = new Request(reqUrl, init);
    try { Object.defineProperty(r, "cf", { value: { country: String(req.headers["cf-ipcountry"] || "") }, enumerable: true }); } catch (e) {}

    const pathname = new URL(reqUrl).pathname;

    // --- fetch a film from a link on the server, then store it like an upload ---
    const startFetch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/fetch$/);
    if (startFetch && req.method === "POST") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      let b = {};
      try { b = JSON.parse(body ? body.toString("utf8") : "{}"); } catch (e) {}
      const link = String(b.url || "").trim();
      if (!/^https?:\/\//i.test(link)) return jsonOut(res, 400, { error: "bad_url" });
      if (NOT_ALLOWED.test(link)) return jsonOut(res, 400, { error: "not_allowed" });
      const id = Math.random().toString(36).slice(2, 12);
      let linkHost = "";
      try { linkHost = new URL(link).hostname.replace(/^www\./, ""); } catch (e) {}
      const job = { code: startFetch[1], state: "starting", got: 0, total: 0, error: null, at: Date.now(), host: linkHost, detail: "" };
      FETCH_JOBS.set(id, job);
      (async () => {
        let target = link;
        if (/drive\.google\.com\//i.test(link)) {
          const d = await driveDirect(link);
          if (d) target = d;
        } else {
          // Share pages that have a plain file endpoint behind them.
          const wt = link.match(/wortrans\.com\/d\/([A-Za-z0-9]+)/);
          if (wt) target = "https://wortrans.com/download/" + wt[1];
          const px = link.match(/pixeldrain\.com\/u\/([A-Za-z0-9]+)/);
          if (px) target = "https://pixeldrain.com/api/file/" + px[1];
          if (/dropbox\.com\//i.test(link) && !/[?&]dl=1/.test(link)) target = link + (link.indexOf("?") >= 0 ? "&dl=1" : "?dl=1");
          if (/1drv\.ms|onedrive\.live\.com/i.test(link) && !/download=1/.test(link)) target = link + (link.indexOf("?") >= 0 ? "&download=1" : "?download=1");
        }
        const src = await fetchFilmSource(target, true);
        const r = src.r;
        job.via = src.via;
        if (!r) { job.state = "error"; job.error = "unreachable"; return; }
        const ct = String(r.headers.get("content-type") || "").toLowerCase();
        if (!r.ok || !r.body || ct.indexOf("text/html") >= 0) {
          job.state = "error"; job.error = "source_refused";
          // Name the reason, not just the status: a Drive quota page, a dead one-download
          // link and a Cloudflare wall all arrive as "an HTML page", and the page has to be
          // able to tell him which one he is looking at.
          let reason = "html_page";
          if (r.status === 404) reason = "not_found";
          else if (r.status === 410) reason = "expired";
          else if (r.status === 401 || r.status === 403) reason = "blocked";
          else if (r.status === 429) reason = "busy";
          else if (r.status >= 500) reason = "host_down";
          let head = "";
          const clen = Number(r.headers.get("content-length") || 0);
          if (ct.indexOf("text/html") >= 0 && (!clen || clen < 400000)) {
            try { head = (await r.text()).slice(0, 6000); } catch (e) { head = ""; }
            if (/quota|too many users have (viewed|downloaded)|limit exceeded/i.test(head)) reason = "quota";
            else if (/Just a moment|cf-browser-verification|Enable JavaScript and cookies|challenge-platform/i.test(head)) reason = "cloudflare";
            else if (/sign in|Sign in|login|تسجيل الدخول/i.test(head) && reason === "html_page") reason = "blocked";
          }
          job.reason = reason;
          job.detail = "status " + r.status + ", " + (ct || "no content-type");
          console.log("fetch refused:", linkHost, reason, job.detail);
          return;
        }
        const len = Number(r.headers.get("content-length") || 0);
        if (len && len > MAX_FILE) { job.state = "error"; job.error = "too_big"; return; }
        job.total = len; job.state = "downloading";
        fs.mkdirSync(UP_DIR, { recursive: true });
        const file = path.join(UP_DIR, id + ".bin");
        const ws = fs.createWriteStream(file);
        let got = 0;
        try {
          for await (const chunk of Readable.fromWeb(r.body)) {
            got += chunk.length;
            if (got > MAX_FILE) { job.state = "error"; job.error = "too_big"; try { ws.destroy(); fs.unlinkSync(file); } catch (e) {} return; }
            job.got = got;
            if (!ws.write(chunk)) await new Promise((res2) => ws.once("drain", res2));
          }
          ws.end();
          await new Promise((res2) => ws.on("finish", res2));
        } catch (e) {
          job.state = "error"; job.error = "download_failed";
          try { ws.destroy(); fs.unlinkSync(file); } catch (e2) {}
          return;
        }
        if (!got) { job.state = "error"; job.error = "empty"; try { fs.unlinkSync(file); } catch (e) {} return; }
        job.state = "saving"; job.total = job.total || got;
        let up = null;
        try { up = await ghUpload(file, startFetch[1] + "__" + id + ".mp4"); } catch (e) {}
        uploads.set(id, { code: startFetch[1], path: file, size: got, got, ready: true, at: Date.now(), asset: up && up.id });
        job.size = got; job.state = "ready";
        await putRoomFilm(startFetch[1], id);
      })().catch((e) => { console.error("fetch job failed", e && e.message); job.state = "error"; job.error = "failed"; });
      return jsonOut(res, 200, { id });
    }
    const pollFetch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/fetch\/([a-z0-9]+)$/);
    if (pollFetch && req.method === "GET") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      const job = FETCH_JOBS.get(pollFetch[2]);
      if (!job || job.code !== pollFetch[1]) return jsonOut(res, 404, { error: "no_job" });
      return jsonOut(res, 200, { state: job.state, got: job.got, total: job.total, error: job.error, reason: job.reason || "", size: job.size || 0, host: job.host || "", detail: job.detail || "", url: "/api/file/" + pollFetch[2] });
    }

    // --- room-scoped upload of a phone file (chunked, resumable, streamed from disk) ---
    const upInit = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/upload\/init$/);
    if (upInit && req.method === "POST") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      let initBody = {};
      try { initBody = JSON.parse(body ? body.toString("utf8") : "{}"); } catch (e) {}
      const size = Number(initBody.size) || 0;
      const shownName = String(initBody.name || "").slice(0, 120);
      if (!size || size > MAX_FILE) return jsonOut(res, 413, { error: "too_big", max: MAX_FILE });
      let total = 0;
      for (const u of uploads.values()) total += u.size;
      if (total + size > MAX_TOTAL) {
        const oldest = [...uploads.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) { try { fs.unlinkSync(oldest[1].path); } catch (e) {} uploads.delete(oldest[0]); total -= oldest[1].size; }
      }
      fs.mkdirSync(UP_DIR, { recursive: true });
      const id = Math.random().toString(36).slice(2, 12);
      const file = path.join(UP_DIR, id + ".bin");
      fs.writeFileSync(file, Buffer.alloc(0));
      uploads.set(id, { code: upInit[1], path: file, size, got: 0, at: Date.now(), name: shownName });
      return jsonOut(res, 200, { id, chunk: CH });
    }
    const upDone = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/upload\/([a-z0-9]+)\/done$/);
    if (upDone && req.method === "POST") {
      const rec = uploads.get(upDone[2]);
      if (!rec || rec.code !== upDone[1]) return jsonOut(res, 404, { error: "no_upload" });
      if (rec.got < rec.size) return jsonOut(res, 409, { error: "incomplete", got: rec.got, size: rec.size });
      rec.ready = true;
      await putRoomFilm(upDone[1], upDone[2]);
      // Answer the moment the film is on disk: it is playable from here, and pushing a few
      // hundred megabytes to the store takes another half a minute or more. Waiting for that
      // was the pause between "100%" and the player starting.
      const durable = !!rec.asset;
      jsonOut(res, 200, { url: "/api/file/" + upDone[2], size: rec.size, durable: durable });
      makeDurable(rec, upDone[1], upDone[2]).catch(() => {});
      return;
    }
    // A stored film, for the two people in the room. Being in the room is the permission here.
    const fileGet = pathname.match(/^\/api\/file\/([a-z0-9]+)$/);
    if (fileGet && (req.method === "GET" || req.method === "HEAD")) {
      const rec = await filmRec(fileGet[1]);
      if (!rec) return jsonOut(res, 404, { error: "no_file" });
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      let member = mj.role === "owner" || (mj.role === "guest" && String(mj.code || "").toUpperCase() === rec.code);
      // A film can be played in a room that never uploaded it (it comes from «المحفوظات»), and
      // the store record still names the room it was uploaded in. So a guest sitting in a room
      // that is playing this film is entitled to it too — otherwise her player gets a 403 and
      // says the format is not supported.
      if (!member && mj.role === "guest" && mj.code) {
        try {
          const stRes = await worker.fetch(new Request(url.replace(pathname, "/api/rooms/" + String(mj.code).toUpperCase() + "/state"), { headers }), env);
          const sj = await stRes.json().catch(() => ({}));
          const cur = String((sj && sj.state && sj.state.src && sj.state.src.url) || "");
          if (cur === "/api/file/" + fileGet[1]) member = true;
        } catch (e) {}
      }
      if (!member) return jsonOut(res, 403, { error: "not_invited" });
      return serveFilm(req, res, rec);
    }

    // Can this server reach the host at all? The page asks before it sends a whole film to
    // it: a host that answers the browser can still refuse this server (filebin does), and a
    // wasted few hundred megabytes is worse than a slow upload.
    const probeApi = pathname.match(/^\/api\/probe$/);
    if (probeApi && req.method === "GET") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      const target = new URL(url).searchParams.get("u") || "";
      if (!/^https:\/\//i.test(target)) return jsonOut(res, 400, { error: "bad_url" });
      try {
        const pg = await fetchFilmSource(target, false);
        const pr = pg.r;
        if (!pr) return jsonOut(res, 200, { ok: false, status: 0, type: "unreachable" });
        const pct = String(pr.headers.get("content-type") || "");
        const ok = pr.ok && pct.indexOf("text/html") < 0;
        try { if (pr.body) await pr.body.cancel(); } catch (e) {}
        console.log("probe", target.slice(0, 60), pr.status, pct.slice(0, 40), ok ? "ok" : "no");
        return jsonOut(res, 200, { ok: ok, status: pr.status, type: pct.slice(0, 60), via: pg.via, relay: pg.relay || "not needed" });
      } catch (e) {
        console.log("probe failed", target.slice(0, 60), e && e.message);
        return jsonOut(res, 200, { ok: false, status: 0, type: "unreachable" });
      }
    }

    // The room's invite, for the owner: a room opened from «المحفوظات» arrives by code
    // alone, and the invite button still has to hand out a working link.
    const inviteApi = pathname.match(/^\/api\/invite\/([A-Z0-9]{4,8})$/);
    if (inviteApi && req.method === "GET") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      const inv = crypto.createHmac("sha256", VARS.SESSION_SECRET || "").update("invite:" + inviteApi[1]).digest("base64url").slice(0, 22);
      return jsonOut(res, 200, { invite: inv });
    }

    // --- every film we keep, for the owner only («المحفوظات») ---
    const filmsApi = pathname.match(/^\/api\/films$/);
    if (filmsApi && req.method === "GET") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      const [list, meta] = await Promise.all([ghAssets().catch(() => []), ghFilmMeta().catch(() => ({}))]);
      const films = list
        .filter((a) => /\.mp4$/i.test(String(a.name || "")))
        .sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1))
        .map((a) => {
          const fid = String(a.name).replace(/\.mp4$/i, "").split("__").pop();
          const m = meta[fid] || {};
          const token = shareToken(fid);
          return {
            id: fid,
            room: String(a.name).split("__")[0] || "",
            name: m.name || "",
            size: a.size,
            at: a.created_at,
            path: "/s/" + token,
            url: proto + "://" + host + "/s/" + token,
          };
        });
      return jsonOut(res, 200, { films: films });
    }
    // Delete a film he no longer wants: the asset in the private store, the copy on disk and
    // its name. Only he can do this, and only for one film at a time.
    const filmDel = pathname.match(/^\/api\/films\/([a-z0-9]+)\/delete$/);
    if (filmDel && req.method === "POST") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      const fid = filmDel[1];
      const asset = await ghFind(fid, null).catch(() => null);
      if (!asset || !asset.id) return jsonOut(res, 404, { error: "no_file" });
      let ok = false;
      try {
        const dr = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/assets/${asset.id}`, {
          method: "DELETE",
          headers: { authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag" }
        });
        ok = dr.status === 204 || dr.ok;
        if (!ok) console.error("asset delete failed", fid, dr.status);
      } catch (e) { console.error("asset delete failed", fid, e && e.message); }
      const rec = uploads.get(fid);
      if (rec && rec.path) { try { fs.unlinkSync(rec.path); } catch (e) {} }
      uploads.delete(fid);
      await ghFilmMetaDelete(fid);
      console.log("film deleted", fid, ok ? "ok" : "asset failed");
      return jsonOut(res, ok ? 200 : 502, { ok: ok });
    }

    // Put a film he already has into a room (from «المحفوظات»), without uploading it again.
    const useFilm = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/use-film$/);
    if (useFilm && req.method === "POST") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "host_only" });
      let ub = {};
      try { ub = JSON.parse(body ? body.toString("utf8") : "{}"); } catch (e) {}
      const fid = String(ub.fid || "").replace(/[^a-z0-9]/g, "");
      const rec = fid ? await filmRec(fid) : null;
      if (!rec) return jsonOut(res, 404, { error: "no_file" });
      const ok = await putRoomFilm(useFilm[1], fid);
      return jsonOut(res, ok ? 200 : 500, { ok: ok, url: "/api/file/" + fid });
    }

    // --- the public film link: /s/<token> is the player page, /v/<token> is the film ---
    const sharePage = pathname.match(/^\/s\/([A-Za-z0-9._-]{3,90})$/);
    if (sharePage && (req.method === "GET" || req.method === "HEAD")) {
      const token = sharePage[1];
      const fid = shareFid(token);
      const rec = fid ? await filmRec(fid) : null;
      res.writeHead(rec ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" });
      return res.end(req.method === "HEAD" ? undefined : sharePageHtml(rec ? token : null, rec ? rec.size : 0));
    }
    const shareRaw = pathname.match(/^\/v\/([A-Za-z0-9._-]{3,90})$/);
    if (shareRaw && (req.method === "GET" || req.method === "HEAD")) {
      // Link-preview crawlers ask for the whole file. Answering them would stream a few
      // hundred megabytes to a bot that hangs up after the first byte, so they get nothing.
      if (/(whatsapp|facebookexternalhit|telegrambot|twitterbot|slackbot|discordbot|linkedinbot|pinterest|googlebot|bingbot|embedly|vkshare)/i.test(String(req.headers["user-agent"] || ""))) {
        res.writeHead(204, { "cache-control": "no-store" });
        return res.end();
      }
      const fid = shareFid(shareRaw[1]);
      const rec = fid ? await filmRec(fid) : null;
      if (!rec) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); return res.end("no film"); }
      return serveFilm(req, res, rec);
    }
    // The room asks for its film's public link. Owner, or the guest in that same room.
    const shareApi = pathname.match(/^\/api\/share\/([a-z0-9]+)$/);
    if (shareApi && req.method === "GET") {
      const rec = await filmRec(shareApi[1]);
      if (!rec) return jsonOut(res, 404, { error: "no_file" });
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      const member = mj.role === "owner" || (mj.role === "guest" && String(mj.code || "").toUpperCase() === rec.code);
      if (!member) return jsonOut(res, 403, { error: "not_invited" });
      const token = shareToken(shareApi[1]);
      return jsonOut(res, 200, { token: token, path: "/s/" + token, url: proto + "://" + host + "/s/" + token, size: rec.size });
    }

    // Serve the two browser libraries from this host instead of public CDNs:
    // some networks (Egyptian ISPs among them) cannot reach the CDNs at all.
    const VENDOR = {
      "/vendor/hls.min.js": { file: "vendor/hls.min.js", type: "application/javascript; charset=utf-8" },
      "/vendor/peerjs.min.js": { file: "vendor/peerjs.min.js", type: "application/javascript; charset=utf-8" },
    };
    if (VENDOR[pathname]) {
      const v = VENDOR[pathname];
      const data = fs.readFileSync(path.join(HERE, v.file));
      res.writeHead(200, { "content-type": v.type, "content-length": data.length, "cache-control": "public, max-age=31536000, immutable" });
      return res.end(req.method === "HEAD" ? undefined : data);
    }

    // A restart empties the rooms. When the owner opens one that has no film, put back the
    // film we already have durably (a GitHub release asset named "<CODE>__<id>.mp4").
    const stateLike = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/(state|chat)$/);
    if (stateLike && req.method === "GET") {
      let first = await worker.fetch(r, env);
      if (first.status === 200) {
        const txt = await first.text();
        let j = null;
        try { j = JSON.parse(txt); } catch (e) {}
        if (j && j.state && !j.state.src) {
          const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
          const mj = await me.json().catch(() => ({}));
          if (mj.role === "owner") {
            const a = await ghFind(null, stateLike[1]).catch(() => null);
            if (a && a.id && a.name) {
              const fid = String(a.name).split("__")[1].replace(/\.mp4$/, "");
              if (fid) {
                uploads.set(fid, { code: stateLike[1], size: a.size, ready: true, asset: a.id, at: Date.now() });
                const st = { src: { url: "/api/file/" + fid, kind: "video" }, t: 0, playing: false };
                const postUrl = url.replace(pathname, "/api/rooms/" + stateLike[1] + "/state");
                const post = await worker.fetch(new Request(postUrl, {
                  method: "POST",
                  headers: Object.assign({}, headers, { "content-type": "application/json" }),
                  body: JSON.stringify(st)
                }), env);
                if (post.status === 200) {
                  const again = await worker.fetch(r, env);
                  if (again.status === 200) {
                    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
                    return pipeline(Readable.fromWeb(again.body), res).catch(() => { try { res.end(); } catch (e) {} });
                  }
                }
              }
            }
          }
        }
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        return res.end(txt);
      }
      res.writeHead(first.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      return pipeline(Readable.fromWeb(first.body), res).catch(() => { try { res.end(); } catch (e) {} });
    }

    // ---- voice notes ----
    // A voice note is a few hundred kilobytes: it is kept on disk for playback and copied to
    // the private store so it is still there after a restart. The message itself is written by
    // the same room chat code, with the sender's own cookie, so the guest can send one too.
    const mVoice = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/voice$/);
    if (mVoice && req.method === "POST") {
      const code = mVoice[1];
      // The body was already read into `body` above (the same buffer the film pieces and the
      // login use); reading the stream again here would wait for an end that already passed.
      const buf = body || Buffer.alloc(0);
      if (buf.length > 6 * 1024 * 1024) return jsonOut(res, 413, { error: "too_big" });
      if (!buf.length) return jsonOut(res, 400, { error: "empty" });
      const dur = Math.max(0, Math.round(Number(new URL(url).searchParams.get("dur") || 0)));
      // Keep the container the phone actually recorded (iPhone gives mp4/aac, Android webm/opus),
      // so the other side gets a content type it can decode.
      const rawT = String(new URL(url).searchParams.get("t") || "").toLowerCase().split(";")[0].trim();
      const vType = /^audio\/(webm|mp4|ogg|aac|mpeg)$/.test(rawT) ? rawT : "audio/webm";
      const vExt = vType === "audio/mp4" ? ".mp4" : vType === "audio/ogg" ? ".ogg" : vType === "audio/aac" ? ".aac" : vType === "audio/mpeg" ? ".mp3" : ".webm";
      const name = code + "__" + Date.now().toString(36) + vExt;
      const dir = path.join(DATA_DIR, "voice");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name), buf);
      ghContentsPutB64("voice/" + name, buf.toString("base64"), null, "voice note " + name).catch(() => {});
      const post = await worker.fetch(new Request("http://local/api/rooms/" + code + "/chat", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: headers.cookie || "" },
        body: JSON.stringify({ kind: "voice", text: "", audio: "/api/voice/" + name, dur: dur })
      }), env);
      const txt = await post.text();
      if (post.status === 200) scheduleArchive(code);
      res.writeHead(post.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      return res.end(txt);
    }
    const gVoice = pathname.match(/^\/api\/voice\/([A-Z0-9]{4,8}__[a-z0-9]+\.(?:webm|mp4|ogg|aac|mp3))$/);
    if (gVoice && req.method === "GET") {
      const name = gVoice[1];
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      const ok = mj.role === "owner" || (mj.role === "guest" && mj.code && String(mj.code).toUpperCase() === name.split("__")[0]);
      if (!ok) return jsonOut(res, 403, { error: "forbidden" });
      const fp = path.join(DATA_DIR, "voice", name);
      let data = null;
      try { data = fs.readFileSync(fp); } catch (e) {}
      if (!data) {
        const g = await ghContentsGetB64("voice/" + name);
        if (!g) return jsonOut(res, 404, { error: "gone" });
        data = Buffer.from(g.b64, "base64");
        try { fs.mkdirSync(path.join(DATA_DIR, "voice"), { recursive: true }); fs.writeFileSync(fp, data); } catch (e) {}
      }
      const vct = name.endsWith(".mp4") ? "audio/mp4" : name.endsWith(".ogg") ? "audio/ogg" : name.endsWith(".aac") ? "audio/aac" : name.endsWith(".mp3") ? "audio/mpeg" : "audio/webm";
      res.writeHead(200, { "content-type": vct, "content-length": data.length, "cache-control": "private, max-age=86400" });
      return res.end(req.method === "HEAD" ? undefined : data);
    }

    // ---- the room log, for the owner only ----
    if (pathname === "/api/archive" && req.method === "GET") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "owner_only" });
      const idx = await ghContentsGet("archive/index.json");
      let list = [];
      try { list = idx ? JSON.parse(idx.text) : []; } catch (e) { list = []; }
      if (!Array.isArray(list)) list = [];
      return jsonOut(res, 200, { rooms: list });
    }
    const mArch = pathname.match(/^\/api\/archive\/([A-Z0-9]{4,8})$/);
    if (mArch && req.method === "GET") {
      const me = await worker.fetch(new Request(url.replace(pathname, "/api/me"), { headers }), env);
      const mj = await me.json().catch(() => ({}));
      if (mj.role !== "owner") return jsonOut(res, 403, { error: "owner_only" });
      const g = await ghContentsGet("archive/" + mArch[1] + ".json");
      if (!g) return jsonOut(res, 404, { error: "no_log" });
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      return res.end(g.text);
    }

    const resp = await worker.fetch(r, env);

    // Every write to a room refreshes its log.
    const mRoomWrite = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/(chat|del|react|state)$/);
    if (mRoomWrite && req.method === "POST" && resp.status === 200) scheduleArchive(mRoomWrite[1]);
    if (pathname === "/api/rooms" && req.method === "POST" && resp.status === 201) {
      const txt = await resp.text();
      try { const j = JSON.parse(txt); if (j && j.code) scheduleArchive(j.code); } catch (e) {}
      res.writeHead(201, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      return res.end(txt);
    }

    if (pathname === "/" && resp.status === 200 && req.method === "GET") {
      let page = await resp.text();
      page = page
        .split("https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js").join("/vendor/peerjs.min.js")
        .split("https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js").join("/vendor/hls.min.js");
      const h = new Headers(resp.headers);
      h.set("content-length", String(Buffer.byteLength(page)));
      res.writeHead(resp.status, Object.fromEntries(h));
      return res.end(page);
    }

    const outHeaders = {};
    for (const [k, v] of resp.headers) if (k.toLowerCase() !== "set-cookie") outHeaders[k] = v;
    const cookies = resp.headers.getSetCookie ? resp.headers.getSetCookie() : (resp.headers.get("set-cookie") ? [resp.headers.get("set-cookie")] : []);
    if (cookies.length) outHeaders["set-cookie"] = cookies;
    res.writeHead(resp.status, outHeaders);
    if (!resp.body) return res.end();
    await pipeline(Readable.fromWeb(resp.body), res);
  } catch (e) {
    if (e && (e.code === "ERR_STREAM_PREMATURE_CLOSE" || e.name === "AbortError")) return;
    console.error("request failed", e && e.stack || e);
    if (!res.headersSent) { res.writeHead(500, { "content-type": "text/plain" }); res.end("server error"); }
    else try { res.end(); } catch (e2) {}
  }
});
server.keepAliveTimeout = 65000;
server.requestTimeout = 0;
server.listen(PORT, () => console.log("listening on", PORT));
process.on("SIGTERM", () => { snapshot(); process.exit(0); });
process.on("SIGINT", () => { snapshot(); process.exit(0); });
