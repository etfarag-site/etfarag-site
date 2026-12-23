#!/bin/bash
# Creates the Render web service and triggers the first deploy.
# Needs: RENDER_API_KEY, REPO_URL (public https git url), SESSION_SECRET, OWNER_PASSWORD_HASH
set -eu
: "${RENDER_API_KEY:?}"; : "${REPO_URL:?}"
API=https://api.render.com/v1
AUTH="Authorization: Bearer $RENDER_API_KEY"
OWNER=$(curl -s -H "$AUTH" "$API/owners" | jq -r '.[0].owner.id')
echo "owner: $OWNER"
BODY=$(jq -n --arg owner "$OWNER" --arg repo "$REPO_URL" --arg ss "$SESSION_SECRET" --arg ph "$OWNER_PASSWORD_HASH" '{
  type: "web_service", name: "etfarag", ownerId: $owner,
  repo: $repo, branch: "main", autoDeploy: "yes",
  serviceDetails: {
    env: "node", plan: "free", region: "frankfurt",
    envSpecificDetails: {
      buildCommand: "cp index.html public/index.html && node build-worker.js && cp worker.js worker.mjs",
      startCommand: "node server-node.mjs"
    },
    envVars: [ {key:"SESSION_SECRET", value:$ss}, {key:"OWNER_PASSWORD_HASH", value:$ph}, {key:"NODE_VERSION", value:"22"} ]
  }
}')
echo "$BODY" | jq -c '{type,name,repo,plan:.serviceDetails.plan,region:.serviceDetails.region}'
curl -s -H "$AUTH" -H 'content-type: application/json' -d "$BODY" "$API/services" > /tmp/render-create.json
jq -c '{id:.service.id, url:.service.serviceDetails.url, suspended:.service.suspended, type:.service.type}' /tmp/render-create.json
SID=$(jq -r '.service.id // empty' /tmp/render-create.json)
[ -n "$SID" ] || { echo "service not created"; cat /tmp/render-create.json | head -c 800; exit 1; }
echo "$SID" > /tmp/render-service-id
echo "service id: $SID"
