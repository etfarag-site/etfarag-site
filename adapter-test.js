/* Adapter test: runs the real Netlify function handler against a Blobs-like store shim.
   Each invocation gets a fresh module-level scope (no memory reuse), so any state that
   survives proves it lives in the store - which is what happens on Netlify. */
const path = require("path");
const crypto = require("crypto");

process.env.SESSION_SECRET = crypto.randomBytes(32).toString("hex");
const PW = "test-" + crypto.randomBytes(4).toString("hex");
const salt = crypto.randomBytes(16).toString("hex");
process.env.OWNER_PASSWORD_HASH = salt + ":" + crypto.scryptSync(PW, salt, 64).toString("hex");

// a Blobs-shaped store: durable across "invocations", serialized like the real thing
const disk = new Map();
const store = {
  get: async (k) => { const v = disk.get(k); return v ? JSON.parse(v) : null; },
  set: async (k, v) => { disk.set(k, JSON.stringify(v)); },
  del: async (k) => { disk.delete(k); }
};

function loadFreshHandler() {
  // drop the module cache so each call re-evaluates module scope like a new Lambda invocation
  delete require.cache[require.resolve("./netlify/functions/api.js")];
  return require("./netlify/functions/api.js").handle;
}

async function call(method, p, { body, cookie } = {}) {
  const handler = loadFreshHandler();
  const res = await handler({
    path: "/.netlify/functions/api" + p,
    httpMethod: method,
    headers: cookie ? { cookie } : {},
    queryStringParameters: {},
    body: body ? JSON.stringify(body) : null
  }, store);
  return res;
}
function cookieOf(res) {
  const c = (res.headers && res.headers["set-cookie"]) || "";
  const m = c.match(/sid=([^;]+)/);
  return m ? "sid=" + m[1] : null;
}

(async () => {
  let pass = 0, fail = 0;
  const chk = (name, exp, got) => {
    if (exp === got) { console.log("PASS  " + name + "  (" + got + ")"); pass++; }
    else { console.log("FAIL  " + name + "  expected " + exp + " got " + got); fail++; }
  };

  chk("anon /me", 200, (await call("GET", "/me")).statusCode);
  chk("anon create room", 403, (await call("POST", "/rooms")).statusCode);
  chk("login wrong", 401, (await call("POST", "/login", { body: { password: "nope" } })).statusCode);
  const login = await call("POST", "/login", { body: { password: PW } });
  chk("login ok", 200, login.statusCode);
  const ownerCookie = cookieOf(login);
  chk("owner cookie is HttpOnly+Secure", true, /HttpOnly/.test(login.headers["set-cookie"]) && /Secure/.test(login.headers["set-cookie"]));

  const created = await call("POST", "/rooms", { cookie: ownerCookie });
  chk("owner creates room", 201, created.statusCode);
  const { code, invite } = JSON.parse(created.body);

  // state must survive a cold invocation: read it back with a brand-new module instance
  chk("room readable after cold start", 200, (await call("GET", "/rooms/" + code + "/state", { cookie: ownerCookie })).statusCode);

  chk("join wrong invite", 403, (await call("POST", "/rooms/" + code + "/join", { body: { invite: "x" } })).statusCode);
  const joined = await call("POST", "/rooms/" + code + "/join", { body: { invite } });
  chk("join with invite", 200, joined.statusCode);
  const guestCookie = cookieOf(joined);
  chk("guest cannot create room", 403, (await call("POST", "/rooms", { cookie: guestCookie })).statusCode);
  chk("guest cannot set state", 403, (await call("POST", "/rooms/" + code + "/state", { cookie: guestCookie, body: { t: 9, playing: true } })).statusCode);
  chk("owner sets state", 200, (await call("POST", "/rooms/" + code + "/state", { cookie: ownerCookie, body: { src: { kind: "yt", id: "aqz-KE-bpKQ" }, t: 30, playing: true } })).statusCode);
  chk("guest reads state (cold)", 200, (await call("GET", "/rooms/" + code + "/state", { cookie: guestCookie })).statusCode);
  chk("anon reads room", 403, (await call("GET", "/rooms/" + code + "/chat")).statusCode);
  chk("guest chats", 200, (await call("POST", "/rooms/" + code + "/chat", { cookie: guestCookie, body: { text: "hi" } })).statusCode);
  const chat = await call("GET", "/rooms/" + code + "/chat", { cookie: ownerCookie });
  const chatBody = JSON.parse(chat.body);
  chk("owner sees chat after cold start", 1, chatBody.messages.length);
  chk("state persisted in store", 30, chatBody.state.t);
  chk("forged cookie rejected", 403, (await call("GET", "/rooms/" + code + "/state", { cookie: "sid=abc.def" })).statusCode);

  console.log("----- pass=" + pass + " fail=" + fail);
  process.exit(fail ? 1 : 0);
})();
