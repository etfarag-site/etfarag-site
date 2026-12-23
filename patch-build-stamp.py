p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# build stamp in the head
old_head = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">'
new_head = old_head + '\n<meta name="wp-build" content="__BUILD__">'
assert old_head in s and 'wp-build' not in s
s = s.replace(old_head, new_head, 1)

# self-healing: reload once per new build, never mid-playback or mid-typing
anchor = '  window.__wp = { S:S };'
assert anchor in s
client = '''  var MY_BUILD = (document.querySelector('meta[name="wp-build"]') || {}).content || "";
  function playerBusy(){
    try{
      var a = document.activeElement;
      if(a && (a.id === "chatInput" || a.id === "srcInput" || a.id === "codeInput")) return true;
      if(video && !video.paused && video.readyState >= 2) return true;
    }catch(e){}
    return false;
  }
  function checkBuild(){
    if(!MY_BUILD || MY_BUILD === "__BUILD__") return;
    api("/api/build").then(function(r){
      var b = r.body && r.body.build;
      if(!b || b === MY_BUILD) return;
      var key = "wp_reload_" + b;
      try{ if(sessionStorage.getItem(key)) return; }catch(e){ return; }
      if(playerBusy()) return;
      try{ sessionStorage.setItem(key, "1"); }catch(e){}
      location.reload();
    }).catch(function(){});
  }
  setTimeout(checkBuild, 5000);
  window.addEventListener("focus", function(){ setTimeout(checkBuild, 600); });
  document.addEventListener("visibilitychange", function(){ if(!document.hidden) setTimeout(checkBuild, 600); });
''' + anchor
s = s.replace(anchor, client, 1)

open(p, 'w', encoding='utf-8').write(s)
print("client: build stamp + self-healing reload")

# ---------- builder ----------
p2 = '/workspace/watchparty/build-worker.js'
b = open(p2, encoding='utf-8').read()

old_read = 'const html = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");'
new_read = '''const rawHtml = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
const BUILD = process.env.WP_BUILD || String(Date.now());
const html = rawHtml.split("__BUILD__").join(BUILD);'''
assert old_read in b
b = b.replace(old_read, new_read, 1)

old_const = 'const HTML = ${JSON.stringify(html)};'
new_const = 'const HTML = ${JSON.stringify(html)};\nconst BUILD = "${BUILD}";'
assert old_const in b
b = b.replace(old_const, new_const, 1)

old_me = '''    if (method === "GET" && p === "/api/me") {
      if (!s) return json(200, { role: "anon" });
      return json(200, { role: s.role, code: s.code || null });
    }'''
new_me = '''    if (method === "GET" && p === "/api/build") {
      return json(200, { build: BUILD });
    }
    if (method === "GET" && p === "/api/me") {
      if (!s) return json(200, { role: "anon" });
      return json(200, { role: s.role, code: s.code || null });
    }'''
assert old_me in b
b = b.replace(old_me, new_me, 1)

open(p2, 'w', encoding='utf-8').write(b)
print("builder: build id + /api/build")
