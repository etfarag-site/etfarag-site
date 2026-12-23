#!/bin/bash
# One-shot deploy of the watch-party worker to Cloudflare, using a Workers-only API token
# stored in the vault. Prints only the public URL and test results - never a secret.
set -euo pipefail
cd "$(dirname "$0")"

: "${WORKER_NAME:=etfarag}"
WR="./node_modules/.bin/wrangler"
[ -x "$WR" ] || WR="npx --yes wrangler"

echo "== 1. materialise the token (never printed) =="
TOKEN_FILE=$(tools vault write-file --name "Cloudflare API token (Workers only)" --key password --return-channel app_chat --json | jq -r '.path // empty')
if [ -z "$TOKEN_FILE" ]; then echo "BLOCKED: token not available yet (needs the vault step)"; exit 2; fi
export CLOUDFLARE_API_TOKEN="$(cat "$TOKEN_FILE")"

echo "== 2. who am I =="
"$WR" whoami 2>&1 | tail -5

echo "== 3. KV namespace =="
KV_JSON=$("$WR" kv namespace create ROOMS 2>&1 | grep -oE '\{[^}]*\}' | head -1 || true)
echo "$KV_JSON"
KV_ID=$(echo "$KV_JSON" | jq -r '.id // empty' 2>/dev/null || true)
if [ -z "$KV_ID" ]; then
  KV_LIST=$("$WR" kv namespace list 2>/dev/null || echo "[]")
  KV_ID=$(echo "$KV_LIST" | jq -r '.[] | select(.title|test("ROOMS")) | .id' | head -1)
fi
echo "kv id: ${KV_ID:0:8}..."

python3 - "$KV_ID" <<'PY'
import re, sys
kv = sys.argv[1]
s = open('wrangler.toml').read()
s = re.sub(r'id = ".*"', 'id = "%s"' % kv, s, count=1)
s = re.sub(r'name = "etfarag"', 'name = "etfarag"', s)
open('wrangler.toml','w').write(s)
print(open('wrangler.toml').read())
PY

echo "== 4. secrets =="
# site password: generated here, never printed, stored in the vault with a copy link for the owner
if [ ! -f /tmp/site_pw.txt ]; then
  python3 - <<'PY'
import secrets, string, json
alpha = string.ascii_letters + string.digits
pw = ''.join(secrets.choice(alpha) for _ in range(18))
open('/tmp/site_pw.txt','w').write(pw)
PY
fi
HASH=$(python3 - <<'PY'
import hashlib, secrets, base64
pw = open('/tmp/site_pw.txt').read().strip()
salt = secrets.token_bytes(16)
d = hashlib.pbkdf2_hmac('sha256', pw.encode(), salt, 150000, 32)
b64 = base64.b64encode(salt).decode().replace('+','-').replace('/','_').rstrip('=')
print(b64 + ":" + d.hex())
PY
)
echo "$HASH" | "$WR" secret put OWNER_PASSWORD_HASH --name "$WORKER_NAME" >/dev/null
python3 -c "import secrets;print(secrets.token_hex(32))" | "$WR" secret put SESSION_SECRET --name "$WORKER_NAME" >/dev/null
echo "secrets set"

echo "== 5. deploy =="
"$WR" deploy --name "$WORKER_NAME" 2>&1 | tail -8
