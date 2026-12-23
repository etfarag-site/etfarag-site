const puppeteer=require("puppeteer-core");
(async()=>{
 const b=await puppeteer.launch({executablePath:"/usr/bin/google-chrome",headless:"new",args:["--no-sandbox"]});
 const c=await b.createBrowserContext(); const p=await c.newPage();
 await p.setViewport({width:1280,height:800,deviceScaleFactor:1});
 await p.goto("http://127.0.0.1:8099/",{waitUntil:"networkidle2"});
 await p.type("#pwInput",process.env.TESTPW); await p.click("#btnLogin");
 await p.waitForSelector("#home:not(.hidden)");
 await p.click("#btnCreate"); await p.waitForSelector("#room:not(.hidden)");
 await p.type("#srcInput","https://www.youtube.com/watch?v=aqz-KE-bpKQ"); await p.click("#btnPlayLink");
 await new Promise(r=>setTimeout(r,5000));
 const info=await p.evaluate(()=>{
   const host=document.querySelector("#ytHost"); const f=document.querySelector("#ytHost iframe");
   const box=document.querySelector(".videobox");
   const r=e=>e?{w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height,tag:e.tagName,style:e.getAttribute("style")||""}:null;
   return {host:r(host),iframe:r(f),box:r(box),inner:host?host.innerHTML.slice(0,160):null};
 });
 console.log(JSON.stringify(info,null,1)); await p.screenshot({path:"/tmp/m-host-desktop.png"}); await b.close();
})().catch(e=>{console.error(e.message);process.exit(1)});
