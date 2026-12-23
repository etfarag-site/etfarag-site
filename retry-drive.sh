#!/bin/bash
# One gentle attempt: ask the server to fetch Amir's Drive copy through the link-fetch path.
# Success = the film is stored durably (GitHub asset) and the room holds it.
set -u
cd "$(dirname "$0")"
B=https://etfarag-p8gt.onrender.com
PW=$(head -1 .ownerpw | tr -d '\n')
CK=/tmp/retry-ck.txt
OUT=/tmp/retry-result.txt
URL="https://drive.google.com/file/d/1TD6BqM9dWySZ7dmCCyEUWD6GtC_kBqNt/view?usp=drivesdk"

curl -s -c $CK -o /dev/null -X POST $B/api/login -H 'content-type: application/json' --data "{\"password\":\"$PW\"}" || { echo "login_failed" > $OUT; exit 1; }
# reuse the room from the previous attempt when we have one
CODE=""; INV=""
if [ -f .retryroom ]; then read CODE INV < .retryroom; fi
if [ -z "$CODE" ]; then
  R=$(curl -s -b $CK -X POST $B/api/rooms); CODE=$(echo "$R" | jq -r .code); INV=$(echo "$R" | jq -r .invite)
fi
echo "$CODE $INV" > .retryroom
ID=$(curl -s -b $CK -X POST $B/api/rooms/$CODE/fetch -H 'content-type: application/json' --data "{\"url\":\"$URL\"}" | jq -r .id)
if [ -z "$ID" ] || [ "$ID" = "null" ]; then
  # a restart forgets rooms: make a fresh one and try once more in the same attempt
  R=$(curl -s -b $CK -X POST $B/api/rooms); CODE=$(echo "$R" | jq -r .code); INV=$(echo "$R" | jq -r .invite)
  echo "$CODE $INV" > .retryroom
  ID=$(curl -s -b $CK -X POST $B/api/rooms/$CODE/fetch -H 'content-type: application/json' --data "{\"url\":\"$URL\"}" | jq -r .id)
fi
if [ -z "$ID" ] || [ "$ID" = "null" ]; then echo "start_failed $CODE $INV" > $OUT; exit 1; fi
for i in $(seq 1 100); do
  S=$(curl -s -b $CK "$B/api/rooms/$CODE/fetch/$ID")
  ST=$(echo "$S" | jq -r .state)
  case "$ST" in
    ready)  echo "ready $CODE $INV $ID $(echo "$S" | jq -r .size)" > $OUT; exit 0 ;;
    error)  echo "error $(echo "$S" | jq -r .error) $CODE $INV" > $OUT; exit 2 ;;
  esac
  sleep 6
done
echo "timeout $CODE $INV $ID" > $OUT
