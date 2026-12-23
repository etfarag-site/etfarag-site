p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# 1. viewport meta: let Android resize the layout when the keyboard opens
old_meta = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
new_meta = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">'
assert old_meta in s, "viewport meta not found"
s = s.replace(old_meta, new_meta, 1)

# 2. classes on the player card and the chat card
old_pc = '''    <div class="card" style="padding:12px">
      <div class="videobox">'''
new_pc = '''    <div class="card playercard" style="padding:12px">
      <div class="videobox">'''
assert old_pc in s, "player card not found"
s = s.replace(old_pc, new_pc, 1)

old_cc = '''    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">'''
new_cc = '''    <div class="card chatcard">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">'''
assert old_cc in s, "chat card not found"
s = s.replace(old_cc, new_cc, 1)

# 3. phone layout: app locked to the visual viewport, player pinned, chat scrolls
old_css = '''  .authcard{max-width:380px;width:100%;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:22px;text-align:center}
</style>'''
new_css = '''  .authcard{max-width:380px;width:100%;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:22px;text-align:center}
  @media (max-width:760px){
    html,body{height:100%;overflow:hidden;overscroll-behavior:none}
    body{position:fixed;left:0;right:0;top:0;height:var(--vvh,100dvh);min-height:0}
    .wrap{height:100%;max-width:none;margin:0;padding:8px 12px 0;display:flex;flex-direction:column;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
    #room{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}
    .playercard{position:-webkit-sticky;position:sticky;top:0;z-index:5;background:#0b0b0b}
    .chatcard{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}
    .msgs{flex:1 1 auto;min-height:90px;height:auto}
    .send{position:-webkit-sticky;position:sticky;bottom:0;background:#0b0b0b;padding-top:8px;padding-bottom:calc(8px + env(safe-area-inset-bottom))}
    .send .field{font-size:16px}
    .foot{padding-bottom:16px}
  }
</style>'''
assert old_css in s, "authcard css anchor not found"
s = s.replace(old_css, new_css, 1)

# 4. JS: size the shell to the visual viewport, keep the page pinned, follow focus
anchor = '  function setStatus(t){ statusEl.textContent = t || ""; }'
assert anchor in s, "setStatus anchor not found"
vv_js = anchor + '''
  var vv = window.visualViewport;
  function syncVV(){
    var h = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty("--vvh", h + "px");
    var top = (vv && window.innerWidth <= 760) ? vv.offsetTop : 0;
    document.body.style.top = top + "px";
    if(window.innerWidth > 760){ document.body.style.top = ""; }
  }
  if(vv){ vv.addEventListener("resize", syncVV); vv.addEventListener("scroll", syncVV); }
  window.addEventListener("resize", syncVV);
  window.addEventListener("orientationchange", function(){ setTimeout(syncVV, 250); });
  syncVV();
  document.addEventListener("focusin", function(e){
    if(e.target && (e.target.id === "chatInput" || e.target.id === "srcInput" || e.target.id === "codeInput")){
      setTimeout(function(){
        var w = document.querySelector(".wrap");
        if(w){ w.scrollTop = w.scrollHeight; }
        syncVV();
      }, 250);
    }
  });
  document.addEventListener("focusout", function(){ setTimeout(syncVV, 250); });'''
s = s.replace(anchor, vv_js, 1)

open(p, 'w', encoding='utf-8').write(s)
print("layout patch applied")
