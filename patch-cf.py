"""Add the film store, voice notes, archive log and invite routes to the Cloudflare Worker.

Run: python3 patch-cf.py && node build-worker.js
The worker source lives inside a template literal in build-worker.js, so every
backslash in the inserted code has to be doubled to survive into worker.js.
"""
p = 'build-worker.js'
s = open(p, encoding='utf-8').read()


def esc(t):
    return t.replace('\\', '\\\\')


helpers = esc(r'''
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
    const m = /^([A-Z0-9]{4,8})__([a-z0-9]+\.mp4)$/.exec(a.name || "");
    if (!m) continue;
    films.push({ fid: m[2].replace(/\.mp4$/, ""), code: m[1], size: a.size, id: a.id, name: a.name });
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
    const step = url.pathname.replace(/^\//, "");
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

export class Room {''')

assert s.count('export class Room {') == 1
s = s.replace('export class Room {', helpers, 1)

dosteps = esc(r'''    if (step === "voice") {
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
      if (!/^[A-Z0-9]{4,8}__[a-z0-9]{4,16}\.webm$/.test(vn)) return json(400, { error: "bad_name" });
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
    if (step === "ping") {''')

assert s.count('    if (step === "ping") {') == 1
s = s.replace('    if (step === "ping") {', dosteps, 1)

# the voice upload is a binary body: only parse JSON bodies, or the bytes are gone
oldbody = '''    if (request.method === "POST" && request.headers.get("content-type")) {
      try { body = await request.json(); } catch (e) { body = {}; }
    }'''
newbody = '''    if (request.method === "POST" && String(request.headers.get("content-type") || "").indexOf("application/json") >= 0) {
      try { body = await request.json(); } catch (e) { body = {}; }
    }'''
assert s.count(oldbody) == 1
s = s.replace(oldbody, newbody, 1)

# the room log lists a room from the moment it exists
s = s.replace('''        await this.state.storage.put("room", room);
      }
      return json(200, { ok: true });''', '''        await this.state.storage.put("room", room);
        await archiveTouch(this.env, room);
      }
      return json(200, { ok: true });''', 1)

s = s.replace('''        room.messages.push(msg);
        if (room.messages.length > 200) room.messages.shift();
        await this.state.storage.put("room", room);
        return json(200, { ok: true, seq: room.seq });''', '''        room.messages.push(msg);
        if (room.messages.length > 200) room.messages.shift();
        room.updatedAt = Date.now();
        await this.state.storage.put("room", room);
        await archiveTouch(this.env, room);
        return json(200, { ok: true, seq: room.seq });''', 1)

routes = esc(r'''    if (method === "POST" && /^\/api\/rooms\/[A-Z0-9]{4,8}\/voice$/.test(p)) {
      const vcode = p.split("/")[3];
      const stubV = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(vcode));
      const vbuf = await req.arrayBuffer();
      return stubV.fetch(new Request("https://room/voice?dur=" + encodeURIComponent(url.searchParams.get("dur") || "0"), {
        method: "POST", headers: { "content-type": "application/octet-stream", cookie: req.headers.get("cookie") || "" }, body: vbuf
      }));
    }
    const mv = p.match(/^\/api\/voice\/([A-Z0-9]{4,8}__[a-z0-9]{4,16}\.webm)$/);
    if (method === "GET" && mv) {
      const stubVg = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(mv[1].split("__")[0]));
      return stubVg.fetch(new Request("https://room/voiceget?name=" + encodeURIComponent(mv[1]), {
        headers: { cookie: req.headers.get("cookie") || "" }
      }));
    }
    const mi = p.match(/^\/api\/invite\/([A-Z0-9]{4,8})$/);
    if (method === "GET" && mi) {
      const stubI = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(mi[1]));
      return stubI.fetch(new Request("https://room/invite", { headers: { cookie: req.headers.get("cookie") || "" } }));
    }
    const mu = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/use-film$/);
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
    const mdel = p.match(/^\/api\/films\/([a-z0-9]+)\/delete$/);
    if (method === "POST" && mdel) {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const dfilms = await ghFilmList(env);
      const df = dfilms.find(function (x) { return x.fid === mdel[1]; });
      if (!df) return json(404, { error: "no_film" });
      const rd = await fetch("https://api.github.com/repos/" + GH_REPO + "/releases/assets/" + df.id, { method: "DELETE", headers: ghHeaders(env) });
      if (!rd.ok) return json(502, { error: "delete_failed" });
      return json(200, { ok: true });
    }
    const msh = p.match(/^\/api\/share\/([a-z0-9]+)$/);
    if (method === "GET" && msh) {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      return json(200, { url: url.origin + "/api/file/" + msh[1] });
    }
    const mf = p.match(/^\/api\/file\/([a-z0-9]+)$/);
    if (method === "GET" && mf) {
      const ffilms = await ghFilmList(env);
      const ff = ffilms.find(function (x) { return x.fid === mf[1]; });
      if (!ff) return json(404, { error: "no_film" });
      let start = 0, end = RANGE_CHUNK - 1;
      const range = req.headers.get("range") || "";
      const rm = /bytes=(\d+)-(\d*)/.exec(range);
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
    const ma = p.match(/^\/api\/archive\/([A-Z0-9]{4,8})$/);
    if (method === "GET" && ma) {
      if (!ownerOK(s)) return json(403, { error: "owner_only" });
      const stubL = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(ma[1]));
      return stubL.fetch(new Request("https://room/log", { headers: { cookie: req.headers.get("cookie") || "" } }));
    }

    return json(404, { error: "not_found" });
  }
};
''')
tail = '''    return json(404, { error: "not_found" });
  }
};
'''
assert s.count(tail) == 1
s = s.replace(tail, routes, 1)
open(p, 'w', encoding='utf-8').write(s)
print('patched', len(s))
