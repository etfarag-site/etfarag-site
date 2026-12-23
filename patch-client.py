p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

old_play = '  function playYouTube(vid){ S.src={kind:"yt",id:vid}; mountYT(vid); setStatus("شغّال: يوتيوب"); setTimeout(fitYT,300); }'
new_play = '''  var hlsLoading = false, hlsQueue = [], hlsObj = null;
  function ensureHls(cb){
    if(window.Hls) return cb();
    hlsQueue.push(cb);
    if(hlsLoading) return;
    hlsLoading = true;
    var sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js";
    sc.onload = function(){ hlsLoading = false; hlsQueue.splice(0).forEach(function(f){ try{ f(); }catch(e){} }); };
    sc.onerror = function(){ hlsLoading = false; };
    document.head.appendChild(sc);
  }
  function playHls(url){
    S.src = {kind:"hls", url:url};
    ytHost.classList.add("hidden"); video.classList.remove("hidden"); ph.classList.add("hidden");
    ensureHls(function(){
      if(hlsObj){ try{ hlsObj.destroy(); }catch(e){} hlsObj = null; }
      if(window.Hls && window.Hls.isSupported()){
        hlsObj = new Hls({ lowLatencyMode:false });
        hlsObj.loadSource(url);
        hlsObj.attachMedia(video);
        hlsObj.on(Hls.Events.MANIFEST_PARSED, function(){ video.play().catch(function(){}); });
      } else {
        video.src = url; video.load(); video.play().catch(function(){});
      }
    });
    setStatus("شغّال: بث مباشر (HLS)");
  }
  function playYouTube(vid){ S.src={kind:"yt",id:vid}; mountYT(vid); setStatus("شغّال: يوتيوب"); setTimeout(fitYT,300); }'''
assert old_play in s, "playYouTube line not found"
s = s.replace(old_play, new_play, 1)

old_ready = '  function ready(){ return S.src && (S.src.kind==="yt" ? (S.player && S.ytReady) : (video.src && video.readyState>0)); }'
new_ready = '  function ready(){ return S.src && (S.src.kind==="yt" ? (S.player && S.ytReady) : (video.readyState > 0)); }'
assert old_ready in s, "ready() not found"
s = s.replace(old_ready, new_ready, 1)

i = s.index('  $("#btnPlayLink").addEventListener("click", function(){')
j = s.index('  $("#btnSearch").addEventListener("click", function(){')
new_click = '''  $("#btnPlayLink").addEventListener("click", function(){
    var u = $("#srcInput").value.trim(); if(!u) return;
    var m = u.match(/(?:youtube\\.com\\/(?:watch\\?v=|embed\\/|shorts\\/|live\\/)|youtu\\.be\\/)([A-Za-z0-9_-]{11})/);
    if(m){ playYouTube(m[1]); setTimeout(pushState, 800); return; }
    setStatus("بندوّر على الفيديو…");
    api("/api/resolve", {method:"POST", body:JSON.stringify({url:u})}).then(function(r){
      var d = r.body || {};
      if(r.status !== 200){ setStatus("مش قادر أتحقق من اللينك."); return; }
      if(d.ok){
        if(d.kind === "hls") playHls(d.url); else playUrl(d.url);
        setTimeout(pushState, 900);
        return;
      }
      var msg = {
        page: "اللينك ده صفحة مش فيديو. الصق لينك ملف فيديو (mp4) أو لينك يوتيوب.",
        unreachable: "مش قادر أوصل للملف. ممكن اللينك خاص أو مش شغال.",
        unsupported: "الملف ده مش نوع فيديو المتصفح بيشغله.",
        bad_url: "اللينك مش صح.",
        youtube: "لينك يوتيوب مش مفهوم."
      }[d.reason] || "اللينك مش شغال.";
      setStatus(msg);
    }).catch(function(){ setStatus("مش قادر أتحقق من اللينك."); });
  });
'''
s = s[:i] + new_click + s[j:]

old_apply = '    if(needLoad){ if(st.src.kind==="yt") playYouTube(st.src.id); else if(st.src.kind==="video") playUrl(st.src.url); }'
new_apply = '''    if(needLoad){
      if(st.src.kind==="yt") playYouTube(st.src.id);
      else if(st.src.kind==="hls") playHls(st.src.url);
      else if(st.src.kind==="video") playUrl(st.src.url);
    }'''
assert old_apply in s, "applyRemote not found"
s = s.replace(old_apply, new_apply, 1)

open(p, 'w', encoding='utf-8').write(s)
print("client patched")
