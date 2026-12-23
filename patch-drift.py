p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# 1) the tap-to-play affordance only when the room says it should be playing but the browser blocked it
old = '''      setTimeout(function(){
        if(S.src && S.src.kind !== "yt" && video.paused) $("#tapOverlay").classList.remove("hidden");
      }, 900);'''
new = '''      setTimeout(function(){
        if(st.playing && S.src && S.src.kind !== "yt" && video.paused) $("#tapOverlay").classList.remove("hidden");
      }, 900);'''
assert old in s
s = s.replace(old, new, 1)

# 2) the host publishes its position every 3s while playing, so the guest always has a fresh anchor
old_push = '''    else if(!S.lastPush || w - S.lastPush > 15000){ pushState(); }'''
new_push = '''    else if(!S.lastPush || w - S.lastPush > 3000){ pushState(); }'''
assert old_push in s
s = s.replace(old_push, new_push, 1)

# 3) the guest records every anchor it receives and follows it continuously
old_apply = '''      if(b.state && b.state.updatedAt > S.lastStateAt){
        S.lastStateAt = b.state.updatedAt;
        if(S.role==="guest" || !S.src) applyRemote(b.state);
      }'''
new_apply = '''      if(b.state && b.state.updatedAt > S.lastStateAt){
        S.lastStateAt = b.state.updatedAt;
        if(S.role==="guest"){
          var k = b.state.src && b.state.src.kind;
          var sameSrc = !!(S.src && b.state.src && JSON.stringify(S.src)===JSON.stringify(b.state.src));
          if(k === "yt" || k === "stream" || !sameSrc){
            S.remote = { t: b.state.t, at: Date.now(), playing: !!b.state.playing };
            applyRemote(b.state);
          } else if(b.state.playing && ready() && !video.paused){
            S.remote = { t: b.state.t, at: Date.now(), playing: true };
          } else {
            S.remote = { t: b.state.t, at: Date.now(), playing: !!b.state.playing };
            applyRemote(b.state);
          }
        } else if(!S.src){ applyRemote(b.state); }
      }'''
assert old_apply in s
s = s.replace(old_apply, new_apply, 1)

# 4) guest-side drift correction: seek when it is worth it, otherwise nudge the playback rate
old_ticker = '''  setInterval(function(){
    if(S.role!=="host" || !ready() || !isPlaying()){ S.lastT = null; return; }'''
new_ticker = '''  setInterval(function(){
    if(S.role!=="guest" || !S.remote || !S.remote.playing) return;
    if(!S.src || S.src.kind === "stream" || S.src.kind === "yt" || !ready() || video.paused) return;
    var expected = S.remote.t + (Date.now() - S.remote.at) / 1000;
    var gap = expected - video.currentTime;
    if(gap > 1 || gap < -1){
      try{ video.currentTime = expected; }catch(e){}
      video.playbackRate = 1;
      S.lastGap = Math.round(gap * 10) / 10;
    } else if(gap > 0.25 || gap < -0.25){
      video.playbackRate = gap > 0 ? 1.08 : 0.92;
      S.lastGap = Math.round(gap * 10) / 10;
    } else if(video.playbackRate !== 1){
      video.playbackRate = 1;
    }
  }, 1000);
  setInterval(function(){
    if(S.role!=="host" || !ready() || !isPlaying()){ S.lastT = null; return; }'''
assert old_ticker in s
s = s.replace(old_ticker, new_ticker, 1)

open(p, 'w', encoding='utf-8').write(s)
print("drift: 3s anchor + guest follow")
