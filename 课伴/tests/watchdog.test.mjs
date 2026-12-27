import test from 'node:test';
import assert from 'node:assert/strict';
import {monitor,networkStep,safeReload,repairTarget} from '../extension/watchdog.js';
const sample=(done=0,second=0)=>({done,total:1,readers:[],videos:[{second}]});
const frame=(frame=0)=>({frame,doc:'doc'+frame,probe:{children:[],ready:'complete'},videos:[],readers:[],progress:{total:1,done:0}});
test('同页反复重置播放器重试次数仍能识别停滞，轮询不会累计次数',()=>{
  const s={lesson:{unit:'3'}};
  let n=0;
  const read=retries=>monitor(s,{...sample(),retries},'a',++n*2000);
  for(let i=0;i<30;i++)assert(!read(1));
  for (const tries of [2,0,1])assert(!read(tries));
  assert(read(2));
  assert(!monitor(s,sample(0,20),'a',90000));
});
test('按位置保留进展最高值，往返、反复加载同一页和重试不算推进',()=>{
  const s={lesson:{path:'/c'}};
  for (let i=0;i<8;i++) {
    s.lesson.catalog=String(i%2);
    monitor(s,{...sample(0,i%2),lessons:i,answers:i,retries:i},'same',i*10000);
  }
  assert(s.guard.loop);
  monitor(s,sample(0,2),'same',90000);
  assert(!s.guard.loop);
  for(let i=0;i<60;i++)monitor(s,sample(0,1),'same',90001+i);
  assert(!s.guard.loop);
  for(let i=0;i<4;i++)monitor(s,sample(0,1),'reload'+i,120000+i*10000);
  assert(s.guard.loop);
  monitor(s,sample(1,1),'reload4',180000);
  assert(!s.guard.loop);
  for(let i=0;i<300;i++){s.lesson.part=i;monitor(s,sample(),'same',190000+i);}
  assert(s.guard.history.length<=32);
});
test('断网期间不提交或推进，重连先读完整页，保留已发起的交卷和答案',()=>{
  const s={nav:{tries:2},media:{},watch:{since:1},submitIntent:{key:'q'},savedRows:{a:1},paperOpen:true};
  assert.equal(networkStep(s,[{...frame(),offline:true}],1),'offline');
  assert.equal(networkStep(s,[],90000),'waiting');
  assert.equal(networkStep(s,[{...frame(),partial:true}],91000),'waiting');
  assert.equal(networkStep(s,[frame()],92000),'rescan');
  assert.equal(networkStep(s,[frame()],94000),'restored');
  assert.equal(networkStep(s,[frame()],96000),undefined);
  assert.deepEqual(s.submitIntent,{key:'q'});
  assert(s.paperOpen && s.savedRows.a===1 && !s.nav && !s.media);
  assert.equal(s.counts.reconnects,1);
});
test('重载前排除登录、人工接管、缺框及任何可编辑/未确认内容',()=>{
  const f=frame(),child=frame(1);
  assert(safeReload({},[f,child]));
  for(const flag of ['partial','offline','login','editing','needsUser','privateForm','sheet','q','unreadChild','maskedPaper','dirty'])
    assert(!safeReload({},[f,{...child,[flag]:true}]),flag);
  for(const flag of ['paperOpen','submitIntent','awaitingSheet','handoff','manualReading','reviewPage'])
    assert(!safeReload({[flag]:true},[f]),flag);
  assert(!safeReload({savedRows:{row:1}},[f]));
  assert(!safeReload({},[{...f,probe:{fields:1}}]));
  assert(!safeReload({},[{...f,probe:{children:[{role:'quiz'}]}}]));
  assert(!safeReload({},[f,{...child,probe:{ready:'complete',hiddenChildren:1}}]));
  assert(!safeReload({submittedSheet:{received:false}},[f]));
  assert(!safeReload({},[child]));
});
test('只刷新故障资源，优先局部，再整页，同一位置不得无限重载',()=>{
  const s={lesson:{catalog:'1'}},main=frame(),child=frame(4);
  child.videos=[{error:true}];
  monitor(s,sample(),'a',100);
  assert.equal(repairTarget(s,[main,child],200)?.frame,4);
  s.guard.current.child=true;
  assert.equal(repairTarget(s,[main,child],201)?.frame,0);
  s.guard.current.top=true;
  monitor(s,sample(),'b',300);
  assert(!repairTarget(s,[main,child],301));
  s.lesson.catalog='2';monitor(s,sample(),'c',302);
  assert(!repairTarget(s,[main],303));
  assert(!repairTarget(s,[main,{...child,dirty:true}],304));
});
