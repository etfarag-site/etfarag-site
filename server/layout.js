const puppeteer = require("puppeteer-core");
const BASE = "http://127.0.0.1:8099";
const PW = process.env.TESTPW;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function shot(browser, { isMobile, dpr, label, path }) {
  const c = await browser.createBrowserContext();
  const p = await c.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: dpr, isMobile, hasTouch: isMobile });
  await p.goto(BASE + "/", { waitUntil: "networkidle2" });
  await p.type("#pwInput", PW);
  await p.click("#btnLogin");
  await p.waitForSelector("#home:not(.hidden)");
  await p.click("#btnCreate");
  await p.waitForSelector("#room:not(.hidden)");
  await p.evaluate(() => {
    document.querySelector("#srcInput").value = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
    document.querySelector("#btnPlayLink").click();
  });
  await sleep(6500);
  const info = await p.evaluate(() => {
    const f = document.querySelector("#ytHost iframe");
    const box = document.querySelector(".videobox");
    const r = e => e ? { w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) } : null;
    return { iframe: r(f), box: r(box) };
  });
  await p.screenshot({ path });
  console.log(label, JSON.stringify(info));
  await c.close();
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome", headless: "new",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"]
  });
  await shot(browser, { isMobile: true, dpr: 2, label: "mobile dpr2", path: "/tmp/lay-dpr2.png" });
  await shot(browser, { isMobile: true, dpr: 1, label: "mobile dpr1", path: "/tmp/lay-dpr1.png" });
  await browser.close();
})().catch(e => { console.error("ERR", e && e.message); process.exit(1); });
