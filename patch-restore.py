p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

old = '''  function applyRemote(st){
    if(!st) return;
    S.applying = true;
    var needLoad = st.src && (!S.src || JSON.stringify(S.src)!==JSON.stringify(st.src));
    if(needLoad){
      if(st.src.kind==="yt") playYouTube(st.src.id);
      else if(st.src.kind==="hls") playHls(st.src.url);
      else if(st.src.kind==="video") playUrl(st.src.url, st.src.proxy);
    }
    var delay = (needLoad && st.src && st.src.kind==="yt" && !S.ytReady) ? 1800 : 300;
    setTimeout(function(){
      if(st.t) doSeek(st.t);
      if(st.playing) doPlay(); else doPause();
      setTimeout(function(){ S.applying=false; }, 1000);
    }, delay);
  }'''
new = '''  function applyRemote(st){
    if(!st) return;
    S.applying = true;
    var needLoad = st.src && (!S.src || JSON.stringify(S.src)!==JSON.stringify(st.src));
    if(needLoad){
      if(st.src.kind==="yt") playYouTube(st.src.id);
      else if(st.src.kind==="hls") playHls(st.src.url);
      else if(st.src.kind==="video") playUrl(st.src.url, st.src.proxy);
    }
    var done = false;
    function restore(){
      if(done) return; done = true;
      try{ if(st.t) doSeek(st.t); }catch(e){}
      if(st.playing) doPlay(); else doPause();
      setTimeout(function(){ S.applying = false; }, 1200);
    }
    var delay = (needLoad && st.src && st.src.kind==="yt" && !S.ytReady) ? 1800 : 300;
    if(needLoad && st.src && (st.src.kind === "video" || st.src.kind === "hls")){
      var once = function(){ video.removeEventListener("loadedmetadata", once); restore(); };
      if(video.readyState >= 1) setTimeout(restore, delay);
      else {
        video.addEventListener("loadedmetadata", once);
        setTimeout(function(){ if(!done) restore(); }, 6000);
      }
    } else {
      setTimeout(restore, delay);
    }
  }'''
assert old in s
s = s.replace(old, new, 1)

# save the position when the page is being left, so a discarded tab comes back to it
old_pagehide = '''  window.addEventListener("pagehide", function(){'''
new_pagehide = '''  window.addEventListener("pagehide", function(){
    try{
      if(S.role === "host" && S.code && S.src && S.src.kind !== "stream"){
        var body = JSON.stringify({ src: S.src, t: nowT(), playing: false });
        fetch("/api/rooms/" + S.code + "/state", { method:"POST", keepalive:true, credentials:"same-origin",
          headers:{ "content-type":"application/json" }, body: body });
      }
    }catch(e){}
'''
assert old_pagehide in s
s = s.replace(old_pagehide, new_pagehide, 1)

open(p, 'w', encoding='utf-8').write(s)
print("restore-after-metadata + save on leave")
