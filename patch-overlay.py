p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()
old = '''      try{ if(st.t && Math.abs(nowT() - st.t) > 2) doSeek(st.t); }catch(e){}
      if(st.playing) doPlay(); else doPause();
      setTimeout(function(){ S.applying = false; }, 1200);'''
new = '''      try{ if(st.t && Math.abs(nowT() - st.t) > 2) doSeek(st.t); }catch(e){}
      if(st.playing) doPlay(); else doPause();
      // whatever the browser decided, a film that ends up paused always gets a tap-to-play target
      setTimeout(function(){
        if(S.src && S.src.kind !== "yt" && video.paused) $("#tapOverlay").classList.remove("hidden");
      }, 900);
      setTimeout(function(){ S.applying = false; }, 1200);'''
assert old in s
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)
print("paused -> overlay")
