const path=require('path'), fs=require('fs');
const PW=process.env.PLAYWRIGHT_CORE || 'playwright-core';
const {chromium}=require(PW);
const ROOT=path.join(__dirname,'..'), OUT=path.join(ROOT,'.workbuddy');
(async()=>{
  fs.mkdirSync(OUT,{recursive:true});
  const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1500,height:1000}});
  const errors=[]; page.on('pageerror',e=>errors.push('pageerror: '+e.message));
  page.on('console',m=>{ if(m.type()==='error'&&!/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push('console: '+m.text()); });
  page.on('dialog',d=>d.accept());
  await page.goto('file:///'+path.join(ROOT,'web/index.html').replace(/\\/g,'/'));
  await page.waitForSelector('#btnStart');
  await page.click('#btnEventImport');
  await page.waitForSelector('#impText');
  await page.screenshot({path:path.join(OUT,'imp-1-open.png')});
  // 用示例编译
  await page.click('#impPreview');
  await page.waitForSelector('.imp-ok');
  await page.screenshot({path:path.join(OUT,'imp-2-preview.png')});
  // 报错场景
  await page.fill('#impText','组名: 测试\n事件: 残缺\n正文: 一段话\nA 只有一个选项 => g+abc\n');
  await page.click('#impPreview');
  await page.waitForSelector('.imp-err');
  await page.screenshot({path:path.join(OUT,'imp-3-error.png')});
  // 回示例导入
  await page.click('#impSample');
  await page.waitForSelector('.imp-ok');
  await page.click('#impSave');
  await page.waitForSelector('.imp-status.good');
  await page.waitForSelector('.imp-item');
  await page.screenshot({path:path.join(OUT,'imp-4-saved.png')});
  const info=await page.evaluate(()=>({ ls: JSON.parse(localStorage.getItem('wowtribes.customGroups')||'[]').map(g=>g.id+':'+g.name), groups: window.EVENT_GROUPS.length, custom: window.EVENT_GROUPS.filter(g=>g.custom).map(g=>g.id+':'+g.events.length) }));
  console.log('saved:', JSON.stringify(info));
  await page.click('#impClose');
  // 开局并验证牌堆包含导入组
  for (const [i,r] of [['0','orc'],['1','human'],['2','undead']]) { const b=await page.$(`.racebtn[data-pid="${i}"][data-race="${r}"]`); if(b) await b.click(); }
  await page.click('#btnStart');
  await page.waitForSelector('.evtitle');
  const deck=await page.evaluate(()=>window.UI.getGame().adventure.deck);
  const title=await page.textContent('.evtitle');
  console.log('deck[0..4]:', deck.slice(0,5).join(','), '| first title:', title);
  await page.screenshot({path:path.join(OUT,'imp-5-game.png')});
  await browser.close();
  if(errors.length){ console.log('ERRORS', errors.slice(0,10)); process.exit(1); }
  console.log('done');
})();
