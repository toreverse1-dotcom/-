// Reports 65/66: two conflicting reviews and one empty row in a 12-row sheet.
// Every request in this fixture is local to the temporary browser profile.
const assert=require('node:assert/strict');
module.exports=async({page,site,tab,w,send,view})=>{
  assert.equal(await send('save',{...await send('settings'),bankText:'',provider:'domestic',screenshots:false,
    deepseekKey:'FAKE-PAID-TEST',zhipuKey:'FAKE-FREE-TEST',choiceImages:true}),true);
  assert.equal(await send('answerAI',{enabled:true,answerMode:'balanced',randomFallback:true}),true);
  await w.evaluate(()=>{
    self.calls=[];
    self.fetch=async(url,opts)=>{
      const body=JSON.parse(opts.body),prompt=body.messages[1].content;
      const q=JSON.parse(typeof prompt==='string'?prompt:prompt[0].text);
      self.calls.push(q.题目);
      const answers=q.题目.includes('无结果')?[]:[body.model==='deepseek-flash'?'A':'B'];
      return Response.json({choices:[{message:{content:JSON.stringify({answers})}}],usage:{prompt_tokens:110,completion_tokens:10}});
    };
  });
  await page.goto(site+'/work?workId=66');
  await page.evaluate(()=>{
    const form='<form>'+Array.from({length:12},(_,i)=>{
      const name=[0,7,11].includes(i)?'计算 '+(i===7?'无结果':'有冲突')+' 第'+(i+1)+'题':i+' + 10 =';
      const options=[0,7,11].includes(i)?['红','蓝','绿','黄']:[String(i+10),'999'];
      return '<fieldset><legend>'+name+'</legend>'+options.map((v,j)=>'<label><input type=radio name=q'+i+
        ' value="'+j+'" '+(i===4 && j===1?'checked':'')+'>'+v+'</label>').join('')+'</fieldset>';
    }).join('')+'<button type=button id=submit>提交</button></form>';
    window.submissions=[];window.retries=window.wrong=0;
    document.body.innerHTML=form;
    document.addEventListener('click',e=>{
      if(e.target.id==='submit'){
        window.submissions.push([...new FormData(document.forms[0]).values()]);
        if(window.submissions.length<=2) {
          if (window.submissions.length===1)
            document.querySelectorAll('fieldset')[0].insertAdjacentHTML('beforeend','<p class="answer-result">回答正确</p>');
          document.body.insertAdjacentHTML('beforeend','<div class=modal>是否删除记录？<button id=other>确定</button></div>'+
            '<div class=modal>正确率低于要求，成绩不合格，请重新作答<button id=repeat>重新作答</button></div>');
        } else document.body.insertAdjacentHTML('beforeend','<div role=status>提交成功</div>');
      }
      if(e.target.id==='other') window.wrong++;
      if(e.target.id==='repeat'){
        window.retries++;
        if (window.retries===1) document.body.innerHTML=form;
        else document.querySelectorAll('.modal').forEach(el=>el.remove());
      }
    });
  });
  assert.equal(await send('start',{tab}),true);
  const v=await view(v=>v.state?.submittedSheet?.received,145);
  const {submissions,retries,wrong}=await page.evaluate(()=>({submissions,retries,wrong}));
  assert.equal(wrong,0);assert.equal(retries,2);assert.equal(submissions.length,3);
  assert.ok(submissions.every(s=>s.length===12 && s[4]==='1'));
  const [a,b,c]=submissions;
  assert.ok(['0','1'].includes(a[0]) && ['0','1'].includes(a[11]));
  assert.deepEqual(a.flatMap((x,i)=>x!==b[i]?[i]:[]),[7]);
  assert.deepEqual(b.flatMap((x,i)=>x!==c[i]?[i]:[]),[7]);
  assert.equal(new Set(submissions.map(s=>s[7])).size,3);
  assert.equal(v.state.counts.candidates,2);assert.equal(v.state.counts.random,1);
  assert.equal(v.state.counts.retakes,2);
  assert.equal(v.state.paperOpen,false);
  assert.equal(await w.evaluate(()=>self.calls.length),12);
  await send('stop');
  console.log('PASS 65/66: 12 answers, 2 candidate choices, 1 random, retry only low confidence, no extra model calls');
  await page.goto(site+'/work?workId=67');
  await page.evaluate(()=>{
    window.submits=window.retries=0;
    document.body.innerHTML='<form><div class=mark_item><div class=mark_name>填空题 无结果 ___ ___</div>'+
      '第1空<input>第2空<input></div><fieldset><legend>普通题</legend>'+
      '<label><input name=choice type=radio>甲</label><label><input name=choice type=radio>乙</label></fieldset>'+
      '<button id=send type=button>提交</button></form>';
    document.querySelector('#send').onclick=()=>{
      window.submits++;
      document.body.insertAdjacentHTML('beforeend','<div role=dialog>答题正确率未达标，剩余作答次数：0<button onclick="window.retries++">重新作答</button></div>');
    };
  });
  await send('start',{tab});
  const held=await view(v=>v.state?.status.includes('未找到唯一可用的重做入口'),52);
  assert(held.state.paperOpen);
  await page.waitForTimeout(3100);
  assert.deepEqual(await page.evaluate(()=>[submits,retries]),[1,0]);
  assert((await page.locator('.mark_item input').evaluateAll(inputs=>inputs.map(el=>el.value))).every(v=>/^[1-9]$/.test(v)));
  await send('stop');
  console.log('PASS empty multi-blank fallback, zero remaining attempts and no repeated submission');
};
