p = '/workspace/watchparty/build-worker.js'
s = open(p, encoding='utf-8').read()

old_hdr = r'''      headers: { "range": "bytes=0-1", "user-agent": "Mozilla/5.0 (compatible; watchparty/1.0)" }'''
new_hdr = r'''      headers: {
        "range": "bytes=0-1",
        "accept": "*/*",
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      }'''
assert old_hdr in s, "headers not found"
s = s.replace(old_hdr, new_hdr, 1)

old_tail = r'''  if (ct.indexOf("mpegurl") >= 0 || /\\.m3u8(\\?|$)/i.test(finalUrl)) return { ok: true, kind: "hls", url: finalUrl };
  if (ct.indexOf("text/html") >= 0) return { ok: false, reason: "page" };
  if (ct.indexOf("video/") === 0 || ct.indexOf("audio/") === 0 || ct.indexOf("octet-stream") >= 0 || ct.indexOf("mp2t") >= 0) {
    return { ok: true, kind: "file", url: finalUrl, ct: ct };
  }
  if (ct.indexOf("application/json") >= 0 || ct.indexOf("text/") === 0) return { ok: false, reason: "page" };
  return { ok: false, reason: "unsupported", ct: ct };'''
new_tail = r'''  const status = res.status;
  const isMediaCt = ct.indexOf("video/") === 0 || ct.indexOf("audio/") === 0 || ct.indexOf("octet-stream") >= 0 || ct.indexOf("mp2t") >= 0;
  if (ct.indexOf("mpegurl") >= 0 || /\\.m3u8(\\?|#|$)/i.test(finalUrl)) return { ok: true, kind: "hls", url: finalUrl };
  if (isMediaCt) return { ok: true, kind: "file", url: finalUrl, ct: ct };
  if (status >= 400) return { ok: false, reason: "unreachable", ct: ct };
  const bare = finalUrl.split("#")[0].split("?")[0].toLowerCase();
  const extOk = /\\.(mp4|m4v|webm|mov|mkv|ogv|mp3|m4a|aac|ogg)$/.test(bare);
  if (ct.indexOf("text/html") >= 0 || ct.indexOf("application/json") >= 0) return { ok: false, reason: "page", ct: ct };
  if (extOk) return { ok: true, kind: "file", url: finalUrl, ct: ct };
  return { ok: false, reason: "unsupported", ct: ct };'''
assert old_tail in s, "classification tail not found"
s = s.replace(old_tail, new_tail, 1)

open(p, 'w', encoding='utf-8').write(s)
print("worker source patched")
