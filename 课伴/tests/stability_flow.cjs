const assert=require('node:assert/strict');

module.exports=async({page,panel,desk,base,w,tab,site,send,view})=>{
  const start=()=>send('start',{tab});
  await page.goto(site+'/work?workId=15');
  await page.evaluate(()=>{
    document.body.innerHTML='<form><fieldset><legend>2+2</legend><label><input type="radio" name="x">3</label>'+
      '<label><input type="radio" name="x">4</label></fieldset><button type="button">提交</button></form>';
    window.submits=0;
    document.querySelector('button').onclick=()=>window.submits++;
    setInterval(()=>history.replaceState(null,'','?workId=15&tick='+Date.now()),320);
  });
  await start();
  await view(v=>!!v.state?.sheetReady);
  await page.evaluate(()=>{
    document.querySelector('fieldset').insertAdjacentHTML('afterend','<fieldset><legend>3+3</legend>'+
      '<label><input name="y" type="radio">6</label><label><input name="y" type="radio">7</label></fieldset>');
  });
  await view(v=>v.state?.counts.answers===2);
  assert.equal(await page.evaluate(()=>window.submits),0);
  await page.waitForFunction(()=>window.submits===1,null,{timeout:10500});
  await page.waitForTimeout(2700);
  assert.equal(await page.evaluate(()=>window.submits),1);
  const state=(await send('view')).state;
  assert.equal(state.counts.lessons,0);
  assert.doesNotMatch(state.sheetReady.key,/2\+2|3\+3|tick=/);
  await send('stop');
  console.log('PASS volatile query, late second question and one submit with compact sheet key');

  await page.goto(site+'/session');
  await w.evaluate(()=>{
    const execute=chrome.scripting.executeScript.bind(chrome.scripting);
    self.held=false;
    chrome.scripting.executeScript=async opts=>{
      const reply=await execute(opts);
      if (!self.held && opts.target.allFrames && opts.func) {
        self.held=true;
        await new Promise(resolve=>{self.resume=resolve;});
      }
      return reply;
    };
  });
  await start();
  for(let i=0;i<40 && !await w.evaluate(()=>self.held);i++) await page.waitForTimeout(100);
  assert.equal(await w.evaluate(()=>self.held),true);
  const prior=(await send('view')).run.token;
  await send('stop');
  await start();
  const next=await view(v=>v.run.active && v.state?.lesson?.path==='/session');
  assert.notEqual(prior,next.run.token);
  await w.evaluate(()=>self.resume());
  await page.waitForTimeout(1100);
  const keys=await w.evaluate(async()=>Object.keys(await chrome.storage.local.get(null)).filter(k=>k.startsWith('state.')));
  assert.deepEqual(keys,['state.'+next.run.token]);
  assert.equal((await send('view')).run.token,next.run.token);
  // Trigger a page tick while the stop operation has retired the scan but has yet to persist.
  await w.evaluate(tabId=>{
    const local=chrome.storage.local,write=local.set.bind(local);
    local.set=async data=>{
      if (data.run?.active===false) {
        local.set=write;
        self.pendingPulse=chrome.scripting.executeScript({target:{tabId,frameIds:[0]},
          func:()=>chrome.runtime.sendMessage({type:'pulse'})});
        await new Promise(resolve=>setTimeout(resolve,350));
      }
      return write(data);
    };
  },tab);
  await Promise.all([send('playback',{autoRead:false,speedLimit:1.75,readSeconds:4}),send('stop')]);
  assert.equal(await w.evaluate(async()=>(await self.pendingPulse)[0].result.active),false);
  assert.equal((await send('view')).run.active,false);
  assert.equal((await send('settings')).speedLimit,1.75);
  console.log('PASS late old scan discarded, one session, playback changes survive stop');

  await start();
  await view(v=>v.state?.lesson?.path==='/session');
  const {id}=await send('report',{tab});
  await send('stop');
  await desk.goto(base+'desk.html#reports');
  await desk.locator('#detail').waitFor();
  const index=await desk.evaluate(async id=>{
    const db=await import('./archive.js');
    const {id:old,...template}=await db.getReport(id);
    for (let i=1;i<18;i++) await db.storeReport({...template,reason:'测试记录 '+i});
    const list=await db.listReports();
    await Promise.all([db.saveDiagnosis(list[0].id,{source:'模拟'}),db.logRecovery(list[0].id,'等待页面')]);
    const newest=await db.getReport(list[0].id);
    return [list.length,list[0].reason,list.at(-1).reason,typeof list[0].image,newest.diagnosis.source,newest.recovery.at(-1).line];
  },id);
  assert.deepEqual(index,[15,'测试记录 17','测试记录 3','boolean','模拟','等待页面']);
  await desk.evaluate(()=>{for(let n=0;n<4;n++)document.getElementById('refresh').click();});
  await desk.waitForFunction(()=>document.querySelectorAll('#list button').length===15);
  await desk.locator('#list button').last().click();
  await desk.waitForFunction(()=>document.querySelector('#reason').textContent==='测试记录 3');
  assert.equal(await desk.locator('#list button').count(),15);
  assert.equal(await desk.locator('#error').textContent(),'');
  await panel.reload();
  await panel.locator('#playback:enabled').waitFor();
  await panel.waitForFunction(()=>document.getElementById('logs').children.length>0);
  await panel.evaluate(()=>{window.first=document.querySelector('#logs li');});
  await panel.waitForTimeout(2200);
  assert.equal(await panel.evaluate(()=>window.first===document.querySelector('#logs li')),true);
  console.log('PASS retained 15 newest reports, merged updates, rapid refresh, selection and stable panel log nodes');
};
