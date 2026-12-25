// Offline DOM fixtures and synthetic model responses. No live accounts or submissions.
const assert=require('node:assert/strict');
module.exports=async({page,panel,desk,w,tab,site,send,view,base})=>{
  const setup=async fields=>assert.equal(await send('save',{...await send('settings'),bankText:'',...fields}),true);
  const start=async()=>assert.equal(await send('start',{tab}),true);
  await setup({provider:'domestic',zhipuKey:'FAKE-FREE-TEST',questionImages:true,screenshots:false});
  await send('answerAI',{enabled:true,randomFallback:false});
  await w.evaluate(()=>{
    self.requests=[];
    self.fetch=async(url,opts)=>{
      const data=JSON.parse(opts.body).messages[1].content;
      const vision=Array.isArray(data),prompt=vision?data[0].text:data;
      const q=JSON.parse(prompt);
      self.requests.push({q,picture:vision && data[1].image_url.url.startsWith('data:image/png;base64,')});
      return Response.json({choices:[{message:{content:JSON.stringify({answers:['B']})}}]});
    };
  });
  const tile='<canvas width="70" height="40"></canvas>';
  const form='<form><div class="mark_info">题量: 2　满分:10.0</div>'+
    '<div class="mark_item"><div class="mark_name">1【单选题】比较'+tile+tile+'</div>'+
    '<ul class="Zy_ulTop">'+['A','B','C','D'].map(l=>'<li onclick="this.classList.add(&quot;selected&quot;)"><span>'+
      l+'</span> 如果 '+tile.repeat(4)+'</li>').join('')+'</ul></div>'+
    '<div class="TiMu"><div class="Zy_TItle">2【判断题】'+tile+'</div>'+
    '<ul class="judge"><li onclick="this.setAttribute(&quot;aria-checked&quot;,true)"><i title="错误">✘</i></li>'+
    '<li onclick="this.setAttribute(&quot;aria-checked&quot;,true)"><i class="icon-dui" style="display:block;height:20px"></i></li></ul></div>'+
    '<button type="button" onclick="parent.postMessage(&quot;submitted&quot;,&quot;*&quot;)">提 交</button>'+
    '<input type="hidden" value="PRIVATE"></form>';
  await page.goto(site+'/work');
  await page.evaluate(html=>document.body.innerHTML=html,form);
  await start();
  await view(v=>v.state?.counts.review===2);
  assert.deepEqual(await w.evaluate(()=>self.requests),[]);
  assert.equal((await send('settings')).choiceImages,false);
  await send('stop');
  await panel.reload();
  await panel.locator('#playback:enabled').waitFor();
  await panel.locator('summary').last().click();
  await panel.evaluate(()=>{chrome.permissions.request=async()=>true;});
  await panel.locator('#choiceImages').check();
  await panel.locator('button[type="submit"][form="settings"]').click();
  await panel.locator('#testResult[data-ok=true]').waitFor({timeout:5000});
  assert.match(await panel.locator('#testResult').innerText(),/选择题和判断题配图/);
  await panel.reload();
  await panel.locator('#playback:enabled').waitFor();
  assert(await panel.locator('#choiceImages').isChecked());
  console.log('PASS fill permission alone never sends choice or judgment images');

  const route=(url,html)=>page.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:html}));
  await route('**/inner-work',form);
  // A separate popup host has no task marker. The default test page contains a pending video.
  await route('**/sibling','<body>其他栏目</body>');
  await route('**/outer','<iframe src="https://lesson.chaoxing.com/inner-work"></iframe><script>'+
    'window.submits=window.confirms=0;window.onmessage=e=>{if(e.data!=="submitted")return;window.submits++;'+
    'document.body.insertAdjacentHTML("beforeend",\'<div class="popWindow"><p>作业提交后不能修改，是否继续？</p>'+
    '<div><span class="btnBlue" role="button" aria-disabled="true">确 认 (3秒)</span></div></div>\');'+
    'const btn=document.querySelector(".btnBlue");setTimeout(()=>{btn.textContent="确定";btn.removeAttribute("aria-disabled")},3100);'+
    'btn.onclick=()=>{window.confirms++;btn.parentNode.parentNode.remove();document.body.insertAdjacentHTML("beforeend",'+
    '\'<div role="status">作业提交成功！</div>\')}};</script>');
  await page.goto(site+'/lesson');
  await page.evaluate(()=>{
    window.next=0;
    document.body.innerHTML='<iframe src="/outer"></iframe><iframe src="/sibling"></iframe><button class="nextChapter" onclick="window.next++">下一节</button>';
  });
  await page.frameLocator('iframe').first().frameLocator('iframe').locator('.mark_item').waitFor();
  const middle=page.frame({url:site+'/outer'}),sibling=page.frame({url:site+'/sibling'});
  await w.evaluate(()=>{
    const execute=chrome.scripting.executeScript.bind(chrome.scripting);
    let missing;
    chrome.scripting.executeScript=async opts=>{
      const result=await execute(opts);
      if (missing && opts.files && opts.target.documentIds?.includes(missing)) {
        self.reattached=true;
        chrome.scripting.executeScript=execute;
      }
      if (!missing && opts.func && opts.target.allFrames) {
        const child=result.find(r=>r.result?.sheet);
        if (child) {missing=child.documentId;child.result='missing';}
      }
      return result;
    };
  });
  await start();
  await middle.waitForFunction(()=>window.submits===1,null,{timeout:20000});
  assert.equal(await w.evaluate(()=>self.reattached),true);
  await sibling.evaluate(()=>{
    document.body.innerHTML='<div class="modal">确认提交？<button onclick="window.wrong=true">确认提交</button></div>';
  });
  await view(v=>v.state?.confirmPhase==='disabled',5);
  await w.evaluate(()=>{
    const execute=chrome.scripting.executeScript.bind(chrome.scripting);
    let hang=true;
    self.scoped=false;
    chrome.scripting.executeScript=async opts=>{
      if (hang && opts.target.allFrames && opts.func) {
        hang=false;
        return new Promise(()=>{});
      }
      if (opts.target.documentIds?.length===3 && opts.func) self.scoped=true;
      if (opts.args?.[0]==='confirmSheet') {
        self.confirmedInScope=self.scoped;
        chrome.scripting.executeScript=execute;
      }
      return execute(opts);
    };
  });
  await middle.waitForFunction(()=>window.confirms===1,null,{timeout:16500});
  assert.equal(await w.evaluate(()=>self.confirmedInScope),true);
  await view(v=>v.state?.submittedSheet?.received);
  await middle.evaluate(()=>document.querySelector('[role="status"]').remove());
  try {await page.waitForFunction(()=>window.next===1,null,{timeout:10500});}
  catch (error) {
    const {state}=await send('view');
    console.log('Navigation failure',state.expected,state.logs.slice(-5));
    throw error;
  }
  assert.deepEqual(await middle.evaluate(()=>[window.submits,window.confirms]),[1,1]);
  assert.equal(await sibling.evaluate(()=>!!window.wrong),false);
  const requests=await w.evaluate(()=>self.requests);
  assert.deepEqual(requests.map(r=>[r.q.题型,r.picture]),[['单选',true],['判断',true]]);
  assert.deepEqual(requests[1].q.选项,{A:'错误',B:'正确'});
  assert.match(requests[0].q.选项.D,/\[图18\]/);
  assert.doesNotMatch(JSON.stringify(requests),/PRIVATE|FAKE|chaoxing/);
  assert.doesNotMatch(JSON.stringify((await send('view')).state),/base64,/);
  await send('stop');
  console.log('PASS 18 formulas, reversed icon judgment, countdown, isolated scan during timeout, sibling ignored and ephemeral parent receipt');

  await page.goto(site+'/work2');
  await page.evaluate(()=>{
    document.body.innerHTML='<form><fieldset><legend>2+2</legend><label><input type="radio" name="q">3</label>'+
      '<label><input type="radio" name="q">4</label></fieldset><button type="button">提交</button></form>';
    window.confirmed=window.sent=0;
    document.querySelector('button').onclick=()=>{
      window.sent++;
      document.body.insertAdjacentHTML('beforeend','<div class="modal"><p>还有1道题未作答，确认提交吗？</p>'+
        '<button onclick="window.confirmed++">确认提交</button></div>');
    };
  });
  await start();
  await view(v=>v.state?.confirmPhase==='warning');
  const report=await send('report',{tab});
  await desk.goto(base+'desk.html#reports');
  const record=await desk.evaluate(async id=>(await import('./archive.js')).getReport(id),report.id);
  assert.match(record.sample.confirmation,/缺题/);
  assert.deepEqual(await page.evaluate(()=>[window.sent,window.confirmed]),[1,0]);
  await send('stop');
  await page.goto(site+'/work3');
  await page.evaluate(()=>{
    document.body.innerHTML='<form><div class="TiMu"><div class="Zy_TItle">【判断题】PRIVATE</div><canvas></canvas></div></form>';
  });
  await start();
  await view(v=>v.state?.status?.includes('尚未识别'));
  const second=await send('report',{tab});
  const sample=await desk.evaluate(async id=>(await (await import('./archive.js')).getReport(id)).sample,second.id);
  assert.deepEqual(sample.issues,[{row:1,type:'判断题',title:true,options:0,fields:0,pictures:1,reason:'count'}]);
  assert.doesNotMatch(JSON.stringify(sample),/PRIVATE/);
  await send('stop');
  console.log('PASS missing-answer warning blocks confirmation; diagnostics show only type and control counts');
  await page.goto(site+'/work4');
  await page.evaluate(()=>{
    document.body.innerHTML='<form><div style="height:3100px"></div><div class="TiMu">'+
      '<div>3【判断题】<span data-latex="x^2"></span> 大于等于零</div></div>'+
      '<button type="button">提交作业</button></form>';
    window.confirmed=window.sent=0;
    const box=document.querySelector('.TiMu');
    const observer=new IntersectionObserver(entries=>{
      if (!entries[0].isIntersecting) return;
      observer.disconnect();
      box.insertAdjacentHTML('beforeend','<label><input type="radio" name="xx" value="true">√</label>'+
        '<label><input type="radio" name="xx" value="false">×</label>');
    });
    observer.observe(box);
    document.querySelector('button').onclick=()=>{
      window.sent++;
      document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;top:40px">未答题数：0，确定交卷吗？'+
        '<button onclick="window.confirmed++">确定</button></div>');
    };
  });
  // Make the first candidate stale after the worker has scanned, but before its click.
  await w.evaluate(()=>{
    const execute=chrome.scripting.executeScript.bind(chrome.scripting);
    chrome.scripting.executeScript=async options=>{
      if (options.args?.[0]==='confirmSheet') {
        chrome.scripting.executeScript=execute;
        await execute({target:options.target,func:()=>{
          const button=document.querySelector('div[style*="fixed"] button');
          button.replaceWith(button.cloneNode(true));
        }});
      }
      return execute(options);
    };
  });
  await start();
  await page.waitForFunction(()=>window.confirmed===1,null,{timeout:23000});
  await page.waitForTimeout(2300);
  assert.deepEqual(await page.evaluate(()=>[window.sent,window.confirmed]),[1,1]);
  const last=await w.evaluate(()=>self.requests.at(-1));
  assert.equal(last.picture,false);
  assert.match(last.q.题目,/x\^2/);
  assert.deepEqual(last.q.选项,{A:'正确',B:'错误'});
  await send('stop');
  console.log('PASS scroll-to-load, text formula, zero missing answers, replaced confirmation button and one click');
};
