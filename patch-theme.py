import io, sys, re
p = "/workspace/watchparty/index.html"
s = io.open(p, encoding="utf-8").read()

def rep(old, new, count=1):
    global s
    n = s.count(old)
    if n != count:
        print("MISS(%d) %r" % (n, old[:70]))
        sys.exit(1)
    s = s.replace(old, new)

ROOT_OLD = ':root{--card:rgba(255,255,255,.05);--line:rgba(255,255,255,.14);--txt:#f5f5f5;--dim:#a3a3a3;--gold:#ffffff;--green:#ffffff}'
ROOT_NEW = """:root{
    --bg:radial-gradient(1200px 600px at 70% -10%, #1a1a1a 0%, #0b0b0b 45%, #000000 100%);
    --card:rgba(255,255,255,.05);--line:rgba(255,255,255,.14);--txt:#f5f5f5;--dim:#a3a3a3;--gold:#ffffff;--green:#ffffff;
    --soft:rgba(255,255,255,.06);--soft2:rgba(255,255,255,.14);--soft3:rgba(255,255,255,.10);
    --me-line:rgba(255,255,255,.28);--dash:rgba(255,255,255,.22);
    --chip-bg:rgba(255,255,255,.05);--ghost-bg:rgba(255,255,255,.07);
    --field-bg:rgba(0,0,0,.35);--field-focus:rgba(255,255,255,.55);
    --accent:linear-gradient(145deg,#ffffff,#dcdcdc);--accent-txt:#000000;--accent-line:rgba(255,255,255,.55);
    --logo-bg:linear-gradient(145deg,#ffffff,#d6d6d6);--logo-txt:#000000;
    --videobox-bg:#000000;
    --placeholder-bg:linear-gradient(160deg,#111111,#000000);
    --tap-bg:rgba(0,0,0,.55);--backdrop:rgba(0,0,0,.62);
    --sheet-bg:#0e0e0e;--pick-bg:#161616;--toast-bg:#1c1c1c;--toast-txt:#f5f5f5;--toast-line:rgba(255,255,255,.14);
    --playercard-bg:#0b0b0b;--foot:#6b6b6b;
    --dot:#ffffff;--dot-glow:rgba(255,255,255,.6);
  }
  html{color-scheme:dark}
  html[data-theme="light"]{
    color-scheme:light;
    --bg:radial-gradient(1200px 600px at 70% -10%, #ffffff 0%, #f4f4f4 45%, #ffffff 100%);
    --card:rgba(0,0,0,.035);--line:rgba(0,0,0,.16);--txt:#0a0a0a;--dim:#5f5f5f;--gold:#000000;--green:#000000;
    --soft:rgba(0,0,0,.05);--soft2:rgba(0,0,0,.10);--soft3:rgba(0,0,0,.07);
    --me-line:rgba(0,0,0,.30);--dash:rgba(0,0,0,.22);
    --chip-bg:rgba(0,0,0,.04);--ghost-bg:rgba(0,0,0,.06);
    --field-bg:rgba(0,0,0,.05);--field-focus:rgba(0,0,0,.45);
    --accent:linear-gradient(145deg,#111111,#2e2e2e);--accent-txt:#ffffff;--accent-line:rgba(0,0,0,.55);
    --logo-bg:linear-gradient(145deg,#111111,#3a3a3a);--logo-txt:#ffffff;
    --videobox-bg:#000000;
    --placeholder-bg:linear-gradient(160deg,#ffffff,#f0f0f0);
    --tap-bg:rgba(255,255,255,.60);--backdrop:rgba(0,0,0,.45);
    --sheet-bg:#ffffff;--pick-bg:#ffffff;--toast-bg:#111111;--toast-txt:#ffffff;--toast-line:rgba(255,255,255,.18);
    --playercard-bg:#ffffff;--foot:#7a7a7a;
    --dot:#000000;--dot-glow:rgba(0,0,0,.35);
  }
  .themebtn{margin-inline-start:auto;flex:0 0 auto;width:36px;height:36px;border-radius:12px;background:var(--ghost-bg);border:1px solid var(--line);color:var(--txt);font-size:16px;line-height:1;display:grid;place-items:center;cursor:pointer;touch-action:manipulation;font-family:inherit;padding:0}
  .themebtn:active{transform:scale(.96)}"""

rep(ROOT_OLD, ROOT_NEW)

pairs = [
 ('body{background:radial-gradient(1200px 600px at 70% -10%, #1a1a1a 0%, #0b0b0b 45%, #000000 100%);color:var(--txt);',
  'body{background:var(--bg);color:var(--txt);'),
 ('.logo{width:38px;height:38px;border-radius:12px;background:linear-gradient(145deg,#ffffff,#d6d6d6);color:#000000;',
  '.logo{width:38px;height:38px;border-radius:12px;background:var(--logo-bg);color:var(--logo-txt);'),
 ('.btn.primary{background:linear-gradient(145deg,#ffffff,#dcdcdc);color:#000000}',
  '.btn.primary{background:var(--accent);color:var(--accent-txt)}'),
 ('.btn.ghost{background:rgba(255,255,255,.07);', '.btn.ghost{background:var(--ghost-bg);'),
 ('.field{width:100%;background:rgba(0,0,0,.35);', '.field{width:100%;background:var(--field-bg);'),
 ('.field:focus{border-color:rgba(255,255,255,.55)}', '.field:focus{border-color:var(--field-focus)}'),
 ('.videobox{position:relative;background:#000;', '.videobox{position:relative;background:var(--videobox-bg);color-scheme:dark;'),
 ('.videobox video,.videobox iframe{display:block;background:#000;border:0}',
  '.videobox video,.videobox iframe{display:block;background:var(--videobox-bg);border:0}'),
 ('font-size:14px;background:linear-gradient(160deg,#111111,#000000)}', 'font-size:14px;background:var(--placeholder-bg)}'),
 ('.tap-overlay{position:absolute;inset:0;display:grid;place-items:center;background:rgba(0,0,0,.55)}',
  '.tap-overlay{position:absolute;inset:0;display:grid;place-items:center;background:var(--tap-bg)}'),
 ('justify-content:space-between;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.22);',
  'justify-content:space-between;background:var(--soft);border:1px solid var(--dash);'),
 ('font-weight:700;color:#ffffff}', 'font-weight:700;color:var(--txt)}'),
 ('.chip{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--dim);background:rgba(255,255,255,.05);',
  '.chip{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--dim);background:var(--chip-bg);'),
 ('.dot{width:8px;height:8px;border-radius:50%;background:#ffffff;box-shadow:0 0 10px rgba(255,255,255,.6)}',
  '.dot{width:8px;height:8px;border-radius:50%;background:var(--dot);box-shadow:0 0 10px var(--dot-glow)}'),
 ('.msg{max-width:82%;padding:8px 12px;border-radius:13px;font-size:14px;background:rgba(255,255,255,.06);',
  '.msg{max-width:82%;padding:8px 12px;border-radius:13px;font-size:14px;background:var(--soft);'),
 ('.msg.me{align-self:flex-start;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.28)}',
  '.msg.me{align-self:flex-start;background:var(--soft2);border:1px solid var(--me-line)}'),
 ('.rchip{background:rgba(255,255,255,.10);', '.rchip{background:var(--soft3);'),
 ('.radd{background:transparent;border:1px dashed rgba(255,255,255,.22);', '.radd{background:transparent;border:1px dashed var(--dash);'),
 ('.rpick{display:flex;gap:4px;margin-top:6px;background:#161616;', '.rpick{display:flex;gap:4px;margin-top:6px;background:var(--pick-bg);'),
 ('.quote{border-right:3px solid rgba(255,255,255,.55);background:rgba(255,255,255,.06);',
  '.quote{border-right:3px solid var(--accent-line);background:var(--soft);'),
 ('.replybar{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.06);border:1px solid var(--line);border-right:3px solid #ffffff;',
  '.replybar{display:flex;align-items:center;gap:8px;background:var(--soft);border:1px solid var(--line);border-right:3px solid var(--accent-line);'),
 ('border-radius:999px;border:1px solid var(--line);background:rgba(255,255,255,.08);',
  'border-radius:999px;border:1px solid var(--line);background:var(--ghost-bg);'),
 ('transform:translateX(-50%);background:#1c1c1c;border:1px solid var(--line);color:var(--txt);',
  'transform:translateX(-50%);background:var(--toast-bg);border:1px solid var(--toast-line);color:var(--toast-txt);'),
 ('.foot{text-align:center;color:#6b6b6b;', '.foot{text-align:center;color:var(--foot);'),
 ('.livechip{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.25);',
  '.livechip{background:var(--ghost-bg);border:1px solid var(--dash);'),
 ('.backdrop{position:fixed;inset:0;background:rgba(0,0,0,.62);', '.backdrop{position:fixed;inset:0;background:var(--backdrop);'),
 ('.sheet{position:fixed;left:0;right:0;bottom:0;z-index:61;background:#0e0e0e;', '.sheet{position:fixed;left:0;right:0;bottom:0;z-index:61;background:var(--sheet-bg);'),
 ('.person{display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,.05);',
  '.person{display:flex;justify-content:space-between;align-items:center;background:var(--chip-bg);'),
 ('.playercard{flex:0 0 auto;position:static;background:#0b0b0b;padding:8px}',
  '.playercard{flex:0 0 auto;position:static;background:var(--playercard-bg);padding:8px}'),
]
for a, b in pairs:
    rep(a, b)

# head: apply saved theme before first paint
rep('<meta name="theme-color" content="#0b0e13">',
    '<meta name="theme-color" content="#0b0e13">\n<script>try{var t=localStorage.getItem("wp-theme");if(t==="light"){document.documentElement.setAttribute("data-theme","light");var m=document.querySelector(\'meta[name="theme-color"]\');if(m)m.setAttribute("content","#ffffff");}}catch(e){}</script>')

# header toggle
rep('''      <div class="sub" id="sub">same movie, together</div>
    </div>
  </header>''',
    '''      <div class="sub" id="sub">same movie, together</div>
    </div>
    <button class="themebtn" id="btnTheme" type="button" aria-label="\u0648\u0636\u0639 \u0646\u0647\u0627\u0631\u064a" title="\u0648\u0636\u0639 \u0646\u0647\u0627\u0631\u064a">\u2600</button>
  </header>''')

# js: theme logic inside the IIFE
rep('  window.__wp = { S:S };',
    '''  // ---- theme (night = black, day = white) ----
  var THEME_KEY = "wp-theme";
  function curTheme(){ return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark"; }
  function paintTheme(){
    var b = document.getElementById("btnTheme");
    var t = curTheme();
    if(b){
      b.textContent = t === "light" ? "\\u263E" : "\\u2600";
      var lab = t === "light" ? "\\u0648\\u0636\\u0639 \\u0644\\u064A\\u0644\\u064A" : "\\u0648\\u0636\\u0639 \\u0646\\u0647\\u0627\\u0631\\u064A";
      b.setAttribute("aria-label", lab); b.setAttribute("title", lab);
    }
    var m = document.querySelector('meta[name="theme-color"]');
    if(m) m.setAttribute("content", t === "light" ? "#ffffff" : "#0b0e13");
  }
  function setTheme(t){
    if(t === "light") document.documentElement.setAttribute("data-theme", "light");
    else document.documentElement.removeAttribute("data-theme");
    try{ localStorage.setItem(THEME_KEY, t); }catch(e){}
    paintTheme();
  }
  paintTheme();
  document.addEventListener("click", function(e){
    var el = e.target;
    while(el && el !== document.body){ if(el.id === "btnTheme"){ setTheme(curTheme() === "light" ? "dark" : "light"); return; } el = el.parentNode; }
  });

  window.__wp = { S:S };''')

io.open(p, "w", encoding="utf-8").write(s)
print("patched ok")
