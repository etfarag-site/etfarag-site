import re
p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# ---- 1. guest: the "if the film is stopped" helper becomes a small chip on the status line ----
old_html = '''      <div class="row hidden" id="guestNudge" style="margin-top:10px">
        <button class="btn primary" id="btnGuestPlay">لو الفيلم واقف، دوس هنا</button>
      </div>
      <div class="status" id="status"></div>'''
new_html = '''      <div class="statusrow">
        <div class="status" id="status"></div>
        <button class="chip livechip hidden" id="btnGuestPlay" type="button">لو الفيلم واقف، دوس هنا</button>
      </div>'''
assert old_html in s
s = s.replace(old_html, new_html, 1)

old_css = '''  .status{font-size:12.5px;color:var(--dim);margin-top:10px;min-height:18px}'''
new_css = '''  .status{font-size:12.5px;color:var(--dim);margin-top:10px;min-height:18px}
  .statusrow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;min-height:18px}
  .statusrow .status{margin-top:0;flex:1 1 auto}
  .statusrow .chip{flex:0 0 auto}'''
assert old_css in s
s = s.replace(old_css, new_css, 1)

# the old guest nudge used #guestNudge for the row; JS toggles it, so point that at the new chip
old_toggle = '''    $("#guestNudge").classList.toggle("hidden", role!=="guest");'''
new_toggle = '''    $("#btnGuestPlay").classList.toggle("hidden", role!=="guest");'''
assert old_toggle in s
s = s.replace(old_toggle, new_toggle, 1)

# ---- 2. reaction picker survives the poll re-render, and a render only happens when something changed ----
old_render = '''  function renderMsgs(){
    var ids=Object.keys(S.byId).map(Number).sort(function(a,b){return a-b;});
    msgs.innerHTML="";
    ids.forEach(function(id){
      var m=S.byId[id];
      var d=document.createElement("div"); d.className="msg"+(m.mine?" me":"");
      var w=document.createElement("span"); w.className="who"; w.textContent=m.who;
      d.appendChild(w); d.appendChild(document.createTextNode(m.text));
      var bar=document.createElement("div"); bar.className="reacts";
      var reacts=m.reacts||{};
      Object.keys(reacts).forEach(function(e){
        if(!reacts[e] || !reacts[e].length) return;
        var c=document.createElement("button"); c.className="rchip"; c.textContent=e+" "+reacts[e].length;
        c.onclick=function(){ react(id,e); };
        bar.appendChild(c);
      });
      var add=document.createElement("button"); add.className="radd"; add.textContent="+";
      add.onclick=function(){
        var pick=document.createElement("div"); pick.className="rpick";
        EMOJIS.forEach(function(e){
          var b=document.createElement("button"); b.textContent=e;
          b.onclick=function(){ react(id,e); pick.remove(); };
          pick.appendChild(b);
        });
        d.appendChild(pick);
      };
      bar.appendChild(add);
      d.appendChild(bar);
      msgs.appendChild(d);
    });
    msgs.scrollTop=msgs.scrollHeight;
  }'''
new_render = '''  function msgsSig(){
    return Object.keys(S.byId).map(Number).sort(function(a,b){return a-b;}).map(function(k){
      var m=S.byId[k];
      return k+":"+m.text+":"+JSON.stringify(m.reacts||{});
    }).join("|");
  }
  function renderMsgs(stay){
    var keepTop = stay ? msgs.scrollTop : 0;
    var nearBottom = (msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight) < 40;
    var ids=Object.keys(S.byId).map(Number).sort(function(a,b){return a-b;});
    msgs.innerHTML="";
    ids.forEach(function(id){
      var m=S.byId[id];
      var d=document.createElement("div"); d.className="msg"+(m.mine?" me":"");
      var w=document.createElement("span"); w.className="who"; w.textContent=m.who;
      d.appendChild(w); d.appendChild(document.createTextNode(m.text));
      var bar=document.createElement("div"); bar.className="reacts";
      var reacts=m.reacts||{};
      Object.keys(reacts).forEach(function(e){
        if(!reacts[e] || !reacts[e].length) return;
        var c=document.createElement("button"); c.className="rchip"; c.textContent=e+" "+reacts[e].length;
        c.onclick=function(ev){ ev.stopPropagation(); react(id,e); };
        bar.appendChild(c);
      });
      var add=document.createElement("button"); add.className="radd"; add.textContent="+";
      add.onclick=function(ev){
        ev.stopPropagation();
        S.pickFor = (S.pickFor === id) ? null : id;
        renderMsgs(true);
      };
      bar.appendChild(add);
      d.appendChild(bar);
      if(S.pickFor === id){
        var pick=document.createElement("div"); pick.className="rpick";
        EMOJIS.forEach(function(e){
          var b=document.createElement("button"); b.textContent=e;
          b.onclick=function(ev){ ev.stopPropagation(); S.pickFor=null; react(id,e); };
          pick.appendChild(b);
        });
        d.appendChild(pick);
      }
      msgs.appendChild(d);
    });
    if(stay && !nearBottom) msgs.scrollTop = keepTop;
    else msgs.scrollTop = msgs.scrollHeight;
  }
  // the picker closes only on an emoji or a deliberate tap outside it
  document.addEventListener("click", function(ev){
    if(S.pickFor === null || S.pickFor === undefined) return;
    var t = ev.target;
    if(t && t.closest && t.closest(".rpick")) return;
    if(t && t.closest && t.closest(".radd")) return;
    S.pickFor = null;
    renderMsgs(true);
  });'''
assert old_render in s
s = s.replace(old_render, new_render, 1)

# ---- 3. only re-render when the message data actually changed (stops the 1.5s flicker and scroll yank) ----
old_fetch = '''        S.byId[m.id]={id:m.id, who:(m.who==="host"?"صاحب الغرفة":"ضيف"), text:m.text, mine:mine, reacts:(m.reacts||{})};
      });
      renderMsgs();
    }).catch(function(){});'''
new_fetch = '''        S.byId[m.id]={id:m.id, who:(m.who==="host"?"صاحب الغرفة":"ضيف"), text:m.text, mine:mine, reacts:(m.reacts||{})};
      });
      var sig = msgsSig();
      if(sig !== S.msgsSig){ S.msgsSig = sig; renderMsgs(S.pickFor!==null); }
    }).catch(function(){});'''
assert old_fetch in s
s = s.replace(old_fetch, new_fetch, 1)

old_poll = '''      if(b.seq) S.seq = Math.max(S.seq, b.seq);
      renderMsgs();'''
new_poll = '''      if(b.seq) S.seq = Math.max(S.seq, b.seq);
      var sig = msgsSig();
      if(sig !== S.msgsSig){ S.msgsSig = sig; renderMsgs(S.pickFor!==null); }'''
assert old_poll in s
s = s.replace(old_poll, new_poll, 1)

open(p, 'w', encoding='utf-8').write(s)
print("guest chip + persistent picker + change-only render")
