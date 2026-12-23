---
title: Private watch room
emoji: "\U0001F3AC"
colorFrom: gray
colorTo: black
sdk: docker
app_port: 8080
pinned: false
---

A private two-person watch room: owner-only room creation, invite-only guest
access, synced playback, chat, reactions, a day/night theme, and a media proxy
with HTTP Range support for Google Drive / archive.org links.

Run locally: `cp index.html public/index.html && node build-worker.js && cp worker.js worker.mjs && node server-node.mjs`
Secrets: `SESSION_SECRET`, `OWNER_PASSWORD_HASH` (PBKDF2-SHA256, 1000 rounds, `salt:hash`).
