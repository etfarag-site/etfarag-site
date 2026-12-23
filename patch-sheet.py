p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# 1. top bar: one control that opens the add sheet
old_bar = '''        <button class="chip livechip" id="liveChip" type="button"><span class="dot"></span><span id="liveCount">1</span>&nbsp;متصل</button>
        <button class="btn ghost small" id="btnCopyLink">انسخ لينك الدعوة</button>'''
new_bar = '''        <button class="chip livechip" id="liveChip" type="button"><span class="dot"></span><span id="liveCount">1</span>&nbsp;متصل</button>
        <button class="chip livechip hidden" id="btnOpenAdd" type="button">شغّل حاجة +</button>
        <button class="btn ghost small" id="btnCopyLink">انسخ لينك الدعوة</button>'''
assert old_bar in s
s = s.replace(old_bar, new_bar, 1)

# 2. take the tools off the player card
old_tools = '''      <div id="hostTools">
        <div class="srcbar">
          <input class="field" id="srcInput" placeholder="لينك يوتيوب أو لينك فيديو mp4">
          <button class="btn primary" id="btnPlayLink" style="flex:0 0 auto;width:auto;padding:14px 18px">شغّله هنا</button>
        </div>
        <div class="row" style="margin-top:10px">
          <button class="btn ghost" id="btnFile">فيلم من تليفوني</button>
          <button class="btn ghost" id="btnSearch">ابحث في يوتيوب</button>
        </div>
        <input type="file" id="fileInput" accept="video/*" class="hidden">
      </div>
'''
assert old_tools in s
s = s.replace(old_tools, '', 1)

# 3. put them in their own sheet
old_sheet = '''  <div id="peopleBackdrop" class="backdrop hidden"></div>'''
new_sheet = '''  <div id="addBackdrop" class="backdrop hidden"></div>
  <div id="addSheet" class="sheet hidden">
    <div class="sheetHead">
      <strong style="font-size:15px">شغّل حاجة</strong>
      <button class="btn ghost small" id="btnCloseAdd" type="button">قفل</button>
    </div>
    <div id="hostTools">
      <div class="srcbar">
        <input class="field" id="srcInput" placeholder="لينك يوتيوب أو لينك فيديو mp4">
        <button class="btn primary" id="btnPlayLink" style="flex:0 0 auto;width:auto;padding:14px 18px">شغّله هنا</button>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn ghost" id="btnFile">فيلم من تليفوني</button>
        <button class="btn ghost" id="btnSearch">ابحث في يوتيوب</button>
      </div>
      <input type="file" id="fileInput" accept="video/*" class="hidden">
    </div>
  </div>

  <div id="peopleBackdrop" class="backdrop hidden"></div>'''
assert old_sheet in s
s = s.replace(old_sheet, new_sheet, 1)

# 4. show the control only for the host, and wire opening/closing
old_enter = '''    $("#hostTools").classList.toggle("hidden", role!=="host");'''
new_enter = '''    $("#hostTools").classList.toggle("hidden", role!=="host");
    var oa = document.getElementById("btnOpenAdd");
    if(oa) oa.classList.toggle("hidden", role!=="host");'''
assert old_enter in s
s = s.replace(old_enter, new_enter, 1)

anchor = '''  document.addEventListener("click", function(e){
    if(e.target && (e.target.id === "liveChip" || (e.target.parentNode && e.target.parentNode.id === "liveChip"))) openPeople();'''
new_anchor = '''  function openAdd(){
    var sh = document.getElementById("addSheet"), bk = document.getElementById("addBackdrop");
    if(sh){ sh.classList.remove("hidden"); }
    if(bk){ bk.classList.remove("hidden"); }
    var i = document.getElementById("srcInput");
    if(i) setTimeout(function(){ try{ i.focus(); }catch(e){} }, 150);
  }
  function closeAdd(){
    var sh = document.getElementById("addSheet"), bk = document.getElementById("addBackdrop");
    if(sh){ sh.classList.add("hidden"); }
    if(bk){ bk.classList.add("hidden"); }
  }
  document.addEventListener("click", function(e){
    if(e.target && e.target.id === "btnOpenAdd") openAdd();
    if(e.target && (e.target.id === "btnCloseAdd" || e.target.id === "addBackdrop")) closeAdd();
    if(e.target && (e.target.id === "liveChip" || (e.target.parentNode && e.target.parentNode.id === "liveChip"))) openPeople();'''
assert anchor in s
s = s.replace(anchor, new_anchor, 1)

# 5. close the sheet once he picks something
old_play = '''      if(d.ok){
        if(d.kind === "hls") playHls(d.url); else playUrl(d.url, d.proxy);
        setTimeout(pushState, 900);
        return;
      }'''
new_play = '''      if(d.ok){
        closeAdd();
        if(d.kind === "hls") playHls(d.url); else playUrl(d.url, d.proxy);
        setTimeout(pushState, 900);
        return;
      }'''
assert old_play in s
s = s.replace(old_play, new_play, 1)

old_yt = '''    if(m){ playYouTube(m[1]); setTimeout(pushState, 800); return; }'''
new_yt = '''    if(m){ closeAdd(); playYouTube(m[1]); setTimeout(pushState, 800); return; }'''
assert old_yt in s
s = s.replace(old_yt, new_yt, 1)

old_file = '''    var f = e.target.files && e.target.files[0]; if(!f) return;'''
new_file = '''    var f = e.target.files && e.target.files[0]; if(!f) return;
    closeAdd();'''
assert old_file in s
s = s.replace(old_file, new_file, 1)

old_search = '''    window.open("https://www.youtube.com/results?search_query="+encodeURIComponent(q), "_blank");'''
new_search = '''    closeAdd();
    window.open("https://www.youtube.com/results?search_query="+encodeURIComponent(q), "_blank");'''
assert old_search in s
s = s.replace(old_search, new_search, 1)

open(p, 'w', encoding='utf-8').write(s)
print("tools moved into a sheet")
