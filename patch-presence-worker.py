p = '/workspace/watchparty/build-worker.js'
w = open(p, encoding='utf-8').read()

# --- worker: route /ping and attach the Cloudflare country ---
old_re = r'''    const m = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/(join|state|chat|react)$/);'''
new_re = r'''    const mp = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/ping$/);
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

    const m = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/(join|state|chat|react)$/);'''
assert old_re in w
w = w.replace(old_re, new_re, 1)

# --- DO: presence handling ---
old_react = r'''    if (step === "react") {'''
new_react = r'''    if (step === "ping") {
      const now = Date.now();
      const id = String(body.id || "").slice(0, 64);
      if (!id) return json(400, { error: "bad_id" });
      this.presence = this.presence || {};
      if (body.leave) delete this.presence[id];
      else this.presence[id] = { role: ownerOK(s) ? "host" : "guest", country: String(body.country || "").toUpperCase(), at: now };
      const people = [];
      for (const k of Object.keys(this.presence)) {
        const v = this.presence[k];
        if (!v || now - v.at > 40000) { delete this.presence[k]; continue; }
        people.push({ role: v.role, country: v.country || "" });
      }
      people.sort(function(a, b){ return a.role === b.role ? 0 : (a.role === "host" ? -1 : 1); });
      return json(200, { count: people.length, people: people });
    }

    if (step === "react") {'''
assert old_react in w
w = w.replace(old_react, new_react, 1)

open(p, 'w', encoding='utf-8').write(w)
print("worker + DO presence added")
