p = '/workspace/watchparty/build-worker.js'
w = open(p, encoding='utf-8').read()

if '/api/ice' not in w:
    anchor = '    if (method === "POST" && p === "/api/resolve") {'
    i = w.index(anchor)
    ice = '''    if (method === "GET" && p === "/api/ice") {
      const servers = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
      const tu = String(env.TURN_URL || "").trim();
      const tn = String(env.TURN_USER || "").trim();
      const tp = String(env.TURN_PASS || "").trim();
      const hasTurn = !!(tu && tn && tp);
      if (hasTurn) servers.push({ urls: tu.split(","), username: tn, credential: tp });
      return json(200, { iceServers: servers, turn: hasTurn });
    }
'''
    w = w[:i] + ice + w[i:]

open(p, 'w', encoding='utf-8').write(w)
print("ice endpoint added")

p2 = '/workspace/watchparty/index.html'
s = open(p2, encoding='utf-8').read()

old_peer = '''  var PEER_OPTS = { debug:1, config:{ iceServers:[
    {urls:"stun:stun.l.google.com:19302"},
    {urls:"stun:stun1.l.google.com:19302"},
    {urls:"stun:stun.cloudflare.com:3478"}
  ] } };'''
new_peer = '''  var PEER_OPTS = { debug:1, config:{ iceServers:[
    {urls:"stun:stun.l.google.com:19302"},
    {urls:"stun:stun1.l.google.com:19302"},
    {urls:"stun:stun.cloudflare.com:3478"}
  ] } };
  function loadIce(){
    return api("/api/ice").then(function(r){
      var b = r.body || {};
      if(b.iceServers && b.iceServers.length){
        PEER_OPTS.config.iceServers = b.iceServers;
        S.turn = !!b.turn;
      }
    }).catch(function(){});
  }'''
assert old_peer in s
s = s.replace(old_peer, new_peer, 1)

# load the ice config before the peer is created
old_enter = '''    startP2P(); poll(); startPresence();'''
new_enter = '''    loadIce().then(function(){ startP2P(); }); poll(); startPresence();'''
assert old_enter in s
s = s.replace(old_enter, new_enter, 1)

# a call that never connects must say so instead of pretending
old_call = '''  function callGuest(id){
    if(!S.stream || !S.peer) return;
    try{ if(S.calls[id]){ try{S.calls[id].close();}catch(e){} } S.calls[id] = S.peer.call(id, S.stream); }catch(e){}
  }'''
new_call = '''  function callGuest(id){
    if(!S.stream || !S.peer) return;
    try{
      if(S.calls[id]){ try{S.calls[id].close();}catch(e){} }
      var call = S.peer.call(id, S.stream);
      S.calls[id] = call;
      setTimeout(function(){
        var pc = call.peerConnection;
        var st = pc ? pc.iceConnectionState : "";
        if(st === "failed" || st === "disconnected"){
          setStatus("مش قادر أوصل الفيلم للضيف. الشبكة منعت الاتصال المباشر، ومفيش سيرفر وسيط متاح دلوقتي.");
        }
      }, 12000);
    }catch(e){}
  }'''
assert old_call in s
s = s.replace(old_call, new_call, 1)

open(p2, 'w', encoding='utf-8').write(s)
print("client: ice config + relay failure message")
