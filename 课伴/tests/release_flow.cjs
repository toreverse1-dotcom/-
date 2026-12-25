// Run using node ../tests/ai_chrome.cjs --release [--edge] from 03 过程.
const assert=require('node:assert/strict');
module.exports=async({page,site,send,view,tab,w})=>{
  const open=async path=>{
    await page.goto(site+path);
    await page.bringToFront();
  };
  const start=async()=>assert.equal(await send('start',{tab}),true);
  const playback=async speedLimit=>assert.equal(await send('playback',{speedLimit,autoRead:true,readSeconds:1}),true);
  await open('/speed');
  await page.evaluate(()=>{
    document.body.innerHTML='<div class="video-js"><video muted controls></video><ul class="vjs-playback-rate">'+
      '<li onclick="window.rate(1.5)">1.5×</li><li role="menuitemradio" onclick="window.rate(2)">'+
      '<span class="vjs-menu-item-text">2.0 × 倍速</span><span>视频</span></li>'+
      '<li aria-disabled="true" onclick="window.rate(3)">3×</li></ul></div>';
    const v=document.querySelector('video');
    // A local, one-minute silent WAV makes the browser run its real media clock.
    const bytes=new Uint8Array(44+8000*60).fill(128);
    const data=new DataView(bytes.buffer);
    const write=(pos,str)=>bytes.set(new TextEncoder().encode(str),pos);
    write(0,'RIFF');write(8,'WAVEfmt ');write(36,'data');
    for(const [p,n] of [[4,bytes.length-8],[16,16],[24,8000],[28,8000],[40,bytes.length-44]]) data.setUint32(p,n,true);
    for(const [p,n] of [[20,1],[22,1],[32,1],[34,8]]) data.setUint16(p,n,true);
    v.src=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
    window.rate=n=>{v.playbackRate=n;window.rates.push(n);};
    window.rates=[];
    v.playbackRate=1.5;
  });
  const rate=async n=>page.waitForFunction(n=>document.querySelector('video').playbackRate===n,n,{timeout:9500});
  await playback(16);
  await start();
  await rate(2);
  await view(v=>v.state?.speed===2);
  await page.waitForFunction(()=>document.querySelector('video').currentTime>0.3);
  const ratio=await page.evaluate(async()=>{
    const v=document.querySelector('video'),t=v.currentTime,now=performance.now();
    await new Promise(resolve=>setTimeout(resolve,1600));
    return (v.currentTime-t)*1000/(performance.now()-now);
  });
  assert(ratio>1.8 && ratio<2.2,'actual ratio '+ratio);
  await playback(1.75);
  await rate(1.5);
  await page.evaluate(()=>{
    const li=document.querySelector('[role="menuitemradio"]');
    li.textContent='快';li.setAttribute('aria-label','播放速度：2.0 倍速');
  });
  await playback(2);
  await rate(2);
  for (let n=0;n<2;n++) {
    await page.evaluate(()=>{document.querySelector('video').playbackRate=1.5;});
    await rate(2);
  }
  assert.deepEqual(await page.evaluate(()=>window.rates),[2,1.5,2,2,2]);
  await page.evaluate(()=>{
    document.querySelector('video').playbackRate=1.5;
    document.querySelector('[role="menuitemradio"]').onclick=function(){this.setAttribute('aria-checked','true');};
  });
  await rate(2);
  await page.evaluate(()=>{
    const v=document.querySelector('video');
    v.playbackRate=1.5;
    document.querySelector('[role="menuitemradio"]').setAttribute('aria-disabled','true');
  });
  await view(v=>v.state?.speed===1.5 && v.state.speedChecked?.target===1.5);
  await send('stop');
  console.log('PASS highest / explicit 2 / 1.75 limit / disabled 3 / repeated reset, actual ratio',ratio);

  await page.route('**/inner-work',route=>route.fulfill({contentType:'text/html;charset=utf-8',body:
    '<form><fieldset><legend>2+2</legend><label><input name="a" type="radio">3</label>'+
    '<label><input name="a" type="radio">4</label></fieldset>'+
    '<button type="button" onclick="parent.showConfirm()">提交</button></form>'}));
  await open('/chapter');
  await page.evaluate(()=>{
    document.body.innerHTML='<iframe src="/inner-work"></iframe><button class="nextChapter" onclick="window.next++">下一节</button>';
    window.next=window.confirmed=window.submitted=0;
    window.showConfirm=()=>{
      window.submitted++;
      document.body.insertAdjacentHTML('beforeend','<div class="popDiv">交卷后无法修改<button id="confirm" disabled>确认提交</button></div>');
      const button=document.getElementById('confirm');
      setTimeout(()=>button.disabled=false,2000);
      button.onclick=()=>{
        window.confirmed++;
        document.querySelector('iframe').contentDocument.body.insertAdjacentHTML('beforeend','<div role="status">提交成功</div>');
        button.parentNode.remove();
      };
    };
  });
  await page.frameLocator('iframe').locator('legend').waitFor();
  await start();
  await page.waitForFunction(()=>window.next===1,null,{timeout:23000});
  assert.deepEqual(await page.evaluate(()=>[window.submitted,window.confirmed,window.next]),[1,1,1]);
  await send('stop');
  console.log('PASS single-row frame, parent confirmation after countdown, receipt and next chapter');

  const footer=async path=>{
    await open(path);
    await page.evaluate(()=>{
      document.body.innerHTML='<div class="posCatalog_active" data-remaining="1">1.1</div>'+
        '<i data-task-state="done">任务点</i><div data-document-viewer style="height:100px;overflow:auto">'+
        '<div style="height:600px">课件</div></div><button class="nextChapter">下一节</button>';
      document.querySelector('[data-document-viewer]').scrollTop=600;
      window.clicked=[];
      document.querySelector('button').onclick=()=>window.clicked.push(Date.now());
    });
    await start();
    const r=await view(v=>v.state?.endSince);
    return r.state.endSince;
  };
  await footer('/sync');
  await page.waitForTimeout(8600);
  assert.equal((await send('view')).reports,0);
  assert.deepEqual(await page.evaluate(()=>window.clicked),[]);
  await page.evaluate(()=>{document.querySelector('.posCatalog_active').dataset.remaining=0;});
  await page.waitForFunction(()=>window.clicked.length===1,null,{timeout:9500});
  assert.equal((await send('view')).reports,0);
  await send('stop');
  console.log('PASS page shows 1/1, catalog catches up at 9s, no report');
  const since=await footer('/stale');
  await w.evaluate(async()=>{
    const key='state.'+(await chrome.storage.local.get('run')).run.token;
    const s=(await chrome.storage.local.get(key))[key];
    s.watch.since-=190000;
    await chrome.storage.local.set({[key]:s});
  });
  await page.waitForTimeout(12800);
  assert.equal((await send('view')).reports,0);
  await page.waitForFunction(()=>window.clicked.length===1,null,{timeout:10000});
  const elapsed=await page.evaluate(()=>window.clicked[0])-since;
  assert(elapsed>=15000,elapsed);
  assert.equal((await send('view')).reports,1);
  await send('stop');
  console.log('PASS stale catalog, one report and move after',elapsed,'ms, independent of older timer');
};
