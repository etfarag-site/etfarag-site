p = '/workspace/watchparty/index.html'
s = open(p, encoding='utf-8').read()

old_css = '''  .replybar .rq{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'''
new_css = '''  .replybar .rq{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .delbar{display:flex;gap:8px;align-items:center;margin-top:6px;font-size:12.5px;color:var(--dim)}
  .delbar button{font-family:inherit;font-size:12.5px;padding:5px 12px;border-radius:999px;border:1px solid var(--line);background:rgba(255,255,255,.08);color:var(--txt);cursor:pointer;touch-action:manipulation}'''
assert old_css in s
s = s.replace(old_css, new_css, 1)

# inline delete confirmation instead of a native dialog
old_swipe_end = '''      } else if(dx < -60 && m.mine){
        if(confirm("تمسح الرسالة دي؟")) delMsg(id);
      }'''
new_swipe_end = '''      } else if(dx < -60 && m.mine){
        S.delFor = id;
        S.pickFor = null;
        renderMsgs(true);
      }'''
assert old_swipe_end in s
s = s.replace(old_swipe_end, new_swipe_end, 1)

old_pick_render = '''      if(S.pickFor === id){'''
new_pick_render = '''      if(S.delFor === id){
        var db=document.createElement("div"); db.className="delbar";
        var lbl=document.createElement("span"); lbl.textContent="تمسح الرسالة دي؟";
        var yes=document.createElement("button"); yes.textContent="امسح";
        yes.onclick=function(ev){ ev.stopPropagation(); S.delFor=null; delMsg(id); };
        var no=document.createElement("button"); no.textContent="لا";
        no.onclick=function(ev){ ev.stopPropagation(); S.delFor=null; renderMsgs(true); };
        db.appendChild(lbl); db.appendChild(yes); db.appendChild(no);
        d.appendChild(db);
      }
      if(S.pickFor === id){'''
assert old_pick_render in s
s = s.replace(old_pick_render, new_pick_render, 1)

open(p, 'w', encoding='utf-8').write(s)
print("inline delete confirmation")
