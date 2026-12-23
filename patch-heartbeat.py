p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# 1) do not stutter a viewer who is already close to the stored position
old = '''      try{ if(st.t) doSeek(st.t); }catch(e){}'''
new = '''      try{ if(st.t && Math.abs(nowT() - st.t) > 2) doSeek(st.t); }catch(e){}'''
assert old in s
s = s.replace(old, new, 1)

# 2) keep the stored position fresh while playing, so a returning tab restores near the real spot
old_tick = '''  setInterval(function(){
    if(S.role!=="host" || !ready() || !isPlaying()){ S.lastT = null; return; }
    var t = nowT(), w = Date.now();
    if(S.lastT!==null && Math.abs(t - (S.lastT + (w-S.lastWall)/1000)) > 3) pushState();
    S.lastT = t; S.lastWall = w;
  }, 1000);'''
new_tick = '''  setInterval(function(){
    if(S.role!=="host" || !ready() || !isPlaying()){ S.lastT = null; return; }
    var t = nowT(), w = Date.now();
    if(S.lastT!==null && Math.abs(t - (S.lastT + (w-S.lastWall)/1000)) > 3) pushState();
    else if(!S.lastPush || w - S.lastPush > 15000){ pushState(); }
    S.lastT = t; S.lastWall = w;
  }, 1000);'''
assert old_tick in s
s = s.replace(old_tick, new_tick, 1)

old_push = '''  function pushState(){
    if(S.role!=="host" || S.applying || !S.code) return;
    api('''
new_push = '''  function pushState(){
    if(S.role!=="host" || S.applying || !S.code) return;
    S.lastPush = Date.now();
    api('''
assert old_push in s
s = s.replace(old_push, new_push, 1)

open(p, 'w', encoding='utf-8').write(s)
print("heartbeat + seek tolerance")
