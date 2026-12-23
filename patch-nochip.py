import io, sys
p = "/workspace/watchparty/index.html"
s = io.open(p, encoding="utf-8").read()

def rep(old, new, count=1):
    global s
    n = s.count(old)
    if n != count:
        print("MISS(%d): %r" % (n, old[:80])); sys.exit(1)
    s = s.replace(old, new)

# 1. drop the tap-to-play overlay and the guest "film stopped" chip
rep('        <div class="tap-overlay hidden" id="tapOverlay"><button class="btn primary" id="btnTapPlay">\u062f\u0648\u0633 \u0644\u062a\u0634\u063a\u064a\u0644 \u0627\u0644\u0635\u0648\u062a</button></div>\n', '')
rep('        <button class="chip livechip hidden" id="btnGuestPlay" type="button">\u0644\u0648 \u0627\u0644\u0641\u064a\u0644\u0645 \u0648\u0627\u0642\u0641\u060c \u062f\u0648\u0633 \u0647\u0646\u0627</button>\n', '')

# 2. tighter status row (the freed row goes to the chat)
rep('.statusrow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;min-height:18px}',
    '.statusrow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;min-height:16px}')

# 3. play: never show a banner; if the browser refuses, retry muted so the picture still moves
rep('  function doPlay(){ if(!ready()) return; if(S.src.kind==="yt") S.player.playVideo(); else video.play().catch(function(){ $("#tapOverlay").classList.remove("hidden"); }); }',
    '''  function playVideoEl(){
    var p = video.play();
    if(p && p.catch) p.catch(function(){
      // refused (no gesture yet): keep the picture moving silently, the player's own controls unmute
      try{ if(!S.guestUnmuted) video.muted = true; }catch(e){}
      var p2 = video.play(); if(p2 && p2.catch) p2.catch(function(){});
    });
  }
  function doPlay(){ if(!ready()) return; if(S.src.kind==="yt") S.player.playVideo(); else playVideoEl(); }''')

# 4. mediaOk / restore / attachStream: no overlay to hide or show
rep('''    $("#tapOverlay").classList.add("hidden");
    var k = S.src && S.src.kind;''', '    var k = S.src && S.src.kind;')

rep('''      if(st.playing) doPlay(); else doPause();
      // whatever the browser decided, a film that ends up paused always gets a tap-to-play target
      setTimeout(function(){
        if(st.playing && S.src && S.src.kind !== "yt" && video.paused) $("#tapOverlay").classList.remove("hidden");
      }, 900);
      setTimeout(function(){ S.applying = false; }, 1200);''',
    '''      if(st.playing) doPlay(); else doPause();
      setTimeout(function(){ S.applying = false; }, 1200);''')

rep('''    var p = video.play(); if(p && p.catch) p.catch(function(){ $("#tapOverlay").classList.remove("hidden"); });''',
    '''    playVideoEl();''')

# 5. remove chip wiring; guests start muted so autoplay is allowed, and a guest who unmutes is never re-muted
rep('''    $("#btnGuestPlay").classList.toggle("hidden", role!=="guest");\n''', '')
rep('''  $("#btnTapPlay").addEventListener("click", function(){ $("#tapOverlay").classList.add("hidden"); doPlay(); });
  $("#btnGuestPlay").addEventListener("click", function(){ doPlay(); if(S.src && S.src.kind!=="yt") video.play().catch(function(){}); });\n''', '')
rep('''  setInterval(function(){
    var gp = document.getElementById("btnGuestPlay");
    if(gp) gp.classList.toggle("hidden", S.role !== "guest" || isPlaying());
  }, 1000);
''', '')
rep('''  video.addEventListener("play", pushState);''',
    '''  video.addEventListener("volumechange", function(){ if(S.role === "guest" && !video.muted) S.guestUnmuted = true; });
  video.addEventListener("play", pushState);''')

# 6. guest: muted from the start
rep('''    S.code = code; S.role = role; S.invite = invite || null;''',
    '''    S.code = code; S.role = role; S.invite = invite || null;
    if(role === "guest"){ try{ video.muted = true; S.guestUnmuted = false; }catch(e){} }''')

io.open(p, "w", encoding="utf-8").write(s)
print("patched ok")
