#!/bin/bash
set -u
B=http://127.0.0.1:8099
O=/tmp/ck_owner.txt; G=/tmp/ck_guest.txt; A=/tmp/ck_anon.txt
rm -f $O $G $A
pass=0; fail=0
chk(){ # name expected actual
  if [ "$2" = "$3" ]; then echo "PASS  $1  ($3)"; pass=$((pass+1)); else echo "FAIL  $1  expected $2 got $3"; fail=$((fail+1)); fi
}
code(){ curl -s -o /tmp/body.txt -w '%{http_code}' "$@"; }

chk "anon /api/me" 200 "$(code $B/api/me)"
chk "anon create room blocked" 403 "$(code -X POST $B/api/rooms)"
chk "login wrong password" 401 "$(code -c $O -X POST -d '{"password":"nope"}' $B/api/login)"
chk "login owner" 200 "$(code -c $O -X POST -d "{\"password\":\"$TESTPW\"}" $B/api/login)"
chk "owner creates room" 201 "$(code -b $O -c $O -X POST $B/api/rooms)"
CODE=$(jq -r .code /tmp/body.txt); INV=$(jq -r .invite /tmp/body.txt)
echo "      room=$CODE invite=${INV:0:8}..."
chk "join wrong invite" 403 "$(code -c $G -X POST -d '{"invite":"wrong"}' $B/api/rooms/$CODE/join)"
chk "join with invite" 200 "$(code -c $G -X POST -d "{\"invite\":\"$INV\"}" $B/api/rooms/$CODE/join)"
chk "guest cannot create room" 403 "$(code -b $G -X POST $B/api/rooms)"
chk "guest reads room" 200 "$(code -b $G $B/api/rooms/$CODE/state)"
chk "guest cannot set state" 403 "$(code -b $G -X POST -d '{"t":5,"playing":true}' $B/api/rooms/$CODE/state)"
chk "owner sets state" 200 "$(code -b $O -X POST -d '{"src":{"kind":"yt","id":"aqz-KE-bpKQ"},"t":42,"playing":true}' $B/api/rooms/$CODE/state)"
chk "anon reads room chat" 403 "$(code -b $A $B/api/rooms/$CODE/chat)"
chk "anon reads room state" 403 "$(code -b $A $B/api/rooms/$CODE/state)"
chk "guest sends chat" 200 "$(code -b $G -X POST -d '{"text":"ازيك"}' $B/api/rooms/$CODE/chat)"
chk "owner sees chat" 200 "$(code -b $O $B/api/rooms/$CODE/chat)"
echo "      chat payload: $(jq -c '.messages' /tmp/body.txt) | state: $(jq -c '.state' /tmp/body.txt)"
chk "unknown room" 404 "$(code -b $O $B/api/rooms/ZZZZZ/state)"
echo "----- pass=$pass fail=$fail"
