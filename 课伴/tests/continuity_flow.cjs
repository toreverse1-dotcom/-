const assert=require('node:assert/strict');
module.exports=async({page,site,tab,w,send,view})=>{
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const url=n=>site+'/work?courseId=94&chapterId='+n+'&workId='+n;
  const start=async()=>assert.equal(await send('start',{tab}),true);
  const accepted=()=>view(v=>v.state?.submittedSheet?.received,40);
  assert.equal(await send('save',{...await send('settings'),online:false,screenshots:false,bankText:''}),true);
  if (process.argv.includes('--queue-only')) return checkQueue();
  const form='<form><fieldset><legend>2 + 3 =</legend><label><input name=a type=radio value=A>5</label>'+
    '<label><input name=a type=radio value=B>9</label></fieldset><button type=button id=send>提交</button></form>';
  await page.goto(url(1));
  await page.evaluate(html=>{
    document.body.innerHTML=html;window.sent=0;
    document.querySelector('#send').onclick=()=>{
      const ok=++window.sent>1;
      document.querySelector('[role=alert]')?.remove();
      document.body.insertAdjacentHTML('beforeend',ok?'<div role=status>提交成功</div>':'<div role=alert>提交失败，请重新提交</div>');
    };
  },form);
  await page.context().setOffline(true);
  await start();
  await view(v=>v.state?.status.includes('离线'));
  assert.equal(await page.evaluate(()=>window.sent),0);
  await page.context().setOffline(false);
  await accepted();
  assert.equal(await page.evaluate(()=>window.sent),2);
  await send('stop');
  console.log('PASS offline wait, reconnect, explicit rejection followed by a single resend');

  await page.goto(url(2));
  await page.evaluate(html=>{
    document.body.innerHTML='<form><div class=mark_item><div class=mark_name>单选题 2 + 3 =</div>'+
      '<button type=button id=load>重新加载题目</button></div><button type=button>提交</button></form>';
    window.opens=window.sent=0;
    document.querySelector('#load').onclick=()=>{
      window.opens++;
      document.body.innerHTML=html;
      document.querySelector('#send').onclick=()=>{
        window.sent++;document.body.insertAdjacentHTML('beforeend','<div role=status>提交成功</div>');
      };
    };
  },form);
  await start();
  await accepted();
  assert.deepEqual(await page.evaluate(()=>[window.opens,window.sent]),[1,1]);
  await send('stop');
  console.log('PASS reload a question with missing controls, read and submit');

  await page.route(url(3),r=>r.fulfill({contentType:'text/html;charset=utf-8',
    body:form+'<script>document.querySelector("#send").onclick=()=>sessionStorage.clicks=1+Number(sessionStorage.clicks||0)</script>'}));
  await page.goto(url(3));
  await start();
  await page.waitForFunction(()=>sessionStorage.clicks==='1');
  await page.reload();
  await view(v=>v.state?.counts.resumes && v.state.awaitingSheet);
  await wait(5500);
  assert.equal(await page.evaluate(()=>sessionStorage.clicks),'1');
  await page.evaluate(()=>document.body.innerHTML='<div role=status>提交成功</div>');
  await accepted();
  assert.equal(await page.evaluate(()=>sessionStorage.clicks),'1');
  await send('stop');
  console.log('PASS no duplicate submission across reload, late receipt recognized');

  assert.equal(await send('save',{...await send('settings'),provider:'domestic',zhipuKey:'FAKE-FREE-TEST'}),true);
  assert.equal(await send('answerAI',{enabled:true,answerMode:'quick',randomFallback:true}),true);
  await w.evaluate(()=>{self.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify({answers:[]})}}],
    usage:{prompt_tokens:50,completion_tokens:8}});});
  await page.goto(url(4));
  await page.evaluate(html=>{
    document.body.innerHTML=html.replace('2 + 3 =','选择图中颜色').replace('>5<','>红<').replace('>9<','>蓝<');
    window.submissions=[];
    document.addEventListener('click',e=>{
      if (e.target.id==='send') {
        window.submissions.push(new FormData(document.forms[0]).get('a'));
        document.body.insertAdjacentHTML('beforeend',window.submissions.length===1?
          '<div role=dialog>答题正确率未达标，请重新作答<button id=again>重新作答</button></div>':'<div role=status>提交成功</div>');
      } else if (e.target.id==='again') document.body.innerHTML=html.replace('2 + 3 =','4 + 5 =');
    });
  },form);
  await start();
  const result=await accepted();
  assert.equal(result.state.counts.retakes,1);
  const attempts=await page.evaluate(()=>window.submissions);
  assert.equal(attempts.length,2);assert.equal(attempts[1],'B');
  await send('stop');
  console.log('PASS changed questions on retake are solved afresh');
  await checkQueue();
  async function checkQueue(){
    await send('save',{...await send('settings'),skipStuck:true,online:false});
    await page.goto(url(5));
    await page.evaluate(()=>{
      document.body.innerHTML='<div id=coursetree></div><main></main>';
      window.visits=[];
      window.openLesson=n=>{
        visits.push(n);
        const back=visits.length>1;
        document.querySelector('#coursetree').innerHTML=[1,2].map(i=>
          '<div data-chapterid="'+i+'" class="posCatalog_select '+(n===i?'posCatalog_active':'')+'">'+
          '<button class=posCatalog_name onclick="openLesson('+i+')">课节 '+i+'</button>'+
          '<input type=hidden class=jobUnfinishCount value="'+(i===1&&!back?2:0)+'"></div>').join('');
        document.querySelector('main').innerHTML=n===2?'已完成':
          '<div role=status>提交成功</div><i data-jobid="job1" data-task-state="'+(back?'done':'pending')+'">任务一</i>'+
          '<i data-jobid="job2" data-task-state="pending">任务二</i>';
        if (n===1 && back) setTimeout(()=>document.querySelector('[data-jobid="job2"]').dataset.taskState='done',4800);
      };
      openLesson(1);
    });
    await start();
    await view(v=>v.state?.queued===2,50);
    await view(v=>v.state?.queued===1,55);
    const last=await view(v=>!v.run.active,24);
    assert.equal(last.state.queued,0);
    assert.equal(last.state.audit.verified,2);
    assert.deepEqual(await page.evaluate(()=>window.visits),[1,2,1]);
    console.log('PASS two deferred jobs, stale green catalog, live backfill and separate confirmation');
  }
};
