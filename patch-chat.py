import re
p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

# ---------- CSS ----------
old_css = '''  .statusrow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;min-height:18px}'''
new_css = '''  .statusrow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;min-height:18px}
  .msg{transition:transform .12s ease;touch-action:pan-y}
  .msg.swiping{transition:none}
  .quote{border-right:3px solid rgba(255,255,255,.55);background:rgba(255,255,255,.06);border-radius:8px;padding:3px 8px;margin:0 0 5px;font-size:12px;color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .replybar{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.06);border:1px solid var(--line);border-right:3px solid #ffffff;border-radius:10px;padding:7px 10px;margin-bottom:6px;font-size:12.5px;color:var(--dim)}
  .replybar .rq{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .replybar button{background:none;border:0;color:var(--txt);font-size:18px;line-height:1;padding:0 4px;cursor:pointer;font-family:inherit}'''
assert old_css in s
s = s.replace(old_css, new_css, 1)

# ---------- reply bar markup, just above the message box ----------
old_send = '''      <div class="send">
        <input class="field" id="chatInput" placeholder="اكتب رسالة">'''
new_send = '''      <div class="replybar hidden" id="replyBar">
        <span class="rq"><strong id="replyWho"></strong> <span id="replyText"></span></span>
        <button type="button" id="replyCancel" aria-label="الغاء">&#215;</button>
      </div>
      <div class="send">
        <input class="field" id="chatInput" placeholder="اكتب رسالة">'''
assert old_send in s
s = s.replace(old_send, new_send, 1)

# ---------- render: quoted block + swipe wiring ----------
old_render_head = '''      var w=document.createElement("span"); w.className="who"; w.textContent=m.who;
      d.appendChild(w); d.appendChild(document.createTextNode(m.text));'''
new_render_head = '''      var w=document.createElement("span"); w.className="who"; w.textContent=m.who;
      d.appendChild(w);
      if(m.reply){
        var q=document.createElement("div"); q.className="quote";
        q.textContent=(m.reply.who==="host"?"صاحب الغرفة":"ضيف")+": "+m.reply.text;
        d.appendChild(q);
      }
      d.appendChild(document.createTextNode(m.text));'''
assert old_render_head in s
s = s.replace(old_render_head, new_render_head, 1)

old_append = '''      msgs.appendChild(d);
    });
    if(stay && !nearBottom) msgs.scrollTop = keepTop;'''
new_append = '''      attachSwipe(d, id, m);
      msgs.appendChild(d);
    });
    if(stay && !nearBottom) msgs.scrollTop = keepTop;'''
assert old_append in s
s = s.replace(old_append, new_append, 1)

# ---------- swipe + reply + delete logic, inserted before react() ----------
old_react = '''  function react(id,emoji){'''
new_react = '''  function showReplyBar(){
    var rb=$("#replyBar");
    if(!S.replyTo){ rb.classList.add("hidden"); return; }
    $("#replyWho").textContent = S.replyTo.who==="host" ? "صاحب الغرفة" : "ضيف";
    $("#replyText").textContent = S.replyTo.text;
    rb.classList.remove("hidden");
  }
  function delMsg(id){
    if(!S.code) return;
    api("/api/rooms/"+S.code+"/del",{method:"POST",body:JSON.stringify({id:id})})
      .then(function(r){ if(r.status===200){ delete S.byId[id]; S.msgsSig=""; fetchMessages(); } else { toast("مش قادر يمسح الرسالة دي"); } })
      .catch(function(){ toast("مش قادر يمسح الرسالة دي"); });
  }
  function attachSwipe(d, id, m){
    var x0=0, y0=0, dx=0, active=false, locked=false;
    d.addEventListener("touchstart", function(e){
      if(e.touches.length !== 1) return;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; active = true; locked = false;
      d.classList.add("swiping");
    }, {passive:true});
    d.addEventListener("touchmove", function(e){
      if(!active) return;
      var t = e.touches[0], ax = t.clientX - x0, ay = t.clientY - y0;
      if(!locked){
        if(Math.abs(ax) < 10) return;
        if(Math.abs(ay) > Math.abs(ax)){ active = false; d.style.transform = ""; d.classList.remove("swiping"); return; }
        locked = true;
      }
      dx = ax;
      if(!m.mine && dx < 0) dx = dx * 0.25;
      d.style.transform = "translateX(" + Math.max(-110, Math.min(110, dx)) + "px)";
      if(e.cancelable) e.preventDefault();
    }, {passive:false});
    function end(){
      if(!active) return;
      active = false; d.style.transform = ""; d.classList.remove("swiping");
      if(dx > 60){
        S.replyTo = { id: id, who: m.rawWho, text: m.text };
        showReplyBar();
        try{ $("#chatInput").focus(); }catch(e){}
      } else if(dx < -60 && m.mine){
        if(confirm("تمسح الرسالة دي؟")) delMsg(id);
      }
      dx = 0;
    }
    d.addEventListener("touchend", end);
    d.addEventListener("touchcancel", end);
  }
  function react(id,emoji){'''
assert old_react in s
s = s.replace(old_react, new_react, 1)

# ---------- send with the reply target ----------
old_send_fn = '''  function sendChat(){
    var t = chatInput.value.trim(); if(!t || !S.code) return;
    chatInput.value = "";
    api("/api/rooms/"+S.code+"/chat", {method:"POST", body:JSON.stringify({text:t})})'''
new_send_fn = '''  function sendChat(){
    var t = chatInput.value.trim(); if(!t || !S.code) return;
    var rep = S.replyTo ? S.replyTo.id : null;
    chatInput.value = "";
    S.replyTo = null; showReplyBar();
    api("/api/rooms/"+S.code+"/chat", {method:"POST", body:JSON.stringify({text:t, replyTo:rep})})'''
assert old_send_fn in s
s = s.replace(old_send_fn, new_send_fn, 1)

# ---------- keep the message map in sync with the server (deletions included) ----------
old_poll_msgs = '''      (b.messages||[]).forEach(function(m){
        var mine = (m.who==="host" && S.role==="host") || (m.who==="guest" && S.role==="guest");
        S.byId[m.id] = {id:m.id, who:(m.who==="host"?"صاحب الغرفة":"ضيف"), text:m.text, mine:mine, reacts:(m.reacts||{})};
      });'''
new_poll_msgs = '''      var fresh = {};
      (b.messages||[]).forEach(function(m){
        var mine = (m.who==="host" && S.role==="host") || (m.who==="guest" && S.role==="guest");
        fresh[m.id] = {id:m.id, who:(m.who==="host"?"صاحب الغرفة":"ضيف"), rawWho:m.who, text:m.text, mine:mine, reacts:(m.reacts||{}), reply:m.reply||null};
      });
      S.byId = fresh;'''
assert old_poll_msgs in s
s = s.replace(old_poll_msgs, new_poll_msgs, 1)

old_fetch_msgs = '''      (b.messages||[]).forEach(function(m){
        var mine=(m.who==="host"&&S.role==="host")||(m.who==="guest"&&S.role==="guest");
        S.byId[m.id]={id:m.id, who:(m.who==="host"?"صاحب الغرفة":"ضيف"), text:m.text, mine:mine, reacts:(m.reacts||{})};
      });'''
new_fetch_msgs = '''      var fresh = {};
      (b.messages||[]).forEach(function(m){
        var mine=(m.who==="host"&&S.role==="host")||(m.who==="guest"&&S.role==="guest");
        fresh[m.id]={id:m.id, who:(m.who==="host"?"صاحب الغرفة":"ضيف"), rawWho:m.who, text:m.text, mine:mine, reacts:(m.reacts||{}), reply:m.reply||null};
      });
      S.byId = fresh;'''
assert old_fetch_msgs in s
s = s.replace(old_fetch_msgs, new_fetch_msgs, 1)

# ---------- cancel button ----------
old_cancel_anchor = '''  $("#btnSend").addEventListener("click", sendChat);'''
new_cancel_anchor = '''  $("#btnSend").addEventListener("click", sendChat);
  $("#replyCancel").addEventListener("click", function(){ S.replyTo = null; showReplyBar(); });'''
assert old_cancel_anchor in s
s = s.replace(old_cancel_anchor, new_cancel_anchor, 1)

open(p, 'w', encoding='utf-8').write(s)
print("client: reply + swipe + delete")
