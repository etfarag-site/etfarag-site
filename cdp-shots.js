// Drive headless Chrome over CDP: log in with a signed cookie, then screenshot
// the home screen, the films sheet and the room log at 390x844.
const WebSocket = require('/workspace/etfarag/node_modules/ws');
const fs = require('fs');

const PORT = process.env.CDP_PORT || '9333';
const BASE = process.env.BASE || 'http://127.0.0.1:8099';
const SID = process.env.SID || '';
const OUT = process.env.OUT || '/downloads';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 200 * 1024 * 1024 });
  let id = 0;
  const pending = new Map();
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  await new Promise(r => ws.on('open', r));
  const send = (method, params = {}) => new Promise((resolve) => {
    const myId = ++id;
    pending.set(myId, resolve);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });

  await send('Page.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  if (SID) {
    await send('Network.setCookie', { name: 'sid', value: SID, domain: '127.0.0.1', path: '/', httpOnly: true });
  }
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    if (!r.result || !r.result.data) { console.log('shot failed', name, JSON.stringify(r).slice(0, 200)); return; }
    fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64'));
    console.log('saved', name);
  };
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return r.result && r.result.result ? r.result.result.value : null;
  };

  await send('Page.navigate', { url: BASE + '/' });
  await sleep(2500);
  await shot('compact-home');

  await evaluate("document.getElementById('btnFilmsHome') && document.getElementById('btnFilmsHome').click()");
  await sleep(3500);
  await shot('compact-films');

  await evaluate("document.getElementById('btnCloseFilms') && document.getElementById('btnCloseFilms').click()");
  await sleep(500);
  await evaluate("document.getElementById('btnArchive') && document.getElementById('btnArchive').click()");
  await sleep(2500);
  await shot('compact-archive');

  ws.close();
}
main().catch(e => { console.error('ERR', e && e.message); process.exit(1); });
