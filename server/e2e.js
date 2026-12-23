const puppeteer = require("puppeteer-core");

const BASE = process.env.BASE || "http://127.0.0.1:8099";
const PW = process.env.TESTPW;

function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }

(async () => {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: "new",
    args: ["--no-sandbox","--disable-dev-shm-usage","--autoplay-policy=no-user-gesture-required","--lang=ar"]
  });
  const out = {};

  // ---- owner session (context 1)
  const c1 = await browser.createBrowserContext();
  const p1 = await c1.newPage();
  await p1.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await p1.goto(BASE + "/", {waitUntil:"networkidle2"});
  await p1.screenshot({path:"/tmp/m-login.png"});
  out.loginVisible = await p1.$eval("#login", e=>!e.classList.contains("hidden"));

  await p1.type("#pwInput", PW);
  await p1.click("#btnLogin");
  await p1.waitForSelector("#home:not(.hidden)", {timeout:8000});
  await p1.screenshot({path:"/tmp/m-home.png"});

  await p1.click("#btnCreate");
  await p1.waitForSelector("#room:not(.hidden)", {timeout:8000});
  await sleep(1500);
  const code = await p1.$eval("#roomCode", e=>e.textContent.trim());
  const invite = await p1.evaluate(()=>window.__wp.S.invite);
  out.code = code; out.inviteLen = (invite||"").length;
  const inviteUrl = BASE + "/#r=" + code + "&i=" + invite;
  out.inviteUrl = inviteUrl;

  // ---- guest session (separate context = separate cookies)
  const c2 = await browser.createBrowserContext();
  const p2 = await c2.newPage();
  await p2.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await p2.goto(inviteUrl, {waitUntil:"networkidle2"});
  await p2.waitForSelector("#room:not(.hidden)", {timeout:8000});
  await sleep(1200);
  out.guestRole = await p2.evaluate(()=>window.__wp.S.role);
  out.guestHostToolsHidden = await p2.$eval("#hostTools", e=>e.classList.contains("hidden"));
  await p2.screenshot({path:"/tmp/m-guest-empty.png"});

  // ---- host plays a YouTube link
  await p1.click("#srcInput");
  await p1.type("#srcInput", "https://www.youtube.com/watch?v=aqz-KE-bpKQ");
  await p1.click("#btnPlayLink");
  await sleep(6000);
  out.hostSrc = await p1.evaluate(()=>window.__wp.S.src);
  await p1.screenshot({path:"/tmp/m-host-yt.png"});

  // ---- guest should have picked it up via polling
  await sleep(4000);
  out.guestSrc = await p2.evaluate(()=>window.__wp.S.src);
  out.guestStatus = await p2.$eval("#status", e=>e.textContent.trim());
  await p2.screenshot({path:"/tmp/m-guest-yt.png"});

  // ---- chat both ways
  await p2.type("#chatInput", "ازيك يا صاحبي");
  await p2.click("#btnSend");
  await sleep(2500);
  out.hostChat = await p1.$eval("#msgs", e=>e.innerText.trim());
  await p1.type("#chatInput", "اهلا بيك");
  await p1.click("#btnSend");
  await sleep(2500);
  out.guestChat = await p2.$eval("#msgs", e=>e.innerText.trim());
  await p2.screenshot({path:"/tmp/m-guest-chat.png"});

  // ---- guest cannot create a room or control playback (server-side)
  out.guestCreateRoom = await p2.evaluate(async ()=>{
    const r = await fetch("/api/rooms", {method:"POST", credentials:"same-origin"});
    return r.status;
  });
  out.guestSetState = await p2.evaluate(async (code)=>{
    const r = await fetch("/api/rooms/"+code+"/state", {method:"POST", credentials:"same-origin", headers:{"content-type":"application/json"}, body:JSON.stringify({t:999,playing:true})});
    return r.status;
  }, code);
  out.anonRoomRead = await (async ()=>{
    const c3 = await browser.createBrowserContext();
    const p3 = await c3.newPage();
    await p3.goto(BASE + "/", {waitUntil:"domcontentloaded"});
    const s = await p3.evaluate(async (code)=>{
      const r = await fetch("/api/rooms/"+code+"/state", {credentials:"same-origin"});
      return r.status;
    }, code);
    await c3.close();
    return s;
  })();

  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch(e => { console.error("ERR", e && e.message); process.exit(1); });
