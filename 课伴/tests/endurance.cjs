// Real extension + simulated website and elapsed time. No course data or provider calls.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const src=path.resolve(__dirname,'../extension');
const out=path.resolve(__dirname,'../03 过程/0.10.1-continuity');
fs.mkdirSync(out,{recursive:true});
process.env.TMP=process.env.TEMP=out;
const chrome=process.argv.includes('--chrome');
const exe=chrome?path.join(process.env.LOCALAPPDATA,'Google/Chrome/Application/chrome.exe'):
  path.join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe');
const site='https://course.chaoxing.com';
const seed=Number(process.env.KUBAN_SEED||101);
let random=seed;
const rnd=n=>Math.floor(((random=(Math.imul(random,1664525)+1013904223)>>>0)/4294967296)*n);
const plans=[];
for(let i=0;i<6;i++){
  const types=['media','media','offline','receipt','child'];
  while(types.length)plans.push({type:types.splice(rnd(types.length),1)[0],delay:50+rnd(90),at:100+rnd(300)});
}
// The host marks completion only after elapsed playback, a real submit click
// with a delayed website response, or the failed iframe being reloaded.
function setup(plans) {
  window.events=[];window.completions=[];window.submits=0;window.wrong=0;
  window.visits=[];window.confirmed=0;window.outage=false;
  const row=i=>'<div class="posCatalog_select" data-chapterid="'+i+'" data-remaining="1">'+
    '<button class="posCatalog_name" type="button" data-i="'+i+'">第 '+(i+1)+' 节</button></div>';
  document.body.innerHTML='<div id="coursetree">'+row(0)+
    '<button aria-expanded="false" aria-controls="late" id="expand">展开章节</button><div hidden id="late"></div>'+
    '<details><summary>后半部分</summary>'+plans.slice(15).map((_,i)=>row(i+15)).join('')+'</details></div><main></main>';
  const get=i=>document.querySelector('[data-chapterid="'+i+'"]');
  const main=document.querySelector('main');
  document.querySelector('#expand').onclick=e=>{
    events.push('expanded');
    e.currentTarget.setAttribute('aria-expanded','true');
    setTimeout(()=>{const el=document.querySelector('#late');el.hidden=false;
      el.innerHTML=plans.slice(1,15).map((_,i)=>row(i+1)).join('');},1100);
  };
  function done(){
    get(window.index).dataset.remaining='0';
    completions.push(window.index);
    main.innerHTML='<i data-task-state="done">已完成</i>'+
      (window.plan.type==='receipt'?'<div role="status">提交成功</div><div>本次成绩 10 分</div>':'');
  }
  function open(i) {
    if(visits.length && !completions.includes(index))wrong++;
    visits.push(i);
    document.querySelector('.posCatalog_active')?.classList.remove('posCatalog_active');
    get(i).classList.add('posCatalog_active');
    window.index=i;window.plan=plans[i];window.elapsed=0;window.outage=false;
    history.replaceState(null,'','?courseId=71&chapterId='+(i+1));
    main.innerHTML='<i data-task-state="pending">任务点</i>';
    if(plan.type==='child') {
      main.insertAdjacentHTML('beforeend','<iframe src="/resource?i='+i+'"></iframe>');
    } else if(plan.type==='receipt') {
      main.insertAdjacentHTML('beforeend','<form><div class="mark_item"><div class="mark_name">填空题 第1题___</div>第1空<input value="已有"></div>'+
        '<button type="button">提交</button></form>');
      main.querySelector('button').onclick=()=>{
        submits++;
        document.body.insertAdjacentHTML('beforeend','<div class="modal">确认提交吗？<button>确认提交</button></div>');
        document.querySelector('.modal button').onclick=()=>{
          confirmed++;document.querySelector('.modal').remove();
          setTimeout(done,plan.delay*1000);
        };
      };
    } else {
      const v=document.createElement('video');
      v.controls=true;
      v.dataset.seconds='0';
      main.append(v);
      let last=Date.now();
      const timer=setInterval(()=>{
        const step=(Date.now()-last)/1000;last=Date.now();
        if(!navigator.onLine)return;
        elapsed+=step;v.dataset.seconds=String(elapsed);
        if(elapsed>=900){clearInterval(timer);done();}
      },5000);
    }
  }
  document.querySelector('#coursetree').addEventListener('click',e=>{
    if(e.target.dataset.i!=null)open(Number(e.target.dataset.i));
  });
  addEventListener('message',e=>{
    if(e.source===main.querySelector('iframe')?.contentWindow && e.data==='recovered')done();
  });
  open(0);
}

async function run(){
  const ctx=await chromium.launchPersistentContext('',{executablePath:exe,headless:true,
    ignoreDefaultArgs:['--disable-extensions'],args:chrome?['--enable-unsafe-extension-debugging']:
      ['--disable-extensions-except='+src,'--load-extension='+src]});
  try {
    if(chrome)await (await ctx.browser().newBrowserCDPSession()).send('Extensions.loadUnpacked',{path:src});
    const own=w=>w.url().endsWith('/worker.js');
    const w=ctx.serviceWorkers().find(own)||await ctx.waitForEvent('serviceworker',{predicate:own,timeout:10000});
    const page=await ctx.newPage(),panel=await ctx.newPage(),errors=[],loads={};
    let roots=0;
    for(const p of [page,panel])p.on('pageerror',e=>errors.push(String(e)));
    await ctx.route(/^https?:\/\//,r=>{
      const u=new URL(r.request().url());
      if(u.origin!==site)return r.abort();
      const i=u.searchParams.get('i');
      let body='<main>课程加载中</main>';
      if(u.pathname==='/resource'){
        loads[i]=(loads[i]||0)+1;
        body=loads[i]===1?'<section class="load-error">课件加载失败</section>':
          '<p>已恢复</p><script>parent.postMessage("recovered",location.origin)</script>';
      } else if(u.pathname==='/mycourse/studentstudy')roots++;
      else if(u.pathname==='/cascade'){
        roots++;
        body=roots===1?'<i data-task-state="pending">文档</i><iframe src="/permanent"></iframe>':'<p id="recovered">已恢复</p>';
      } else if (u.pathname==='/permanent'){
        loads.permanent=(loads.permanent||0)+1;
        body='<div class="load-error">页面加载失败</div>';
      } else if (u.pathname==='/protected'){
        roots++;
        body='<i data-task-state="pending">文档</i><div class="load-error">加载失败</div><iframe hidden srcdoc="<textarea>草稿</textarea>"></iframe>';
      }
      else if(u.pathname==='/failed')body=++roots===1?'<div class="load-error">页面加载失败</div><i data-task-state="pending">任务</i>':
        '<i data-task-state="done">任务点已完成</i><p id="recovered">重新加载完成</p>';
      return r.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><body>'+body});
    });
    const base=w.url().replace('worker.js','');
    await panel.goto(base+'panel.html');
    await panel.locator('#playback:enabled').waitFor({timeout:5000});
    const send=(type,args={})=>panel.evaluate(async m=>{
      const r=await chrome.runtime.sendMessage(m);if(r?.error)throw Error(r.error);return r;
    },{type,...args});
    await send('save',{...await send('settings'),threshold:30,online:false,screenshots:false,skipStuck:true,bankText:''});
    await send('playback',{motion:false,autoRead:true,readSeconds:2,speedLimit:0});
    const epoch=Date.now();
    await page.clock.install({time:epoch});
    await page.clock.pauseAt(epoch+1000);
    await page.goto(site+'/mycourse/studentstudy?courseId=71&chapterId=1');
    await page.evaluate(setup,plans);
    const tab=await panel.evaluate(async()=>(await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id);
    await w.evaluate(t=>{self.testNow=t;Date.now=()=>self.testNow;},epoch+1000);
    let seconds=0,pulses=0,outages=0,last=-1;
    const tick=async dt=>{
      seconds+=dt;pulses++;
      await page.clock.fastForward(dt*1000);
      await w.evaluate(async({dt,tab})=>{
        self.testNow+=dt*1000;
        await chrome.scripting.executeScript({target:{tabId:tab,frameIds:[0]},
          func:()=>{
            // Native media clocks ignore Playwright's clock. Expose the synthetic
            // player in the extension's isolated world, using the shared DOM.
            const v=document.querySelector('video[data-seconds]');
            if(v && !Object.hasOwn(v,'currentTime'))Object.defineProperties(v,{
              currentTime:{get:()=>Number(v.dataset.seconds)},duration:{value:900},
              paused:{value:false},readyState:{value:4}
            });
            return chrome.runtime.sendMessage({type:'pulse'});
          }});
      },{dt,tab});
    };
    await send('start',{tab});
    console.log('seed',seed,'browser',chrome?'Chrome':'Edge','simulated seconds per pulse 4-20');
    let state,active=true,stuck=0;
    for(let n=0;n<2400 && active;n++){
      const data=await page.evaluate(()=>window.visits && ({i:index,elapsed,done:completions.includes(index),wrong,opened:events.length}));
      if(!data)throw Error('lost lesson at '+last+' roots '+roots+' children '+JSON.stringify(loads)+' '+JSON.stringify(state.logs.slice(-12)));
      assert.equal(data.wrong,0,'left a page before completion');
      if(last!==data.i){last=data.i;stuck=0;console.log('section',last+1,plans[last].type,'elapsed',seconds);}
      if(++stuck>100)throw Error('stuck at '+last+' '+JSON.stringify(state.logs.slice(-6)));
      const plan=plans[data.i];
      if(plan.type==='offline' && data.elapsed>=plan.at && !data.done && !await page.evaluate(()=>outage)){
        await page.evaluate(()=>window.outage=true);
        await ctx.setOffline(true);await tick(4);
        assert((await send('view')).state.outage);
        await tick(plan.delay);await ctx.setOffline(false);outages++;
        await tick(4);await tick(4);
      }
      await tick(!data.done && ['media','offline'].includes(plan.type)?20:4);
      const v=await send('view');state=v.state;active=v.run.active;
      if(!data.i && stuck===4)assert.equal(await page.evaluate(()=>events.length),1,'missing folded catalog expansion');
    }
    const stats=await page.evaluate(()=>({submits,confirmed,wrong,visits,completions,events}));
    assert(!active && state.finished && state.checklist.complete,JSON.stringify({stats,logs:state.logs.slice(-8)}));
    assert.equal(state.checklist.verified,plans.length);
    assert.deepEqual(stats.visits,plans.map((_,i)=>i));
    assert.deepEqual(stats.completions,stats.visits);
    assert.equal(stats.submits,6);assert.equal(stats.confirmed,6);
    assert.equal(stats.wrong,0);assert.equal(outages,6);assert.equal(state.counts.reconnects,6);
    assert.equal(roots,1);
    assert.deepEqual(Object.values(loads),Array(6).fill(2));
    assert(seconds>=4*3600);
    await panel.reload();
    await panel.locator('#history > summary').click();
    await panel.locator('#completionList li').first().waitFor({state:'attached',timeout:4000}).catch(async e=>{
      console.error('panel',errors,await panel.locator('#message').textContent(),await panel.locator('#status').textContent(),
        (await send('view')).state.checklist.items.length);throw e;
    });
    assert.equal(await panel.locator('#completionList li').count(),plans.length);
    const [download]=await Promise.all([panel.waitForEvent('download',{timeout:5000}),panel.locator('#exportList').click()]);
    const text=fs.readFileSync(await download.path(),'utf8');
    assert.match(text,/已确认 30 节/);
    assert(!/https|chaoxing|courseId|已有/.test(text));
    console.log('PASS',JSON.stringify({seconds,pulses,outages,sections:stats.visits.length,receipts:stats.confirmed,childRepairs:Object.keys(loads).length}));
    await send('stop');
    roots=0;
    await page.goto(site+'/failed?courseId=72');
    await send('start',{tab});
    for(let i=0;i<35 && roots<2;i++)await tick(5);
    await page.locator('#recovered').waitFor({timeout:4000});
    await send('stop');assert.equal(roots,2);
    assert.deepEqual(errors,[]);
    console.log('PASS safe top-level recovery');
    roots=0;
    await page.goto(site+'/cascade?courseId=73');
    await send('start',{tab});
    for(let i=0;i<40 && roots<2;i++)await tick(5);
    await page.locator('#recovered').waitFor({timeout:4000});
    await send('stop');
    assert.deepEqual([roots,loads.permanent],[2,2]);
    console.log('PASS one failed child retry before a single parent reload');
    roots=0;
    await page.goto(site+'/protected?courseId=74');
    await send('start',{tab});
    for(let i=0;i<29;i++)await tick(5);
    await send('stop');assert.equal(roots,1,'must not refresh over a hidden frame');
    console.log('PASS hidden draft protected');
    for(const delay of [11000,null]){
      await page.goto(site+'/lazy?courseId='+(delay?75:76));
      await page.evaluate(delay=>{
        document.body.innerHTML='<div id="coursetree"><div data-chapterid="a" data-remaining="0" class="posCatalog_select posCatalog_active">A</div>'+
          '<button aria-controls="extra" aria-expanded="false">展开</button><div id="extra"></div></div>';
        document.querySelector('button').onclick=e=>{
          e.target.setAttribute('aria-expanded','true');
          if(delay)setTimeout(()=>document.getElementById('extra').innerHTML=
            '<div data-chapterid="b" data-remaining="1" class="posCatalog_select locked">B</div>',delay);
        };
      },delay);
      await send('start',{tab});
      for(let i=0;i<36;i++){await tick(3);if(!(await send('view')).run.active)break;}
      const list=(await send('view')).state.checklist;
      assert(list && !list.complete,JSON.stringify(list));
      if(delay)assert.equal(list.locked,1);else assert.equal(list.inaccessible,1);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS delayed and unresponsive catalog groups never cause false completion');
    await page.goto(site+'/loop?courseId=77&chapterId=1');
    await page.evaluate(()=>{
      window.hops=0;
      document.body.innerHTML='<i data-task-state="done">完成</i><button class="nextChapter">下一节</button>';
      document.querySelector('button').onclick=()=>{
        history.replaceState(null,'','?courseId=77&chapterId='+(++hops%2+1));
      };
    });
    await send('start',{tab});
    for(let i=0;i<30;i++){
      await tick(4);
      if((await send('view')).state.counts.loops)break;
    }
    const hops=await page.evaluate(()=>hops);
    assert(hops>=6 && hops<=8,'expected cycle detection, got '+hops);
    for(let i=0;i<8;i++)await tick(4);
    assert.equal(await page.evaluate(()=>hops),hops);
    await send('stop');
    console.log('PASS repeated A/B navigation throttled');
    await page.goto(site+'/reconnect?courseId=78');
    await page.evaluate(()=>{
      window.retries=0;
      document.body.innerHTML='<i data-task-state="pending">课件</i><div class="video-player"><button>点击重试</button></div>';
      document.querySelector('button').onclick=()=>{
        retries++;document.querySelector('iframe')?.remove();document.querySelector('button').remove();
      };
    });
    await send('start',{tab});await tick(2);
    await ctx.setOffline(true);await tick(4);
    await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<iframe src="https://missing.invalid/document"></iframe>'));
    await ctx.setOffline(false);
    // The native online event can already own the scan. Its isolated-frame
    // probe waits 700 real ms; do not fast-forward the worker's timeout over it.
    await tick(2);
    for(let i=0;i<45 && !(await send('view')).state.outage?.probing;i++)
      await new Promise(resolve=>setTimeout(resolve,100));
    assert((await send('view')).state.scanInfo.missing>0);
    for(let i=0;i<14;i++){
      await tick(5);
      if((await send('view')).state.counts.reconnects)break;
    }
    assert.equal(await page.evaluate(()=>retries),1);
    assert.equal((await send('view')).state.counts.reconnects,1);
    await send('stop');assert.deepEqual(errors,[]);
    console.log('PASS reconnect with a missing child resumes after safe resource retry');
  } finally {await ctx.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
