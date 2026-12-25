// Compare the packaged 0.6.5 parser with the current extension on identical local DOMs.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const zip=['','04 历史版本'].map(p=>path.join(root,p,'课伴-0.6.5.zip')).find(p=>fs.existsSync(p));
const baseline=execFileSync('python',['-X','utf8','-c',
  'import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("extension/course.js"))',zip],{encoding:'utf8'});

async function build(layout) {
  let sequence=0;
  function formula() {
    const canvas=document.createElement('canvas');
    canvas.width=87;canvas.height=32;
    const ctx=canvas.getContext('2d');
    ctx.font='18px serif';ctx.fillText('x + '+(++sequence),4,23);
    return '<img alt="公式" src="'+canvas.toDataURL()+'">';
  }
  const title='<div class="mark_name">1【单选题】比较 '+formula()+' 与 '+formula()+'，选出不同项</div>';
  let strip='';
  const options=Array.from('ABCD',(l,i)=>{
    const content='<div class="answer_p">如果 '+Array.from({length:5},formula).join(' ')+' 成立</div>';
    const input='<input id="q'+i+'" name="x" type="radio" value="'+l+'" style="display:none">';
    const label='<label for="q'+i+'">'+l+'</label>';
    const button='<span class="num_option" onclick="document.getElementById(&quot;q'+i+'&quot;).click()">'+l+'</span>';
    if (layout==='ordinary') return '<li><label>'+input+l+content+'</label></li>';
    if (layout==='hidden') return '<div class="answer-row">'+input+button+content+'</div>';
    if (layout==='split') return '<div class="answer-row"><span>'+input+label+'</span>'+content+'</div>';
    if (layout==='contents') return '<li style="display:contents">'+input+label+content+'</li>';
    if (layout==='role') return '<li><span role="radio" aria-checked="false" onclick="this.setAttribute(&quot;aria-checked&quot;,true)"></span>'+button.replace(/ onclick="[^"]+"/,'')+content+'</li>';
    if (layout==='marker') return '<li class="check_answer_pd">'+input+label+content+'</li>';
    if (layout==='placeholder') return '<li>'+input+label+content+'</li>';
    if (layout==='inline') return input+label+content;
    if (layout==='detached') {strip+=input;return '<li>'+label+content+'</li>';}
    if (layout==='keyed') {strip=input+strip;return '<li>'+button+content+'</li>';}
    if (layout==='readonly') return '<li>'+input+label+'<div contenteditable="false">'+content+'</div></li>';
    throw Error('unknown layout');
  }).join('');
  document.body.innerHTML='<form><div class="mark_info">题量: 2　满分:10.0</div><div class="mark_item">'+
    (layout==='placeholder'?'<h3 hidden></h3>':'')+title+'<div hidden>'+strip+'</div><ul class="mark_letter">'+options+'</ul></div>'+
    '<div class="TiMu"><div class="Zy_TItle">2【判断题】第二题</div><label><input name="y" type="radio">正确</label>'+
    '<label><input name="y" type="radio">错误</label></div><input type="hidden" value="PRIVATE">'+
    '<button type="button" onclick="window.submitted++">提交</button></form>';
  window.submitted=0;
  await Promise.all([...document.images].map(img=>img.decode()));
}
module.exports=async({page,site,send,w,tab,view})=>{
  await page.goto(site+'/work');
  await page.evaluate(()=>{window.chrome.runtime={onMessage:{addListener(){}},sendMessage:async()=>({active:false})};});
  await page.addScriptTag({content:baseline});
  const probe=()=>w.evaluate(async tabId=>(await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},
    func:()=>globalThis.courseAssistant.snapshot({},'probe',false)}))[0].result,tab);
  const modes=['ordinary','hidden','contents','role','marker','placeholder','split','detached','inline','readonly','keyed'];
  const baselineOnly=process.argv.includes('--baseline');
  for (const mode of modes) {
    await page.evaluate(build,mode);
    const old=await page.evaluate(()=>window.courseAssistant.snapshot({},'probe',false));
    const item=old.sheet?.issues?.[0];
    console.log('0.6.5',mode,JSON.stringify(item || {row:old.q?.row,images:old.q?.hasPictures}));
    if (['hidden','contents','marker','placeholder','keyed'].includes(mode))
      assert.deepEqual(item,{row:1,type:'单选题',title:true,options:4,pictures:22,fields:0});
    if (baselineOnly) continue;
    const live=await probe();
    assert.equal(live.sheet?.unreadable,0,mode);
    assert.equal(live.q?.row,0,mode);
    assert.equal(live.q?.multi,false);
    assert.match(live.q.stem,/\[图1\].*\[图2\]/);
    assert.equal(live.q.options.length,4);
    for (const [i,option] of live.q.options.entries()) {
      assert.deepEqual(option.match(/\[图\d+\]/g),Array.from({length:5},(_,j)=>'[图'+(3+5*i+j)+']'),mode);
    }
    const result=await w.evaluate(async({tabId,key})=>(await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},
      func:key=>globalThis.courseAssistant.act('answer',{key,indices:[2],attempt:crypto.randomUUID()},'probe'),args:[key]}))[0].result,
      {tabId:tab,key:live.q.key});
    assert.equal(result,'filled',mode);
    if (mode==='keyed') assert.equal(await page.locator('#q2').isChecked(),true);
    assert.equal((await probe()).q?.row,1,mode);
  }
  if (baselineOnly) return;
  console.log('PASS ordered image references and selection verified in',modes.length,'layouts');
  await page.evaluate(build,'keyed');
  await page.evaluate(()=>document.querySelectorAll('.num_option')[1].textContent='C');
  assert.equal((await probe()).sheet?.unreadable,1);
  await page.evaluate(build,'hidden');
  await page.evaluate(()=>document.querySelectorAll('.answer-row')[1].style.display='none');
  const blocked=await probe();
  assert.equal(blocked.sheet.issues[0].reason,'target');
  assert.equal(blocked.sheet.issues[0].option,2);
  assert.equal(blocked.sheet.ready,false);
  await page.evaluate(build,'hidden');
  await page.evaluate(()=>{
    window.confirmed=0;
    document.querySelector('button').addEventListener('click',()=>{
      document.body.insertAdjacentHTML('beforeend','<div role="dialog"><h2>确定要提交本次作业吗？</h2><button>确认提交</button></div>');
      const dialog=document.querySelector('[role="dialog"]');
      dialog.querySelector('button').onclick=()=>{
        window.confirmed++;dialog.remove();
        document.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
      };
    });
  });
  assert.equal(await send('save',{...await send('settings'),bankText:'',provider:'domestic',choiceImages:true,
    screenshots:false,zhipuKey:'FAKE-FREE-TEST'}),true);
  await send('answerAI',{enabled:true,randomFallback:false});
  await w.evaluate(()=>{
    self.requests=[];
    self.fetch=async(url,opts)=>{
      const data=JSON.parse(opts.body).messages[1].content;
      const vision=Array.isArray(data),prompt=vision?data[0].text:data;
      const question=JSON.parse(prompt);
      self.requests.push({prompt,image:vision && data[1].image_url.url.startsWith('data:image/png;base64,')});
      const answers=[question.题型==='判断'?'A':'C'];
      return Response.json({choices:[{message:{content:JSON.stringify({answers})}}]});
    };
  });
  await send('start',{tab});
  await view(v=>v.state?.submittedSheet?.received,26);
  const requests=await w.evaluate(()=>self.requests);
  assert.deepEqual(requests.map(r=>[JSON.parse(r.prompt).题型,r.image]),[['单选',true],['判断',false]]);
  assert.doesNotMatch(JSON.stringify(requests),/PRIVATE|base64|https?:/);
  assert.equal(requests[0].prompt.match(/\[图\d+\]/g).length,22);
  assert.deepEqual(await page.evaluate(()=>[document.querySelector('#q2').checked,window.submitted,window.confirmed]),[true,1,1]);
  assert.equal((await send('view')).state.counts.answers,2);
  await send('stop');
  console.log('PASS hidden B explicitly diagnosed, 22-image quiz processed, both rows filled, single confirmation and receipt');
};
