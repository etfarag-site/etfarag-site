p = '/workspace/watchparty/build-worker.js'
w = open(p, encoding='utf-8').read()

# 1. resolver marks hosts that block cross-origin playback
old_ret = '  if (realMedia) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes };'
new_ret = '''  const needsProxy = /drive\\.usercontent\\.google\\.com|drive\\.google\\.com|docs\\.google\\.com/i.test(finalUrl);
  if (realMedia) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes, proxy: needsProxy };'''
assert old_ret in w
w = w.replace(old_ret, new_ret, 1)

old_ret2 = '  if (isMediaCt) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes };'
new_ret2 = '''  const needsProxy2 = /drive\\.usercontent\\.google\\.com|drive\\.google\\.com|docs\\.google\\.com/i.test(finalUrl);
  if (isMediaCt) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes, proxy: needsProxy2 };'''
assert old_ret2 in w
w = w.replace(old_ret2, new_ret2, 1)

# 2. /api/media proxy route
anchor = '    if (method === "GET" && p === "/api/ice") {'
i = w.index(anchor)
media = '''    if (method === "GET" && p === "/api/media") {
      const code = String(url.searchParams.get("c") || "").toUpperCase();
      const target = String(url.searchParams.get("u") || "");
      if (!/^[A-Z0-9]{4,8}$/.test(code) || !/^https?:\\/\\//i.test(target)) return new Response("forbidden", { status: 403 });
      const stubM = env.ROOMS_DO.get(env.ROOMS_DO.idFromName(code));
      const stM = await stubM.fetch(new Request("https://room/state", { headers: { cookie: req.headers.get("cookie") || "" } }));
      if (stM.status !== 200) return new Response("forbidden", { status: 403 });
      let cur = null;
      try { const sj = await stM.json(); cur = sj && sj.state && sj.state.src && sj.state.src.url; } catch (e) {}
      if (!cur || cur !== target) return new Response("forbidden", { status: 403 });
      const rng = req.headers.get("range") || "";
      let up;
      try {
        up = await fetch(target, { redirect: "follow", headers: rng ? { range: rng } : {} });
      } catch (e) { return new Response("upstream error", { status: 502 }); }
      if (!up.ok && up.status !== 206) return new Response("upstream " + up.status, { status: 502 });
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

'''
w = w[:i] + media + w[i:]

open(p, 'w', encoding='utf-8').write(w)
print("worker: proxy route + resolver flag")
