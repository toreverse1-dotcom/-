import test from 'node:test';
import assert from 'node:assert/strict';
import {compatiblePage,courseScope,sameLocation,resumeOwner,locationKey,resumeTarget,restartState,
  waitStage,failedSubmission,independentTask} from '../extension/continuity.js';
import {survey,audit,queueTasks,reconcileTasks,registerVisit,markPart} from '../extension/itinerary.js';
import {summarize} from '../extension/diagnostics.js';
import * as continuity from '../extension/continuity.js';
import * as progress from '../extension/progress.js';

test('断点恢复期间先显示别的小节或标签数量改变，原卷仍受保护',()=>{
  const s={checkpoint:{doc:'old',location:locationKey(url),part:2,count:3,catalog:'x'},awaitingSheet:true};
  const nav={doc:'new',catalog:'x',part:{index:1,count:2}};
  for(const part of [null,{index:1,count:3},{index:2,count:2}])
    assert.equal(continuity.waitForOriginal(s,[{...nav,part}],nav,url),true);
  assert.equal(continuity.waitForOriginal(s,[{...nav,part:{index:2,count:3}}],nav,url),false);
  assert.equal(continuity.waitForOriginal({...s,awaitingSheet:false},[nav],nav,url),false);
});
test('同文档换作业不能沿用旧回执，一份交卷只清一份草稿',()=>{
  const f={doc:'a',frame:1,origin:'https://course.chaoxing.com',path:'/work?workId=1',sheet:{key:'k'}};
  const other={...f,path:'/work?workId=2'};
  const ref=progress.paperRef(f),paper={frame:'a',key:'k',ref,received:true};
  const a=JSON.stringify([ref,1,'x']),b=JSON.stringify([progress.paperRef(other),1,'x']);
  const s={savedRows:{[a]:{},[b]:{}}};
  progress.clearDrafts(s,paper);
  assert.deepEqual(Object.keys(s.savedRows),[b]);
  assert.equal(progress.samePaper(paper,other),false);
  assert.equal(progress.samePaper(paper,f),true);
  assert.equal(progress.samePaper(paper,{...f,q:{row:0}}),false);
});

const url='https://course.chaoxing.com/work?courseId=94&chapterId=2&clazzid=3&cpi=4&workId=5';
const run={url,origin:new URL(url).origin,scope:courseScope(url),active:true};
test('断点只认同一课程、班级、用户、课节和作业，多个匹配标签不接管',()=>{
  const ok={id:3,url:url+'&token=fresh'};
  assert.equal(resumeOwner(run,[ok]),ok);
  assert.equal(resumeOwner(run,[ok,{id:4,url}]),undefined);
  assert.equal(resumeOwner(run,[{...ok,pendingUrl:url}]),undefined);
  assert.equal(resumeOwner(run,[ok,{id:4,pendingUrl:url}]),undefined);
  assert.equal(resumeOwner({...run,active:false},[ok]),undefined);
  for (const k of ['courseId','clazzid','cpi','chapterId','workId']) {
    const next=new URL(url);next.searchParams.set(k,'99');
    assert(!sameLocation(url,next.href));
    assert.equal(compatiblePage(run,next.href),['chapterId','workId'].includes(k));
  }
  assert(!sameLocation(url,url.replace('course.','other.')));
  assert(!compatiblePage(run,url.replace('course.','other.')));
  assert(!sameLocation('https://course.chaoxing.com/work','https://course.chaoxing.com/work?timestamp=2'));
});
test('恢复时清除过期操作，保留未知回执、待办和加密草稿',()=>{
  const s={nav:{tries:1},submitIntent:{},awaitingSheet:true,submittedSheet:{key:'a'},sheetAction:'sent',
    savedRows:{a:{box:'sealed'}},queue:[{key:1}],wait:{name:'提交按钮'},media:{},route:{navigating:{until:1}}};
  const next=restartState(s,false);
  for (const k of ['nav','submitIntent','wait','media']) assert.equal(next[k],null);
  for (const k of ['awaitingSheet','submittedSheet','sheetAction','savedRows','queue']) assert.deepEqual(next[k],s[k]);
  assert.equal(next.route.navigating,null);
  assert.deepEqual(restartState(s,true).submitIntent,{});
});
test('只有原断点、标签数和目录匹配且无打开试卷时才允许恢复小节',()=>{
  const s={checkpoint:{doc:'old',location:locationKey(url),catalog:'chapter',part:2,count:3}};
  const f={doc:'new',part:{index:1,count:3},catalog:'chapter'};
  assert.equal(resumeTarget(s,[f],f,url+'&token=n'),f);
  for (const x of [{doc:'old'},{catalog:'other'},{part:{index:1,count:2}},{editing:true},
    {part:{index:2,count:3}},{q:{}},{sheet:{receipt:false}},{partial:true},{offline:true},{needsUser:true}]) {
    const bad={...f,...x};assert(!resumeTarget(s,[bad],bad,url));
  }
});
test('超时按阶段计时，重复心跳不重复触发，切题后重新计时',()=>{
  const s={},pulse=(t,k='a')=>waitStage(s,'查找缺题',k,t,[7,15,30]);
  assert.deepEqual([0,6,7,7,15,29,30,800].map(t=>pulse(t)),[0,0,1,0,2,0,3,0]);
  assert.equal(s.wait.until,null);
  assert.equal(pulse(801,'b'),0);
  assert.equal(s.wait.until,808);
  assert.equal(waitStage(s,'提交按钮','b',822,[50]),0);
  assert.equal(s.wait.until,872);
});
test('只有同一卷明确拒收且回读完整才可重发一次',()=>{
  const p={frame:'d',key:'k',oldRejections:['old']},s={awaitingSheet:true};
  const f={doc:'d',rejection:'new',sheet:{key:'k',ready:true,submit:'btn'}};
  assert(failedSubmission(p,f,s));
  for (const d of [{doc:'new'},{rejection:'old'},{rejection:null},{receiptId:'r'},{q:{}},{partial:true},
    {dialogState:'warning'}]) assert(!failedSubmission(p,{...f,...d},s));
  for (const x of [{missing:1},{unreadable:1},{pending:1},{submit:null},{ready:false},{key:'other'}])
    assert(!failedSubmission(p,{...f,sheet:{...f.sheet,...x}},s));
  for (const x of [{resendKey:'k'},{awaitingSheet:false},{retake:{}}]) assert(!failedSubmission(p,f,{...s,...x}));
});
test('等待交卷期间只处理不同任务点内的独立内容，不点击验证弹窗，不切换页面',()=>{
  const task={node:'a',doc:'main',pending:true,kind:'pdf'};
  const q={frame:1,sheet:{},task:{...task,node:'b'}};
  const f={frame:2,task,readers:[{key:'r',bottom:false,position:1}]};
  assert.equal(independentTask([q,f],true).name,'read');
  assert(!independentTask([q,f],false));
  assert.equal(independentTask([q,{...f,videos:[{key:'v',paused:true}]}],false).name,'play');
  for (const d of [{partial:true},{offline:true},{needsUser:true},{editing:true},{dialogState:'disabled'},
    {task},{videos:[{paused:false}]}]) assert(!independentTask([{...q,...d},f],true));
  assert(!independentTask([q,{...f,frame:0}],true));
  assert(!independentTask([q,{...f,task:{...task,done:true}}],true));
});
const book=(section,index=1)=>({catalog:section,frame:0,outline:['a','b','c'].map(key=>({key,done:true,
  remaining:0,target:'go'+key})),part:{index,count:2},progress:{done:0,total:0},ancestry:[]});
test('单任务去重，兄弟任务消失、整节变绿、缺框和切换小节都不能清空队列',()=>{
  const s={skipped:['L']},a=book('a'),ctx=survey(s,[a]);
  a.jobs=[{id:'1',kind:'video'},{id:'2',kind:'work'}];
  queueTasks(s,[a],'media','L',0,'id:1');
  queueTasks(s,[a],'task','L',5);
  assert.equal(s.queue.length,2);
  assert.equal(s.queue[0].added,0);
  registerVisit(s,'a',1);
  assert.deepEqual(s.queue.map(j=>j.revisits),[1,1]);
  a.jobs[0].done=true;a.jobs[1].done=true;
  reconcileTasks(s,[{...a,partial:true}],true);
  reconcileTasks(s,[{...a,part:{index:2,count:2}}],true);
  assert.equal(s.queue.length,2);
  a.jobs.shift();reconcileTasks(s,[a],true);
  markPart(s,ctx,'done');
  assert.equal(s.queue.length,1);
  assert.equal(audit(ctx).left,1);
  assert.deepEqual(s.skipped,['L']);
  const other=survey(s,[book('b')]);
  assert.equal(audit(other).target.key,'a');
  a.jobs=[{id:'1',done:true}];reconcileTasks(s,[a]);
  assert.deepEqual(s.skipped,[]);
  assert.equal(audit(ctx).left,0);
});
test('任务编号缺失按框、位置和任务类型区分，回补次数有上限',()=>{
  const s={},a=book('a');a.jobs=[{kind:'video'}];
  queueTasks(s,[a],'media','L',0);
  a.jobs=[{kind:'work',done:true}];reconcileTasks(s,[a],true);
  assert.equal(s.queue.length,1);
  const ctx=survey(s,[book('a',2)]);
  ctx.row.parts[1]={state:'done'};
  assert.equal(audit(ctx).part,1);
  for(let i=0;i<2;i++) registerVisit(s,'a',1);
  assert.equal(audit(ctx).part,undefined);
});
test('报告只导出阶段和计数，隔离任务标识、题目和恢复凭据',()=>{
  const s={status:'',counts:{},queue:[{label:'PRIVATE'}],savedRows:{PRIVATE:1},
    wait:{name:'题型识别',key:'PRIVATE',tries:1,until:null}};
  const report=summarize([],s);
  assert.equal(report.queued,1);assert.deepEqual(report.wait,{name:'题型识别',tries:1,holding:true});
  assert(!JSON.stringify(report).includes('PRIVATE'));
  s.wait.name='PRIVATE';assert.equal(summarize([],s).wait,undefined);
});
