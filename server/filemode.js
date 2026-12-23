const puppeteer = require("puppeteer-core");
const BASE = "http://127.0.0.1:8099";
const PW = process.env.TESTPW;
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: "new",
    args: ["--no-sandbox","--disable-dev-shm-usage","--autoplay-policy=no-user-gesture-required","--use-fake-ui-for-media-stream"]
  });
  const out = {};

  const c1 = await browser.createBrowserContext();
  const p1 = await c1.newPage();
  await p1.setViewport({width:390,height:844,deviceScaleFactor:2}); // narrow but NOT isMobile
  await p1.goto(BASE + "/", {waitUntil:"networkidle2"});
  await p1.type("#pwInput", PW);
  await p1.click("#btnLogin");
  await p1.waitForSelector("#home:not(.hidden)");
  await p1.click("#btnCreate");
  await p1.waitForSelector("#room:not(.hidden)");
  await sleep(1200);
  const code = await p1.$eval("#roomCode", e => e.textContent.trim());
  const invite = await p1.evaluate(() => window.__wp.S.invite);
  out.code = code;

  // guest in a separate session
  const c2 = await browser.createBrowserContext();
  const p2 = await c2.newPage();
  await p2.setViewport({width:390,height:844,deviceScaleFactor:2});
  await p2.goto(BASE + "/#r=" + code + "&i=" + invite, {waitUntil:"networkidle2"});
  await p2.waitForSelector("#room:not(.hidden)");
  await sleep(1500);
  out.guestRole = await p2.evaluate(() => window.__wp.S.role);

  // host picks a local video file -> captureStream -> PeerJS call
  const input = await p1.$("#fileInput");
  await input.uploadFile("/workspace/watchparty/test.webm");
  await sleep(6000);
  out.hostStream = await p1.evaluate(() => {
    const s = window.__wp.S.stream;
    return s ? s.getTracks().map(t => t.kind + ":" + t.readyState) : null;
  });
  out.hostVideo = await p1.evaluate(() => {
    const v = document.querySelector("#player");
    return {paused: v.paused, w: v.videoWidth, t: v.currentTime};
  });
  out.hostGuests = await p1.evaluate(() => Object.keys(window.__wp.S.guests));

  // guest side
  await sleep(8000);
  out.guestVideo = await p2.evaluate(() => {
    const v = document.querySelector("#player");
    return {hasSrcObject: !!v.srcObject, w: v.videoWidth, h: v.videoHeight, paused: v.paused, t: v.currentTime};
  });
  out.guestStatus = await p2.$eval("#status", e => e.textContent.trim());
  await p2.screenshot({path:"/tmp/f-guest-stream.png"});

  // mobile-emulation sizing check at the same width
  await p1.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await p1.evaluate(() => { const u = document.querySelector("#srcInput"); u.value = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"; document.querySelector("#btnPlayLink").click(); });
  await sleep(6000);
  out.ytBoxMobileEmu = await p1.evaluate(() => {
    const f = document.querySelector("#ytHost iframe") || document.querySelector("#ytHost");
    const r = f.getBoundingClientRect();
    return {tag: f.tagName, w: Math.round(r.width), h: Math.round(r.height)};
  });
  await p1.screenshot({path:"/tmp/f-host-yt-mobileemu.png"});

  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch(e => { console.error("ERR", e && e.message); process.exit(1); });
