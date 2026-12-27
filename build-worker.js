/* Builds worker.js: one file that serves the UI, the API, and a Durable Object per room.
   Run: node build-worker.js  */
const fs = require("fs");
const path = require("path");

const rawHtml = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
const BUILD = process.env.WP_BUILD || String(Date.now());
const html = rawHtml.split("__BUILD__").join(BUILD);

const worker = `/* Amir & Sara - Cloudflare Worker + Durable Object (strongly consistent room state) */
const HTML = ${JSON.stringify(html)};
const BUILD = "${BUILD}";
let TURN_CACHE = { at: 0, servers: null };
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const enc = new TextEncoder();

function b64url(bytes) {
  let s = "";
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
}
function fromB64url(str) {
  const s = str.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(s);
  const u = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i);
  return u;
}
async function hmac(body, secret) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
}
async function inviteFor(code, secret) {
  // The invite is derived from the room code and the server secret, so a guest's
  // link keeps working even if the server restarted and lost its rooms.
  const mac = await hmac("invite:" + String(code || "").toUpperCase(), secret);
  return mac.slice(0, 22);
}
async function sign(payload, secret) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return body + "." + await hmac(body, secret);
}
async function unsign(token, secret) {
  if (!token || token.indexOf(".") < 0 || !secret) return null;
  const [body, mac] = token.split(".");
  const expect = await hmac(body, secret);
  if (mac !== expect) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (p.exp && Date.now() > p.exp) return null;
    return p;
  } catch (e) { return null; }
}
function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
async function pbkdf2(pw, saltB64) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromB64url(saltB64), iterations: 1000, hash: "SHA-256" }, key, 256);
  const b = new Uint8Array(bits);
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}
async function verifyPassword(pw, stored) {
  if (!stored || stored.indexOf(":") < 0) return false;
  const [salt, hash] = stored.split(":");
  // tolerate phone keyboards: strip spaces and ignore case (the password is lowercase + digits)
  const clean = String(pw || "").replace(/\\s+/g, "").toLowerCase();
  return safeEq(await pbkdf2(clean, salt), hash);
}
function cookies(req) {
  const out = {};
  (req.headers.get("cookie") || "").split(";").forEach(function (c) {
    const i = c.indexOf("="); if (i < 0) return;
    out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
function code5() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = "";
  for (let i = 0; i < 5; i++) s += A[crypto.getRandomValues(new Uint8Array(1))[0] % A.length];
  return s;
}
function json(code, obj, headers) {
  return new Response(JSON.stringify(obj), {
    status: code,
    headers: Object.assign({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, headers || {})
  });
}
const ownerOK = s => !!(s && s.role === "owner");
const canSee = (s, room) => !s || !room ? false : (ownerOK(s) || (s.role === "guest" && s.code === room.code && s.invite === room.invite));


/* ---------- link resolution: turn almost any link into something a browser can play ---------- */
function normalizeMediaUrl(raw) {
  let out = String(raw || "").trim();
  let m = out.match(/drive\\.google\\.com\\/file\\/d\\/([A-Za-z0-9_-]{10,})/);
  if (m) return "https://drive.usercontent.google.com/download?id=" + m[1] + "&export=download&confirm=t";
  m = out.match(/drive\\.google\\.com\\/(?:open|uc)\\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})/);
  if (m) return "https://drive.usercontent.google.com/download?id=" + m[1] + "&export=download&confirm=t";
  m = out.match(/pixeldrain\\.com\\/u\\/([A-Za-z0-9]+)/);
  if (m) return "https://pixeldrain.com/api/file/" + m[1];
  if (/dropbox\\.com/i.test(out)) {
    if (/[?&]dl=0/.test(out)) out = out.replace(/([?&])dl=0/, "$1dl=1");
    else if (!/[?&](dl|raw)=1/.test(out)) out += (out.indexOf("?") >= 0 ? "&" : "?") + "dl=1";
  }
  if (/1drv\\.ms|onedrive\\.live\\.com|sharepoint\\.com/i.test(out)) {
    if (!/[?&]download=1/.test(out)) out += (out.indexOf("?") >= 0 ? "&" : "?") + "download=1";
  }
  return out;
}
// A public Drive file needs the real confirm token from Google's "too large to scan" page.
// With that token the file streams straight to whoever asks, so each viewer pulls the film
// from Google directly with their own IP and nothing goes through this server.
async function driveDirect(link) {
  const dm = String(link).match(/drive\\.google\\.com\\/(?:file\\/d\\/|open\\?id=|uc\\?(?:[^#]*?&)?id=)([A-Za-z0-9_-]{20,})/);
  if (!dm) return null;
  const id = dm[1];
  let token = "";
  try {
    const w = await fetch("https://drive.usercontent.google.com/download?id=" + id + "&export=download", {
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" }
    });
    const html = await w.text();
    const m = html.match(/name="uuid"\\s+value="([^"]+)"/);
    if (m && m[1]) token = m[1];
  } catch (e) {}
  const base = "https://drive.usercontent.google.com/download?id=" + id + "&export=download";
  return token ? (base + "&confirm=" + encodeURIComponent(token) + "&uuid=" + encodeURIComponent(token)) : (base + "&confirm=t");
}

async function resolveMedia(raw) {
  const input = String(raw || "").trim();
  if (!/^https?:\\/\\//i.test(input)) return { ok: false, reason: "bad_url" };
  if (/youtu\\.be|youtube\\.com/i.test(input)) return { ok: false, reason: "youtube" };
  if (/drive\\.google\\.com\\//i.test(input)) {
    const direct = await driveDirect(input);
    if (!direct) return { ok: false, reason: "bad_url" };
    return { ok: true, kind: "video", url: direct, direct: true, drive: true };
  }
  const target = normalizeMediaUrl(input);
  let res;
  try {
    res = await fetch(target, {
      method: "GET", redirect: "follow",
      headers: {
        "range": "bytes=0-4095",
        "accept": "*/*",
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      }
    });
  } catch (e) { return { ok: false, reason: "unreachable" }; }
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  const finalUrl = res.url || target;
  let head = new Uint8Array(0);
  try {
    const ab = await res.arrayBuffer();
    head = new Uint8Array(ab).slice(0, 4096);
  } catch (e) {}
  const status = res.status;
  let ascii = "";
  for (let k = 0; k < Math.min(head.length, 80); k++) ascii += String.fromCharCode(head[k]);
  const isHtml = /^\\s*<(!doctype|html|\\?xml|head|body)/i.test(ascii) || /<html/i.test(ascii);
  const isHlsBody = ascii.indexOf("#EXTM3U") >= 0;
  const isMp4 = ascii.slice(4, 8) === "ftyp";
  const isMkv = head.length > 3 && head[0] === 0x1A && head[1] === 0x45 && head[2] === 0xDF && head[3] === 0xA3;
  const isOgg = ascii.slice(0, 4) === "OggS";
  const isMp3 = ascii.slice(0, 3) === "ID3" || (head.length > 1 && head[0] === 0xFF && (head[1] & 0xE0) === 0xE0);
  const realMedia = isMp4 || isMkv || isOgg || isMp3;
  const bytes = head.length;
  if (status === 401 || status === 403) return { ok: false, reason: "blocked", ct: ct, status: status };
  if (isHlsBody || ct.indexOf("mpegurl") >= 0) return { ok: true, kind: "hls", url: finalUrl };
  if (isHtml) return { ok: false, reason: "page", ct: ct, status: status };
  if (status >= 400) return { ok: false, reason: "unreachable", ct: ct, status: status };
  const needsProxy = /drive\.usercontent\.google\.com|drive\.google\.com|docs\.google\.com/i.test(finalUrl);
  if (realMedia) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes, proxy: needsProxy };
  const isMediaCt = ct.indexOf("video/") === 0 || ct.indexOf("audio/") === 0 || ct.indexOf("octet-stream") >= 0 || ct.indexOf("mp2t") >= 0;
  if (bytes < 512) return { ok: false, reason: "not_media", ct: ct, bytes: bytes, status: status };
  const needsProxy2 = /drive\.usercontent\.google\.com|drive\.google\.com|docs\.google\.com/i.test(finalUrl);
  if (isMediaCt) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes, proxy: needsProxy2 };
  const bare = finalUrl.split("#")[0].split("?")[0].toLowerCase();
  if (/\\.(mp4|m4v|webm|mov|mkv|ogv|mp3|m4a|aac|ogg)$/.test(bare)) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes };
  return { ok: false, reason: "unsupported", ct: ct, bytes: bytes, status: status };
}


const GH_REPO = "etfarag-site/etfarag-media";
const GH_TAG = "films";
const RANGE_CHUNK = 4 * 1024 * 1024;
function ghHeaders(env, extra) {
  return Object.assign({ authorization: "token " + String(env.GH_TOKEN || ""), accept: "application/vnd.github+json", "user-agent": "etfarag" }, extra || {});
}
async function ghReleaseId(env) {
  const r = await fetch("https://api.github.com/repos/" + GH_REPO + "/releases/tags/" + GH_TAG, { headers: ghHeaders(env) });
  if (!r.ok) return null;
  const j = await r.json().catch(function(){ return null; });
  return j && j.id;
}
async function ghAssets(env) {
  const rid = await ghReleaseId(env);
  if (!rid) return [];
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const r = await fetch("https://api.github.com/repos/" + GH_REPO + "/releases/" + rid + "/assets?per_page=100&page=" + page, { headers: ghHeaders(env) });
    if (!r.ok) break;
    const j = await r.json().catch(function(){ return []; });
    if (!Array.isArray(j) || !j.length) break;
    for (const a of j) out.push(a);
  }
  return out;
}
async function ghFilmList(env) {
  const assets = await ghAssets(env);
  const films = [];
  for (const a of assets) {
    const m = /^([A-Z0-9]{4,8})__([a-z0-9]+\\.mp4)$/.exec(a.name || "");
    if (!m) continue;
    films.push({ fid: m[2].replace(/\\.mp4$/, ""), code: m[1], size: a.size, id: a.id, name: a.name });
  }
  const seen = {};
  return films.filter(function (f) { if (seen[f.fid]) return false; seen[f.fid] = 1; return true; })
    .sort(function (a, b) { return b.size - a.size; });
}
async function archiveTouch(env, room) {
  try {
    if (!env.INDEX_DO) return;
    const msgs = room.messages || [];
    const last = msgs[msgs.length - 1];
    const entry = { code: room.code, updatedAt: Date.now(), first: (msgs[0] && msgs[0].at) || room.createdAt, count: msgs.length,
      last: last ? (last.kind === "voice" ? "🎤 فويس نوت" : String(last.text || "").slice(0, 80)) : "", who: last ? last.who : "" };
    const stub = env.INDEX_DO.get(env.INDEX_DO.idFromName("archive"));
    await stub.fetch(new Request("https://index/touch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(entry) }));
  } catch (e) {}
}
export class Index {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    const url = new URL(request.url);
    const step = url.pathname.replace(/^\\//, "");
    let list = (await this.state.storage.get("list")) || [];
    if (step === "touch") {
      let e = {};
      try { e = await request.json(); } catch (err) {}
      if (e && e.code) {
        const at = list.findIndex(function (x) { return x && x.code === e.code; });
        if (at >= 0) list[at] = e; else list.push(e);
        list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        list = list.slice(0, 300);
        await this.state.storage.put("list", list);
      }
      return json(200, { ok: true });
    }
    if (step === "list") return json(200, { rooms: list });
    return json(404, { error: "not_found" });
  }
}

export class Room {
  constructor(state, env) { this.state = state; this.env = env; }

  async fetch(request) {
    const url = new URL(request.url);
    const step = url.pathname.replace(/^\\//, "");
    const secret = this.env.SESSION_SECRET || "";
    const s = await unsign(cookies(request).sid, secret);
    let body = {};
    if (request.method === "POST" && String(request.headers.get("content-type") || "").indexOf("application/json") >= 0) {
      try { body = await request.json(); } catch (e) { body = {}; }
    }
    let room = await this.state.storage.get("room");

    if (step === "init") {
      if (!room) {
        room = { code: body.code, invite: body.invite, createdAt: Date.now(), seq: 0, messages: [],
                 state: { src: null, t: 0, playing: false, updatedAt: Date.now() } };
        await this.state.storage.put("room", room);
        await archiveTouch(this.env, room);
      }
      return json(200, { ok: true });
    }
    if (!room) return json(404, { error: "no_room" });
    if (Date.now() - room.createdAt > ROOM_TTL_MS) {
      await this.state.storage.deleteAll();
      return json(404, { error: "no_room" });
    }

    if (step === "join") {
      const want = String(body.invite || "");
      const derived = await inviteFor(room.code, secret);
      if (want !== room.invite && want !== derived) return json(403, { error: "bad_invite" });
      if (room.invite !== derived) { room.invite = derived; await this.state.storage.put("room", room); }
      const token = await sign({ role: "guest", code: room.code, invite: room.invite, exp: Date.now() + ROOM_TTL_MS }, secret);
      return json(200, { ok: true, code: room.code }, {
        "set-cookie": "sid=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=21600"
      });
    }
    if (!canSee(s, room)) return json(403, { error: "not_invited" });

    if (step === "state") {
      if (request.method === "GET") return json(200, { state: room.state, seq: room.seq });
      if (!ownerOK(s)) return json(403, { error: "host_only" });
      room.state = { src: body.src || null, t: Number(body.t) || 0, playing: !!body.playing, updatedAt: Date.now() };
      room.seq++;
      await this.state.storage.put("room", room);
      return json(200, { ok: true, seq: room.seq });
    }

    if (step === "chat") {
      if (request.method === "POST") {
        const kind = body.kind === "voice" ? "voice" : "text";
        const text = String(body.text || "").slice(0, 500);
        if (kind === "text" && !text) return json(400, { error: "empty" });
        const msg = { id: ++room.seq, who: ownerOK(s) ? "host" : "guest", text: text, at: Date.now() };
        if (kind === "voice") {
          msg.kind = "voice";
          msg.audio = String(body.audio || "").slice(0, 200);
          msg.dur = Math.max(0, Math.round(Number(body.dur) || 0));
        }
        const rid = Number(body.replyTo || 0);
        if (rid) {
          const orig = (room.messages || []).find(x => x.id === rid);
          if (orig) msg.reply = { id: orig.id, who: orig.who, text: String(orig.text || "").slice(0, 120) };
        }
        room.messages.push(msg);
        if (room.messages.length > 200) room.messages.shift();
        room.updatedAt = Date.now();
        await this.state.storage.put("room", room);
        await archiveTouch(this.env, room);
        return json(200, { ok: true, seq: room.seq });
      }
      const since = Number(url.searchParams.get("since") || 0);
      return json(200, { messages: room.messages.filter(x => x.id > since), seq: room.seq, state: room.state, now: Date.now() });
    }

    if (step === "voice") {
      if (request.method !== "POST") return json(405, { error: "bad_method" });
      const dur = Math.max(0, Math.round(Number(url.searchParams.get("dur") || 0)));
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!bytes.length || bytes.length > 6 * 1024 * 1024) return json(400, { error: "bad_audio" });
      let raw = "";
      for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      const b64 = btoa(raw);
      const vname = room.code + "__" + Math.random().toString(36).slice(2, 10) + ".webm";
      const CH = 100000;
      const parts = Math.max(1, Math.ceil(b64.length / CH));
      const ventries = {};
      for (let i = 0; i < parts; i++) ventries["v:" + vname + ":" + i] = b64.slice(i * CH, (i + 1) * CH);
      ventries["v:" + vname + ":n"] = parts;
      await this.state.storage.put(ventries);
      const vmsg = { id: ++room.seq, who: ownerOK(s) ? "host" : "guest", text: "", kind: "voice", audio: "/api/voice/" + vname, dur: dur, at: Date.now() };
      room.messages.push(vmsg);
      if (room.messages.length > 200) room.messages.shift();
      room.updatedAt = Date.now();
      await this.state.storage.put("room", room);
      await archiveTouch(this.env, room);
      return json(200, { ok: true, seq: room.seq, id: vmsg.id, audio: vmsg.audio });
    }
    if (step === "voiceget") {
      const vn = String(url.searchParams.get("name") || "");
      if (!/^[A-Z0-9]{4,8}__[a-z0-9]{4,16}\\.webm$/.test(vn)) return json(400, { error: "bad_name" });
      const np = Number(await this.state.storage.get("v:" + vn + ":n")) || 0;
      if (!np) return json(404, { error: "no_voice" });
      let vb64 = "";
      for (let i = 0; i < np; i++) vb64 += (await this.state.storage.get("v:" + vn + ":" + i)) || "";
      const bin = atob(vb64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return new Response(out, { headers: { "content-type": "audio/webm", "cache-control": "private, max-age=86400" } });
    }
    if (step === "invite") {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      return json(200, { invite: room.invite });
    }
    if (step === "usefilm") {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const ufid = String(body.fid || "").slice(0, 40);
      if (!/^[a-z0-9]+$/.test(ufid)) return json(400, { error: "bad_fid" });
      room.state = { src: { url: "/api/file/" + ufid, kind: "video" }, t: 0, playing: false, updatedAt: Date.now() };
      room.seq++;
      room.updatedAt = Date.now();
      await this.state.storage.put("room", room);
      await archiveTouch(this.env, room);
      return json(200, { ok: true, url: "/api/file/" + ufid });
    }
    if (step === "log") {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      return json(200, { code: room.code, updatedAt: room.updatedAt || room.createdAt, messages: room.messages || [] });
    }
    if (step === "ping") {
      const now = Date.now();
      const id = String(body.id || "").slice(0, 64);
      if (!id) return json(400, { error: "bad_id" });
      this.presence = this.presence || {};
      if (body.leave) delete this.presence[id];
      else this.presence[id] = { role: ownerOK(s) ? "host" : "guest", country: String(body.country || "").toUpperCase(), pid: String(body.pid || "").slice(0, 64), at: now };
      const people = [];
      for (const k of Object.keys(this.presence)) {
        const v = this.presence[k];
        if (!v || now - v.at > 120000) { delete this.presence[k]; continue; }
        people.push({ role: v.role, country: v.country || "", pid: v.pid || "" });
      }
      people.sort(function(a, b){ return a.role === b.role ? 0 : (a.role === "host" ? -1 : 1); });
      return json(200, { count: people.length, people: people });
    }

    if (step === "react") {
      const emoji = String(body.emoji || "").slice(0, 8);
      const msg = (room.messages || []).find(x => x.id === Number(body.id));
      if (!msg || !emoji) return json(400, { error: "bad_request" });
      const by = ownerOK(s) ? "host" : "guest";
      msg.reacts = msg.reacts || {};
      const arr = (msg.reacts[emoji] || []).slice();
      const i = arr.indexOf(by);
      if (i >= 0) arr.splice(i, 1); else arr.push(by);
      if (arr.length) msg.reacts[emoji] = arr; else delete msg.reacts[emoji];
      await this.state.storage.put("room", room);
      return json(200, { ok: true });
    }

    if (step === "del") {
      const id = Number(body.id || 0);
      const idx = (room.messages || []).findIndex(x => x.id === id);
      if (idx < 0) return json(404, { error: "not_found" });
      if (room.messages[idx].who !== (ownerOK(s) ? "host" : "guest")) return json(403, { error: "not_yours" });
      room.messages.splice(idx, 1);
      room.seq++;
      await this.state.storage.put("room", room);
      return json(200, { ok: true });
    }

    return json(404, { error: "not_found" });
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    const method = req.method.toUpperCase();
    const secret = env.SESSION_SECRET || "";
    const s = await unsign(cookies(req).sid, secret);

    if (method === "GET" && (p === "/" || p === "/index.html")) {
      return new Response(HTML, { headers: {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
        "x-frame-options": "DENY", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff"
      }});
    }

    if (method === "POST" && p === "/api/login") {
      let b = {};
      try { b = await req.json(); } catch (e) {}
      if (!await verifyPassword(b.password, env.OWNER_PASSWORD_HASH)) return json(401, { error: "bad_password" });
      const token = await sign({ role: "owner", exp: Date.now() + 12 * 3600 * 1000 }, secret);
      return json(200, { ok: true, role: "owner" }, {
        "set-cookie": "sid=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200"
      });
    }
    if (method === "POST" && p === "/api/logout") {
      return json(200, { ok: true }, { "set-cookie": "sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" });
    }
    if (method === "GET" && p === "/api/relaycheck") {
      const base = String(env.CF_RELAY || "").trim();
      const sec = String(env.RELAY_SECRET || "").trim();
      const probe = "https://drive.usercontent.google.com/download?id=18svGklj6vwupjk-u6llkpDXMisdEIcwr&export=download&confirm=t";
      const out = { relay: !!base, secret: !!sec, base: base.slice(0, 60) };
      if (base && sec) {
        try {
          const u = base + "?u=" + encodeURIComponent(probe) + "&s=" + encodeURIComponent(await hmac("relay:" + probe, sec));
          const r = await fetch(u, { headers: { range: "bytes=0-1023" } });
          const txt = await r.text();
          out.relayStatus = r.status;
          out.relayType = r.headers.get("content-type");
          out.relayBody = txt.slice(0, 80);
        } catch (e) { out.relayError = String(e && e.message || e).slice(0, 120); }
      }
      return json(200, out);
    }
    if (method === "GET" && p === "/api/build") {
      return json(200, { build: BUILD });
    }
    if (method === "GET" && p === "/api/me") {
      if (!s) return json(200, { role: "anon" });
      return json(200, { role: s.role, code: s.code || null });
    }
    if (method === "GET" && p === "/api/relay") {
      // Signed relay used by the Render deployment: Google throttles the Render egress
      // address for Drive files, but serves Cloudflare's fine. Only signed URLs, so this
      // is not an open proxy.
      const tgt = String(url.searchParams.get("u") || "");
      const sig = String(url.searchParams.get("s") || "");
      const rsecret = String(env.RELAY_SECRET || "");
      if (!rsecret || !/^https?:\\/\\//i.test(tgt)) return new Response("forbidden", { status: 403 });
      if (!safeEq(sig, await hmac("relay:" + tgt, rsecret))) return new Response("forbidden", { status: 403 });
      const rrng = String(req.headers.get("range") || "").trim();
      const RCHUNK = 256 * 1024;
      let rUp = rrng;
      const rrm = /^bytes=(\\d+)-(\\d*)$/.exec(rrng);
      if (!rrm) rUp = "bytes=0-" + (RCHUNK - 1);
      else if (!rrm[2]) { const st = Number(rrm[1]); rUp = "bytes=" + st + "-" + (st + RCHUNK - 1); }
      let rup;
      try { rup = await fetch(tgt, { redirect: "follow", headers: { range: rUp } }); }
      catch (e) { return new Response("upstream error", { status: 502 }); }
      const rh = new Headers();
      rh.set("content-type", rup.headers.get("content-type") || "application/octet-stream");
      for (const k of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
        const v = rup.headers.get(k);
        if (v) rh.set(k, v);
      }
      if (!rh.get("accept-ranges")) rh.set("accept-ranges", "bytes");
      rh.set("cache-control", "no-store");
      return new Response(rup.body, { status: rup.status, headers: rh });
    }

    if (method === "GET" && p === "/api/media") {
      const code = String(url.searchParams.get("c") || "").toUpperCase();
      const target = String(url.searchParams.get("u") || "");
      if (!/^[A-Z0-9]{4,8}$/.test(code) || !/^https?:\\/\\//i.test(target)) return new Response("forbidden", { status: 403 });
      const stubM = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(code));
      const stM = await stubM.fetch(new Request("https://room/state", { headers: { cookie: req.headers.get("cookie") || "" } }));
      if (stM.status !== 200) return new Response("forbidden", { status: 403 });
      let cur = null;
      try { const sj = await stM.json(); cur = sj && sj.state && sj.state.src && sj.state.src.url; } catch (e) {}
      if (!cur || cur !== target) return new Response("forbidden", { status: 403 });
      // Drive links need Google's confirm token before any server can read them.
      let upTarget = target;
      if (/drive\\.google\\.com\\//i.test(target)) {
        try { const dd = await driveDirect(target); if (dd) upTarget = dd; } catch (e) {}
      }
      const rng = String(req.headers.get("range") || "").trim();
      // Google Drive (and some other hosts) throttle an open-ended download to a trickle,
      // while a bounded range comes back at full speed. So never ask upstream for the whole
      // file: turn "bytes=A-" or no Range at all into a bounded chunk. The browser keeps
      // fetching the next chunk as it plays, because the reply still carries the full size.
      const CHUNK = 256 * 1024;
      let upRange = rng;
      const rm = /^bytes=(\\d+)-(\\d*)$/.exec(rng);
      if (!rm) upRange = "bytes=0-" + (CHUNK - 1);
      else if (!rm[2]) { const st = Number(rm[1]); upRange = "bytes=" + st + "-" + (st + CHUNK - 1); }
      const relayBase = String(env.CF_RELAY || "").trim();
      const rSecret = String(env.RELAY_SECRET || "").trim();
      const isGoogle = /^https?:\\/\\/(drive|drive\\.usercontent|docs)\\.google\\.com\\//i.test(target);

      // With a confirm token Google serves the file directly, so only fall back to the
      // relay when we could not get one.
      if (relayBase && rSecret && isGoogle && upTarget === target) {
        // Google refuses big ranges on a busy file and answers some requests with its
        // "quota exceeded" page. So fetch the range ourselves in 256 KB pieces through the
        // signed relay, retrying each piece, and hand the player one contiguous answer.
        const SUB = 256 * 1024, WIN = 4 * 1024 * 1024;
        const rm2 = /^bytes=(\\d+)-(\\d*)$/.exec(rng);
        let start = rm2 ? Number(rm2[1]) : 0;
        let end = start + WIN - 1;
        if (rm2 && rm2[2]) end = Math.min(end, Number(rm2[2]));
        const sig = encodeURIComponent(await hmac("relay:" + upTarget, rSecret));
        const ru = relayBase + "?u=" + encodeURIComponent(upTarget) + "&s=" + sig;
        const parts = [];
        let total = null, pos = start, lastCt = "video/mp4";
        while (pos <= end) {
          const subEnd = Math.min(pos + SUB - 1, end);
          let got = null;
          for (let a = 0; a < 6 && !got; a++) {
            try {
              const rr = await fetch(ru, { headers: { range: "bytes=" + pos + "-" + subEnd } });
              const ct = String(rr.headers.get("content-type") || "").toLowerCase();
              if (ct.indexOf("text/html") < 0 && (rr.status === 206 || rr.status === 200)) {
                const buf = new Uint8Array(await rr.arrayBuffer());
                if (buf.length) {
                  got = buf;
                  lastCt = ct || lastCt;
                  const crh = rr.headers.get("content-range") || "";
                  const m2 = crh.split("/");
                  if (m2.length === 2 && Number(m2[1])) total = Number(m2[1]);
                }
              }
            } catch (e) {}
            if (!got) await new Promise(function(r){ setTimeout(r, 90); });
          }
          if (!got) break;
          parts.push(got);
          pos += got.length;
          if (got.length < (subEnd - (pos - got.length) + 1)) break;
        }
        if (!parts.length) {
          return new Response("upstream busy", { status: 503, headers: { "retry-after": "1", "cache-control": "no-store" } });
        }
        let len = 0;
        for (const pt of parts) len += pt.length;
        const merged = new Uint8Array(len);
        let off = 0;
        for (const pt of parts) { merged.set(pt, off); off += pt.length; }
        const hh = new Headers();
        hh.set("content-type", lastCt);
        hh.set("content-length", String(len));
        hh.set("content-range", "bytes " + start + "-" + (start + len - 1) + "/" + (total || "*"));
        hh.set("accept-ranges", "bytes");
        hh.set("cache-control", "no-store");
        hh.set("x-content-type-options", "nosniff");
        return new Response(merged, { status: 206, headers: hh });
      }

      let up;
      try {
        up = await fetch(upTarget, { redirect: "follow", headers: { range: upRange, "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36" } });
      } catch (e) { return new Response("upstream error", { status: 502 }); }
      const h = new Headers();
      h.set("content-type", up.headers.get("content-type") || "application/octet-stream");
      for (const k of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
        const v = up.headers.get(k);
        if (v) h.set(k, v);
      }
      if (!h.get("accept-ranges")) h.set("accept-ranges", "bytes");
      h.set("cache-control", "no-store");
      h.set("x-content-type-options", "nosniff");
      return new Response(up.body, { status: up.status, headers: h });
    }

    if (method === "GET" && p === "/api/ice") {
      const servers = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
      let turn = false;
      const kid = String(env.TURN_KEY_ID || "").trim();
      const ksec = String(env.TURN_KEY_SECRET || "").trim();
      if (kid && ksec) {
        if (TURN_CACHE.servers && Date.now() - TURN_CACHE.at < 3600000) {
          for (const s of TURN_CACHE.servers) servers.push(s);
          turn = true;
        } else {
          try {
            const tr = await fetch("https://rtc.live.cloudflare.com/v1/turn/keys/" + kid + "/credentials/generate", {
              method: "POST",
              headers: { "authorization": "Bearer " + ksec, "content-type": "application/json" },
              body: JSON.stringify({ ttl: 86400 })
            });
            if (tr.ok) {
              const tj = await tr.json();
              const list = tj && tj.iceServers ? (Array.isArray(tj.iceServers) ? tj.iceServers : [tj.iceServers]) : [];
              if (list.length) {
                TURN_CACHE = { at: Date.now(), servers: list };
                for (const s of list) servers.push(s);
                turn = true;
              }
            }
          } catch (e) {}
        }
      } else {
        const tu = String(env.TURN_URL || "").trim();
        const tn = String(env.TURN_USER || "").trim();
        const tp = String(env.TURN_PASS || "").trim();
        if (tu && tn && tp) { servers.push({ urls: tu.split(","), username: tn, credential: tp }); turn = true; }
      }
      return json(200, { iceServers: servers, turn: turn });
    }
    if (method === "POST" && p === "/api/resolve") {
      if (!s) return json(403, { error: "owner_only" });
      let b = {};
      try { b = await req.json(); } catch (e) {}
      return json(200, await resolveMedia(b.url));
    }
    if (method === "POST" && p === "/api/rooms") {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const code = code5();
      const invite = await inviteFor(code, secret);
      const stub = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(code));
      await stub.fetch(new Request("https://room/init", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: code, invite: invite })
      }));
      return json(201, { code: code, invite: invite });
    }

    const mp = p.match(/^\\/api\\/rooms\\/([A-Z0-9]{4,8})\\/ping$/);
    if (mp) {
      let pb = {};
      try { pb = await req.json(); } catch (e) {}
      const cf = req.cf || {};
      const stubP = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(mp[1]));
      return stubP.fetch(new Request("https://room/ping", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: req.headers.get("cookie") || "" },
        body: JSON.stringify({ id: String(pb.id || ""), leave: !!pb.leave, country: String(cf.country || "").toUpperCase() })
      }));
    }

    const m = p.match(/^\\/api\\/rooms\\/([A-Z0-9]{4,8})\\/(join|state|chat|react|del)$/);
    if (m) {
      const stub = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(m[1]));
      const bodyText = method === "POST" ? await req.text() : undefined;
      const roomReq = function () {
        const target = new URL("https://room/" + m[2] + (url.search || ""));
        return stub.fetch(new Request(target.toString(), { method: method, headers: req.headers, body: bodyText }));
      };
      const initRoom = async function () {
        await stub.fetch(new Request("https://room/init", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: m[1], invite: await inviteFor(m[1], secret) })
        }));
      };
      if (m[2] === "join") { await initRoom(); return roomReq(); }
      let resp = await roomReq();
      // A restart forgets the rooms. The owner's own page must not sit on a dead room:
      // rebuild it and answer this very request, so the page reconnects by itself.
      if (resp.status === 404 && ownerOK(s)) { await initRoom(); resp = await roomReq(); }
      return resp;
    }

    if (method === "POST" && /^\\/api\\/rooms\\/[A-Z0-9]{4,8}\\/voice$/.test(p)) {
      const vcode = p.split("/")[3];
      const stubV = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(vcode));
      const vbuf = await req.arrayBuffer();
      return stubV.fetch(new Request("https://room/voice?dur=" + encodeURIComponent(url.searchParams.get("dur") || "0"), {
        method: "POST", headers: { "content-type": "application/octet-stream", cookie: req.headers.get("cookie") || "" }, body: vbuf
      }));
    }
    const mv = p.match(/^\\/api\\/voice\\/([A-Z0-9]{4,8}__[a-z0-9]{4,16}\\.webm)$/);
    if (method === "GET" && mv) {
      const stubVg = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(mv[1].split("__")[0]));
      return stubVg.fetch(new Request("https://room/voiceget?name=" + encodeURIComponent(mv[1]), {
        headers: { cookie: req.headers.get("cookie") || "" }
      }));
    }
    const mi = p.match(/^\\/api\\/invite\\/([A-Z0-9]{4,8})$/);
    if (method === "GET" && mi) {
      const stubI = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(mi[1]));
      return stubI.fetch(new Request("https://room/invite", { headers: { cookie: req.headers.get("cookie") || "" } }));
    }
    const mu = p.match(/^\\/api\\/rooms\\/([A-Z0-9]{4,8})\\/use-film$/);
    if (method === "POST" && mu) {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const stubU = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(mu[1]));
      const ub = await req.text();
      return stubU.fetch(new Request("https://room/usefilm", { method: "POST", headers: { "content-type": "application/json", cookie: req.headers.get("cookie") || "" }, body: ub }));
    }
    if (method === "GET" && p === "/api/films") {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const films = await ghFilmList(env);
      return json(200, { films: films.map(function (f) { return { id: f.fid, size: f.size, name: "" }; }) });
    }
    const mdel = p.match(/^\\/api\\/films\\/([a-z0-9]+)\\/delete$/);
    if (method === "POST" && mdel) {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const dfilms = await ghFilmList(env);
      const df = dfilms.find(function (x) { return x.fid === mdel[1]; });
      if (!df) return json(404, { error: "no_film" });
      const rd = await fetch("https://api.github.com/repos/" + GH_REPO + "/releases/assets/" + df.id, { method: "DELETE", headers: ghHeaders(env) });
      if (!rd.ok) return json(502, { error: "delete_failed" });
      return json(200, { ok: true });
    }
    const msh = p.match(/^\\/api\\/share\\/([a-z0-9]+)$/);
    if (method === "GET" && msh) {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      return json(200, { url: url.origin + "/api/file/" + msh[1] });
    }
    const mf = p.match(/^\\/api\\/file\\/([a-z0-9]+)$/);
    if (method === "GET" && mf) {
      const ffilms = await ghFilmList(env);
      const ff = ffilms.find(function (x) { return x.fid === mf[1]; });
      if (!ff) return json(404, { error: "no_film" });
      let start = 0, end = RANGE_CHUNK - 1;
      const range = req.headers.get("range") || "";
      const rm = /bytes=(\\d+)-(\\d*)/.exec(range);
      if (rm) { start = Number(rm[1]) || 0; end = rm[2] ? Math.min(Number(rm[2]), start + RANGE_CHUNK - 1) : start + RANGE_CHUNK - 1; }
      end = Math.max(start, end);
      end = Math.min(end, ff.size - 1);
      const rg = await fetch("https://api.github.com/repos/" + GH_REPO + "/releases/assets/" + ff.id, { headers: ghHeaders(env, { accept: "application/octet-stream", range: "bytes=" + start + "-" + end }) });
      if (!rg.ok) return json(502, { error: "store_failed" });
      const buf = await rg.arrayBuffer();
      return new Response(buf, { status: 206, headers: {
        "content-type": "video/mp4",
        "content-range": "bytes " + start + "-" + (start + buf.byteLength - 1) + "/" + ff.size,
        "content-length": String(buf.byteLength),
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=3600"
      }});
    }
    if (method === "GET" && p === "/api/archive") {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const stubA = env.INDEX_DO.get(env.INDEX_DO.idFromName("archive"));
      return stubA.fetch(new Request("https://index/list"));
    }
    const ma = p.match(/^\\/api\\/archive\\/([A-Z0-9]{4,8})$/);
    if (method === "GET" && ma) {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const stubL = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(ma[1]));
      return stubL.fetch(new Request("https://room/log", { headers: { cookie: req.headers.get("cookie") || "" } }));
    }

    return json(404, { error: "not_found" });
  }
};
`;

fs.writeFileSync(path.join(__dirname, "worker.js"), worker);
console.log("worker.js written", worker.length, "bytes");
