// Local test only. Models are stubbed. The form and selection controls are real.
const assert=require('node:assert/strict');
async function fixture() {
  const picture=text=>{
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    const lines=text.split('|');
    canvas.width=250;canvas.height=lines.length*25;
    ctx.font='18px monospace';
    lines.forEach((s,i)=>ctx.fillText(s,3,i*25+20));
    return '<img src="'+canvas.toDataURL()+'">';
  };
  const q=(n,stem,slots)=>'<section class="mark_item"><div class="mark_name">'+n+'【填空题】'+stem+
    '</div>'+Array.from({length:slots},(_,i)=>'<label>第'+(i+1)+'空：<input type=text name="v'+n+i+'"></label>').join('')+'</section>';
  document.body.innerHTML='<aside>PRIVATE</aside><form><div class="mark_info">题量：4 满分：20</div>'+
    q(1,picture('1 2 3 4|0 2 0 0|0 0 3 0|1 0 0 4')+'=___',1)+
    q(2,'当j=___, k=___时，五阶行列式中项'+picture('a12 a2j a31 a4k a53')+'取负号',2)+
    q(3,'已知行列式'+picture('x+1  2  -1|2  x+2  -2|3  0  x+3')+'中x<sup>2</sup>的系数为___',1)+
    '<section class="mark_item"><div class="mark_name">4【单选题】四阶行列式'+
    picture('a 0 0 b|0 a b 0|0 c d 0|c 0 0 d')+'=( )</div>'+
    ['(a²-b²)(b²-d²)','a²d²-b²c²','(ad-bc)²','(ad+bc)²'].map((s,i)=>
      '<label><input type=radio name=q4 value="'+'ABCD'[i]+'">'+'ABCD'[i]+' '+picture(s)+'</label>').join('')+
    '</section><button type=button>提交</button></form>';
  window.sent=[];
  document.querySelector('button').onclick=()=>{
    window.sent.push([...new FormData(document.forms[0]).values()]);
    document.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
  };
  await Promise.all([...document.images].map(img=>img.decode()));
}
module.exports=async({page,panel,site,tab,w,send,view})=>{
  await page.goto(site+'/work');
  const prefs=await send('settings');
  assert.equal(await send('save',{...prefs,bankText:'',provider:'domestic',choiceImages:true,
    questionImages:true,screenshots:false,deepseekKey:'FAKE-PAID-TEST',zhipuKey:'FAKE-FREE-TEST'}),true);
  await send('answerAI',{enabled:true,randomFallback:true});
  await panel.reload();
  await panel.locator('#strictReview:enabled').waitFor();
  assert.equal(await panel.locator('#strictReview').isChecked(),false);
  await panel.locator('#strictReview').check();
  await panel.locator('#randomFallback').waitFor({state:'hidden'});
  assert.equal(await send('save',{...await send('settings'),bankText:''}),true);
  assert.equal((await send('settings')).strictReview,true);
  await w.evaluate(()=>{
    self.fetch=async(url,opts)=>{
      const body=JSON.parse(opts.body),data=body.messages[1].content;
      const paid=body.model==='deepseek-flash';
      const row=Math.floor(self.calls.length/2);
      const answers=[
        {answers:[24],check:{goal:'det',rows:[[1,2,3,4],[0,2,0,0],[0,0,3,0],[1,0,0,4]]}},
        {answers:[4,5],check:{goal:'termNeg',seq:'2j1k3',order:'jk'}},
        {answers:[-1],check:{goal:'coeff',power:2,rows:[['x+1',2,-1],[2,'x+2',-2],[3,0,'x+3']]}},
        {answers:['A'],check:{goal:'det',rows:[['a',0,0,'b'],[0,'a','b',0],[0,'c','d',0],['c',0,0,'d']],
          options:['(a²-b²)(b²-d²)','a²d²-b²c²','(ad-bc)²','(ad+bc)²']}}
      ];
      const result=answers[row];
      // Same determinant, different input. Must not be treated as agreement.
      if (self.conflict && !paid && row===0) result.check.rows[0][1]=9;
      self.calls.push({paid,png:data[1]?.image_url?.url.startsWith('data:image/png;base64,'),
        private:/PRIVATE|FAKE/.test(data[0].text),guide:body.messages[0].content.includes(result.check.goal),
        exponent:row!==2 || data[0].text.includes('x^{2}'),
        deep:body.thinking.type==='enabled' && body.stream});
      const content=JSON.stringify(result),usage={prompt_tokens:110,completion_tokens:90};
      if (!paid) return Response.json({choices:[{message:{content}}],usage});
      const chunk=JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}],usage});
      return new Response('data: '+chunk+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
    };
  });
  for (const conflict of [false,true]) {
    await page.goto(site+'/work');
    await page.evaluate(fixture);
    await w.evaluate(value=>{self.conflict=value;self.calls=[];},conflict);
    await send('start',{tab});
    const {state}=await view(v=>conflict?v.state?.status.includes('待复查，未自动提交'):v.state?.submittedSheet?.received,36);
    const calls=await w.evaluate(()=>self.calls);
    assert.equal(calls.length,8);
    assert(calls.every((c,i)=>c.paid===(i%2===0) && c.png && c.guide && c.exponent && !c.private && (!c.paid || c.deep)));
    assert.equal(state.counts.random||0,0);
    assert.equal(state.counts.reviewed,conflict?3:4);
    assert.equal(state.counts.checked,conflict?3:4);
    assert.deepEqual(await page.evaluate(()=>window.sent),conflict?[]:[['0','5','4','6','C']]);
    if (conflict) {
      assert.equal(await page.locator('input').first().inputValue(),'');
      assert.match(JSON.stringify(state.logs),/转写不一致/);
    }
    await send('stop');
    console.log('PASS',conflict?'different readings, same value, held':'four corrections and one form submission');
  }
  if (process.argv.includes('--long')) {
    await page.goto(site+'/work');
    await page.evaluate(()=>{
      document.body.innerHTML='<form><fieldset><legend>请单选</legend>'+
        '<label><input type=radio name=q value=A>选项一</label><label><input type=radio name=q value=B>选项二</label>'+
        '</fieldset><button type=button>提交</button></form>';
      window.sent=0;
      document.querySelector('button').onclick=()=>{
        window.sent++;
        document.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
      };
    });
    await send('save',{...await send('settings'),threshold:30,bankText:''});
    await w.evaluate(()=>{
      self.calls=[];
      self.fetch=async (url,opts)=>{
        const content='{"answers":["B"]}';
        self.calls.push(Date.now());
        if (!JSON.parse(opts.body).stream) return Response.json({choices:[{message:{content}}]});
        const chunk=JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}],
          usage:{prompt_tokens:110,completion_tokens:90}});
        return new Response(new ReadableStream({start(controller){
          const send=s=>controller.enqueue(new TextEncoder().encode(s));
          send(': started\n\n');
          const timer=setTimeout(()=>{send('data: '+chunk+'\n\ndata: [DONE]\n\n');controller.close();},62000);
          opts.signal.addEventListener('abort',()=>{clearTimeout(timer);controller.error(Error('cancelled'));});
        }}),{headers:{'Content-Type':'text/event-stream'}});
      };
    });
    const before=(await send('view')).reports;
    await send('start',{tab});
    const v=await view(v=>v.state?.submittedSheet?.received,86);
    assert.equal(v.state.counts.reviewed,1);
    assert.equal(v.reports,before);
    assert.equal(await page.evaluate(()=>window.sent),1);
    const calls=await w.evaluate(()=>self.calls);
    assert.equal(calls.length,2);
    assert(calls[1]-calls[0]>=61000);
    await send('stop');
    console.log('PASS 62s stream, 30s watchdog, 2 calls, no duplicate page action or false stall');
  }
  await panel.locator('#strictReview').uncheck();
  await panel.locator('#randomFallback:enabled').waitFor();
  assert.equal((await send('settings')).randomFallback,true);
};
