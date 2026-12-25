// Reconstruct only counts/layouts from report 61. Never load real assignments or credentials.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const archive=['','04 历史版本'].map(p=>path.join(root,p,'课伴-0.6.7.zip')).find(p=>fs.existsSync(p));
const baseline=execFileSync('python',['-X','utf8','-c',
  'import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("extension/course.js"))',archive],{encoding:'utf8'});

async function build(mode) {
  const pic='<canvas width="60" height="18"></canvas>';
  const labels=['A','B','C','D'];
  const group=(type,content)=>'<div class="mark_item"><div class="mark_name">【'+type+'题】测试公式'+
    pic.repeat(type==='单选'?1:content.startsWith('<section')?4:2)+'</div>'+content+'</div>';
  const first=[1,2,3].map(n=>'<section><span>第'+n+'空：</span>'+
    '<textarea hidden></textarea><div role="textbox" style="width:320px;height:40px"></div>'+
    '<div class="edui-editor-iframeholder" '+(mode==='aria'?'aria-hidden="true"':'style="display:none"')+'>'+
    '<iframe id="ueditor_'+n+'" srcdoc="<body><div style=&quot;height:30px&quot; contenteditable=true></div>"></iframe></div></section>').join('');
  const second='第1空：<iframe id="ueditor_4" srcdoc="<body contenteditable=true>"></iframe>';
  const third=labels.map(l=>'<li aria-hidden="true"><label><input style="display:none" type="radio" name="third" value="'+l+'">'+
    '<span>'+l+'</span> 公式 '+pic+'</label></li>').join('');
  const fourth='<div style="display:none">'+labels.slice().reverse().map(l=>'<input type="radio" name="fourth" value="'+l+'">').join('')+
    '</div><div class="custom">'+labels.map(l=>'<section><em>'+l+'</em><p>选项内容 '+l+'</p></section>').join('')+'</div>';
  document.body.innerHTML='<form><p class="mark_info">题量：4 满分：20</p>'+group('填空',first)+group('填空',second)+
    group('单选','<ul>'+third+'</ul>')+group('单选',fourth)+'<button type="button">提交</button></form>';
  window.sent=window.confirmed=0;
  await Promise.all([...document.querySelectorAll('iframe')].map(frame=>new Promise(resolve=>{
    if (frame.contentDocument?.querySelector('[contenteditable]')) resolve();
    else frame.onload=resolve;
  })));
  for (const el of document.querySelectorAll('.custom section')) el.onclick=()=>{
    document.querySelector('input[name=fourth][value='+el.querySelector('em').textContent+']').click();
  };
  for (const group of document.querySelectorAll('section:has(textarea)')) {
    const placeholder=group.querySelector('[role=textbox]');
    const editor=group.querySelector('.edui-editor-iframeholder');
    const inner=group.querySelector('iframe').contentDocument.querySelector('[contenteditable]');
    if (mode==='aria') placeholder.hidden=true;
    if (mode==='lazy') {
      placeholder.onclick=()=>setTimeout(()=>{
        placeholder.hidden=true;
        editor.style.display='block';
      },60);
      inner.onblur=()=>{
        placeholder.textContent=inner.innerText;
        group.querySelector('textarea').value=inner.innerText;
        editor.style.display='none';
        placeholder.hidden=false;
      };
    }
  }
  document.querySelector('button').onclick=()=>{
    window.sent++;
    document.body.insertAdjacentHTML('beforeend','<div class="modal">确认提交？<button>确认提交</button></div>');
    document.querySelector('.modal button').onclick=()=>{
      window.confirmed++;
      document.querySelector('.modal').remove();
      document.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
    };
  };
}
module.exports=async({page,site,tab,send,w,view,desk,base})=>{
  await page.goto(site+'/work');
  await page.evaluate(()=>{window.chrome.runtime={onMessage:{addListener(){}},sendMessage:async()=>({active:false})};});
  await page.addScriptTag({content:baseline});
  assert.equal(await send('save',{...await send('settings'),bankText:'',provider:'domestic',choiceImages:true,questionImages:true,
    screenshots:false,zhipuKey:'FAKE-FREE-TEST'}),true);
  await send('answerAI',{enabled:true,randomFallback:false});
  await w.evaluate(()=>{
    self.calls=[];
    self.fetch=async(url,opts)=>{
      const body=JSON.parse(opts.body),content=body.messages[1].content;
      const q=JSON.parse(Array.isArray(content)?content[0].text:content);
      const images=(JSON.stringify(q).match(/\[图\d+\]/g)||[]).length;
      self.calls.push([q.空数||0,images,!!content[1]?.image_url]);
      const answers=q.空数===3?['11','22','33']:q.空数===1?['44']:images===5?['B']:['D'];
      return Response.json({choices:[{message:{content:JSON.stringify({answers})}}]});
    };
  });
  for (const mode of ['aria','lazy']) {
    await page.evaluate(build,mode);
    const old=await page.evaluate(()=>window.courseAssistant.snapshot({},'test',false));
    assert.equal(old.sheet.count,4);
    assert.equal(old.q.row,1);
    assert.equal(old.probe.fields,1);
    assert.equal(old.probe.images,8);
    assert.deepEqual(old.sheet.issues.map(x=>[x.row,x.fields,x.pictures,x.hidden,x.reason,x.option]),
      [[1,6,4,0,'editor',undefined],[3,0,5,4,'target',1],[4,0,1,4,'target',1]]);
    console.log('0.6.7 reproduces all three failure signatures',mode);
    await w.evaluate(()=>{self.calls=[];});
    await send('start',{tab});
    await view(v=>v.state?.submittedSheet?.received,30);
    const results=await page.evaluate(()=>[
      ...[...document.querySelectorAll('iframe')].map(el=>el.contentDocument.querySelector('[contenteditable]').innerText),
      ...[...document.querySelectorAll('input:checked')].map(el=>el.value),window.sent,window.confirmed]);
    assert.deepEqual(results,['11','22','33','44','B','D',1,1]);
    const calls=await w.evaluate(()=>self.calls);
    assert.deepEqual(calls.sort(),[[3,4,true],[1,2,true],[0,5,true],[0,1,true]].sort());
    assert.equal((await send('view')).state.counts.answers,4);
    await send('stop');
    console.log('PASS 4/4 verified, 4 calls, exactly one submit and confirmation',mode);
  }
  await page.evaluate(build,'blocked');
  await page.evaluate(()=>{
    document.querySelector('textarea').value='PRIVATE-INPUT';
    document.querySelectorAll('li').forEach(el=>el.style.display='none');
    document.querySelector('.custom em').textContent='D';
  });
  await send('start',{tab});
  await view(v=>v.state?.counts.answers===1 && v.state?.revealedIssues?.visits?.[4]);
  const {id}=await send('report',{tab});
  await desk.goto(base+'desk.html#reports');
  const saved=await desk.evaluate(async id=>(await import('./archive.js')).getReport(id),id);
  assert.equal(saved.sample.issues.length,3);
  const [first,third,fourth]=saved.sample.issues;
  assert.deepEqual([first.layout.slots,first.layout.writable,first.layout.editors],[3,0,3]);
  assert.deepEqual([third.layout.painted,fourth.layout.keys],[0,4]);
  assert.doesNotMatch(JSON.stringify(saved),/PRIVATE|FAKE|测试公式|选项内容|https:|base64/);
  await desk.getByText(/已打开 0\/3 个编号空/).first().waitFor({timeout:3500});
  assert.deepEqual(await page.evaluate(()=>[window.sent,window.confirmed,document.querySelector('textarea').value]),[0,0,'PRIVATE-INPUT']);
  await send('stop');
  console.log('PASS dormant editor, CSS-hidden controls, ambiguous letters stay pending; report contains counts only');
};
