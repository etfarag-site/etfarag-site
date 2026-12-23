p = '/workspace/watchparty/build-worker.js'
w = open(p, encoding='utf-8').read()

old = '''    if (method === "GET" && p === "/api/ice") {
      const servers = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
      const tu = String(env.TURN_URL || "").trim();
      const tn = String(env.TURN_USER || "").trim();
      const tp = String(env.TURN_PASS || "").trim();
      const hasTurn = !!(tu && tn && tp);
      if (hasTurn) servers.push({ urls: tu.split(","), username: tn, credential: tp });
      return json(200, { iceServers: servers, turn: hasTurn });
    }
'''
new = '''    if (method === "GET" && p === "/api/ice") {
      const servers = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
      let turn = false;
      const kid = String(env.TURN_KEY_ID || "").trim();
      const ksec = String(env.TURN_KEY_SECRET || "").trim();
      if (kid && ksec) {
        if (TURN_CACHE.servers && Date.now() - TURN_CACHE.at < 3600000) {
          for (const s of TURN_CACHE.servers) servers.push(s);
          turn = true;
        } else {
          try {
            const tr = await fetch("https://rtc.live.cloudflare.com/v1/turn/keys/" + kid + "/credentials/generate", {
              method: "POST",
              headers: { "authorization": "Bearer " + ksec, "content-type": "application/json" },
              body: JSON.stringify({ ttl: 86400 })
            });
            if (tr.ok) {
              const tj = await tr.json();
              const list = tj && tj.iceServers ? (Array.isArray(tj.iceServers) ? tj.iceServers : [tj.iceServers]) : [];
              if (list.length) {
                TURN_CACHE = { at: Date.now(), servers: list };
                for (const s of list) servers.push(s);
                turn = true;
              }
            }
          } catch (e) {}
        }
      } else {
        const tu = String(env.TURN_URL || "").trim();
        const tn = String(env.TURN_USER || "").trim();
        const tp = String(env.TURN_PASS || "").trim();
        if (tu && tn && tp) { servers.push({ urls: tu.split(","), username: tn, credential: tp }); turn = true; }
      }
      return json(200, { iceServers: servers, turn: turn });
    }
'''
assert old in w, "ice route not found"
w = w.replace(old, new, 1)

# module-level cache for minted credentials
anchor = 'const ROOM_TTL_MS = 6 * 60 * 60 * 1000;'
i = w.index(anchor)
w = w[:i] + 'let TURN_CACHE = { at: 0, servers: null };\n' + w[i:]

open(p, 'w', encoding='utf-8').write(w)
print("turn credential minting added")
