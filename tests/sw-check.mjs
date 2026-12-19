import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const root = process.env.DIST;
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.png':'image/png'};
const server = createServer(async (req,res)=>{
  let p = decodeURIComponent(new URL(req.url,'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  try { const d = await readFile(join(root,p)); res.writeHead(200,{'content-type':mime[extname(p)]||'application/octet-stream'}); res.end(d); }
  catch { res.writeHead(404); res.end('nf'); }
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.on('console',m=>console.log('[console]',m.type(),m.text().slice(0,200)));
await page.goto(url,{waitUntil:'load'});
for (let i=0;i<6;i++){
  await page.waitForTimeout(1000);
  const s = await page.evaluate(async()=>{
    const reg = await navigator.serviceWorker.getRegistration();
    return { hasReg: !!reg, active: reg?.active?.state, installing: reg?.installing?.state, waiting: reg?.waiting?.state, controller: !!navigator.serviceWorker.controller };
  });
  console.log(i, JSON.stringify(s));
  if (s.active==='activated') break;
}
const cachesInfo = await page.evaluate(async()=>{
  const keys = await caches.keys(); const out={};
  for (const k of keys) out[k]=(await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname);
  return out;
});
console.log('caches', JSON.stringify(cachesInfo,null,1));
await ctx.setOffline(true);
await page.reload({waitUntil:'load',timeout:15000}).catch(e=>console.log('reload err',String(e).slice(0,200)));
await page.waitForTimeout(1500);
console.log('offline title', await page.title(), 'h1', await page.locator('h1').innerText().catch(()=>'(none)'));
await browser.close(); server.close();
