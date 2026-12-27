/* From 课伴/03 过程: node ../tests/ai_chrome.cjs. Uses a temporary profile
   and a disposable copy for toolbar capture permission. Never connects to a provider. */
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'));
const src=path.resolve(__dirname,'../extension');
const site='https://course.chaoxing.com';
const other='https://lesson.chaoxing.com';
const edge=process.argv.includes('--edge');
const flow=['guards','quiz','release','fixes','stability','mixed','formula','sections','report61','accuracy','permutations','review','fallback','continuity'].find(name=>process.argv.includes('--'+name));
const background=process.argv.includes('--background') || !!flow;
const domestic=process.argv.includes('--domestic');
const chromeExe=edge?path.join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'):
  path.join(process.env.LOCALAPPDATA,'Google/Chrome/Application/chrome.exe');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const testHTML='<!doctype html><body style="background:#cdf"><h1>模拟课程</h1><div id="point" data-task-state="pending">任务点</div>'+
  '<div class="video-player"><button onclick="document.querySelector(&quot;#point&quot;).dataset.taskState=&quot;done&quot;;this.remove()">点击重试</button></div>';
const broken='<div data-task-state="pending">未完成</div><a class="nextChapter" href="/next">下一节</a>';
const root=path.resolve(__dirname,'../03 过程');
fs.mkdirSync(root,{recursive:true});
process.env.TEMP=process.env.TMP=root;
async function run() {
  const folder=fs.mkdtempSync(path.join(root,'test-bundle-'));
  assert.equal(path.dirname(path.resolve(folder)),root);
  const bundle=path.join(folder,'extension');
  fs.cpSync(src,bundle,{recursive:true});
  const manifest=JSON.parse(fs.readFileSync(path.join(bundle,'manifest.json'),'utf8'));
  assert(!manifest.host_permissions.includes('<all_urls>'));
  if (!background) {
    manifest.host_permissions.push('<all_urls>');
    fs.writeFileSync(path.join(bundle,'manifest.json'),JSON.stringify(manifest));
  }
  const c=await chromium.launchPersistentContext('',{executablePath:chromeExe,headless:true,
    ignoreDefaultArgs:['--disable-extensions'],args:edge?['--load-extension='+bundle,'--disable-extensions-except='+bundle]:['--enable-unsafe-extension-debugging']});
  try {
    let extensionId;
    if (!edge) {
      const session=await c.browser().newBrowserCDPSession();
      extensionId=(await session.send('Extensions.loadUnpacked',{path:bundle})).id;
    }
    const isOurs=w=>w.url().endsWith('/worker.js') && (!extensionId || w.url().includes(extensionId));
    const w=c.serviceWorkers().find(isOurs)||await c.waitForEvent('serviceworker',{predicate:isOurs,timeout:7000});
    const id=new URL(w.url()).host;
    console.log(edge?'Edge':'Chrome',c.browser().version(),manifest.version,background?'background (release permissions)':'foreground');
    const base='chrome-extension://'+id+'/';
    const errors=[];
    await c.route('https://**/*',route=>{
      const u=new URL(route.request().url());
      if (![site,other].includes(u.origin))return route.abort();
      const body=u.pathname==='/next'?'<p>下一课节</p>':u.pathname==='/broken'?broken:testHTML;
      return route.fulfill({contentType:'text/html;charset=utf-8',body});
    });
    await w.evaluate(()=>{
      self.calls=[];self.mode='success';
      self.fetch=async(url,options)=>{
        if(url!=='https://openrouter.ai/api/v1/chat/completions')throw Error('Unexpected request');
        const body=JSON.parse(options.body);
        const content=body.messages[1].content;
        const vision=Array.isArray(content);
        const prompt=vision?content[0].text:content;
        const isTest=prompt.startsWith('Synthetic');
        self.calls.push({vision,isTest,model:body.model,trail:!isTest && JSON.parse(prompt).recent.length,
          leaked:prompt.includes('PRIVATE') || prompt.includes('chaoxing') || prompt.includes('FAKE'),
          image:vision && content[1].image_url.url.startsWith('data:image/jpeg;base64,')});
        if (self.mode==='hang') return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('timeout'))));
        const answer=isTest?{action:'play',cause:'paused'}:{action:'retryResource',cause:'failed',backup:'locate'};
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}]}),{status:200});
      };
    });
    const page=await c.newPage(),panel=await c.newPage(),desk=await c.newPage();
    for(const p of [page,panel,desk])p.on('pageerror',e=>errors.push(String(e)));
    await page.goto(site+'/failure?token=PRIVATE');
    const tab=await w.evaluate(async()=> (await chrome.tabs.query({url:'https://course.chaoxing.com/*'}))[0].id);
    await panel.goto(base+'panel.html');
    await panel.locator('#playback:enabled').waitFor({timeout:5000});
    const send=(type,fields={})=>panel.evaluate(m=>chrome.runtime.sendMessage(m),{type,...fields});
    const view=async(predicate,seconds=12)=>{
      let state;
      const end=Date.now()+seconds*1000;
      do {
        state=await send('view');
        if (predicate(state))return state;
        await pause(200);
      } while(Date.now()<end);
      throw Error('Timeout '+JSON.stringify(state?.state?.logs?.slice(-8)));
    };
    const start=async()=>{
      await (background?panel:page).bringToFront();
      assert.equal(await send('start',{tab}),true);
      // Starting a session now creates its timer before the first scan.
      // Age only the completed first scan so its final save cannot erase the test clock.
      await view(v=>v.state?.watch?.since && v.state?.lesson);
      await w.evaluate(async()=>{
        const key='state.'+(await chrome.storage.local.get('run')).run.token;
        const state=(await chrome.storage.local.get(key))[key];
        state.watch.since-=190000;
        await chrome.storage.local.set({[key]:state});
      });
    };
    await panel.locator('summary').last().click();
    if (flow) {
      await require('./'+flow+'_flow.cjs')({page,panel,desk,base,w,tab,site,send,view,root,edge});
      assert.deepEqual(errors,[]);
      return;
    }
    if (domestic) {
      await w.evaluate(()=>{
        self.fetch=async (url,options)=>{
          const body=JSON.parse(options.body),paid=body.model==='deepseek-flash';
          const data=body.messages[1].content,photo=Array.isArray(data);
          const prompt=photo?data[0].text:data,test=prompt.startsWith('Synthetic');
          const safe=url===(paid?'https://api.deepseek.com/chat/completions':'https://open.bigmodel.cn/api/paas/v4/chat/completions')
            && options.headers.Authorization==='Bearer '+(paid?'FAKE-PAID-TEST':'FAKE-FREE-TEST') &&
            !/PRIVATE|FAKE|chaoxing/.test(prompt) && body.thinking.type==='disabled' &&
            (paid || body.model==='glm-4.6v-flash');
          self.calls.push({paid,test,photo,safe});
          if (self.mode==='hang') return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('timeout'))));
          if (self.mode==='unpaid' && paid) return new Response('',{status:402});
          const answer=test?{action:'play'}:paid?{action:'locate',cause:'pending'}:{action:'retryResource',cause:'failed'};
          return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}],
            usage:{prompt_tokens:1100,completion_tokens:25}}));
        };
      });
      const creds={deepseekKey:'FAKE-PAID-TEST',zhipuKey:'FAKE-FREE-TEST'};
      const choose=async fields=>assert.equal(await send('save',{...await send('settings'),bankText:'',...fields}),true);
      assert.equal(await panel.locator('#dailyLimit').inputValue(),'0.10');
      assert.equal(await panel.locator('#faultCalls').inputValue(),'1');
      if (background) {
        await choose({...creds,shareImage:true});
        for (const service of ['deepseek','zhipu']) assert.equal((await send('testService',{service})).ok,true);
      } else {
        for (const [k,v] of Object.entries(creds)) await panel.locator('#'+k).fill(v);
        assert.equal(await panel.locator('#shareImage').isChecked(),false);
        await panel.locator('#shareImage').check();
        await panel.locator('.advisor .primary').click();
        await panel.locator('#testResult[data-ok=true]').waitFor({timeout:4000});
        for (const name of ['deepseek','zhipu']) {
          await panel.locator('#test_'+name).click();
          await panel.locator('#testResult[data-ok=true]').waitFor({timeout:4000});
        }
        await panel.reload();
        await panel.locator('#playback:enabled').waitFor();
        await panel.locator('summary').last().click();
        assert.equal(await panel.locator('#deepseekKey').inputValue(),'');
        assert.equal(await panel.locator('#shareImage').isChecked(),true);
        if (!edge) await panel.locator('.advisor').screenshot({path:path.join(root,'provider-panel.png')});
        assert(await panel.evaluate(()=>document.body.scrollWidth<=360));
      }
      assert.equal((await send('view')).budget.used,2400);
      assert.equal((await send('settings')).hasDeepseek,true);
      assert.doesNotMatch(JSON.stringify(await send('settings')),/FAKE/);
      assert(!await w.evaluate(async()=>JSON.stringify(await chrome.storage.local.get(null)).includes('FAKE')));
      console.log('PASS masked keys, encrypted local settings and two isolated connection checks');
      await start();
      const first=await view(v=>v.state?.logs.some(row=>row.line.includes('已记住本次办法')),25);
      assert.equal(first.budget.used,4800);
      assert.equal(first.budget.calls,2);
      assert(first.state.logs.some(row=>row.line.includes('调用已达上限')));
      assert.equal(first.state.skipped.length,0);
      assert.doesNotMatch(JSON.stringify(first),/FAKE|data:image/);
      const events=await w.evaluate(()=>self.calls);
      assert.deepEqual(events.map(i=>i.paid),[true,false,true,false]);
      assert(events.every(e=>e.safe));
      assert.equal(events[2].photo,!background);
      assert.equal(events[3].photo,!background);
      await send('stop');
      await desk.goto(base+'desk.html');
      await desk.locator('#diagnosis').waitFor({timeout:4000});
      assert.match(await desk.locator('#diagnosis').innerText(),/智谱/);
      console.log('PASS failed DeepSeek action, per-incident limit and automatic GLM recovery');
      if (!background) {
        await panel.locator('#dailyLimit').fill('0');
        await panel.locator('#faultCalls').selectOption('2');
        await panel.locator('.advisor .primary').click();
        await panel.locator('#testResult[data-ok=true]').waitFor({timeout:3000});
        assert.equal((await send('settings')).faultCalls,2);
      } else await choose({dailyCents:0,faultCalls:2});
      assert.equal((await send('testService',{service:'deepseek'})).ok,false);
      await page.goto(other+'/failure');
      await start();
      const free=await view(v=>v.state?.logs.some(row=>row.line.includes('已记住本次办法')));
      assert.equal(free.budget.calls,2);
      assert.equal(await w.evaluate(()=>self.calls.length),5);
      assert.equal(await w.evaluate(()=>self.calls.at(-1).paid),false);
      await send('stop');
      console.log('PASS zero budget blocks paid connections and automatically chooses GLM');
      await choose({dailyCents:10,faultCalls:1});
      await w.evaluate(async()=>{
        for (const k of Object.keys(await chrome.storage.local.get(null))) if (k.startsWith('recovery.')) await chrome.storage.local.remove(k);
        self.mode='hang';
      });
      await page.goto(other+'/broken');
      await start();
      const ended=await view(v=>v.state?.skipped?.length===1,48);
      assert.equal(page.url(),other+'/next');
      assert(ended.budget.used>4800);
      assert.deepEqual(await w.evaluate(()=>self.calls.slice(5).map(e=>e.paid)),[true,false]);
      await send('stop');
      await choose({remove_deepseek:true});
      assert.equal((await send('settings')).hasDeepseek,false);
      assert.equal((await send('settings')).hasZhipu,true);
      assert.deepEqual(errors,[]);
      console.log('PASS both models time out, reservation retained, next lesson reached and removal verified');
      return;
    }
    await panel.locator('#provider').selectOption('router');
    await panel.locator('#routerKey').fill('FAKE-LOCAL-TEST');
    assert.equal(await panel.locator('#shareImage').isChecked(),false);
    await panel.locator('#shareImage').check();
    if (background) {
      // Headless Chrome cannot grant the optional site prompt. Exercise the worker
      // with fake settings and mocked fetch, keeping the release manifest intact.
      const prefs=await send('settings');
      assert.equal((await send('testAI',{key:'FAKE-LOCAL-TEST',vision:true})).ok,true);
      assert.equal((await send('settings')).routerKey,'');
      assert.equal(await send('save',{...prefs,provider:'router',bankText:'',routerKey:'FAKE-LOCAL-TEST',shareImage:true}),true);
    } else {
      await panel.locator('#testAI').click();
      await panel.locator('#testResult[data-ok=true]').waitFor({timeout:9000});
      assert.equal((await send('settings')).routerKey,'');
      await panel.locator('#settings button').click();
      await panel.locator('#message').getByText('设置已保存').waitFor({timeout:4000});
    }
    if (process.env.PREVIEW) await panel.screenshot({path:path.join(root,'panel-check.png'),fullPage:true,clip:undefined});
    assert.equal((await send('settings')).shareImage,true);
    console.log('PASS connection check uses synthetic image, saves only on request');
    await start();
    const first=await view(v=>v.state?.logs?.some(row=>row.line.includes('已记住本次办法')));
    assert.equal(first.state.skipped.length,0);
    const calls=await w.evaluate(()=>self.calls);
    assert.equal(calls.length,2,JSON.stringify(calls));
    assert(calls.every(r=>r.vision===(r.isTest||!background)&&r.vision===r.image&&!r.leaked&&r.model==='openrouter/free'),JSON.stringify(calls));
    assert(calls[0].isTest && calls[1].trail>0);
    assert(!JSON.stringify(first).includes('data:image/'));
    await send('stop');
    await desk.goto(base+'desk.html');
    await desk.locator('#diagnosis').waitFor({timeout:4000});
    const diagnosis=await desk.locator('#diagnosis').innerText();
    assert.equal(diagnosis.includes('截图与运行摘要'),!background);
    console.log('PASS '+(background?'summary without image':'visual diagnosis + activity trace')+', real retry action and progress check');
    await page.goto(site+'/again');
    await start();
    const again=await view(v=>v.state?.logs?.some(row=>row.line.includes('已记住本次办法')));
    assert(again.state.logs.some(r=>r.line.includes('复用本机成功记录')));
    assert.equal(await w.evaluate(()=>self.calls.length),2);
    await send('stop');
    console.log('PASS repeated fault resolves from knowledge with no further model request');
    await page.goto(other+'/broken');
    await w.evaluate(()=>{self.mode='hang';});
    await start();
    const next=await view(v=>v.state?.skipped.length===1,45);
    assert.equal(next.state.counts.lessons,1);
    assert.equal(page.url(),other+'/next');
    assert(next.state.logs.some(r=>/超时/.test(r.line)));
    await send('stop');
    console.log('PASS nonresponsive AI, bounded retries and automatic skip');
    await desk.goto(base+'desk.html#knowledge');
    await desk.locator('.method').first().waitFor({timeout:5000});
    const values=await desk.locator('#metrics strong').allTextContents();
    assert.equal(values[2],'2');assert.equal(values[3],'1');
    assert.equal(await desk.locator('#solutions article').count(),2);
    if(process.env.PREVIEW) await desk.screenshot({path:path.join(root,'knowledge-check.png')});
    desk.once('dialog',d=>d.accept());
    await desk.locator('#clearKnowledge').click();
    await desk.locator('#clearKnowledge:disabled').waitFor({timeout:4000});
    assert.equal((await send('view')).reports,3);
    assert.equal((await send('settings')).hasRouterKey,true);
    assert.equal((await send('settings')).routerKey,'');
    console.log('PASS recovery statistics, knowledge controls and independent reports');
    await page.goto(site+'/refresh');
    await start();
    await view(v=>v.state?.recovery?.pending);
    await page.reload();
    const restored=await view(v=>v.state?.logs?.some(row=>row.line.includes('已记住本次办法')));
    assert(restored.state.logs.some(row=>row.line.includes('丢弃旧建议')));
    await send('stop');
    console.log('PASS discard pending plan on same-URL reload and recover locally');
    assert.deepEqual(errors,[]);
  } finally {
    await c.close();
    if (path.dirname(path.resolve(folder))===root && path.basename(folder).startsWith('test-bundle-')) fs.rmSync(folder,{recursive:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});

