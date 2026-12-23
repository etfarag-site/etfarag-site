#!/bin/bash
# Live checks against the deployed worker. Uses separate cookie jars = separate sessions.
# Usage: bash live-test.sh https://<worker>.<account>.workers.dev
set -u
B="${1:?usage: live-test.sh https://...}"
PW="${SITE_PW:?need SITE_PW env}"
O=/tmp/lt_o; G=/tmp/lt_g; A=/tmp/lt_a; rm -f $O $G $A
p=0; f=0
c(){ curl -s -o /tmp/lt_b.txt -w '%{http_code}' "$@"; }
chk(){ if [ "$2" = "$3" ]; then echo "PASS  $1  ($3)"; p=$((p+1)); else echo "FAIL  $1  expected $2 got $3"; f=$((f+1)); fi; }

chk "page loads" 200 "$(c $B/)"
chk "anon /me" 200 "$(c $B/api/me)"
chk "anon cannot create room" 403 "$(c -X POST $B/api/rooms)"
chk "wrong password rejected" 401 "$(c -X POST -H 'content-type: application/json' -d '{"password":"definitely-wrong"}' $B/api/login)"
chk "owner login" 200 "$(c -c $O -X POST -H 'content-type: application/json' -d "{\"password\":\"$PW\"}" $B/api/login)"
grep -q HttpOnly $O && echo "PASS  session cookie is HttpOnly" && p=$((p+1)) || { echo "FAIL  cookie flags"; f=$((f+1)); }
chk "owner creates room" 201 "$(c -b $O -X POST $B/api/rooms)"
CODE=$(jq -r .code /tmp/lt_b.txt); INV=$(jq -r .invite /tmp/lt_b.txt)
echo "      room=$CODE"
chk "guest cannot join with wrong invite" 403 "$(c -X POST -H 'content-type: application/json' -d '{"invite":"nope"}' $B/api/rooms/$CODE/join)"
chk "guest joins with invite" 200 "$(c -c $G -X POST -H 'content-type: application/json' -d "{\"invite\":\"$INV\"}" $B/api/rooms/$CODE/join)"
chk "guest cannot create rooms" 403 "$(c -b $G -X POST $B/api/rooms)"
chk "guest cannot set playback" 403 "$(c -b $G -X POST -H 'content-type: application/json' -d '{"t":9,"playing":true}' $B/api/rooms/$CODE/state)"
chk "owner sets playback" 200 "$(c -b $O -X POST -H 'content-type: application/json' -d '{"src":{"kind":"yt","id":"aqz-KE-bpKQ"},"t":42,"playing":true}' $B/api/rooms/$CODE/state)"
chk "anonymous cannot read room" 403 "$(c $B/api/rooms/$CODE/chat)"
chk "guest reads room" 200 "$(c -b $G $B/api/rooms/$CODE/chat)"
chk "guest sends chat" 200 "$(c -b $G -X POST -H 'content-type: application/json' -d '{"text":"hello from guest"}' $B/api/rooms/$CODE/chat)"
MSGID=$(jq -r '.messages[-1].id' /tmp/lt_b.txt 2>/dev/null)
[ "$MSGID" = "null" ] && MSGID=$(curl -s -b $G $B/api/rooms/$CODE/chat | jq -r '.messages[-1].id')
chk "guest reacts" 200 "$(c -b $G -X POST -H 'content-type: application/json' -d "{\"id\":$MSGID,\"emoji\":\"❤️\"}" $B/api/rooms/$CODE/react)"
chk "owner sees the reaction" 1 "$(curl -s -b $O $B/api/rooms/$CODE/chat | jq '[.messages[]|select(.id=='"$MSGID"')|.reacts["❤️"]|length]|.[0]')"
chk "anonymous cannot react" 403 "$(c -X POST -H 'content-type: application/json' -d "{\"id\":$MSGID,\"emoji\":\"x\"}" $B/api/rooms/$CODE/react)"
chk "forged cookie rejected" 403 "$(c -H 'cookie: sid=aaa.bbb' $B/api/rooms/$CODE/state)"
echo "--- cold read (new connection, no cookie reuse) ---"
curl -s -b $O $B/api/rooms/$CODE/chat | jq -c '{state:.state, messages:[.messages[]|{id,who,text,reacts}]}'
chk "unknown room" 404 "$(c -b $O $B/api/rooms/ZZZZZ/state)"
echo "----- pass=$p fail=$f"
