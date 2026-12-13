import { chromium } from 'playwright';
import assert from 'node:assert/strict';
// 내 AI 키로 글자 읽기: 세 회사 응답을 가짜로 돌려주어 흐름만 확인(실제 AI 인식률 시험 아님).
const BASE = process.env.QA_BASE || 'http://127.0.0.1:4173/';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3L3YcAAAAASUVORK5CYII=', 'base64');
const browser = await chromium.launch(process.env.CHROME?{headless:true,executablePath:process.env.CHROME}:{headless:true});
const ctx = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const seen = {};
await ctx.route('https://generativelanguage.googleapis.com/**', async r => { const req=r.request(); seen.gemini={url:req.url(),h:req.headers(),b:req.postDataJSON()}; await r.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({candidates:[{content:{parts:[{text:'3/4 + 1/4 = ?\n아이 답: 4/8'}]}}]})}); });
await ctx.route('https://api.openai.com/**', async r => { const req=r.request(); seen.openai={h:req.headers(),b:req.postDataJSON()}; await r.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({choices:[{message:{content:'12 ÷ 4 = ?'}}]})}); });
await ctx.route('https://api.anthropic.com/**', async r => { const req=r.request(); seen.anthropic={h:req.headers(),b:req.postDataJSON()}; await r.fulfill({status:401,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({error:{message:'invalid x-api-key'}})}); });
const page = await ctx.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(String(e)));
await page.goto(BASE,{waitUntil:'domcontentloaded'});
await page.locator('#nav-add').click();
await page.locator('#take-photo').setInputFiles({name:'p.png',mimeType:'image/png',buffer:PNG});
await page.waitForFunction(()=>document.querySelector('#v08-photo-ready')?.textContent?.includes('사진 선택 완료'),null,{timeout:10000});
await page.locator('#ai-ocr-box summary').click();
// 무료 키 안내: 새 창 링크, Gemini 선택, 붙여 넣기
const link=page.locator('#ai-get-key');
assert.equal(await link.getAttribute('href'),'https://aistudio.google.com/apikey');
assert.equal(await link.getAttribute('target'),'_blank');
assert.match(await link.getAttribute('rel'),/noopener/);
await page.locator('#ai-provider').selectOption('openai');
await ctx.route('https://aistudio.google.com/**',r=>r.fulfill({status:200,contentType:'text/html',body:'<p>ok</p>'}));
const [popup]=await Promise.all([ctx.waitForEvent('page'),link.click()]);
await popup.close();
assert.equal(await page.locator('#ai-provider').inputValue(),'gemini');
assert.equal(await page.locator('#ai-model').inputValue(),'gemini-3.8-flash');
// 클립보드는 가짜로 바꿔 시험(실제 휴대폰 권한 창 시험 아님)
await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:async()=>'  AIza-test-key  '}})});
await page.locator('#ai-key-paste').click();
assert.equal(await page.locator('#ai-key').inputValue(),'AIza-test-key');
await page.locator('#ai-key').fill('');
console.log('PASS 무료 키 안내·새 창·붙여 넣기');
// 키 없이 누르면 안내만
await page.locator('#ai-ocr-run').click();
assert.equal(await page.locator('#ocr-preview').inputValue(),'');
async function run(provider, key, expect){
  await page.locator('#ai-provider').selectOption(provider);
  await page.locator('#ai-key').fill(key);
  await page.locator('#ai-key-save').click();
  await page.locator('#ai-ocr-run').click();
  await page.locator('#confirm-dialog[open]').waitFor();
  await page.locator('#dlg-ok').click();
  if(expect) await page.waitForFunction(t=>document.querySelector('#ocr-preview')?.value===t,expect,{timeout:15000});
  else await page.waitForFunction(()=>document.querySelector('#ai-ocr-status')?.textContent?.includes('실패'),null,{timeout:15000});
}
await run('gemini','g-key','3/4 + 1/4 = ?\n아이 답: 4/8');
assert.equal(seen.gemini.h['x-goog-api-key'],'g-key'); assert.ok(!seen.gemini.url.includes('g-key'),'키가 주소에 들어가면 안 됨');
assert.match(seen.gemini.url,/gemini-3\.8-flash:generateContent/); assert.equal(seen.gemini.b.contents[0].parts[1].inline_data.mime_type,'image/jpeg');
assert.equal(await page.locator('#ocr-apply').isEnabled(),true);
console.log('PASS gemini');
await run('openai','o-key','12 ÷ 4 = ?');
assert.equal(seen.openai.h.authorization,'Bearer o-key'); assert.equal(seen.openai.b.model,'gpt-5-mini'); assert.match(seen.openai.b.messages[0].content[1].image_url.url,/^data:image\/jpeg;base64,/);
console.log('PASS openai');
await run('anthropic','a-key',null);
assert.equal(seen.anthropic.h['x-api-key'],'a-key'); assert.equal(seen.anthropic.h['anthropic-dangerous-direct-browser-access'],'true'); assert.equal(seen.anthropic.b.model,'claude-haiku-5-5');
assert.match(await page.locator('#ai-ocr-status').textContent(),/invalid x-api-key/);
assert.equal(await page.locator('#ocr-preview').inputValue(),'12 ÷ 4 = ?','실패해도 이전 결과는 남음');
console.log('PASS anthropic 오류 안내');
// 저장 위치와 지우기
const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('uriwrong-ai-key-v1')));
assert.equal(stored.provider,'anthropic'); assert.equal(stored.key,'a-key');
await page.locator('#ai-key-forget').click();
assert.equal(await page.evaluate(()=>localStorage.getItem('uriwrong-ai-key-v1')),null);
assert.equal(await page.locator('#ai-key').inputValue(),'');
console.log('PASS 키 저장·지우기');
assert.deepEqual(errors,[]);
await browser.close();
console.log('ALL PASS qa-ai-key-ocr');
