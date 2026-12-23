#!/bin/bash
# Creates a repo and pushes the current directory to it.
# Needs: GH_TOKEN, GH_USER, REPO_NAME (default etfarag-site), PRIVATE (default true)
set -eu
: "${GH_TOKEN:?}"; : "${GH_USER:?}"
NAME="${REPO_NAME:-etfarag-site}"
PRIV="${PRIVATE:-true}"
curl -s -H "Authorization: Bearer $GH_TOKEN" -H 'accept: application/vnd.github+json' \
  -d "{\"name\":\"$NAME\",\"private\":$PRIV}" https://api.github.com/user/repos > /tmp/gh-create.json
jq -c '{full_name, private, clone_url, message}' /tmp/gh-create.json
git remote remove origin 2>/dev/null || true
git remote add origin "https://$GH_USER:$GH_TOKEN@github.com/$GH_USER/$NAME.git"
git branch -M main
git push -u origin main 2>&1 | tail -3
echo "repo: https://github.com/$GH_USER/$NAME"
