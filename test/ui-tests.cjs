const {chromium}=require(process.env.PLAYWRIGHT||'playwright');
require('../public/levels.js');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const screenshots=process.env.P99_SHOTS;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE||undefined,headless:true,args:['--disable-background-networking','--no-default-browser-check','--disable-extensions']});
 const issues=[];
 try{
 const page=await browser.newPage({viewport:{width:1280,height:720}});
 const capture=async name=>{if(screenshots){fs.mkdirSync(screenshots,{recursive:true});await page.screenshot({path:path.join(screenshots,name+'.png'),fullPage:true})}};
 page.setDefaultTimeout(4500);
 page.on('console',m=>{if(m.type()==='error')console.log(m.text())});page.on('pageerror',err=>{console.error(err);issues.push(err.message)});
 // Advance the game timer on demand. Retain native rendering, clock and input events.
 await page.addInitScript(()=>{
   const timeout=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window);
   let tick=null;
   window.setTimeout=function(f,d,...rest){if(f.name==='tick'){tick=f;return -123}return timeout(f,d,...rest)};
   window.clearTimeout=function(id){if(id===-123)tick=null;else clear(id)};
   window.advance=n=>{for(let i=0;i<n&&tick;i++){const f=tick;tick=null;f()}};
 });
 const open=()=>page.goto(process.env.BASE_URL||'http://localhost:8787');
 const click=async sel=>page.locator(sel).first().click({timeout:3000});
 const text=sel=>page.locator(sel).innerText();
 const step=n=>page.evaluate(s=>window.advance(s),n);
 const part=p=>click('[data-part="'+p+'"]');
 const node=id=>click('[data-id="'+id+'"]');
 const title=()=>text('#dialogTitle');
 const close=()=>click('dialog [data-close]');
 await open();await page.waitForFunction(()=>window.P99Sync&&!P99Sync.state().busy);await capture('open');await click('#account');await capture('guest');await close();
 assert.equal(await text('#title'),'Launch Day');
 await click('#hint');await capture('hint');await click('#hint');
 await node('app-1');assert.ok(await page.locator('#inspector').isVisible());await capture('inspect');
 await click('[data-dismiss]');await part('db');assert.equal(await text('#cost'),'$390');
 await part('cache');assert.equal(await text('#cost'),'$455');await capture('cache');
 await click('#undo');assert.equal(await text('#cost'),'$390');await click('#redo');assert.equal(await text('#cost'),'$455');
 await click('#reset');await click('#confirm');
 await click('[data-speed="4"]');await click('#play');await step(33);await capture('overload');await step(27);
 assert.equal(await title(),'Target missed');await capture('failed');
 await click('#beforeFailure');await part('cache');await click('#play');await step(60);
 assert.equal(await title(),'Mission complete!');await capture('complete');await click('#report');await capture('card');await click('#pcReturn');
 await click('#replay');await step(35);await click('#play');assert.equal(await text('#now'),'00:35');await click('#play');await step(25);assert.equal(await title(),'Mission complete!');
 await close();await click('#scores');await capture('scores');await click('#watchBest');await step(60);assert.equal(await title(),'Mission complete!');await close();
 await click('#missionList');await capture('missions');await click('[data-level="1"]');
 console.log('Overload, rewind, repair, score and saved replay passed');
 for (let id=1;id<=15;id++){
   const additions=(i=>{
    const l=global.P99Levels[i-1];
    return l.solution.nodes.filter(n=>!l.start.nodes.find(m=>m.id===n.id)).map(n=>n.type)
   })(id);
   for(const type of additions)await part(type);
   await click('#play');await step(31);
   if([3,5,10,12,15].includes(id))await capture('lv'+id);
   await step(180);
   const result=await title();assert.ok(result.includes('complete!')||result.includes('cleared!'),id+' '+result);
   const textOut=await text('.summaryGrid');
   console.log('Mission',id,'+',additions.join(','),textOut.replaceAll('\n',' '));
   if(id!==15)await click('#next');else await close()
 }
 await click('[data-mode="daily"]');await capture('daily');await click('#play');await step(5);await click('#play');await click('[data-mode="sandbox"]');await click('#confirm');
 await click('#hint');await page.fill('#opt_peak','4500');await page.selectOption('#opt_event','app');await click('#apply');
 assert.ok((await text('#feed')).includes('4,500'));
 await click('#auto');
 const area=await page.locator('#board').boundingBox();
 const bin=await page.locator('[data-part="cache"]').boundingBox();
 await page.mouse.move(bin.x+10,bin.y+10);await page.mouse.down();await page.mouse.move(area.x+area.width*.7,area.y+area.height*.5,{steps:8});await page.mouse.up();
 assert.equal(await text('#cost'),'$455');
 await click('[data-tool="link"]');await node('app-1');await node('cache-21');
 assert.equal(await page.locator('[data-to="cache-21"]').count(),1);
 await click('[data-tool="remove"]');await node('cache-21');
 assert.equal(await text('#cost'),'$390');
 await click('#in');assert.equal(await text('#zoomText'),'110%');
 await click('#fit');assert.equal(await text('#zoomText'),'100%');
 await page.reload();assert.equal(await text('#title'),'Last Ball');
 await click('#scores');await click('#all');assert.equal(await page.locator('.ranking div').count(),15);
 await click('#personal');await click('#watchBest');await step(130);assert.ok((await title()).includes('cleared'));
 assert.deepEqual(issues,[]);
 console.log('All UI checks passed, no page errors');
 }catch(e){console.error(e);process.exitCode=1;await browser.contexts()[0]?.pages()[0]?.screenshot({path:'failure.png'})}finally{await browser.close()}
})()
