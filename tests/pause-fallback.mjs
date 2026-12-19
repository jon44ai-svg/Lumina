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
const page = await (await browser.newContext({viewport:{width:412,height:915}})).newPage();
page.on('pageerror',e=>console.log('[pageerror]',String(e).slice(0,200)));
await page.goto(url,{waitUntil:'load'});

// 1) fallback encoder path (forced)
await page.evaluate(()=>localStorage.setItem('lumina-force-fallback','1'));
await page.locator('input[type=file]').setInputFiles(['/tmp/lumina-test/clip1.mp4']);
await page.waitForTimeout(1000);
await page.getByRole('button',{name:/Convert 1/}).click();
await page.waitForFunction(()=>document.querySelectorAll('.status.done').length===1,{timeout:60000});
console.log('fallback card:', (await page.locator('.card').first().innerText()).replace(/\n/g,' | ').slice(0,220));
await page.evaluate(()=>localStorage.removeItem('lumina-force-fallback'));

// 2) pause/resume a longer video shrink
await page.getByRole('radio',{name:/Smaller video/}).click();
await page.locator('input[type=file]').setInputFiles(['/tmp/lumina-test/long.mp4','/tmp/lumina-test/long.mp4']);
await page.waitForTimeout(1500);
await page.getByRole('button',{name:/Convert 2/}).click();
await page.waitForTimeout(2500);
const before = await page.locator('.progress-line').allInnerTexts();
console.log('progress before pause:', before);
await page.getByRole('button',{name:/Pause/}).click();
await page.waitForTimeout(600);
const p1 = await page.locator('.progress-line').allInnerTexts();
await page.waitForTimeout(2500);
const p2 = await page.locator('.progress-line').allInnerTexts();
console.log('paused p1:', p1, 'p2:', p2, 'frozen:', JSON.stringify(p1)===JSON.stringify(p2));
await page.getByRole('button',{name:/Resume/}).click();
// cancel one while running
await page.waitForTimeout(800);
await page.locator('.card').nth(1).getByRole('button',{name:/Cancel/}).click().catch(e=>console.log('cancel click:',String(e).slice(0,120)));
await page.waitForFunction(()=>document.querySelectorAll('.status.done,.status.cancelled,.status.error').length>=3,{timeout:120000});
console.log('final statuses:', await page.locator('.status').allInnerTexts());
await browser.close(); server.close();
console.log('PAUSE/FALLBACK OK');
