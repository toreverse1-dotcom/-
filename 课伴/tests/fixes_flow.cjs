const assert=require('node:assert/strict');
module.exports=async({page,panel,w,tab,site,send,view})=>{
  const start=async()=>assert.equal(await send('start',{tab}),true);
  const setup=async fields=>assert.equal(await send('save',{...await send('settings'),bankText:'',...fields}),true);
  const open=async (name,html)=>{
    await page.goto(site+'/'+name);
    await page.evaluate(html=>{document.body.innerHTML=html;window.next=0;},html);
    await page.bringToFront();
  };
  const reader='<div data-document-viewer style="height:100px;overflow:auto"><div style="height:800px">reader</div></div>';
  await open('passed?chapterId=9','<div id="coursetree"><div class="posCatalog_select posCatalog_active">'+
    '<span class="posCatalog_name">16.2</span><i class="icon_Completed">✓</i></div>'+
    '<div class="posCatalog_select"><span class="posCatalog_name" onclick="window.next++">16.3</span>'+
    '<span class="orangeNew">1</span></div></div>'+reader.repeat(6)+
    '<video controls></video><button class="nextChapter" onclick="window.failed=(window.failed||0)+1">下一节</button>');
  await start();
  await page.waitForFunction(()=>window.next===1,null,{timeout:20000});
  assert.deepEqual(await page.evaluate(()=>[window.failed,...[...document.querySelectorAll('[data-document-viewer]')].map(r=>r.scrollTop)]),[1,0,0,0,0,0,0]);
  assert.equal((await send('view')).reports,0);
  await send('stop');
  console.log('PASS completed section with six unscrolled readers and a video, stale footer, direct directory advance');
  await open('partial','<div data-task-state="done">'+reader+'</div><div data-task-state="pending">'+reader+'</div>');
  await start();
  await page.waitForFunction(()=>document.querySelectorAll('[data-document-viewer]')[1].scrollTop>0);
  assert.equal(await page.locator('[data-document-viewer]').first().evaluate(el=>el.scrollTop),0);
  await send('stop');
  console.log('PASS skip only the finished task in a mixed chapter');
  await setup({provider:'domestic',deepseekKey:'FAKE-PAID-TEST',zhipuKey:'FAKE-FREE-TEST',questionImages:false});
  // Isolate image permission. Fallback may otherwise fill an unavailable image question.
  await send('answerAI',{enabled:true,randomFallback:false});
  await w.evaluate(()=>{
    self.requests=[];
    self.fetch=async(url,opts)=>{
      const body=JSON.parse(opts.body),content=body.messages[1].content,vision=Array.isArray(content);
      const prompt=vision?content[0].text:content;
      if (prompt.startsWith('Synthetic')) return Response.json({error:{code:'1305',message:'PRIVATE'}},{status:429});
      const q=JSON.parse(prompt);
      self.requests.push({vision,leaked:/PRIVATE|FAKE|https?:/.test(prompt),count:q.空数||0,type:q.题型});
      const answers=q.空数===3?['1',0,'-3']:q.空数?['简答']:['B'];
      return Response.json({choices:[{message:{content:JSON.stringify({answers})}}],usage:{prompt_tokens:200,completion_tokens:20}});
    };
  });
  const html='<form><div class="mark_item"><div class="mark_name">1 【填空题】方程组 <canvas width="120" height="50"></canvas> 的解为____</div>'+
    '<label>第1空<input type="text"></label><label>第2空<textarea>PRIVATE</textarea></label><span>第3空</span><div style="height:25px" contenteditable="true"></div></div>'+
    '<fieldset><legend>第二题</legend><label><input type="radio" name="q">A</label><label><input type="radio" name="q">B</label></fieldset>'+
    '<div class="TiMu"><div class="Zy_TItle">3【填空题】描述____</div>第1空<input type="text"></div>'+
    '<button type="button" onclick="window.next++">提交</button></form>';
  await open('work',html);
  await start();
  await view(v=>v.state?.counts.answers===2 && v.state?.counts.review===1,14);
  assert.deepEqual(await w.evaluate(()=>self.requests.map(r=>r.count)),[0,1]);
  assert.equal(await page.evaluate(()=>window.next),0);
  await send('stop');
  await setup({questionImages:true});
  await open('work2',html);
  await start();
  await page.waitForFunction(()=>window.next===1,null,{timeout:20000});
  assert.deepEqual(await page.evaluate(()=>[document.querySelector('input').value,document.querySelector('textarea').value,
    document.querySelector('[contenteditable]').innerText,document.querySelector('.TiMu input').value]),['1','PRIVATE','-3','简答']);
  const requests=await w.evaluate(()=>self.requests.slice(2));
  assert.deepEqual(requests.map(r=>[r.count,r.vision,r.leaked]),[[3,true,false],[0,false,false],[1,false,false]]);
  assert(!JSON.stringify((await send('view')).state).includes('base64,'));
  await send('stop');
  console.log('PASS fill-in, multiple blanks, partial existing input, opt-in formula image isolation and mixed sheet submission');
  const test=await send('testService',{service:'zhipu'});
  assert.match(test.message,/429.*1305.*繁忙/);
  assert(!test.message.includes('PRIVATE'));
  await w.evaluate(()=>{
    const execute=chrome.scripting.executeScript.bind(chrome.scripting);
    self.hang=true;
    chrome.scripting.executeScript=options=>{
      if (self.hang && options.target.allFrames && options.func) return new Promise(()=>{});
      return execute(options);
    };
  });
  await open('freeze','<div data-task-state="done">完成</div><button class="nextChapter" onclick="window.next++">下一节</button>');
  await setup({threshold:30});
  await start();
  await view(v=>v.state?.status?.startsWith('页面长时间未响应'));
  const stuck=await view(v=>v.reports===1 && v.state.watch.reported,48);
  assert(stuck.state.watch.lastReportAt-stuck.state.watch.since>=30000);
  assert.equal(stuck.state.watch.trail.at(-1).phase,'课程页面响应超时');
  await send('stop');
  await start();
  await page.waitForTimeout(500);
  await send('stop');
  await w.evaluate(()=>{self.hang=false;});
  await start();
  await page.waitForFunction(()=>window.next===1,null,{timeout:9500});
  await page.waitForTimeout(2600);
  assert.equal(await page.evaluate(()=>window.next),1);
  const final=await send('view');
  assert.equal(final.run.active,true);
  assert.equal(final.reports,1);
  await send('stop');
  console.log('PASS 429 detail, hanging scan auto-report, repeated stop & restart in same tab');
  await open('restart','<div data-task-state="pending">待完成</div>');
  await panel.reload();
  await panel.locator('#playback:enabled').waitFor({timeout:5000});
  let token;
  for (let i=0;i<2;i++) {
    await panel.locator('#start:enabled').waitFor({timeout:5000});
    await panel.locator('#start').evaluate(el=>el.click());
    const active=await view(v=>v.run?.active && v.state?.lesson?.path==='/restart');
    assert.notEqual(active.run.token,token);
    token=active.run.token;
    await panel.locator('#stop').waitFor({timeout:5000});
    await panel.locator('#stop').evaluate(el=>el.click());
    await view(v=>!v.run?.active);
  }
  console.log('PASS actual panel start, stop and start buttons reconnect to the original tab');
};
