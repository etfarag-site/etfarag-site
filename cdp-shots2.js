// Screenshot the guest room screen and the owner door at 390x844.
const WebSocket = require('/workspace/etfarag/node_modules/ws');
const fs = require('fs');

const PORT = process.env.CDP_PORT || '9337';
const BASE = process.env.BASE || 'http://127.0.0.1:8125';
const GUEST_SID = process.env.GUEST_SID || '';
const ROOM_URL = process.env.ROOM_URL || '';
const OUT = process.env.OUT || '/downloads';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 200 * 1024 * 1024 });
  let id = 0; const pending = new Map();
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  await new Promise(r => ws.on('open', r));
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64'));
    console.log('saved', name);
  };
  await send('Page.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  // door: no session cookie
  await send('Network.clearBrowserCookies');
  await send('Page.navigate', { url: BASE + '/' });
  await sleep(2200);
  await shot('compact-door');

  // guest room
  await send('Network.setCookie', { name: 'sid', value: GUEST_SID, domain: '127.0.0.1', path: '/', httpOnly: true });
  await send('Page.navigate', { url: ROOM_URL });
  await sleep(3500);
  await shot('compact-room');
  ws.close();
}
main().catch(e => { console.error('ERR', e && e.message); process.exit(1); });
