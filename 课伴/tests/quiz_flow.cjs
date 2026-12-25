const assert=require('node:assert/strict');
const path=require('node:path');
module.exports=async({page,panel,w,tab,site,send,view,root,edge})=>{
  const setup=async fields=>assert.equal(await send('save',{...await send('settings'),bankText:'',...fields}),true);
  await setup({provider:'domestic',online:true,deepseekKey:'FAKE-PAID-TEST',zhipuKey:'FAKE-FREE-TEST'});
  await panel.reload();
  await panel.locator('#answerAI:enabled').waitFor();
  assert.equal(await panel.locator('#answerAI').isChecked(),false);
  await panel.locator('#answerAI').check();
  await panel.locator('#message').getByText('答题设置已保存').waitFor();
  await panel.reload();
  await panel.locator('#answerAI:enabled').waitFor();
  assert.equal(await panel.locator('#answerAI').isChecked(),true);
  if (!edge) await panel.locator('body').screenshot({path:path.join(root,'quiz-panel.png')});
  await w.evaluate(()=>{
    self.quizRequests=[];
    self.fetch=async (url,options)=>{
      const body=JSON.parse(options.body||'{}');
      const paid=body.model==='deepseek-flash';
      const prompt=body.messages?.[1]?.content || '{}';
      const q=JSON.parse(prompt);
      const safe=url===(paid?'https://api.deepseek.com/chat/completions':'https://open.bigmodel.cn/api/paas/v4/chat/completions')
        && options.headers.Authorization==='Bearer '+(paid?'FAKE-PAID-TEST':'FAKE-FREE-TEST') &&
        !/PRIVATE|FAKE|chaoxing|data:image/.test(prompt) && body.thinking.type==='disabled' &&
        (paid || body.model==='glm-4.6v-flash') && q.选项.B==='蓝' && q.选项.C==='黄';
      self.quizRequests.push({paid,safe,stem:q.题目});
      if (q.题目==='首题重答') {
        if (self.quizRequests.filter(r=>r.stem===q.题目).length<=2) throw new DOMException('timeout','TimeoutError');
        await new Promise((resolve,reject)=>{
          const timer=setTimeout(resolve,12000);
          options.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(options.signal.reason);});
        });
      }
      if (paid && ['超时后切换','取消请求'].includes(q.题目))
        return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason)));
      const answers=q.题目.includes('无答案')?['Z']:q.题型==='多选'?['A','C']:['B'];
      return Response.json({choices:[{message:{content:JSON.stringify({answers})}}],
        usage:{prompt_tokens:120,completion_tokens:10}});
    };
  });
  const form=async (list,confirm=false)=>{
    await page.goto(site+'/mooc2/work/dowork?private=PRIVATE');
    await page.evaluate(({list,confirm})=>{
      window.submits=0;
      document.body.innerHTML='<div class="course-notes">PRIVATE</div><form>'+
        list.map((name,i)=>'<fieldset><legend>'+name+'</legend>'+['红','蓝','黄'].map((opt,j)=>
          '<label><input type="'+(name.startsWith('多选')?'checkbox':'radio')+'" name="q'+i+'"'+
          (name==='保留旧选择' && j===2?' checked':'')+'>'+opt+'</label>').join('')+'</fieldset>').join('')+
        '<button type="button" onclick="window.submits++">提交</button></form>';
      if (confirm) {
        window.confirmations=window.otherClicks=0;
        document.querySelector('form button').onclick=()=>{
          window.submits++;
          document.body.insertAdjacentHTML('beforeend','<div class="modal">要删除文件吗？<button onclick="window.otherClicks++">确认</button></div>');
          setTimeout(()=>document.body.insertAdjacentHTML('beforeend',
            '<div role="dialog"><h2>是否确认提交作业？</h2><button>取消</button><button onclick="window.confirmations++">确定</button></div>'),2200);
        };
      }
    },{list,confirm});
    assert.equal(await send('start',{tab}),true);
  };
  const picks=()=>page.locator('fieldset').evaluateAll(rows=>rows.map(row=>[...row.querySelectorAll('input:checked')].map(e=>e.parentNode.textContent)));
  assert.equal(await panel.locator('#randomFallback').isChecked(),true);
  await panel.locator('#randomFallback').uncheck();
  await panel.locator('#randomFallback:enabled').waitFor();
  assert.equal((await send('settings')).randomFallback,false);
  await form(['首题','超时后切换','两家无答案','多选示例','保留旧选择']);
  const report=await view(v=>v.state?.status?.includes('未自动提交'),36);
  assert.equal(report.state.counts.answers,3);
  assert.equal(report.state.counts.review,2);
  assert.deepEqual(await picks(),[['蓝'],['蓝'],[],['红','黄'],['黄']]);
  assert.equal(await page.evaluate(()=>window.submits),0);
  assert.equal(report.budget.calls,4);
  assert(report.state.logs.some(line=>/DeepSeek Flash.*超时.*智谱/.test(line.line)));
  const requests=await w.evaluate(()=>self.quizRequests);
  assert(requests.every(r=>r.safe));
  assert.deepEqual(requests.map(r=>r.paid),[true,true,false,true,false,true]);
  await send('stop');
  console.log('PASS saved keys, domestic route only, actual timeout → GLM, multi-choice, no guessing, preserved selection, no incomplete submission');
  await setup({dailyCents:0});
  await form(['免费题1','免费题2']);
  await page.waitForFunction(()=>window.submits===1,null,{timeout:15000});
  assert.deepEqual(await picks(),[['蓝'],['蓝']]);
  assert.equal((await send('view')).budget.calls,4);
  await send('stop');
  console.log('PASS budget zero uses only free model, complete sheet can submit');
  await setup({dailyCents:10});
  await form(['取消请求']);
  await view(v=>v.budget?.calls===5);
  await send('stop');
  await page.waitForTimeout(1000);
  assert.deepEqual(await picks(),[[]]);
  assert.equal(await w.evaluate(()=>self.quizRequests.length),9);
  console.log('PASS stopping during a paid request prevents late selection and fallback');
  await panel.locator('#randomFallback').check();
  await panel.locator('#randomFallback:enabled').waitFor();
  assert.equal((await send('settings')).randomFallback,true);
  await form(['两家无答案','多选无答案','保留旧选择','正常返回']);
  await page.waitForFunction(()=>window.submits===1,null,{timeout:30000});
  const completed=await view(v=>v.state?.counts?.answers===4);
  const selected=await picks();
  assert.equal(selected[0].length,1);
  assert(selected[1].length>=2);
  assert.deepEqual(selected.slice(2),[['黄'],['蓝']]);
  assert.equal(completed.state.counts.random,2);
  assert.equal(completed.state.logs.filter(row=>row.line.includes('随机补选')).length,2);
  assert.equal(completed.state.counts.rechecked,2);
  assert.equal(completed.budget.calls,10);
  await page.waitForTimeout(2100);
  assert.equal(await page.evaluate(()=>window.submits),1);
  await send('stop');
  console.log('PASS automatic random fallback after both models fail, existing selection preserved and submission exactly once');
  await form(['首题重答','后续正常题'],true);
  await view(v=>v.state?.status?.includes('正在复答'));
  assert.equal(await page.evaluate(()=>window.submits),0);
  assert.equal((await picks())[0].length,1);
  await page.waitForFunction(()=>window.confirmations===1,null,{timeout:33000});
  await page.waitForTimeout(2800);
  const finished=await send('view');
  assert.equal(finished.state.counts.answers,2);
  assert.equal(finished.state.counts.random,0);
  assert.equal(finished.state.counts.rechecked,1);
  assert.deepEqual(await picks(),[['蓝'],['蓝']]);
  assert.deepEqual(await w.evaluate(()=>self.quizRequests.slice(-4).map(r=>[r.stem,r.paid])),
    [['首题重答',true],['首题重答',false],['后续正常题',true],['首题重答',true]]);
  assert.deepEqual(await page.evaluate(()=>[window.submits,window.confirmations,window.otherClicks]),[1,1,0]);
  await send('stop');
  console.log('PASS long retry only after first pass, single submit + delayed confirmation and unrelated dialog ignored');
  if (!edge) return;
  await setup({remove_zhipu:true});
  await w.evaluate(async()=>{
    const {prefs}=await chrome.storage.local.get('prefs');
    delete prefs.answerAI;
    await chrome.storage.local.set({prefs});
    self.quizRequests=[];
  });
  await panel.reload();
  await panel.locator('#answerAI:enabled').waitFor();
  assert.equal(await panel.locator('#answerAI').isChecked(),false);
  await panel.locator('#answerAI').check();
  await panel.locator('#message').getByText('答题设置已保存').waitFor();
  await form(Array.from({length:25},(_,i)=>'测试题 '+(i+1)));
  await page.waitForFunction(()=>window.submits===1,null,{timeout:75000});
  const all=await w.evaluate(()=>self.quizRequests);
  assert.equal(all.length,25);
  assert(all.every(r=>r.paid && r.safe));
  assert.deepEqual(await picks(),Array.from({length:25},()=>['蓝']));
  await send('stop');
  console.log('PASS upgrade with an existing DeepSeek key only, 25 consecutive valid fixture rows, no search requests');
};
