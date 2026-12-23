const puppeteer = require("puppeteer-core");
const BASE = process.env.BASE || "http://127.0.0.1:8099";
const PW = process.env.TESTPW;
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome", headless: "new",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"]
  });
  const out = {};

  const c1 = await browser.createBrowserContext();
  const p1 = await c1.newPage();
  await p1.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p1.goto(BASE + "/", { waitUntil: "networkidle2" });
  await p1.screenshot({ path: "/tmp/bw-login.png" });
  await p1.type("#pwInput", PW);
  await p1.click("#btnLogin");
  await p1.waitForSelector("#home:not(.hidden)");
  await p1.screenshot({ path: "/tmp/bw-home.png" });
  await p1.click("#btnCreate");
  await p1.waitForSelector("#room:not(.hidden)");
  await sleep(1200);
  const code = await p1.$eval("#roomCode", e => e.textContent.trim());
  const invite = await p1.evaluate(() => window.__wp.S.invite);

  const c2 = await browser.createBrowserContext();
  const p2 = await c2.newPage();
  await p2.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p2.goto(BASE + "/#r=" + code + "&i=" + invite, { waitUntil: "networkidle2" });
  await p2.waitForSelector("#room:not(.hidden)");
  await sleep(1500);

  await p1.type("#chatInput", "الفيلم حلو؟");
  await p1.click("#btnSend");
  await sleep(2200);
  await p2.type("#chatInput", "جامد جداً");
  await p2.click("#btnSend");
  await sleep(2200);
  await p2.evaluate(() => { const a = document.querySelector("#msgs .radd"); if (a) a.click(); });
  await sleep(300);
  await p2.evaluate(() => { const b = document.querySelector("#msgs .rpick button"); if (b) b.click(); });
  await sleep(2500);
  out.chips = await p2.$$eval("#msgs .rchip", els => els.map(e => e.textContent.trim()));
  await p1.screenshot({ path: "/tmp/bw-host.png" });
  await p2.screenshot({ path: "/tmp/bw-guest.png" });
  out.roomCode = code;
  console.log(JSON.stringify(out));
  await browser.close();
})().catch(e => { console.error("ERR", e && e.message); process.exit(1); });
