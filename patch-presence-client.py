p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# --- header counter next to the room code ---
old_copy = '''        <button class="btn ghost small" id="btnCopyLink">انسخ لينك الدعوة</button>'''
new_copy = '''        <button class="chip livechip" id="liveChip" type="button"><span class="dot"></span><span id="liveCount">1</span>&nbsp;متصل</button>
        <button class="btn ghost small" id="btnCopyLink">انسخ لينك الدعوة</button>'''
assert old_copy in s
s = s.replace(old_copy, new_copy, 1)

# --- remove the second counter in the chat card ---
old_chip = '''        <span class="chip"><span class="dot"></span><span id="viewers">متصل</span></span>'''
assert old_chip in s
s = s.replace(old_chip, '', 1)

# --- sheet markup ---
old_foot = '''  <div class="foot">نسخة تجريبية</div>'''
new_foot = '''  <div class="foot">نسخة تجريبية</div>

  <div id="peopleBackdrop" class="backdrop hidden"></div>
  <div id="peopleSheet" class="sheet hidden">
    <div class="sheetHead">
      <strong style="font-size:15px">الموجودين دلوقتي</strong>
      <button class="btn ghost small" id="btnClosePeople" type="button">قفل</button>
    </div>
    <div id="peopleList" class="peopleList"></div>
  </div>'''
assert old_foot in s
s = s.replace(old_foot, new_foot, 1)

# --- styles ---
old_auth = '  .authcard{max-width:380px;width:100%;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:22px;text-align:center}'
new_auth = old_auth + '''
  .livechip{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.25);color:var(--txt);font-family:inherit;font-size:12.5px;cursor:pointer;touch-action:manipulation}
  .backdrop{position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:60}
  .sheet{position:fixed;left:0;right:0;bottom:0;z-index:61;background:#0e0e0e;border-top:1px solid var(--line);border-radius:18px 18px 0 0;padding:14px 14px calc(14px + env(safe-area-inset-bottom));max-height:62vh;display:flex;flex-direction:column}
  .sheetHead{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
  .peopleList{overflow-y:auto;display:flex;flex-direction:column;gap:8px;overscroll-behavior:contain}
  .person{display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,.05);border:1px solid var(--line);border-radius:12px;padding:11px 13px;font-size:14px}
  .person .pcountry{color:var(--dim);font-size:13px}'''
assert old_auth in s
s = s.replace(old_auth, new_auth, 1)

# --- presence logic ---
old_enter = '''    startP2P(); poll();'''
new_enter = '''    startP2P(); poll(); startPresence();'''
assert old_enter in s
s = s.replace(old_enter, new_enter, 1)

anchor = '  window.__wp = { S:S };'
assert anchor in s
presence_js = '''  var MYID = (function(){
    try{
      var k = "wp_pid", v = localStorage.getItem(k);
      if(!v){ v = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem(k, v); }
      return v;
    }catch(e){ return Math.random().toString(36).slice(2); }
  })();
  var AR_COUNTRIES = {EG:"مصر",SA:"السعودية",AE:"الإمارات",KW:"الكويت",QA:"قطر",BH:"البحرين",OM:"عمان",JO:"الأردن",LB:"لبنان",SY:"سوريا",IQ:"العراق",PS:"فلسطين",YE:"اليمن",SD:"السودان",MA:"المغرب",DZ:"الجزائر",TN:"تونس",LY:"ليبيا",TR:"تركيا",US:"أمريكا",GB:"بريطانيا",DE:"ألمانيا",FR:"فرنسا",IT:"إيطاليا",ES:"إسبانيا",NL:"هولندا",BE:"بلجيكا",SE:"السويد",NO:"النرويج",DK:"الدنمارك",FI:"فنلندا",IE:"أيرلندا",PT:"البرتغال",AT:"النمسا",CH:"سويسرا",PL:"بولندا",GR:"اليونان",RU:"روسيا",UA:"أوكرانيا",CA:"كندا",AU:"أستراليا",NZ:"نيوزيلندا",IN:"الهند",PK:"باكستان",BD:"بنغلاديش",ID:"إندونيسيا",MY:"ماليزيا",SG:"سنغافورة",PH:"الفلبين",TH:"تايلاند",VN:"فيتنام",CN:"الصين",JP:"اليابان",KR:"كوريا الجنوبية",IR:"إيران",AF:"أفغانستان",NG:"نيجيريا",KE:"كينيا",ZA:"جنوب أفريقيا",ET:"إثيوبيا",BR:"البرازيل",MX:"المكسيك",AR:"الأرجنتين",CL:"تشيلي",CO:"كولومبيا"};
  function flagOf(cc){
    if(!cc || cc.length !== 2 || cc === "XX" || cc === "T1") return "🌐";
    try{ return String.fromCodePoint.apply(null, cc.toUpperCase().split("").map(function(c){ return 127397 + c.charCodeAt(0); })); }catch(e){ return "🌐"; }
  }
  function countryName(cc){
    if(!cc || cc === "XX" || cc === "T1") return "الدولة مش معروفة";
    return AR_COUNTRIES[cc] || cc;
  }
  function renderPeople(people){
    var list = document.getElementById("peopleList");
    if(!list) return;
    list.innerHTML = "";
    if(!people || !people.length){
      var e = document.createElement("div"); e.className = "muted"; e.textContent = "مفيش حد موجود.";
      list.appendChild(e); return;
    }
    people.forEach(function(pr){
      var row = document.createElement("div"); row.className = "person";
      var who = document.createElement("span");
      who.textContent = (pr.role === "host") ? "صاحب الغرفة" : "ضيف";
      var where = document.createElement("span"); where.className = "pcountry";
      where.textContent = flagOf(pr.country) + " " + countryName(pr.country);
      row.appendChild(who); row.appendChild(where); list.appendChild(row);
    });
  }
  function openPeople(){
    var sheet = document.getElementById("peopleSheet"), back = document.getElementById("peopleBackdrop");
    if(!sheet) return;
    renderPeople(S.people || []);
    sheet.classList.remove("hidden"); back.classList.remove("hidden");
  }
  function closePeople(){
    var sheet = document.getElementById("peopleSheet"), back = document.getElementById("peopleBackdrop");
    if(sheet){ sheet.classList.add("hidden"); }
    if(back){ back.classList.add("hidden"); }
  }
  var presenceTimer = null;
  function pingPresence(){
    if(!S.code) return;
    api("/api/rooms/" + S.code + "/ping", { method:"POST", body: JSON.stringify({ id: MYID }) }).then(function(r){
      if(r.status !== 200) return;
      var b = r.body || {};
      S.people = b.people || [];
      var c = document.getElementById("liveCount");
      if(c) c.textContent = String(b.count || 0);
      var sheet = document.getElementById("peopleSheet");
      if(sheet && !sheet.classList.contains("hidden")) renderPeople(S.people);
    }).catch(function(){});
  }
  function startPresence(){
    if(presenceTimer) clearInterval(presenceTimer);
    pingPresence();
    presenceTimer = setInterval(pingPresence, 12000);
  }
  document.addEventListener("click", function(e){
    if(e.target && (e.target.id === "liveChip" || (e.target.parentNode && e.target.parentNode.id === "liveChip"))) openPeople();
    if(e.target && (e.target.id === "btnClosePeople" || e.target.id === "peopleBackdrop")) closePeople();
  });
  document.addEventListener("visibilitychange", function(){ if(!document.hidden) pingPresence(); });
  window.addEventListener("pagehide", function(){
    try{
      if(!S.code) return;
      fetch("/api/rooms/" + S.code + "/ping", { method:"POST", keepalive:true, credentials:"same-origin",
        headers:{ "content-type":"application/json" }, body: JSON.stringify({ id: MYID, leave:true }) });
    }catch(e){}
  });
''' + anchor
s = s.replace(anchor, presence_js, 1)

open(p, 'w', encoding='utf-8').write(s)
print("client presence UI added")
