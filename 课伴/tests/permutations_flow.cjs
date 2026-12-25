// Real browser, local page, synthetic image inputs and mock replies only.
const assert=require('node:assert/strict');
function build() {
  const formula=text=>{
    const el=document.createElement('canvas');
    el.width=180;el.height=44;
    const ctx=el.getContext('2d');
    ctx.font='24px serif';ctx.fillText(text,3,30);
    return '<img src="'+el.toDataURL()+'">';
  };
  const rows=[
    ['单选','尾屎(24153),(25314),(43251),(34251)中屑尾屎屏个屐为( ).',['1','2','3','4']],
    ['多选','设'+formula('n ≥ 2')+'，屡尾屎'+formula('n(n-1)…21')+'屑屐尾屎的層件屑?', ['n=4k','n=4k+1','n=4k+2','n=4k+3']],
    ['填空','尾屎451326的履履屏屐____.',1],
    ['填空','若尾屎'+formula('1274j56k9')+'屉屐尾屎,屡'+formula('j =')+'___, '+formula('k =')+'___.',2],
    ['单选','设'+formula('i1 i2 … in')+'屉'+formula('1,2,…,n')+'屏一个尾屎,屡履履数屐'+formula('s')+
      ',屡尾屎'+formula('in … i1')+'屏履履数屐( ).',['s','n-s','n(n-1)/2-s','n(n+1)/2-s'].map(formula)],
    ['判断','考察曦性曙曚组'+formula('u + v = 1')+'其中曇曖曗成立',['正确','错误']],
    ['单选','新题型中偶发的字符燊',['样例燊','备用燊']]
  ];
  document.body.innerHTML='<aside>PRIVATE</aside><form><div class="mark_info">题量：7 满分：35</div>'+
    rows.map(([type,stem,options],i)=>{
      const controls=Array.isArray(options)?options.map((text,k)=>'<label><input type="'+(type==='多选'?'checkbox':'radio')+
        '" name="q'+i+'" value="'+'ABCD'[k]+'">'+'ABCD'[k]+' '+text+'</label>').join(''):
        Array.from({length:options},(_,j)=>'<label>第'+(j+1)+'空：<input type=text name="q'+i+'"></label>').join('');
      return '<div class="mark_item"><div class="mark_name">'+(i+1)+'【'+type+'题】'+stem+'（5.0分）</div>'+controls+'</div>';
    }).join('')+'<button type=button>提交</button></form>';
  window.sent=[];
  document.querySelector('button').onclick=()=>{
    window.sent.push([...new FormData(document.forms[0]).values()]);
    document.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
  };
  return Promise.all([...document.images].map(img=>img.decode()));
}
module.exports=async({page,site,tab,w,send,view})=>{
  await page.goto(site+'/work');
  await page.evaluate(build);
  assert.equal(await send('save',{...await send('settings'),bankText:'',provider:'domestic',choiceImages:true,
    questionImages:true,screenshots:false,zhipuKey:'FAKE-FREE-TEST'}),true);
  await send('answerAI',{enabled:true,randomFallback:true});
  await w.evaluate(()=>{
    self.calls=[];
    const answers=[
      {answers:['C'],check:{goal:'countEven'}},
      {answers:['ACD'],check:{goal:'descOdd'}},
      {answers:['000000'],check:{goal:'inv'}},
      {answers:[0,8],check:{goal:'fillOdd',seq:'1274j56k9',order:'jk'}},
      {answers:['D'],check:{goal:'reverse',options:['s','n-s','n(n-1)/2-s','n(n+1)/2-s']}},
      {answers:['A']},{answers:['B']}
    ];
    self.fetch=async(url,opts)=>{
      const body=JSON.parse(opts.body),content=body.messages[1].content;
      const data=JSON.parse(Array.isArray(content)?content[0].text:content);
      const response=answers[self.calls.length];
      self.calls.push({data,bytes:content[1]?.image_url?.url?.length||0,guide:body.messages[0].content});
      return Response.json({choices:[{message:{content:JSON.stringify(response)}}]});
    };
  });
  await send('start',{tab});
  const {state}=await view(v=>v.state?.submittedSheet?.received,36);
  const calls=await w.evaluate(()=>self.calls);
  assert.equal(calls.length,7);
  assert(calls.slice(0,6).every(x=>x.data.题目==='题干见配图上方' && x.bytes>1200));
  assert.deepEqual(calls[0].data.题干可读数字串,['24153','25314','43251','34251']);
  assert.deepEqual(calls[2].data.题干可读数字串,['451326']);
  assert.match(calls[1].guide,/descOdd/);
  assert.doesNotMatch(JSON.stringify(calls),/屎|履|曚|PRIVATE|FAKE/);
  const logs=state.logs.map(row=>row.line).join('\n');
  assert.doesNotMatch(logs,/屎|履|燊|曚|PRIVATE|FAKE|000000/);
  assert.equal(logs.match(/排列验算修正/g)?.length,5);
  assert.equal(state.counts.random??0,0);
  assert.equal(state.counts.checked,5);
  assert.doesNotMatch(logs,/随机补选/);
  assert.deepEqual(await page.evaluate(()=>window.sent),[['B','C','D','7','3','8','C','A','B']]);
  await send('stop');
  console.log('PASS two CJK ranges, no raw labels, 5 simulated mistakes corrected, 7 calls, one submit');
};
