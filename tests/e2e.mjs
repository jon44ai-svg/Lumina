import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const root = process.env.DIST;
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.wasm':'application/wasm'};
const server = createServer(async (req,res)=>{
  let p = decodeURIComponent(new URL(req.url,'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  try { const data = await readFile(join(root,p)); res.writeHead(200,{'content-type':mime[extname(p)]||'application/octet-stream'}); res.end(data); }
  catch { res.writeHead(404); res.end('nf'); }
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/`;
console.log('serving', url);

const browser = await chromium.launch({ executablePath: process.env.CHROME, args:['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport:{width:412,height:915}, isMobile:true, hasTouch:true });
const page = await ctx.newPage();
page.on('console', m=>{ if(['error','warning'].includes(m.type())) console.log('[console]',m.type(),m.text().slice(0,300)); });
page.on('pageerror', e=>console.log('[pageerror]', String(e).slice(0,300)));
await page.goto(url, {waitUntil:'networkidle'});
console.log('title', await page.title());
await page.screenshot({path:'/tmp/lumina-test/shot-empty.png'});

// add 3 mp4 + 1 wav, convert all (parallel)
const input = page.locator('input[type=file]');
await input.setInputFiles(['/tmp/lumina-test/clip1.mp4','/tmp/lumina-test/clip2.mp4','/tmp/lumina-test/clip3.mp4','/tmp/lumina-test/tone.wav']);
await page.waitForTimeout(1500);
console.log('cards after add:', await page.locator('.card').count());
console.log('queue head:', await page.locator('.queue-head').innerText().catch(()=>'(none)'));
const t0 = Date.now();
await page.getByRole('button',{name:/Convert 4/}).click();
await page.waitForFunction(()=>document.querySelectorAll('.status.done').length===4,{timeout:120000});
console.log('4 files converted in', ((Date.now()-t0)/1000).toFixed(1),'s');
console.log('cards:', await page.locator('.card').allInnerTexts().then(a=>a.map(s=>s.replace(/\n/g,' | ').slice(0,220)).join('\n')));
await page.screenshot({path:'/tmp/lumina-test/shot-done.png'});

// service worker + offline reload + restore
await page.evaluate(async()=>{ await navigator.serviceWorker.ready; });
await page.waitForTimeout(1000);
const swState = await page.evaluate(async()=>{
  const reg = await navigator.serviceWorker.getRegistration();
  const keys = await caches.keys();
  let precached = 0;
  for (const k of keys) { const c = await caches.open(k); precached += (await c.keys()).length; }
  return { scope: reg?.scope, active: !!reg?.active, caches: keys, precached };
});
console.log('SW', JSON.stringify(swState));
await ctx.setOffline(true);
await page.reload({waitUntil:'load'});
await page.waitForTimeout(2500);
console.log('offline reload cards (restored):', await page.locator('.card').count(), 'done:', await page.locator('.status.done').count());
console.log('offline pill:', await page.locator('.pill.off').innerText().catch(()=>'(none)'));
// convert again offline (wav re-add)
await ctx.setOffline(false);
// video mode: shrink a clip, verify done + preview element
await page.getByRole('radio',{name:/Smaller video/}).click();
await page.locator('input[type=file]').setInputFiles(['/tmp/lumina-test/clip1.mp4']);
await page.waitForTimeout(1200);
const tv = Date.now();
await page.getByRole('button',{name:/Convert 1/}).click();
await page.waitForFunction(()=>document.querySelectorAll('video.preview').length>=1,{timeout:120000});
console.log('video shrink done in', ((Date.now()-tv)/1000).toFixed(1),'s');
console.log('video card:', (await page.locator('.card').first().innerText()).replace(/\n/g,' | ').slice(0,260));
// download first MP3 and save for ffprobe validation
await page.getByRole('radio',{name:/To MP3/}).click();
const [download] = await Promise.all([
  page.waitForEvent('download'),
  page.locator('.card').nth(1).getByRole('button',{name:/Save/}).click(),
]);
await download.saveAs('/tmp/lumina-test/out.mp3');
console.log('downloaded', download.suggestedFilename());
await browser.close(); server.close();
console.log('E2E OK');
