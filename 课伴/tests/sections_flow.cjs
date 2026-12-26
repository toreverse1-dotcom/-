// Offline reproduction of reports 57–59. Both domains are intercepted by the harness.
const assert=require('node:assert/strict');
module.exports=async({page,w,desk,base,tab,site,send,view})=>{
  await require('./receipt_flow.cjs')({page,tab,site,send,view});
  const start=async()=>assert.equal(await send('start',{tab}),true);
  const report=async()=>{
    const result=await send('report',{tab});
    assert.ok(result.id,JSON.stringify(result));
    await desk.goto(base+'desk.html#reports');
    return desk.evaluate(async id=>(await import('./archive.js')).getReport(id),result.id);
  };
  const other='https://lesson.chaoxing.com';
  const work='<!doctype html><meta charset=utf-8><form><p class="mark_info">题量：4 满分：20</p>'+
    Array.from({length:4},(_,i)=>'<div class="mark_item"><div class="mark_name">'+(i+1)+
      '【填空题】PRIVATE 方程 <canvas height="50" width="120"></canvas> 的解为___</div>'+
      (i?'第1空<input>':'第1空<input>第2空<textarea></textarea>第3空'+
        '<div class="edui-editor-iframeholder"><iframe id="ueditor_1" srcdoc="<body contenteditable=true>"></iframe></div>')+
      '</div>').join('')+'<button type="button">提交</button></form><script>'+
    'window.sent=window.confirmed=0;document.querySelector("button").onclick=()=>{window.sent++;'+
    'document.body.insertAdjacentHTML("beforeend",\x27<div class="modal">确认提交吗？<button id="ok">确认提交</button></div>\x27);'+
    'document.getElementById("ok").onclick=()=>{window.confirmed++;document.querySelector(".modal").remove();'+
    'document.body.insertAdjacentHTML("beforeend",\x27<div role="status">提交成功</div>\x27);'+
    'top.postMessage("receipt","'+site+'");};};</script>';
  await page.route(other+'/work',r=>r.fulfill({contentType:'text/html;charset=utf-8',body:work}));
  await page.route(site+'/cards',r=>r.fulfill({contentType:'text/html;charset=utf-8',
    body:'<i data-task-state="pending">任务点</i><iframe src="'+other+'/work"></iframe>'+
      '<iframe hidden src="'+other+'/hidden"></iframe><script>addEventListener("message",e=>{if(e.data==="done")'+
      'document.querySelector("i").dataset.taskState="done"})</script>'}));
  await page.goto(site+'/mycourse/studentstudy?chapterId=1&token=PRIVATE');
  await page.evaluate(()=>{
    document.body.innerHTML='<div id="coursetree"><div class="posCatalog_select posCatalog_active">'+
      '<b class="posCatalog_name">第一节</b><span class="orangeNew" data-task-state="pending">3</span></div>'+
      '<div class="posCatalog_select"><button onclick="window.wrong++">第二节</button></div></div>'+
      '<div class="prev_ul">'+['教学内容','自测题','课后作业','教学课件'].map((s,i)=>'<button>'+(i+1)+' '+s+'</button>').join('')+
      '</div><main style="min-height:2400px"></main><button class="nextChapter">下一小节</button>';
    window.wrong=window.received=0;window.hops=[];window.bottom=[];
    const buttons=[...document.querySelectorAll('.prev_ul button')],section=document.querySelector('main');
    function show(i) {
      window.hops.push(i+1);window.pageIndex=i;
      buttons.forEach((b,n)=>{b.classList.toggle('active',i===n);b.onclick=()=>show(n);});
      section.innerHTML=['无任务的教学正文<video controls></video>','<iframe src="/cards"></iframe>',
        '<section data-task-state="done">完成<iframe src="https://lesson.chaoxing.com/work"></iframe></section><video controls></video>',
        '<i data-task-state="pending">未完成</i>'][i];
      if(i===2) document.querySelector('.nextChapter').textContent='下一节';
      scrollTo(0,0);
    }
    document.querySelector('.nextChapter').onclick=()=>{
      window.bottom.push(scrollY>1000);
      if (window.pageIndex>=2) window.wrong++;
      else show(window.pageIndex+1);
    };
    addEventListener('message',e=>{
      if (e.data==='receipt') {
        window.received++;
        document.querySelector('iframe').contentWindow.postMessage('done',location.origin);
      }
    });
    show(0);
  });
  assert.equal(await send('save',{...await send('settings'),provider:'domestic',deepseekKey:'FAKE-TEST',
    questionImages:true,bankText:'',threshold:60}),true);
  await send('answerAI',{enabled:true,randomFallback:true});
  await w.evaluate(()=>{
    const execute=chrome.scripting.executeScript.bind(chrome.scripting);
    self.hang=false;self.requests=[];
    chrome.scripting.executeScript=opts=>self.hang && opts.target.allFrames && opts.func?new Promise(()=>{}):execute(opts);
    self.fetch=async(url,opts)=>{
      const content=JSON.parse(opts.body).messages[1].content;
      const q=JSON.parse(content[0].text);
      self.requests.push(q.空数);
      const answers=q.空数===3?['2','4','5']:['示例'];
      return Response.json({choices:[{message:{content:JSON.stringify({answers})}}],usage:{prompt_tokens:100,completion_tokens:10}});
    };
  });
  await start();
  await page.waitForFunction(()=>window.pageIndex===1,null,{timeout:10000});
  await w.evaluate(()=>{self.hang=true;});
  const quiz=page.frame({url:other+'/work'}) || await page.waitForEvent('framenavigated',{predicate:f=>f.url()===other+'/work',timeout:4000});
  const first=await view(v=>v.state?.counts.answers>=1,15);
  assert.equal(first.state.lesson.part,2);
  assert.equal(first.state.scanInfo.mode,'isolated');
  assert.equal(first.state.expected,1);
  assert.deepEqual(await quiz.evaluate(()=>[document.querySelector('input').value,document.querySelector('textarea').value,
    document.querySelector('iframe').contentDocument.body.innerText]),['2','4','5']);
  const saved=await report();
  assert.match(saved.sample.part,/2 \/ 4.*自测题/);
  assert.match(saved.sample.scan,/分框读取/);
  assert.equal(saved.sample.frames,3);
  assert.equal(saved.sample.questions,4);
  assert.equal(saved.sample.regions[2].editors,1);
  assert.equal(saved.sample.regions[2].fields,6);
  assert.equal(saved.sample.remaining,3);
  assert.equal(saved.sample.total,1);
  assert.match(saved.note,/分框读取/);
  assert.doesNotMatch(JSON.stringify(saved),/PRIVATE|FAKE|方程|示例|https:|base64/);
  await desk.getByText(/页面检查.*分框读取/).first().waitFor({timeout:3000});
  for (const button of ['#textOnly','#export']) {
    const download=desk.waitForEvent('download',{timeout:5000});
    await desk.locator(button).click();
    const file=await download;
    const content=require('node:fs').readFileSync(await file.path(),'utf8');
    assert.match(content,/分框读取/);
    assert.match(content,/内嵌编辑器 1/);
    assert.doesNotMatch(content,/PRIVATE|FAKE|方程|示例|https:|base64/);
  }
  await page.waitForFunction(()=>window.received===1,null,{timeout:20000});
  assert.deepEqual(await quiz.evaluate(()=>[window.sent,window.confirmed]),[1,1]);
  await w.evaluate(()=>{self.hang=false;});
  await page.waitForFunction(()=>window.pageIndex===3,null,{timeout:32000});
  await view(v=>v.state?.lesson.part===4);
  assert.deepEqual(await w.evaluate(()=>self.requests),[3,1,1,1]);
  assert.deepEqual(await page.evaluate(()=>[window.hops,window.bottom,window.wrong]),[[1,2,3,4],[true,true],0]);
  assert.equal((await send('view')).reports,1);
  await send('stop');
  console.log('PASS empty and green parts, footer scroll, same URL, persistent all-frame timeout, 4 nested picture questions, editor, confirmation and private report');

  await page.goto(site+'/mycourse/studentstudy?chapterId=2');
  await page.evaluate(()=>{
    document.body.innerHTML='<div class="posCatalog_active" data-remaining="3">第二节</div>'+
      '<section><button style="background:rgb(44,138,250)">1 教学内容</button><button>2 自测题</button></section>'+
      '<div style="height:3000px"></div><button class="nextChapter" onclick="window.wrong++">下一小节</button>';
    window.wrong=0;
    addEventListener('scroll',()=>{
      const el=document.createElement('div');el.dataset.taskState='pending';el.textContent='待处理';document.body.append(el);
    },{once:true});
  });
  await start();
  const pending=await view(v=>v.state?.expected===1 && v.state?.lesson?.part===1);
  assert.equal(pending.state.ready,null);
  await page.waitForTimeout(4400);
  assert.equal(await page.evaluate(()=>window.wrong),0);
  await send('stop');
  console.log('PASS late marker after scroll cancels departure, active numbered tab inferred without a class');

  await page.goto(site+'/mycourse/studentstudy?chapterId=3');
  await page.evaluate(()=>{
    window.wrong=0;
    document.body.innerHTML='<div class="posCatalog_active" data-remaining="3">第三节</div>'+
      '<section class="prev_ul"><button>1 教学内容</button><button class="active">2 自测题</button>'+
      '<button onclick="window.wrong++">3 课后作业</button></section><i data-task-state="pending">任务点</i>'+
      '<iframe src="https://unavailable.invalid/work?token=PRIVATE"></iframe><button class="nextChapter" onclick="window.wrong++">下一小节</button>';
  });
  await start();
  await view(v=>v.state?.scanInfo?.missingQuiz===1);
  const partial=await report();
  assert.match(partial.sample.scan,/第 1 层.*疑似测验框缺少 1/);
  assert.match(partial.note,/分框读取/);
  assert.doesNotMatch(JSON.stringify(partial),/PRIVATE|unavailable|base64/);
  assert.equal(await page.evaluate(()=>window.wrong),0);
  await send('stop');
  console.log('PASS inaccessible quiz frame identified and localized in manual report, no false empty part');

  await page.goto(site+'/mycourse/studentstudy?chapterId=4');
  await page.evaluate(()=>{
    window.confirmed=window.sent=0;
    document.body.innerHTML='<div class="prev_ul"><button>1 教学内容</button><button class="active">2 自测题</button></div>'+
      '<i data-task-state="pending">任务点</i><form><div class="mark_item"><div class="mark_name">填空题 已填___</div>'+
      '第1空<input value="已有"></div><button type="button">提交</button></form>';
    document.querySelector('form button').onclick=()=>{
      window.sent++;
      document.querySelector('.prev_ul').hidden=true;
      document.body.insertAdjacentHTML('beforeend','<div class="modal">确认提交吗？<button id="ok">确认提交</button></div>');
      document.querySelector('#ok').onclick=()=>{
        window.confirmed++;
        document.querySelector('.modal').remove();
        document.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
      };
    };
  });
  await start();
  await view(v=>v.state?.submittedSheet?.received,17);
  assert.deepEqual(await page.evaluate(()=>[window.sent,window.confirmed]),[1,1]);
  await send('stop');
  console.log('PASS temporarily hidden subsection bar does not suppress the confirmation or receipt');
};
