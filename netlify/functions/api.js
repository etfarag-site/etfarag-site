/* Netlify Function: owner auth, invite-only rooms, server-side authorization.
   Storage: Netlify Blobs (durable across invocations). No in-memory state is trusted. */
const crypto = require("crypto");

const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

function secret() { return process.env.SESSION_SECRET || ""; }
function scryptHash(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString("hex"); }
function verifyPassword(pw) {
  const raw = process.env.OWNER_PASSWORD_HASH || "";
  const [salt, hash] = raw.split(":");
  if (!salt || !hash) return false;
  const calc = scryptHash(String(pw || ""), salt);
  const a = Buffer.from(calc, "hex"), b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// The same password as the Render version: its hash lives in the private store as
// "<salt>:<pbkdf2 hex>", and the password is compared the same way (lower-cased, spaces gone).
function verifyStoredPassword(pw, stored) {
  const parts = String(stored || "").trim().split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const clean = String(pw || "").replace(/\s+/g, "").toLowerCase();
  const hex = crypto.pbkdf2Sync(clean, Buffer.from(parts[0], "base64url"), 1000, 32, "sha256").toString("hex");
  return hex === parts[1];
}
async function ownerPasswordOk(pw) {
  if (verifyPassword(pw)) return true;
  try {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/contents/pw.txt`, { headers: ghHeaders() });
    if (!r.ok) return false;
    const j = await r.json();
    const stored = Buffer.from(String(j.content || "").replace(/\s+/g, ""), "base64").toString("utf8");
    return verifyStoredPassword(pw, stored);
  } catch (e) { return false; }
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return body + "." + mac;
}
function unsign(token) {
  if (!token || token.indexOf(".") < 0 || !secret()) return null;
  const [body, mac] = token.split(".");
  const expect = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (p.exp && Date.now() > p.exp) return null;
    return p;
  } catch (e) { return null; }
}
function cookies(event) {
  const out = {};
  const h = event.headers.cookie || event.headers.Cookie || "";
  h.split(";").forEach(function (c) {
    const i = c.indexOf("="); if (i < 0) return;
    out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
function session(event) { return unsign(cookies(event).sid); }
function code5() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = "";
  for (let i = 0; i < 5; i++) s += A[crypto.randomInt(A.length)];
  return s;
}
function reply(code, obj, headers) {
  return {
    statusCode: code,
    headers: Object.assign({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, headers || {}),
    body: JSON.stringify(obj)
  };
}
function ownerOK(s) { return !!(s && s.role === "owner"); }
function access(s, room) {
  if (!s || !room) return false;
  if (ownerOK(s)) return true;
  return s.role === "guest" && s.code === room.code && s.invite === room.invite;
}


/* ---------- GitHub film store ----------
   The films live as release assets in the private media repo. A function cannot stream a whole
   200 MB film (Netlify caps the response and the call), so the browser is served in small ranges
   and asks again as it plays. The token never leaves the server. */
const GH_REPO = process.env.GH_REPO || "etfarag-site/etfarag-media";
const GH_TAG = process.env.GH_TAG || "films";
const GH_TOKEN = process.env.GH_TOKEN || "";
const RANGE_CHUNK = 4 * 1024 * 1024;
function ghHeaders(extra) {
  return Object.assign({ authorization: "token " + GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "etfarag" }, extra || {});
}
async function ghReleaseId() {
  const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/tags/${GH_TAG}`, { headers: ghHeaders() });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  return j && j.id;
}
async function ghAssets() {
  const rid = await ghReleaseId();
  if (!rid) return [];
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/${rid}/assets?per_page=100&page=${page}`, { headers: ghHeaders() });
    if (!r.ok) break;
    const j = await r.json().catch(() => []);
    if (!Array.isArray(j) || !j.length) break;
    out.push.apply(out, j);
  }
  return out;
}
async function ghFilmList() {
  const assets = await ghAssets();
  const films = [];
  for (const a of assets) {
    const m = /^([A-Z0-9]{4,8})__([a-z0-9]+\.mp4)$/.exec(a.name || "");
    if (!m) continue;
    films.push({ fid: m[2].replace(/\.mp4$/, ""), code: m[1], size: a.size, id: a.id, name: a.name });
  }
  const seen = {};
  return films.filter(function (f) { if (seen[f.fid]) return false; seen[f.fid] = 1; return true; })
    .sort(function (a, b) { return b.size - a.size; });
}

/* store is injected so the same code runs on Netlify Blobs and in a local shim */
async function handle(event, store) {
  // The /api/* redirect can hand the function either the rewritten path or the original one.
  const path = ((event.path || "").replace(/^\/.netlify\/functions\/api/, "").replace(/^\/api(?=\/|$)/, "")) || "/";
  const method = (event.httpMethod || "GET").toUpperCase();
  const qs = event.queryStringParameters || {};
  const s = session(event);
  const read = async (code) => {
    const room = await store.get("room:" + code);
    if (!room) return null;
    if (Date.now() - room.createdAt > ROOM_TTL_MS) { await store.del("room:" + code); return null; }
    return room;
  };
  const write = async (room) => {
    room.updatedAt = Date.now();
    await store.set("room:" + room.code, room);
    // the log index is what the owner's home screen reads
    try {
      const list = (await store.get("archive:index")) || [];
      const arr = Array.isArray(list) ? list : [];
      const last = (room.messages || [])[room.messages.length - 1];
      const entry = {
        code: room.code, updatedAt: room.updatedAt,
        first: (room.messages && room.messages[0] && room.messages[0].at) || room.createdAt,
        count: (room.messages || []).length,
        last: last ? (last.kind === "voice" ? "🎤 فويس نوت" : String(last.text || "").slice(0, 80)) : "",
        who: last ? last.who : ""
      };
      const at = arr.findIndex(function (x) { return x && x.code === room.code; });
      if (at >= 0) arr[at] = entry; else arr.push(entry);
      arr.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      await store.set("archive:index", arr.slice(0, 300));
    } catch (e) {}
  };
  let body = {};
  if (event.body) { try { body = JSON.parse(event.body); } catch (e) { body = {}; } }

  if (method === "POST" && path === "/login") {
    if (!(await ownerPasswordOk(body.password))) return reply(401, { error: "bad_password" });
    const token = sign({ role: "owner", exp: Date.now() + 12 * 3600 * 1000 });
    return reply(200, { ok: true, role: "owner" }, {
      "set-cookie": "sid=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200"
    });
  }
  if (method === "POST" && path === "/logout") {
    return reply(200, { ok: true }, { "set-cookie": "sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" });
  }
  if (method === "GET" && path === "/me") {
    if (!s) return reply(200, { role: "anon" });
    return reply(200, { role: s.role, code: s.code || null });
  }
  if (method === "POST" && path === "/rooms") {
    if (!ownerOK(s)) return reply(403, { error: "owner_only" });
    const room = {
      code: code5(), invite: crypto.randomBytes(16).toString("base64url"),
      createdAt: Date.now(), seq: 0, messages: [],
      state: { src: null, t: 0, playing: false, updatedAt: Date.now() }
    };
    await write(room);
    return reply(201, { code: room.code, invite: room.invite });
  }

  let m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/join$/);
  if (method === "POST" && m) {
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    if (String(body.invite || "") !== room.invite) return reply(403, { error: "bad_invite" });
    const token = sign({ role: "guest", code: room.code, invite: room.invite, exp: Date.now() + ROOM_TTL_MS });
    return reply(200, { ok: true, code: room.code }, {
      "set-cookie": "sid=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=21600"
    });
  }

  m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/state$/);
  if (m) {
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    if (!access(s, room)) return reply(403, { error: "not_invited" });
    if (method === "GET") return reply(200, { state: room.state, seq: room.seq });
    if (method === "POST") {
      if (!ownerOK(s)) return reply(403, { error: "host_only" });
      room.state = { src: body.src || null, t: Number(body.t) || 0, playing: !!body.playing, updatedAt: Date.now() };
      room.seq++;
      await write(room);
      return reply(200, { ok: true, seq: room.seq });
    }
  }

  m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/react$/);
  if (method === "POST" && m) {
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    if (!access(s, room)) return reply(403, { error: "not_invited" });
    const emoji = String(body.emoji || "").slice(0, 8);
    const msg = (room.messages || []).find(function (x) { return x.id === Number(body.id); });
    if (!msg || !emoji) return reply(400, { error: "bad_request" });
    const by = ownerOK(s) ? "host" : "guest";
    msg.reacts = msg.reacts || {};
    const arr = (msg.reacts[emoji] || []).slice();
    const i = arr.indexOf(by);
    if (i >= 0) arr.splice(i, 1); else arr.push(by);
    if (arr.length) msg.reacts[emoji] = arr; else delete msg.reacts[emoji];
    await write(room);
    return reply(200, { ok: true });
  }

  m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/chat$/);
  if (m) {
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    if (!access(s, room)) return reply(403, { error: "not_invited" });
    if (method === "POST") {
      const text = String(body.text || "").slice(0, 500);
      if (!text) return reply(400, { error: "empty" });
      room.messages.push({ id: ++room.seq, who: ownerOK(s) ? "host" : "guest", text: text, at: Date.now() });
      if (room.messages.length > 200) room.messages.shift();
      await write(room);
      return reply(200, { ok: true, seq: room.seq });
    }
    if (method === "GET") {
      const since = Number(qs.since || 0);
      return reply(200, {
        messages: room.messages.filter(function (x) { return x.id > since; }),
        seq: room.seq, state: room.state
      });
    }
  }

  /* ---------- presence ---------- */
  m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/ping$/);
  if (method === "POST" && m) {
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    if (!access(s, room)) return reply(403, { error: "not_invited" });
    const id = String(body.id || "").slice(0, 64);
    if (!id) return reply(400, { error: "bad_id" });
    const now = Date.now();
    room.presence = room.presence || {};
    if (body.leave) delete room.presence[id];
    else room.presence[id] = { role: ownerOK(s) ? "host" : "guest", country: String(body.country || "").toUpperCase(), pid: String(body.pid || "").slice(0, 64), at: now };
    const people = [];
    Object.keys(room.presence).forEach(function (k) {
      const v = room.presence[k];
      if (!v || now - v.at > 120000) { delete room.presence[k]; return; }
      people.push({ role: v.role, country: v.country || "", pid: v.pid || "" });
    });
    await write(room);
    return reply(200, { count: people.length, people: people });
  }

  m = path.match(/^\/invite\/([A-Z0-9]{4,8})$/);
  if (method === "GET" && m) {
    if (!ownerOK(s)) return reply(403, { error: "owner_only" });
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    return reply(200, { invite: room.invite });
  }

  m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/del$/);
  if (method === "POST" && m) {
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    if (!access(s, room)) return reply(403, { error: "not_invited" });
    const idx = (room.messages || []).findIndex(function (x) { return x.id === Number(body.id); });
    if (idx < 0) return reply(404, { error: "not_found" });
    if (room.messages[idx].who !== (ownerOK(s) ? "host" : "guest")) return reply(403, { error: "not_yours" });
    room.messages.splice(idx, 1);
    room.seq++;
    await write(room);
    return reply(200, { ok: true });
  }

  /* ---------- voice notes ---------- */
  m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/voice$/);
  if (method === "POST" && m) {
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    if (!access(s, room)) return reply(403, { error: "not_invited" });
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64") : Buffer.from(event.body || "", "utf8");
    if (!raw.length) return reply(400, { error: "empty" });
    if (raw.length > 6 * 1024 * 1024) return reply(413, { error: "too_big" });
    const name = m[1] + "__" + Date.now().toString(36) + ".webm";
    await store.setRaw("voice:" + name, raw.toString("base64"));
    const dur = Math.max(0, Math.round(Number(qs.dur || 0)));
    room.messages.push({ id: ++room.seq, who: ownerOK(s) ? "host" : "guest", text: "", kind: "voice", audio: "/api/voice/" + name, dur: dur, at: Date.now() });
    if (room.messages.length > 200) room.messages.shift();
    await write(room);
    return reply(200, { ok: true, seq: room.seq });
  }
  m = path.match(/^\/voice\/([A-Z0-9]{4,8}__[a-z0-9]+\.webm)$/);
  if (method === "GET" && m) {
    const ok = ownerOK(s) || (s && s.role === "guest" && s.code && String(s.code).toUpperCase() === m[1].split("__")[0]);
    if (!ok) return reply(403, { error: "forbidden" });
    const b64 = await store.getRaw("voice:" + m[1]);
    if (!b64) return reply(404, { error: "gone" });
    return { statusCode: 200, headers: { "content-type": "audio/webm", "cache-control": "private, max-age=86400" }, body: b64, isBase64Encoded: true };
  }

  /* ---------- films ---------- */
  if (method === "GET" && path === "/films") {
    if (!ownerOK(s)) return reply(403, { error: "owner_only" });
    const films = await ghFilmList();
    return reply(200, { films: films.map(function (f) { return { id: f.fid, size: f.size, name: "" }; }) });
  }
  m = path.match(/^\/rooms\/([A-Z0-9]{4,8})\/use-film$/);
  if (method === "POST" && m) {
    if (!ownerOK(s)) return reply(403, { error: "owner_only" });
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_room" });
    const fid = String(body.fid || "").slice(0, 40);
    if (!/^[a-z0-9]+$/.test(fid)) return reply(400, { error: "bad_fid" });
    room.state = { src: { url: "/api/file/" + fid, kind: "video" }, t: 0, playing: false, updatedAt: Date.now() };
    room.seq++;
    await write(room);
    return reply(200, { ok: true, url: "/api/file/" + fid });
  }
  m = path.match(/^\/file\/([a-z0-9]+)$/);
  if (method === "GET" && m) {
    const films = await ghFilmList();
    const f = films.find(function (x) { return x.fid === m[1]; });
    if (!f) return reply(404, { error: "no_film" });
    let start = 0, end = RANGE_CHUNK - 1;
    const range = event.headers && (event.headers.range || event.headers.Range);
    if (range) {
      const rm = /bytes=(\d+)-(\d*)/.exec(range);
      if (rm) { start = Number(rm[1]) || 0; end = rm[2] ? Math.min(Number(rm[2]), start + RANGE_CHUNK - 1) : start + RANGE_CHUNK - 1; }
    }
    end = Math.min(end, f.size - 1);
    const r = await fetch(`https://api.github.com/repos/${GH_REPO}/releases/assets/${f.id}`, {
      headers: ghHeaders({ accept: "application/octet-stream", range: "bytes=" + start + "-" + end })
    });
    if (!r.ok) return reply(502, { error: "store_failed" });
    const buf = Buffer.from(await r.arrayBuffer());
    return {
      statusCode: 206,
      headers: {
        "content-type": "video/mp4",
        "content-range": "bytes " + start + "-" + (start + buf.length - 1) + "/" + f.size,
        "content-length": String(buf.length),
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=3600"
      },
      body: buf.toString("base64"),
      isBase64Encoded: true
    };
  }

  /* ---------- the room log ---------- */
  if (method === "GET" && path === "/archive") {
    if (!ownerOK(s)) return reply(403, { error: "owner_only" });
    const list = (await store.get("archive:index")) || [];
    return reply(200, { rooms: Array.isArray(list) ? list : [] });
  }
  m = path.match(/^\/archive\/([A-Z0-9]{4,8})$/);
  if (method === "GET" && m) {
    if (!ownerOK(s)) return reply(403, { error: "owner_only" });
    const room = await read(m[1]);
    if (!room) return reply(404, { error: "no_log" });
    return reply(200, { code: room.code, updatedAt: room.updatedAt || room.createdAt, messages: room.messages || [] });
  }

  return reply(404, { error: "not_found" });
}

exports.handler = async function (event) {
  const blobs = require("@netlify/blobs");
  // The Lambda-compatible runtime hands the Blobs context in the event, not in the environment.
  if (typeof blobs.connectLambda === "function") { try { blobs.connectLambda(event); } catch (e) {} }
  const getStore = blobs.getStore;
  // Strong consistency needs the site's own Blobs credentials. When they are present the store
  // talks to the API directly (reads are immediately consistent); otherwise it falls back to the
  // runtime's store, which is only eventually consistent.
  const store = process.env.NETLIFY_TOKEN
    ? getStore({ name: "watchparty", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN })
    : getStore({ name: "watchparty" });
  return handle(event, {
    get: function (k) { return store.get(k, { type: "json" }); },
    set: function (k, v) { return store.setJSON(k, v); },
    del: function (k) { return store.delete(k); },
    getRaw: function (k) { return store.get(k); },
    setRaw: function (k, v) { return store.set(k, v); }
  });
};

exports.handle = handle; // exported for the local adapter test
