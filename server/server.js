/* Watch-together server: owner auth, invite-only rooms, server-enforced authorization.
   Node stdlib only (scrypt + HMAC). Same handlers map to Netlify Functions later. */
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 8099;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const OWNER_PASSWORD_HASH = process.env.OWNER_PASSWORD_HASH || null; // scrypt hash, set by owner
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

const rooms = new Map(); // code -> {id, hostSid, invite, createdAt, state, messages:[], seq}

function scryptHash(pw, salt) {
  return crypto.scryptSync(pw, salt, 64).toString("hex");
}
function verifyPassword(pw) {
  if (!OWNER_PASSWORD_HASH) return false;
  const [salt, hash] = OWNER_PASSWORD_HASH.split(":");
  if (!salt || !hash) return false;
  const calc = scryptHash(pw, salt);
  const a = Buffer.from(calc, "hex"), b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function makeHash(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + scryptHash(pw, salt);
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return body + "." + mac;
}
function unsign(token) {
  if (!token || token.indexOf(".") < 0) return null;
  const [body, mac] = token.split(".");
  const expect = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (p.exp && Date.now() > p.exp) return null;
    return p;
  } catch (e) { return null; }
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || "").split(";").forEach(function (c) {
    const i = c.indexOf("="); if (i < 0) return;
    out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
function session(req) { return unsign(parseCookies(req).sid); }
function code6() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = "";
  for (let i = 0; i < 5; i++) s += A[crypto.randomInt(A.length)];
  return s;
}
function json(res, code, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, extra || {}));
  res.end(body);
}
function body(req) {
  return new Promise(function (resolve) {
    let d = ""; req.on("data", function (c) { d += c; if (d.length > 1e5) req.destroy(); });
    req.on("end", function () { try { resolve(JSON.parse(d || "{}")); } catch (e) { resolve({}); } });
  });
}
function ownerOK(s) { return !!(s && s.role === "owner"); }
function roomAccess(s, room) {
  if (!s || !room) return false;
  if (ownerOK(s)) return true;
  return s.role === "guest" && s.code === room.code && s.invite === room.invite;
}
function sweep() {
  const now = Date.now();
  for (const [code, r] of rooms) if (now - r.createdAt > ROOM_TTL_MS) rooms.delete(code);
}
setInterval(sweep, 60000).unref();

const server = http.createServer(async function (req, res) {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  const s = session(req);
  const secure = ""; // cookies set httpOnly + SameSite; Secure added behind https

  try {
    if (req.method === "GET" && (p === "/" || p === "/index.html")) {
      const f = path.join(__dirname, "..", "index.html");
      const html = fs.readFileSync(f);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(html);
    }

    if (req.method === "POST" && p === "/api/login") {
      const b = await body(req);
      if (!verifyPassword(String(b.password || ""))) return json(res, 401, { error: "bad_password" });
      const token = sign({ role: "owner", exp: Date.now() + 12 * 3600 * 1000 });
      return json(res, 200, { ok: true, role: "owner" }, {
        "set-cookie": "sid=" + encodeURIComponent(token) + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200" + secure
      });
    }

    if (req.method === "POST" && p === "/api/logout") {
      return json(res, 200, { ok: true }, { "set-cookie": "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" });
    }

    if (req.method === "POST" && p === "/api/rooms") {
      if (!ownerOK(s)) return json(res, 403, { error: "owner_only" });
      const code = code6();
      const room = {
        code: code, invite: crypto.randomBytes(16).toString("base64url"),
        createdAt: Date.now(), state: { src: null, t: 0, playing: false, updatedAt: Date.now() },
        messages: [], seq: 0
      };
      rooms.set(code, room);
      return json(res, 201, { code: code, invite: room.invite, joinUrl: "/#r=" + code + "&i=" + room.invite });
    }

    let m = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/join$/);
    if (req.method === "POST" && m) {
      const room = rooms.get(m[1]);
      const b = await body(req);
      if (!room) return json(res, 404, { error: "no_room" });
      if (String(b.invite || "") !== room.invite) return json(res, 403, { error: "bad_invite" });
      const token = sign({ role: "guest", code: room.code, invite: room.invite, exp: Date.now() + ROOM_TTL_MS });
      return json(res, 200, { ok: true, code: room.code }, {
        "set-cookie": "sid=" + encodeURIComponent(token) + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=21600" + secure
      });
    }

    m = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/state$/);
    if (m) {
      const room = rooms.get(m[1]);
      if (!room) return json(res, 404, { error: "no_room" });
      if (req.method === "GET") {
        if (!roomAccess(s, room)) return json(res, 403, { error: "not_invited" });
        return json(res, 200, { state: room.state, seq: room.seq, role: ownerOK(s) ? "owner" : "guest" });
      }
      if (req.method === "POST") {
        if (!ownerOK(s)) return json(res, 403, { error: "host_only" });
        const b = await body(req);
        room.state = { src: b.src || null, t: Number(b.t) || 0, playing: !!b.playing, updatedAt: Date.now() };
        room.seq++;
        return json(res, 200, { ok: true, seq: room.seq });
      }
    }

    m = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/react$/);
    if (req.method === "POST" && m) {
      const room = rooms.get(m[1]);
      if (!room) return json(res, 404, { error: "no_room" });
      if (!roomAccess(s, room)) return json(res, 403, { error: "not_invited" });
      const b = await body(req);
      const emoji = String(b.emoji || "").slice(0, 8);
      const msg = room.messages.find(function (x) { return x.id === Number(b.id); });
      if (!msg || !emoji) return json(res, 400, { error: "bad_request" });
      const by = ownerOK(s) ? "host" : "guest";
      msg.reacts = msg.reacts || {};
      const arr = (msg.reacts[emoji] || []).slice();
      const i = arr.indexOf(by);
      if (i >= 0) arr.splice(i, 1); else arr.push(by);
      if (arr.length) msg.reacts[emoji] = arr; else delete msg.reacts[emoji];
      return json(res, 200, { ok: true });
    }

    m = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/chat$/);
    if (m) {
      const room = rooms.get(m[1]);
      if (!room) return json(res, 404, { error: "no_room" });
      if (!roomAccess(s, room)) return json(res, 403, { error: "not_invited" });
      if (req.method === "POST") {
        const b = await body(req);
        const text = String(b.text || "").slice(0, 500);
        if (!text) return json(res, 400, { error: "empty" });
        room.messages.push({ id: ++room.seq, who: ownerOK(s) ? "host" : "guest", text: text, at: Date.now() });
        if (room.messages.length > 200) room.messages.shift();
        return json(res, 200, { ok: true, seq: room.seq });
      }
      if (req.method === "GET") {
        const since = Number(url.searchParams.get("since") || 0);
        return json(res, 200, { messages: room.messages.filter(function (x) { return x.id > since; }), seq: room.seq, state: room.state });
      }
    }

    if (req.method === "GET" && p === "/api/me") {
      if (!s) return json(res, 200, { role: "anon" });
      return json(res, 200, { role: s.role, code: s.code || null });
    }

    return json(res, 404, { error: "not_found" });
  } catch (e) {
    return json(res, 500, { error: "server_error", detail: String(e && e.message) });
  }
});

if (require.main === module) {
  server.listen(PORT, "127.0.0.1", function () { console.log("listening on " + PORT); });
}
module.exports = { server, makeHash, rooms };
