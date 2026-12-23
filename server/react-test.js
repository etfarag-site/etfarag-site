const puppeteer = require("puppeteer-core");
const BASE = process.env.BASE || "http://127.0.0.1:8787";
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
  await p1.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await p1.goto(BASE + "/", { waitUntil: "networkidle2" });
  await p1.type("#pwInput", PW);
  await p1.click("#btnLogin");
  await p1.waitForSelector("#home:not(.hidden)");
  await p1.click("#btnCreate");
  await p1.waitForSelector("#room:not(.hidden)");
  await sleep(1200);
  const code = await p1.$eval("#roomCode", e => e.textContent.trim());
  const invite = await p1.evaluate(() => window.__wp.S.invite);
  out.code = code;

  const c2 = await browser.createBrowserContext();
  const p2 = await c2.newPage();
  await p2.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await p2.goto(BASE + "/#r=" + code + "&i=" + invite, { waitUntil: "networkidle2" });
  await p2.waitForSelector("#room:not(.hidden)");
  await sleep(1500);

  // host sends a message
  await p1.type("#chatInput", "الفيلم حلو؟");
  await p1.click("#btnSend");
  await sleep(2500);
  out.guestSeesMessage = await p2.$eval("#msgs", e => e.innerText.replace(/\s+/g, " ").trim());

  // guest reacts with the first emoji
  await p2.evaluate(() => {
    const add = document.querySelector("#msgs .radd");
    if (add) add.click();
  });
  await sleep(400);
  await p2.evaluate(() => {
    const pick = document.querySelector("#msgs .rpick button");
    if (pick) pick.click();
  });
  await sleep(3000);
  out.guestChips = await p2.$$eval("#msgs .rchip", els => els.map(e => e.textContent.trim()));
  out.hostChips = await p1.$$eval("#msgs .rchip", els => els.map(e => e.textContent.trim()));
  await p1.screenshot({ path: "/tmp/react-host.png" });
  await p2.screenshot({ path: "/tmp/react-guest.png" });

  // host reacts back with a different emoji, guest should see two chips
  await p1.evaluate(() => {
    const add = document.querySelector("#msgs .radd");
    if (add) add.click();
  });
  await sleep(400);
  await p1.evaluate(() => {
    const btns = document.querySelectorAll("#msgs .rpick button");
    if (btns[4]) btns[4].click();
  });
  await sleep(3000);
  out.hostChipsAfter = await p1.$$eval("#msgs .rchip", els => els.map(e => e.textContent.trim()));
  out.guestChipsAfter = await p2.$$eval("#msgs .rchip", els => els.map(e => e.textContent.trim()));

  // toggling off
  await p2.evaluate(() => { const c = document.querySelector("#msgs .rchip"); if (c) c.click(); });
  await sleep(3000);
  out.guestChipsAfterToggleOff = await p2.$$eval("#msgs .rchip", els => els.map(e => e.textContent.trim()));
  out.hostChipsAfterToggleOff = await p1.$$eval("#msgs .rchip", els => els.map(e => e.textContent.trim()));

  // guest cannot react in a room they were not invited to
  out.guestReactNoAuth = await p2.evaluate(async () => {
    const r = await fetch("/api/rooms/ZZZZZ/react", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: 1, emoji: "x" }) });
    return r.status;
  });

  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch(e => { console.error("ERR", e && e.message); process.exit(1); });
