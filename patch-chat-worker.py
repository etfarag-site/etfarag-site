p = '/workspace/watchparty/build-worker.js'
s = open(p, encoding='utf-8').read()

old_chat = '''        room.messages.push({ id: ++room.seq, who: ownerOK(s) ? "host" : "guest", text: text, at: Date.now() });'''
new_chat = '''        const msg = { id: ++room.seq, who: ownerOK(s) ? "host" : "guest", text: text, at: Date.now() };
        const rid = Number(body.replyTo || 0);
        if (rid) {
          const orig = (room.messages || []).find(x => x.id === rid);
          if (orig) msg.reply = { id: orig.id, who: orig.who, text: String(orig.text || "").slice(0, 120) };
        }
        room.messages.push(msg);'''
assert old_chat in s
s = s.replace(old_chat, new_chat, 1)

old_tail = '''    return json(404, { error: "not_found" });
  }
}'''
new_tail = '''    if (step === "del") {
      const id = Number(body.id || 0);
      const idx = (room.messages || []).findIndex(x => x.id === id);
      if (idx < 0) return json(404, { error: "not_found" });
      if (room.messages[idx].who !== (ownerOK(s) ? "host" : "guest")) return json(403, { error: "not_yours" });
      room.messages.splice(idx, 1);
      room.seq++;
      await this.state.storage.put("room", room);
      return json(200, { ok: true });
    }

    return json(404, { error: "not_found" });
  }
}'''
assert old_tail in s
s = s.replace(old_tail, new_tail, 1)

old_route = '''(join|state|chat|react)'''
new_route = '''(join|state|chat|react|del)'''
assert old_route in s
s = s.replace(old_route, new_route, 1)

open(p, 'w', encoding='utf-8').write(s)
print("worker: reply snapshot + delete endpoint")
