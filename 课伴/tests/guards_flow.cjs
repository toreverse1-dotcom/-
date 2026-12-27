const assert=require('node:assert/strict');
module.exports=async({page,w,tab,site,send})=>{
  await page.goto(site+'/work?courseId=94&chapterId=9&workId=2');
  await page.evaluate(()=>{
    document.body.innerHTML='<form>'+['a','b'].map((k,i)=>
      '<fieldset><legend>单选题 '+(i+1)+' + 3 =</legend><label><input type=radio name='+k+'>4</label>'+
      '<label><input type=radio name='+k+'>5</label>'+(i?'':'<button type=button>交卷</button>')+'</fieldset>').join('')+
      '</form><div role=status>提交成功</div>';
  });
  const result=await w.evaluate(async tabId=>{
    const target={tabId,frameIds:[0]};
    await chrome.scripting.executeScript({target,files:['course.js']});
    const [r]=await chrome.scripting.executeScript({target,func:async()=>{
      const app=globalThis.courseAssistant, snap=()=>app.snapshot({},'trial',true);
      const answer=i=>app.act('answer',{motion:false,key:snap().q.key,indices:[i],attempt:String(i)},'trial');
      const report={receipt:snap().sheet.receipt};
      let clicks=0;
      document.querySelector('button').onclick=()=>clicks++;
      report.first=await answer(0);
      report.early=clicks;
      report.second=await answer(1);
      report.stale=snap().sheet.receipt;
      const {sheet}=snap();
      const payload={motion:false,key:sheet.submit,sheet:sheet.key,submit:true};
      document.body.insertAdjacentHTML('beforeend','<div data-question-count="3">共3题</div>');
      report.missing=snap().sheet.missing;
      report.late=await app.act('sheet',payload,'trial');
      report.before=clicks;
      document.querySelector('[data-question-count]').remove();
      report.ok=await app.act('sheet',payload,'trial');
      report.total=clicks;
      document.body.insertAdjacentHTML('beforeend','<div role=status>交卷成功</div>');
      report.fresh=snap().sheet.receipt;
      document.querySelectorAll('[role=status]').forEach(el=>el.remove());
      report.afterToast=snap().sheet.receipt;
      document.body.insertAdjacentHTML('beforeend','<div role=dialog>是否确认提交意见反馈？<button>确定</button></div>');
      report.unrelated=!!snap().confirm;
      history.replaceState(null,'','/work?courseId=94&chapterId=9&workId=3');
      report.newWork=!snap().sheet.receipt && !!snap().q && snap().sheet.key!==sheet.key;
      return report;
    }});
    return r.result;
  },tab);
  assert.deepEqual(result,{receipt:false,first:'filled',early:0,second:'filled',stale:false,missing:1,late:false,before:0,ok:true,total:1,fresh:true,afterToast:true,unrelated:false,newWork:true});
  console.log('PASS late count, nested submit, stale success and unrelated dialog');
  await page.bringToFront();
  await page.evaluate(()=>{
    document.body.innerHTML='<form><div class="mark_item"><div class="mark_name">填空题 第1题___</div>第1空<input type=text></div>'+
      '<button type=button>提交</button></form><textarea id=note></textarea>';
  });
  const inspect=write=>w.evaluate(async({write,tabId})=>{
    const [r]=await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},args:[write],func:async write=>{
      const app=globalThis.courseAssistant,snap=()=>app.snapshot({},'trial',true);
      if (write) return app.act('answer',{key:snap().q.key,values:['5'],motion:false,attempt:'fill'},'trial');
      const {q,sheet,outsideDraft}=snap();
      return [!!q,sheet.pending,sheet.manualRows,outsideDraft];
    }});
    return r.result;
  },{write,tabId:tab});
  assert.equal(await inspect(true),'filled');
  await page.locator('input').fill('');
  assert.deepEqual(await inspect(false),[false,1,[],false]);
  await page.locator('input').fill('6');
  assert.deepEqual(await inspect(false),[false,1,[1],false]);
  await page.locator('#note').fill('draft');
  assert.deepEqual(await inspect(false),[false,1,[1],true]);
  await page.locator('#note').fill('');
  await page.locator('#note').blur();
  await page.waitForTimeout(6100);
  const adopted=await w.evaluate(async tabId=>{
    const [r]=await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},func:async()=>{
      const app=globalThis.courseAssistant,snap=()=>app.snapshot({},'trial',true);
      const sheet=snap().sheet;
      const accepted=await app.act('reviewRows',{key:sheet.key,manual:true,rows:[1],revision:sheet.manualRevision},'trial');
      return [accepted,snap().sheet.ready,document.querySelector('input').value];
    }});
    return r.result;
  },tab);
  assert.deepEqual(adopted,[true,true,'6']);
  console.log('PASS manual clear, replacement, explicit adoption and separate unsaved note');
  await w.evaluate(async()=>{
    const {prefs}=await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({prefs:{...prefs,brave:'FAKE-BRAVE',ai:'FAKE-OPENAI',routerKey:'FAKE-ROUTER'}});
  });
  const prefs=await send('settings');
  assert(prefs.hasAi && prefs.hasBrave && prefs.hasRouterKey);
  assert.doesNotMatch(JSON.stringify(prefs),/FAKE/);
  assert(!await w.evaluate(async()=>JSON.stringify(await chrome.storage.local.get('prefs')).includes('FAKE')));
  await send('save',{...prefs,bankText:'',remove_ai:true});
  const after=await send('settings');
  assert(!after.hasAi && after.hasBrave && after.hasRouterKey);
  console.log('PASS key migration, redacted settings and scoped removal');
};
