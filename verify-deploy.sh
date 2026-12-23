#!/bin/bash
# One-shot verification of a deployment. Usage: SITE_PW=... bash verify-deploy.sh https://host
set -u
B="${1:?usage: verify-deploy.sh https://host}"
PW="${SITE_PW:?need SITE_PW}"
echo "== 20-check suite =="
bash "$(dirname "$0")/live-test.sh" "$B" 2>&1 | tail -4
echo "== build id =="
curl -s "$B/api/build"; echo
echo "== self-hosted libs =="
for f in hls.min.js peerjs.min.js; do
  echo "  /vendor/$f -> $(curl -s -o /dev/null -w '%{http_code} %{size_download}' "$B/vendor/$f")"
done
echo "== media proxy with Range (archive.org) =="
O=/tmp/vd_o; rm -f $O
curl -s -c $O -X POST -H 'content-type: application/json' -d "{\"password\":\"$PW\"}" "$B/api/login" >/dev/null
R=$(curl -s -b $O -X POST "$B/api/rooms"); CODE=$(echo "$R" | jq -r .code); INV=$(echo "$R" | jq -r .invite)
echo "  room $CODE"
curl -s -b $O -X POST -H 'content-type: application/json' \
  -d '{"src":{"url":"https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4","kind":"file"},"t":0,"playing":false}' \
  "$B/api/rooms/$CODE/state" >/dev/null
curl -s -o /tmp/vd_seg -D /tmp/vd_hdr -b $O -H 'range: bytes=1000-1999' \
  "$B/api/media?c=$CODE&u=https%3A%2F%2Farchive.org%2Fdownload%2FElephantsDream%2Fed_1024_512kb.mp4"
echo "  $(head -1 /tmp/vd_hdr | tr -d '\r')  bytes=$(stat -c%s /tmp/vd_seg)  $(grep -i content-range /tmp/vd_hdr | tr -d '\r')"
echo "== invite link shape =="
echo "  $B/#r=$CODE&i=$INV"
echo "== done =="
