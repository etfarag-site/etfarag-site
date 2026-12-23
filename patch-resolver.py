p = '/workspace/watchparty/build-worker.js'
s = open(p, encoding='utf-8').read()

start = s.index("/* ---------- link resolution")
end = s.index("export class Room {")

block = r'''/* ---------- link resolution: turn almost any link into something a browser can play ---------- */
function normalizeMediaUrl(raw) {
  let out = String(raw || "").trim();
  let m = out.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/);
  if (m) return "https://drive.usercontent.google.com/download?id=" + m[1] + "&export=download&confirm=t";
  m = out.match(/drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})/);
  if (m) return "https://drive.usercontent.google.com/download?id=" + m[1] + "&export=download&confirm=t";
  if (/dropbox\.com/i.test(out)) {
    if (/[?&]dl=0/.test(out)) out = out.replace(/([?&])dl=0/, "$1dl=1");
    else if (!/[?&](dl|raw)=1/.test(out)) out += (out.indexOf("?") >= 0 ? "&" : "?") + "dl=1";
  }
  if (/1drv\.ms|onedrive\.live\.com|sharepoint\.com/i.test(out)) {
    if (!/[?&]download=1/.test(out)) out += (out.indexOf("?") >= 0 ? "&" : "?") + "download=1";
  }
  return out;
}
async function resolveMedia(raw) {
  const input = String(raw || "").trim();
  if (!/^https?:\/\//i.test(input)) return { ok: false, reason: "bad_url" };
  if (/youtu\.be|youtube\.com/i.test(input)) return { ok: false, reason: "youtube" };
  const target = normalizeMediaUrl(input);
  let res;
  try {
    res = await fetch(target, {
      method: "GET", redirect: "follow",
      headers: { "range": "bytes=0-1", "user-agent": "Mozilla/5.0 (compatible; watchparty/1.0)" }
    });
  } catch (e) { return { ok: false, reason: "unreachable" }; }
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  const finalUrl = res.url || target;
  try { if (res.body) res.body.cancel(); } catch (e) {}
  if (ct.indexOf("mpegurl") >= 0 || /\.m3u8(\?|$)/i.test(finalUrl)) return { ok: true, kind: "hls", url: finalUrl };
  if (ct.indexOf("text/html") >= 0) return { ok: false, reason: "page" };
  if (ct.indexOf("video/") === 0 || ct.indexOf("audio/") === 0 || ct.indexOf("octet-stream") >= 0 || ct.indexOf("mp2t") >= 0) {
    return { ok: true, kind: "file", url: finalUrl, ct: ct };
  }
  if (ct.indexOf("application/json") >= 0 || ct.indexOf("text/") === 0) return { ok: false, reason: "page" };
  return { ok: false, reason: "unsupported", ct: ct };
}

'''

# build-worker.js embeds the worker inside a JS template literal, so every backslash
# must be doubled to survive that layer and land as a single backslash in worker.js.
block = block.replace('\\', '\\\\')

s = s[:start] + block + s[end:]
open(p, 'w', encoding='utf-8').write(s)
print("resolver block replaced with doubled backslashes")
