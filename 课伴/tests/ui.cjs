// Run against the unpacked extension in a disposable profile, never a course account.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const src=path.resolve(__dirname,'../extension'),out=path.resolve(__dirname,'../03 过程',require('../extension/manifest.json').version);
fs.mkdirSync(out,{recursive:true});
const chrome=process.argv.includes('--chrome');
const exe=chrome?path.join(process.env.LOCALAPPDATA,'Google/Chrome/Application/chrome.exe'):
  path.join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe');
process.env.TMP=process.env.TEMP=out;
// A panel.html tab with a preset viewport cannot test Chromium's popup autosizing.
async function checkToolbar(page,worker,base) {
  await page.goto(base+'desk.html');
  await worker.evaluate(()=>chrome.action.openPopup());
  await page.waitForFunction(()=>chrome.extension.getViews({type:'popup'})[0]?.document.body?.dataset.state);
  const result=await page.evaluate(async()=>{
    const win=chrome.extension.getViews({type:'popup'})[0],doc=win.document;
    await doc.fonts.ready;
    await Promise.all(doc.getAnimations().filter(a=>a.animationName==='enterView').map(a=>a.finished));
    const rect=selector=>doc.querySelector(selector).getBoundingClientRect();
    const sizes={width:rect('body').width,dpr:win.devicePixelRatio,
      separated:rect('.brand span').right<rect('#history summary').left &&
        rect('#history summary').right<rect('#preferences summary').left,
      title:rect('h1').height,status:rect('#status').height,button:rect('#start').height,
      overflow:doc.documentElement.scrollWidth-doc.documentElement.clientWidth};
    win.close();
    return sizes;
  });
  assert(Math.abs(result.width-360)<=1 && result.separated && result.title<35 &&
    result.status<35 && result.button<46 && result.overflow<=1,JSON.stringify(result));
  console.log('PASS toolbar popup',result.width,'CSS px at',result.dpr,'x');
}
async function run() {
  const flags=chrome?['--enable-unsafe-extension-debugging']:['--disable-extensions-except='+src,'--load-extension='+src];
  const ctx=await chromium.launchPersistentContext('',{executablePath:exe,headless:true,
    ignoreDefaultArgs:['--disable-extensions'],args:[...flags,'--screen-info={1920x1080}','--force-device-scale-factor=1.5']});
  try {
    const page=ctx.pages()[0]||await ctx.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(String(e)));
    page.setDefaultTimeout(4500);
    if(chrome) {
      const cdp=await ctx.browser().newBrowserCDPSession();
      await cdp.send('Extensions.loadUnpacked',{path:src});
    }
    const w=ctx.serviceWorkers().find(x=>x.url().endsWith('/worker.js'))||await ctx.waitForEvent('serviceworker',{timeout:10000});
    const base=w.url().replace('worker.js','');
    const el=s=>page.locator(s);
    const running=()=>page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').map(a=>a.animationName||a.transitionProperty));
    const still=async()=>{await page.waitForFunction(()=>!document.getAnimations().some(a=>a.playState==='running'));};
    await page.emulateMedia({reducedMotion:'no-preference'});
    const fit=async()=>assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('body,.view,.card,.group')]
      .filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1).map(e=>[e.id,e.className,e.scrollWidth,e.clientWidth])),[]);
    const shot=async(name,width=360,height=600)=>{
      await fit();
      if(process.argv.includes('--shots')) await page.screenshot({animations:'disabled',path:path.join(out,name+'.png'),clip:{x:0,y:0,width,height}});
    };
    if(!process.argv.includes('--desk')) {
      await checkToolbar(page,w,base);
      if(process.argv.includes('--popup'))return;
      await page.setViewportSize({width:360,height:600});
      // Bind only this popup's display data. Preferences still go to the real worker.
      await page.addInitScript(()=>{
        if(location.pathname!=='/panel.html')return;
        chrome.tabs.query=async()=>[{id:11,url:'https://course.chaoxing.com/work'}];
        const send=chrome.runtime.sendMessage.bind(chrome.runtime);
        window.ui={reports:0,owner:11,budget:{used:0,calls:0}};
        chrome.runtime.sendMessage=async m=>{
          if(m.type==='playback' && window.failPlayback)return {error:'模拟保存失败'};
          return m.type==='view'?structuredClone(window.ui):send(m);
        };
      });
      await page.goto(base+'panel.html');
      await el('#playback:enabled').waitFor();
      assert.equal(await el('#preferences > summary').count(),1,'popup should expose the settings view');
      assert(await el('#start').isEnabled());
      assert(await el('#sports').evaluate(e=>e.getBoundingClientRect().bottom<=600));
      assert(await el('main').evaluate(e=>e.scrollHeight<=e.clientHeight),'idle screen should fit without scrolling');
      await shot('idle');
      assert((await running()).includes('sail'),'the sailboat should float on the lake');
      assert(await page.evaluate(()=>{
        const boat=document.querySelector('.boat');
        const sail=boat.getAnimations().find(a=>a.animationName==='sail');
        const time=sail.currentTime;
        sail.currentTime=0;
        const origin=boat.getBoundingClientRect().left;
        sail.currentTime=sail.effect.getTiming().duration/2;
        const offset=boat.getBoundingClientRect().left-origin;
        sail.currentTime=time;
        return offset>3 && offset<12;
      }),'boat should move within the illustrated lake');
      assert(await el('#taskProgress').isHidden());
      await page.emulateMedia({reducedMotion:'reduce'});
      await still();
      await el('#preferences > summary').click();
      assert.deepEqual(await running(),[]);
      const desk=await ctx.newPage();
      await desk.goto(base+'desk.html');
      assert.equal(await el('html').getAttribute('data-theme'),'glass');
      await page.evaluate(()=>{
        const write=Storage.prototype.setItem;
        Storage.prototype.setItem=function(){Storage.prototype.setItem=write;throw Error('full');};
      });
      await el('input[name=uiTheme][value=night]').click();
      assert(await el('input[name=uiTheme][value=glass]').isChecked());
      assert.match(await el('#message.error').innerText(),/未保存/);
      for(const theme of ['night','celadon','glass']) {
        const radio=el('input[name=uiTheme][value='+theme+']');
        await radio.check();
        await desk.waitForSelector('html[data-theme='+theme+']',{timeout:3000});
        if (process.argv.includes('--shots') && theme==='night') {
          await desk.setViewportSize({width:1152,height:720});
          await desk.screenshot({animations:'disabled',path:path.join(out,'night-tools.png')});
        }
        assert.equal(await el('html').getAttribute('data-theme'),theme);
        assert(await radio.isChecked());
        await shot(theme+'-settings');
        await el('#preferences > summary').press('Escape');
        await page.mouse.click(5,5);
        await shot(theme);
        await page.reload();
        await el('#playback:enabled').waitFor();
        assert.equal(await el('html').getAttribute('data-theme'),theme);
        await el('#preferences > summary').click();
        assert(await radio.isChecked());
      }
      await page.evaluate(()=>{
        const original=Storage.prototype.setItem;
        Storage.prototype.setItem=function(...args){
          Storage.prototype.setItem=original;
          throw new Error('simulated write failure');
        };
      });
      await el('#uiMotion').click();
      assert(await el('#uiMotion').isChecked());
      assert.match(await el('#message.error').innerText(),/未保存/);
      await el('#uiMotion').uncheck();
      assert.equal(await el('#message.error').count(),0);
      await desk.waitForSelector('html[data-still]',{timeout:3000});
      await desk.close();
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.reload();
      await el('#playback:enabled').waitFor();
      await still();
      assert(await el('#motion').isChecked(),'visual preference must leave course automation unchanged');
      await el('#preferences > summary').click();
      assert.deepEqual(await running(),[]);
      assert(!await el('#uiMotion').isChecked());
      await el('#uiMotion').check();
      await el('#preferences > summary').press('Escape');
      await el('main').waitFor();
      assert((await running()).includes('sail'));
      await fit();
      await page.evaluate(()=>window.failPlayback=true);
      await el('#motion').uncheck();
      await el('#message.error').waitFor();
      assert.equal(await el('#message').innerText(),'模拟保存失败');
      await page.evaluate(()=>window.failPlayback=false);
      await el('#motion').check();
      await page.waitForFunction(()=>document.getElementById('playbackHint').textContent==='已保存');
      assert.equal(await el('#message').innerText(),'播放设置已保存');
      assert.equal(await el('#message.error').count(),0);
      await el('#autoRead').uncheck();
      await page.waitForFunction(()=>document.getElementById('playbackHint').textContent.includes('已保存'));
      assert(await el('#readSeconds').isDisabled());
      await page.reload();
      await el('#playback:enabled').waitFor();
      assert(!await el('#autoRead').isChecked());
      await el('#autoRead').check();
      await el('#setupKey').click();
      assert(await el('#preferences').evaluate(e=>e.open));
      await el('#preferences .view').evaluate(e=>e.scrollTop=0);
      await shot('settings');
      const section=el('[aria-controls="monitorSettings"]');
      await section.click();
      assert(await el('#monitorSettings').isHidden());
      await section.press('Space');
      assert(await el('#monitorSettings').isVisible());
      await el('#threshold').selectOption('180');
      await el('#settings button[type=submit]').click();
      await page.waitForFunction(()=>document.getElementById('message').textContent==='设置已保存');
      await el('#preferences > summary').click();
      await page.evaluate(async()=>{
        const send=chrome.runtime.sendMessage;
        await send({type:'save',...await send({type:'settings'}),zhipuKey:'FAKE-UI-ONLY',bankText:''});
        await send({type:'answerAI',enabled:true,answerMode:'balanced',randomFallback:true});
      });
      await page.reload();
      await el('#answerAI:enabled').waitFor();
      assert.equal(await el('#threshold').inputValue(),'180');
      assert(await el('#answerAI').isChecked());
      await page.evaluate(()=>{
        Object.assign(window.ui,{run:{active:true,origin:'https://course.chaoxing.com',token:'fixture'},reports:3,
          state:{status:'正在播放教学视频',speed:2,counts:{lessons:4,answers:16,reviewed:6,random:1},queued:2,
            watch:{trail:[{part:'2 / 3 · 教学内容',done:2,total:4,remaining:2}]},
            logs:['正在播放教学视频','已确认本页练习提交成功','本页已核对，正在进入第 2 个小节'].map((line,i)=>({line,at:Date.now()-i*37000})).reverse()}});
      });
      await el('#snapshot').waitFor();
      assert.equal(await el('#taskProgress').evaluate(e=>e.position),0.5);
      await shot('running');
      await page.evaluate(()=>{window.ui.state.watch.trail[0].done=3;window.ui.state.handoff=true;});
      await page.waitForFunction(()=>document.getElementById('taskProgress').position===.75);
      assert(!(await running()).includes('sail'),'manual handoff should stop scene motion');
      await page.evaluate(()=>{window.ui.state.watch.trail[0].absent=true;window.ui.state.handoff=false;});
      await el('#taskProgress').waitFor({state:'hidden'});
      assert((await running()).includes('sail'));
      await page.evaluate(()=>window.ui.state.watch.trail[0].absent=false);
      await page.evaluate(()=>window.ui.state.skipped=['课件未加载']);
      await el('#reviewBadge').waitFor();
      await el('#history > summary').click();
      assert.match(await el('#counts').innerText(),/双重复核 6/);
      await shot('history');
      await el('#history > summary').click();
      await page.evaluate(()=>window.ui.state.skipped=[]);
      await el('#reviewBadge').waitFor({state:'hidden'});
      await page.evaluate(()=>window.ui.state.counts.review=1);
      await el('#reviewBadge').waitFor();
      await page.evaluate(()=>{
        Object.assign(window.ui.state,{paperOpen:true,status:'回执延迟 · 已重新核对内嵌页面，保留答案且不重复提交',
          reviewPage:{pendingRows:[1,2],retryRows:Array.from({length:32},(_,i)=>i+1),manualRows:[2]}});
      });
      await el('#acceptManual').waitFor();
      await shot('review');
      await page.setViewportSize({width:320,height:500});
      await fit();
      await el('#preferences > summary').click();
      await fit();
      await el('#preferences > summary').click();
      await page.evaluate(()=>window.ui.owner=22);
      await el('#start').waitFor();
      assert(await el('#stop').isVisible() && await el('#snapshot').isHidden());
      await fit();
      console.log('PASS popup 320/360, review, cross-tab, playback and settings persistence');
    }
    if(!process.argv.includes('--panel')) {
      await page.setViewportSize({width:1280,height:820});
      await page.goto(base+'desk.html');
      await el('#empty').waitFor();
      assert.equal(await el('nav a[aria-current="page"]').count(),1,'active report tab must be announced');
      await shot('reports',1280,820);
      await page.emulateMedia({reducedMotion:'reduce'});
      await el('a[href="#sports"]').click();
      await el('#sports').waitFor();
      await still();
      await el('a[href="#reports"]').click();
      await el('#reports').waitFor();
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.evaluate(async()=>{
        const {storeReport}=await import('./archive.js');
        const now=Date.now(),sample={phase:'等待任务点同步',total:4,done:3,remaining:1,lessons:6,
          answers:12,guesses:0,frames:5,next:true,retries:1,nextAttempts:0,readers:[],videos:[],
          scan:'已读取嵌套页面',local:true,part:'2 / 3 · 自测题',entry:'下一小节',questions:3,missing:0,
          receipt:true,regions:[{main:true,blocks:3,total:4,done:3}]};
        for(const [i,reason] of ['视频未能继续播放','手动保存现场','等待任务点同步'].entries()){
          const at=now-(2-i)*720000;
          await storeReport({sample,at,site:'course.chaoxing.com',platform:'学习通',version:chrome.runtime.getManifest().version,
            seconds:90,reason,diagnosis:{source:'本机排查',cause:'pending',action:'wait'},
            note:'课程页未在前台，仅记录过程',trail:[{at,...sample}],answerTrace:['第 1 题 · 单选题 · 已回读']});
        }
        await chrome.storage.local.set({'recovery.https://course.chaoxing.com.mediaStall':
          {play:{tries:8,wins:6,at:now,lastSuccess:true},skips:1}});
      });
      await el('#refresh').click();
      await el('#detail').waitFor();
      await shot('report-detail',1280,820);
      assert(await el('#export').evaluate(e=>e.getBoundingClientRect().bottom<=720),'export must stay in the first desktop viewport without a photo');
      await el('#facts summary').first().click();
      assert.match(await el('#facts').innerText(),/已读取嵌套页面/);
      await el('#facts summary').last().click();
      assert.match(await el('#facts').innerText(),/单选题/);
      await el('a[href="#knowledge"]').click();
      await el('#metrics strong').first().waitFor();
      await shot('knowledge',1280,820);
      await el('a[href="#sports"]').click();
      for (const [key,num] of Object.entries({count:12,goalCount:20,km:34.5,goalKm:50})) await el('#'+key).fill(String(num));
      await el('#totals button.primary').click();
      await el('#saved').getByText('已保存到本机').waitFor();
      await page.reload();
      await el('#balance progress').first().waitFor();
      assert.equal(await el('#balance progress').count(),2);
      await shot('sports',1280,820);
      for (const width of [768,375,320]){
        await page.setViewportSize({width,height:720});
        for(const id of ['reports','knowledge','sports']){
          await el('a[href="#'+id+'"]').click();await el('#'+id).waitFor();await fit();
        }
      }
      console.log('PASS desk navigation, sports records, 320/375/768/1280 layouts');
    }
    assert.deepEqual(errors,[]);
  } finally {await ctx.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
