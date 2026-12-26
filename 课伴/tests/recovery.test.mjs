import test from 'node:test';
import assert from 'node:assert/strict';
import {advise,updateHistory,sortedChoices,madeProgress,issue,candidates} from '../extension/recovery.js';
import {playbackPrefs} from '../extension/playback.js';
import {observe} from '../extension/diagnostics.js';

const stuck={lessons:1,answers:0,done:0,total:1,remaining:1,videos:[{ended:false,error:true,second:5}],
  readers:[{position:2,bottom:false}],missing:0,receipt:false,next:true,awaiting:false,
  url:'https://example.com/sensitive',notes:'private question',image:'screenshotData'};
const choices=['play','locate','wait'];

test('playback preferences accept only the listed rates, intervals and explicit manual mode',()=>{
  assert.deepEqual(playbackPrefs(),{speedLimit:16,autoRead:true,readSeconds:8,motion:true});
  for (const speedLimit of [0,1,1.25,1.5,1.75,2,16]) {
    const saved={speedLimit,autoRead:false,readSeconds:60,motion:false};
    assert.deepEqual(playbackPrefs(saved),saved);
  }
  assert.deepEqual(playbackPrefs({speedLimit:-2,readSeconds:0,autoRead:'false'}),playbackPrefs());
});

test('manual reading suspends watchdog and recovery options, resuming resets its clock',()=>{
  const state={};
  const sample={...stuck,manualReading:true};
  const frame={...sample,frame:0,progress:{done:0,total:1}};
  assert.equal(candidates([frame],false).has('read'),false);
  assert.equal(candidates([frame],true).has('read'),true);
  assert.equal(observe(state,sample,0,30),false);
  assert.equal(observe(state,sample,900000,30),false);
  assert.equal(observe(state,stuck,970000,30),false);
  assert.equal(observe(state,stuck,999000,30),false);
  assert.equal(observe(state,stuck,1000000,30),true);
});

test('recovery checks real progress before learning, not a speed change, rewind or skip',()=>{
  assert.equal(issue(stuck),'mediaError');
  assert.equal(madeProgress(stuck,{...stuck,videos:[{second:5,rate:2}]}),false);
  assert.equal(madeProgress(stuck,{...stuck,videos:[{second:4}]}),false);
  assert.equal(madeProgress(stuck,{...stuck,lessons:2,done:1}),false);
  assert.equal(madeProgress(stuck,{...stuck,done:1}),true);
  assert.equal(madeProgress(stuck,{...stuck,videos:[{second:8}]}),true);
  assert.equal(madeProgress(stuck,{...stuck,readers:[{position:50}]}),true);
});

test('successful actions rank first and are reused without calling a model',async()=>{
  const history={};
  updateHistory(history,'play',false);
  updateHistory(history,'locate',true);
  const order=sortedChoices(new Map(choices.map(x=>[x,{}])),history);
  assert.deepEqual(order,['locate','wait','play']);
  assert.deepEqual(await advise(3,order,history,stuck,''),{action:'locate',source:'复用本机成功记录'});
  for (let i=0;i<80;i++) updateHistory(history,'locate',false);
  assert.ok(history.locate.tries<=20);
  assert.equal(sortedChoices(new Map(choices.map(x=>[x,{}])),history)[0],'wait');
});

test('local and remote AI results are limited to the supplied actions and never include course data',async t=>{
  const previous=globalThis.chrome, originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.chrome=previous;globalThis.fetch=originalFetch;});
  let local='locate',remote='wait',requests=[];
  globalThis.chrome={scripting:{executeScript:async()=>[{result:local}]}};
  globalThis.fetch=async(url,options)=>{
    requests.push({url,options});
    return {ok:true,json:async()=>({choices:[{message:{content:remote}}]})};
  };
  assert.deepEqual(await advise(1,choices,{},stuck,'token'),{action:'locate',source:'浏览器本地 AI'});
  assert.equal(requests.length,0);
  local='defer';
  assert.equal((await advise(1,choices,{},stuck,'')).action,'play');
  assert.equal(requests.length,0);
  assert.deepEqual(await advise(1,choices,{},stuck,'token'),{action:'wait',source:'OpenRouter 免费模型'});
  assert.equal(requests[0].url,'https://openrouter.ai/api/v1/chat/completions');
  const options=requests[0].options;
  assert.equal(options.credentials,'omit');
  assert.equal(JSON.parse(options.body).model,'openrouter/free');
  assert.doesNotMatch(options.body,/example\.com|sensitive|private question|screenshotData|Bearer/);
  remote='unlisted code';
  assert.equal((await advise(1,choices,{},stuck,'token')).action,'play');
  globalThis.fetch=async()=>{throw Error('offline');};
  assert.equal((await advise(1,choices,{},stuck,'token')).action,'play');
});

