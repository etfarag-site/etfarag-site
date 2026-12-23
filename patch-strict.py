import io

# ---------- client: only say "شغال" when the media really plays ----------
p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

old_play = '''  function playUrl(u){
    S.src = {kind:"video", url:u};
    ytHost.classList.add("hidden"); video.classList.remove("hidden"); ph.classList.add("hidden");
    video.src = u; video.load(); video.play().catch(function(){}); setStatus("شغّال: فيديو");
  }'''
new_play = '''  function mediaOk(){
    if(S.watchdog){ clearTimeout(S.watchdog); S.watchdog = null; }
    var k = S.src && S.src.kind;
    if(k === "hls") setStatus("شغّال: بث مباشر (HLS)");
    else if(k === "video") setStatus("شغّال: فيديو");
  }
  function mediaFail(extra){
    if(S.watchdog){ clearTimeout(S.watchdog); S.watchdog = null; }
    setStatus(extra || "الملف نزل بس المتصفح مش قادر يشغّله. الفورمات مش مدعوم أو الملف مش فيديو حقيقي.");
  }
  function armWatchdog(){
    if(S.watchdog) clearTimeout(S.watchdog);
    S.watchdog = setTimeout(function(){
      if(!(video.readyState >= 2)) mediaFail();
    }, 12000);
  }
  function playUrl(u){
    S.src = {kind:"video", url:u};
    ytHost.classList.add("hidden"); video.classList.remove("hidden"); ph.classList.add("hidden");
    setStatus("بنجهّز الفيديو…");
    armWatchdog();
    video.src = u; video.load(); video.play().catch(function(){});
  }'''
assert old_play in s, "playUrl not found"
s = s.replace(old_play, new_play, 1)

# HLS: no premature label, report HLS errors
old_hls = '''    setStatus("شغّال: بث مباشر (HLS)");
  }
  function playYouTube'''
new_hls = '''    setStatus("بنجهّز البث…");
    armWatchdog();
  }
  function playYouTube'''
assert old_hls in s, "hls status not found"
s = s.replace(old_hls, new_hls, 1)

old_hls_err = '''        hlsObj.on(Hls.Events.MANIFEST_PARSED, function(){ video.play().catch(function(){}); });'''
new_hls_err = '''        hlsObj.on(Hls.Events.MANIFEST_PARSED, function(){ video.play().catch(function(){}); });
        hlsObj.on(Hls.Events.ERROR, function(ev, data){
          if(data && data.fatal) mediaFail("البث ده مش بيتشغّل هنا. اللينك ممكن يكون خاص أو مش شغال.");
        });'''
assert old_hls_err in s, "hls manifest handler not found"
s = s.replace(old_hls_err, new_hls_err, 1)

# player events drive the label
old_ev = '''  video.addEventListener("play", pushState);'''
new_ev = '''  video.addEventListener("loadedmetadata", mediaOk);
  video.addEventListener("canplay", mediaOk);
  video.addEventListener("playing", mediaOk);
  video.addEventListener("error", function(){
    if(!S.src || S.src.kind === "stream") return;
    mediaFail();
  });
  video.addEventListener("play", pushState);'''
assert old_ev in s, "video play listener not found"
s = s.replace(old_ev, new_ev, 1)

# plain Arabic reasons, including blocked / not real media
old_map = '''      var msg = {
        page: "اللينك ده صفحة مش فيديو. الصق لينك ملف فيديو (mp4) أو لينك يوتيوب.",
        unreachable: "مش قادر أوصل للملف. ممكن اللينك خاص أو مش شغال.",
        unsupported: "الملف ده مش نوع فيديو المتصفح بيشغله.",
        bad_url: "اللينك مش صح.",
        youtube: "لينك يوتيوب مش مفهوم."
      }[d.reason] || "اللينك مش شغال.";'''
new_map = '''      var msg = {
        page: "اللينك ده صفحة مش فيديو. الصق لينك ملف فيديو (mp4) أو لينك يوتيوب.",
        blocked: "الموقع بتاع اللينك مش بيسمح بالتشغيل من بره، لازم يتفتح من جوه الموقع نفسه.",
        unreachable: "مش قادر أوصل للملف. ممكن اللينك خاص أو مش شغال.",
        not_media: "اللينك بيرجّع حاجة مش فيديو حقيقي، حتى لو اسمه فيديو.",
        unsupported: "الملف ده مش نوع فيديو المتصفح بيشغله.",
        bad_url: "اللينك مش صح.",
        youtube: "لينك يوتيوب مش مفهوم."
      }[d.reason] || "اللينك مش شغال.";'''
assert old_map in s, "reason map not found"
s = s.replace(old_map, new_map, 1)

open(p, 'w', encoding='utf-8').write(s)
print("client patched: real-play gating + reasons")

# ---------- worker: byte-level media sniffing ----------
p2 = '/workspace/watchparty/build-worker.js'
w = open(p2, encoding='utf-8').read()

old_fetch = r'''  let res;
  try {
    res = await fetch(target, {
      method: "GET", redirect: "follow",
      headers: {
        "range": "bytes=0-1",
        "accept": "*/*",
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      }
    });
  } catch (e) { return { ok: false, reason: "unreachable" }; }
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  const finalUrl = res.url || target;
  try { if (res.body) res.body.cancel(); } catch (e) {}'''
new_fetch = r'''  let res;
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
  } catch (e) {}'''
assert old_fetch in w, "fetch block not found"
w = w.replace(old_fetch, new_fetch, 1)

old_tail = r'''  const status = res.status;
  const isMediaCt = ct.indexOf("video/") === 0 || ct.indexOf("audio/") === 0 || ct.indexOf("octet-stream") >= 0 || ct.indexOf("mp2t") >= 0;
  if (ct.indexOf("mpegurl") >= 0 || /\.m3u8(\?|#|$)/i.test(finalUrl)) return { ok: true, kind: "hls", url: finalUrl };
  if (isMediaCt) return { ok: true, kind: "file", url: finalUrl, ct: ct };
  if (status >= 400) return { ok: false, reason: "unreachable", ct: ct };
  const bare = finalUrl.split("#")[0].split("?")[0].toLowerCase();
  const extOk = /\.(mp4|m4v|webm|mov|mkv|ogv|mp3|m4a|aac|ogg)$/.test(bare);
  if (ct.indexOf("text/html") >= 0 || ct.indexOf("application/json") >= 0) return { ok: false, reason: "page", ct: ct };
  if (extOk) return { ok: true, kind: "file", url: finalUrl, ct: ct };
  return { ok: false, reason: "unsupported", ct: ct };'''
new_tail = r'''  const status = res.status;
  let ascii = "";
  for (let i = 0; i < Math.min(head.length, 80); i++) ascii += String.fromCharCode(head[i]);
  const isHtml = /^\s*<(!doctype|html|\?xml|head|body)/i.test(ascii) || /<html/i.test(ascii);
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
  if (realMedia) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes };
  const isMediaCt = ct.indexOf("video/") === 0 || ct.indexOf("audio/") === 0 || ct.indexOf("octet-stream") >= 0 || ct.indexOf("mp2t") >= 0;
  if (bytes < 512) return { ok: false, reason: "not_media", ct: ct, bytes: bytes, status: status };
  if (isMediaCt) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes };
  const bare = finalUrl.split("#")[0].split("?")[0].toLowerCase();
  if (/\.(mp4|m4v|webm|mov|mkv|ogv|mp3|m4a|aac|ogg)$/.test(bare)) return { ok: true, kind: "file", url: finalUrl, ct: ct, bytes: bytes };
  return { ok: false, reason: "unsupported", ct: ct, bytes: bytes, status: status };'''
assert old_tail in w, "classification tail not found"
w = w.replace(old_tail, new_tail, 1)

open(p2, 'w', encoding='utf-8').write(w)
print("worker patched: byte sniffing")
