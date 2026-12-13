import { chromium } from 'playwright';
import assert from 'node:assert/strict';
// PC 카메라: 휴대폰이 아니면 화면 안에서 카메라를 켜서 찍는다(가짜 카메라로 흐름만 확인).
const BASE = process.env.QA_BASE || 'http://127.0.0.1:4173/';
const exe = process.env.CHROME ? {executablePath:process.env.CHROME} : {};
const errors=[];
// 1) PC + 카메라 허용 → 화면 안 카메라 → 찍기 → 사진 선택 완료
{
  const b = await chromium.launch({headless:true,...exe,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const ctx = await b.newContext({viewport:{width:1100,height:900}});
  await ctx.grantPermissions(['camera'],{origin:new URL(BASE).origin});
  const page = await ctx.newPage(); page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(BASE,{waitUntil:'domcontentloaded'});
  await page.locator('#nav-add').click();
  let chooser=false; page.on('filechooser',()=>{chooser=true});
  await page.locator('label[for="take-photo"]').click();
  await page.waitForFunction(()=>document.querySelector('#cam-dialog')?.open,null,{timeout:5000});
  await page.waitForFunction(()=>!document.querySelector('#cam-shot').disabled,null,{timeout:10000});
  await page.locator('#cam-shot').click();
  await page.waitForFunction(()=>document.querySelector('#v08-photo-ready')?.textContent?.includes('사진 선택 완료'),null,{timeout:10000});
  assert.equal(await page.evaluate(()=>document.querySelector('#cam-dialog').open),false);
  assert.equal(await page.evaluate(()=>document.querySelector('#cam-video').srcObject),null,'카메라가 꺼져야 함');
  assert.equal(chooser,false,'PC에서는 파일 창이 아니라 화면 안 카메라');
  // 취소하면 카메라가 꺼진다
  await page.locator('label[for="take-photo"]').click();
  await page.waitForFunction(()=>!document.querySelector('#cam-shot').disabled,null,{timeout:10000});
  await page.locator('#cam-cancel').click();
  assert.equal(await page.evaluate(()=>document.querySelector('#cam-video').srcObject),null);
  await b.close();
}
// 2) PC + 카메라 없음/거부 → 안내 후 파일 창
{
  const b = await chromium.launch({headless:true,...exe});
  const ctx = await b.newContext({viewport:{width:1100,height:900}});
  const page = await ctx.newPage(); page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('no','NotFoundError')}});
  await page.goto(BASE,{waitUntil:'domcontentloaded'});
  await page.locator('#nav-add').click();
  const [fc]=await Promise.all([page.waitForEvent('filechooser',{timeout:5000}),page.locator('label[for="take-photo"]').click()]);
  assert.ok(fc);
  await page.waitForFunction(()=>document.querySelector('#toast')?.textContent?.includes('카메라를 찾지 못했어요'),null,{timeout:5000});
  await b.close();
}
// 3) 휴대폰 → 원래대로 기기 카메라(파일 입력 capture)
{
  const b = await chromium.launch({headless:true,...exe});
  const ctx = await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'});
  const page = await ctx.newPage(); page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(BASE,{waitUntil:'domcontentloaded'});
  await page.locator('#nav-add').click();
  const [fc]=await Promise.all([page.waitForEvent('filechooser',{timeout:5000}),page.locator('label[for="take-photo"]').tap()]);
  assert.equal(await fc.element().getAttribute('capture'),'environment');
  assert.equal(await page.evaluate(()=>document.querySelector('#cam-dialog').open),false);
  await b.close();
}
assert.deepEqual(errors,[]);
console.log('qa-pc-camera ALL PASS');
