// Offline regression for reports 63/64. Third-level course frame, distinct origins.
const assert=require('node:assert/strict');
module.exports=async({page,tab,site,send,view})=>{
  const work='https://paper.chaoxing.com/work?workId=27';
  const wrapper='https://lesson.chaoxing.com/quiz-host';
  const result='https://paper.chaoxing.com/graded';
  const html=body=>({contentType:'text/html;charset=utf-8',body:'<!doctype html><meta charset=utf-8>'+body});
  const score='<div>第1次作答 <span>本次成绩 <strong>15</strong> 分</span></div>'+
    '<article>我的答案：B <b>5.0 分</b></article>';
  await page.route(site+'/quiz-cards',r=>r.fulfill(html(
    '<div class="ans-attach-ct"><span class="ans-job-icon" title="未完成">任务点</span>'+
    '<iframe data=\'{"property":{"_jobid":"job27"}}\' src="'+wrapper+'"></iframe></div>')));
  await page.route(wrapper,r=>r.fulfill(html('<iframe src="'+work+'"></iframe>')));
  await page.route(result,r=>r.fulfill(html(score)));
  await page.route(work,r=>r.fulfill(html('<form>'+[1,2,3].map(i=>
    '<div class="mark_item"><div class="mark_name">填空题 第'+i+'题___</div>第1空<input value="已有"></div>').join('')+
    '<button type="button">提交</button></form><script>'+
    'document.querySelector("button").onclick=()=>{top.postMessage("sent","'+site+'");'+
    'document.body.insertAdjacentHTML("beforeend",\'<div class="modal">确认提交吗？<button>确认提交</button></div>\');'+
    'document.querySelector(".modal button").onclick=()=>{document.querySelector(".modal").remove();top.postMessage("confirmed","'+site+'")};};</script>')));
  for (const unload of [false,true]) {
    await page.goto(site+'/mycourse/studentstudy?chapterId='+(unload?64:63));
    await page.evaluate(()=>{
      window.sent=window.confirmed=window.nextPart=window.wrong=0;
      addEventListener('message',e=>{
        if(e.origin==='https://paper.chaoxing.com' && ['sent','confirmed'].includes(e.data)) window[e.data]++;
      });
      document.body.innerHTML='<div id="coursetree"><div class="posCatalog_select posCatalog_active">'+
        '<b class="posCatalog_name">第一节</b><span class="orangeNew">2</span></div></div>'+
        '<div class="prev_ul"><button>1 教学课件</button><button class="active">2 自测题</button>'+
        '<button id=next>3 课后作业</button></div><iframe src="/quiz-cards"></iframe>'+
        '<button class="nextChapter" onclick="window.wrong++">下一节</button>';
      document.getElementById('next').onclick=e=>{
        window.nextPart++;
        document.querySelector('.active').classList.remove('active');
        e.target.classList.add('active');
        document.querySelector('iframe').remove();
        document.body.insertAdjacentHTML('beforeend','<i data-task-state="pending">任务点</i>');
      };
    });
    await page.frameLocator('iframe').frameLocator('iframe').frameLocator('iframe').locator('form').waitFor();
    assert.equal(await send('start',{tab}),true);
    await view(v=>v.state?.confirmPhase==='sent',22);
    await page.waitForFunction(()=>window.confirmed===1);
    const cards=page.frame({url:site+'/quiz-cards'});
    const form=page.frame({url:work});
    await form.evaluate(s=>document.body.insertAdjacentHTML('beforeend',s),score);
    await page.evaluate(()=>document.querySelector('.orangeNew').textContent='1');
    await cards.evaluate(()=>{
      document.querySelector('div').classList.add('ans-job-finished');
      document.querySelector('span').title='任务点已完成';
    });
    // A transient green marker with an editable attempt and an old score is insufficient.
    await page.waitForTimeout(3600);
    const pending=(await send('view')).state;
    assert.ok(pending.awaitingSheet && pending.paperOpen);
    if (unload) await cards.evaluate(()=>document.querySelector('iframe').remove());
    else await form.goto(result);
    const done=await view(v=>v.state?.submittedSheet?.received,14);
    assert.equal(done.state.submittedSheet.proof,unload?'task':'grade');
    assert.equal(done.state.paperOpen,false);
    await view(v=>v.state?.lesson?.part===3,12);
    assert.deepEqual(await page.evaluate(()=>[sent,confirmed,nextPart,wrong]),[1,1,1,0]);
    await send('stop');
    console.log('PASS 63/64: '+(unload?'unloaded worksheet':'replaced score document')+', one submission, 2/3 -> 3/3');
  }
};
