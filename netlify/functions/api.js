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

/* store is injected so the same code runs on Netlify Blobs and in a local shim */
async function handle(event, store) {
  const path = (event.path || "").replace(/^\/\.netlify\/functions\/api/, "") || "/";
  const method = (event.httpMethod || "GET").toUpperCase();
  const qs = event.queryStringParameters || {};
  const s = session(event);
  const read = async (code) => {
    const room = await store.get("room:" + code);
    if (!room) return null;
    if (Date.now() - room.createdAt > ROOM_TTL_MS) { await store.del("room:" + code); return null; }
    return room;
  };
  const write = async (room) => { await store.set("room:" + room.code, room); };
  let body = {};
  if (event.body) { try { body = JSON.parse(event.body); } catch (e) { body = {}; } }

  if (method === "POST" && path === "/login") {
    if (!verifyPassword(body.password)) return reply(401, { error: "bad_password" });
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
  return reply(404, { error: "not_found" });
}

exports.handler = async function (event) {
  const { getStore } = require("@netlify/blobs");
  const store = getStore({ name: "watchparty", consistency: "strong" });
  return handle(event, {
    get: function (k) { return store.get(k, { type: "json" }); },
    set: function (k, v) { return store.setJSON(k, v); },
    del: function (k) { return store.delete(k); }
  });
};

exports.handle = handle; // exported for the local adapter test
