// Local DOMs only. Exercise what the form would submit, not just the editor.
const assert=require('node:assert/strict');

async function fixture(mode) {
  const canvas=document.createElement('canvas');
  canvas.width=115;canvas.height=38;
  const ctx=canvas.getContext('2d');
  ctx.font='18px serif';ctx.fillText('x + y = 1',8,25);
  const pic='<img src="'+canvas.toDataURL()+'">';
  const first=[1,2,3].map(i=>'<section>第'+i+'空：<textarea name="v'+i+'" hidden></textarea>'+
    '<iframe id="ueditor_'+i+'" srcdoc="<body contenteditable=true><p><br></p></body>"></iframe></section>').join('');
  const option=Array.from('ABCD',l=>'<label><input type=radio name=opt value="'+l+'">'+l+' '+pic+'</label>').join('');
  document.body.innerHTML='<aside>PRIVATE</aside><form><div class="mark_info">题量：2 满分：10</div>'+
    '<div class="mark_item"><div class="mark_name">1【填空题】<span>渝嗟啫程喎</span>'+pic+' ____ ____ ____</div>'+first+'</div>'+
    '<div class="mark_item"><div class="mark_name">2【单选题】关哂线嗟方嗟组 '+pic+' 以下嗬嗯的是</div>'+option+'</div>'+
    '<button type="button">提交</button></form>';
  window.sent=[];window.writes=[0,0,0];
  const frames=Array.from(document.querySelectorAll('iframe'));
  for (const [i,frame] of frames.entries()) {
    if (!frame.contentDocument.body?.isContentEditable) await new Promise(resolve=>frame.onload=resolve);
    const ed=frame.contentDocument.body,submit=frame.previousElementSibling;
    if (mode==='unnamed') submit.removeAttribute('name');
    ed.oninput=e=>{
      if (e instanceof frame.contentWindow.InputEvent && e.data===ed.innerText.trim()) window.writes[i]++;
    };
    ed.onblur=()=>{
      if (!window.writes[i]) return;
      if (i===2 && (mode==='never' || ['unnamed','sync'].includes(mode) && window.writes[i]===1)) return;
      submit.value='<p>'+ed.innerText.trim()+'</p>';
      if (i===2 && window.writes[i]===1 && ['late','edit'].includes(mode)) {
        const timer=setInterval(()=>{
          if (!document.querySelector('input:checked')) return;
          clearInterval(timer);
          ed.innerText=mode==='edit'?'USER':'';
          submit.value=ed.innerText;
        },100);
      }
    };
  }
  document.querySelector('button').onclick=()=>{
    const values=[...new FormData(document.forms[0]).values()];
    if (mode==='unnamed') values.unshift(...[...document.querySelectorAll('textarea')].map(el=>el.value));
    window.sent.push(values);
    document.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
  };
}
module.exports=async({page,site,tab,send,w,view,desk,base})=>{
  await page.goto(site+'/work');
  assert.equal(await send('save',{...await send('settings'),bankText:'',provider:'domestic',choiceImages:true,
    questionImages:true,screenshots:false,zhipuKey:'FAKE-FREE-TEST'}),true);
  await send('answerAI',{enabled:true,randomFallback:false});
  await w.evaluate(()=>{
    self.fetch=async(url,opts)=>{
      const content=JSON.parse(opts.body).messages[1].content;
      const msg=JSON.parse(content[0].text);
      self.calls.push([msg,content[1]?.image_url?.url.length]);
      const result=msg.空数===3?{answers:[1,0,0]}:msg.空数===1?{answers:[1]}:
        self.calls.length===4?{answers:['B'],check:{goal:'classify',
          rows:[[1,1,1,1],[1,2,'a',2],[1,4,'a^3',3]],options:['always','never','ifUnique','ifMany']}}:
        {answers:['D'],check:{goal:'except',
        rows:[[1,3,2,1,1],[0,1,'a','-a',-1],[1,2,0,3,3]],options:[0,1,2,3]}};
      return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
    };
  });
  for (const mode of ['sync','late','never','edit','unnamed']) {
    await page.evaluate(fixture,mode);
    await w.evaluate(()=>{self.calls=[];});
    await send('start',{tab});
    const ok=['sync','late','unnamed'].includes(mode);
    const {state}=await view(v=>ok?v.state?.submittedSheet?.received:v.state?.status.includes('待复查，未自动提交'),28);
    const calls=await w.evaluate(()=>self.calls);
    const [submitted,writes,third,choice]=await page.evaluate(()=>[window.sent,window.writes,document.querySelectorAll('textarea')[2].value,
      document.querySelector('input:checked')?.value]);
    const logs=state.logs.map(x=>x.line).join('\n');
    assert.equal(calls.length,2,mode+' no extra calls');
    assert(calls.every(([q,bytes])=>q.题目==='题干见配图上方' && bytes>1500));
    assert.doesNotMatch(JSON.stringify([calls,logs]),/嗟|啫|喎|PRIVATE|USER|FAKE/);
    assert.match(logs,/第 1 题第 3 空/);
    assert.match(logs,/→ C · .*按识别的系数修正/);
    assert.equal(choice,'C');
    assert.deepEqual(writes,[1,1,mode==='edit'?1:2]);
    assert.deepEqual(submitted,ok?[['<p>1</p>','<p>0</p>','<p>0</p>','C']]:[]);
    if (mode==='edit') assert.equal(third,'USER');
    if (mode==='never') {
      assert.match(logs,/提交栏仍为空/);
      const {id}=await send('report',{tab});
      await desk.goto(base+'desk.html#reports');
      const saved=await desk.evaluate(async id=>(await import('./archive.js')).getReport(id),id);
      assert.match(saved.sample.answer,/第 1 题第 3 空.*提交栏仍为空/);
      assert.doesNotMatch(JSON.stringify(saved),/嗟|啫|喎|PRIVATE|USER|FAKE|base64/);
    }
    await send('stop');
    console.log('PASS',mode,'writes',writes,'submissions',submitted.length,'calls',calls.length);
  }
  // A four-row layout with the same slot counts and option types as the
  // grade page. The vision service is stubbed, including its transcription.
  await page.evaluate(fixture,'sync');
  await page.evaluate(async()=>{
    const parent=document.forms[0];
    parent.querySelector('.mark_info').innerText='题量：4 满分：20';
    const pic=parent.querySelector('img').outerHTML;
    parent.querySelector('.mark_item').insertAdjacentHTML('afterend',
      '<div class="mark_item"><div class="mark_name">2【填空题】若线性方程组'+pic+'有解，则 a=____</div>'+
      '<label>第1空：<input type=text name=parameter></label></div>');
    parent.querySelector('button').insertAdjacentHTML('beforebegin',
      '<div class="mark_item"><div class="mark_name">4【单选题】关哂线嗟方嗟组 '+pic+' 以下嗬嗯的是</div>'+
      ['必定有解','必定无解','有解时解必定唯一','有解时解不唯一'].map((s,i)=>{
        const l='ABCD'[i];
        return '<label><input name=classification type=radio value="'+l+'">'+l+' 该方程组'+s+'</label>';
      }).join('')+'</div>');
    await Promise.all([...parent.querySelectorAll('img')].map(img=>img.decode()));
  });
  await w.evaluate(()=>{self.calls=[];});
  await send('start',{tab});
  const four=await view(v=>v.state?.submittedSheet?.received,32);
  assert.equal(four.state.counts.answers,4);
  assert.deepEqual(await page.evaluate(()=>window.sent),[['<p>1</p>','<p>0</p>','<p>0</p>','1','C','C']]);
  const calls=await w.evaluate(()=>self.calls);
  assert.equal(calls.length,4);
  assert.match(calls[1][0].题目,/若线性方程组/);
  assert.doesNotMatch(JSON.stringify([calls,four.state.logs]),/嗟|啫|喎|PRIVATE|USER|FAKE/);
  await send('stop');
  console.log('PASS 4 questions, simulated coefficients, 4 calls and one form with 1,0,0 / 1 / C / C');
  await page.evaluate(fixture,'off');
  await w.evaluate(()=>{self.calls=[];});
  await send('save',{...await send('settings'),choiceImages:false,questionImages:false});
  await send('start',{tab});
  await view(v=>v.state?.counts.review===2);
  assert.equal(await w.evaluate(()=>self.calls.length),0);
  assert.equal(await page.evaluate(()=>window.sent.length),0);
  await send('stop');
  console.log('PASS visual input disabled, no requests or submissions');
};
