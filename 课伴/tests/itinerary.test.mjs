import test from 'node:test';
import assert from 'node:assert/strict';
import {survey,audit,markPart,nextEmptyRetry,queueTasks,reconcileTasks,registerVisit,finishList} from '../extension/itinerary.js';
import {paperRef,acceptsReceipt,receiptEvidence,trackPapers} from '../extension/progress.js';
import {observe} from '../extension/diagnostics.js';

const row=(key,remaining=0,locked=false)=>({key:String(key),remaining,done:remaining===0,locked,target:'handle-'+key});
const view=(rows,catalog,part)=>({frame:0,ancestry:[],outline:rows,catalog:String(catalog),part,
  progress:{total:0,done:0},jobs:[]});
test('最终清单分列未读小节、待回补任务和锁定节，不泄露链接或课名',()=>{
  const s={skipped:[]};
  const rows=[row(1),row(2,1),row(3,1,true),row(4,null)];
  survey(s,[view([...rows,row(5)],2)]);
  const f=view(rows,2,{index:3,count:3});
  f.jobs=[{id:'secret',kind:'work',done:false}];
  const ctx=survey(s,[f]);
  queueTasks(s,[f],'task','private chapter',1);
  const list=finishList(s,ctx);
  assert.deepEqual(list.items.map(i=>i.state),['verified','left','locked','unknown','unknown']);
  assert.deepEqual(list.items[1].missing,[1,2]);
  assert.deepEqual(list.items[1].pending,[3]);
  assert.equal(list.verified,1);
  assert.equal(list.unknown,2);
  assert(!/secret|private|handle-/.test(JSON.stringify(list)));
});
test('部分目录、无目录和无法展开的目录绝不判全课完成',()=>{
  const s={};
  const ctx=survey(s,[view([row(1)],1)]);
  const list=finishList(s,ctx,2);
  assert.equal(list.inaccessible,2);
  assert.equal(list.complete,false);
  assert.equal(finishList(s).complete,false);
  assert.equal(finishList({},undefined).complete,false);
  assert.equal(finishList(s,ctx).complete,true);
});
test('从中间开始，回补未完成项，锁定和未知项不计入完成',()=>{
  const s={skipped:[]};
  const rows=[row(1,2),row(2,2,true),row(3,null),row(4)];
  const ctx=survey(s,[view(rows,4)]);
  const result=audit(ctx);
  assert.equal(result.verified,1);
  assert.equal(result.unknown,1);
  assert.equal(result.locked,1);
  assert.equal(result.target.key,'1');
  assert(!JSON.stringify(s).includes('handle-'));
  s.route.rows['section:1'].tries=2;
  assert.equal(audit(ctx).target.key,'3');
  rows[0].remaining=3;
  survey(s,[view(rows,4)]);
  rows[0].remaining=2;
  survey(s,[view(rows,4)]);
  assert.equal(s.route.rows['section:1'].tries,2);
  rows[0].remaining=1;
  survey(s,[view(rows,4)]);
  assert.equal(s.route.rows['section:1'].tries,0);
});
test('同一小节里的多个任务点独立记录，已确认后清除待办',()=>{
  const s={skipped:['a','b']},frame=view([row(1,2),row(2)],1);
  frame.jobs=[{kind:'video',id:'1',done:true},{kind:'audio',id:'2',done:false}];
  const ctx=survey(s,[frame]);
  markPart(s,ctx,'deferred','a');
  assert.deepEqual(Object.values(ctx.slot.jobs).map(j=>j.done),[true,false]);
  frame.outline[0]=row(1);
  const next=survey(s,[view(frame.outline,2)]);
  assert.equal(audit(next).target.conflict,true);
  frame.jobs.reverse();frame.jobs[0].done=true;
  const back=survey(s,[frame]);
  markPart(s,back,'done');
  assert.equal(Object.keys(back.slot.jobs).length,2);
  assert.deepEqual(s.skipped,['b']);
  assert.equal(audit(back).verified,2);
});
test('整节剩余数不会被当前小节清零，优先定位更早的漏学小节',()=>{
  const s={skipped:[]},ctx=survey(s,[view([row(1,1)],1,{index:3,count:3})]);
  markPart(s,ctx,'done');
  assert.equal(audit(ctx).part,1);
  ctx.row.rewinds=2;
  assert.equal(audit(ctx).part,undefined);
  assert.equal(audit(ctx).left,1);
});
test('不完整页面、重复目录编号与目录收缩不会误报全课完成',()=>{
  const s={},frame=view([row(1),row(2)],1);
  assert.equal(survey(s,[{...frame,partial:true}]),undefined);
  assert.equal(survey(s,[view([row(1),row(1)],1)]),undefined);
  survey(s,[frame]);
  assert.equal(audit(survey(s,[view([row(1)],1)])).unknown,1);
});
test('同页轮询不算重复进入，A 与 B 来回切换会触发目录核验',()=>{
  const s={},rows=[row(1),row(2)];
  for(let i=0;i<80;i++) survey(s,[view(rows,1)]);
  assert.equal(s.route.loop,false);
  for(const n of [2,1,2,1,2,1]) survey(s,[view(rows,n)]);
  assert.equal(s.route.loop,true);
});
test('模拟 24 小时、120 节和断点恢复，跳过的 12 节全部回补后结束',()=>{
  let s={skipped:[]};
  const rows=Array.from({length:120},(_,i)=>row(i+1,1));
  let ctx;
  for(let i=0;i<120;i++){
    const skip=i%10===0;
    if(!skip) rows[i]=row(i+1);
    const f=view(rows,i+1);
    f.jobs=[{id:'media',kind:'video',done:!skip},{id:'paper',kind:'work',done:!skip}];
    for(let t=0;t<720;t+=30) {
      ctx=survey(s,[f]);
      const sample={lessons:i,readers:[],videos:[{second:t}],done:0,total:1};
      assert.equal(observe(s,sample,(i*720+t)*1000,90),false);
    }
    if(skip) queueTasks(s,[f],'task','section '+i,i*720000);
    markPart(s,ctx,skip?'deferred':'done');
    if(i%20===0)s=JSON.parse(JSON.stringify(s));
  }
  const order=[];
  assert.equal(s.queue.length,24);
  while(audit(ctx).target){
    assert(order.length<12);
    const n=Number(audit(ctx).target.key);
    order.push(n);
    rows[n-1]=row(n);
    registerVisit(s,String(n));
    const back=view(rows,n);
    back.jobs=[{id:'paper',done:true},{id:'media',done:true}];
    ctx=survey(s,[back]);
    reconcileTasks(s,[back]);
    markPart(s,ctx,'done');
  }
  assert.equal(new Set(order).size,12);
  assert.equal(s.queue.length,0);
  assert.equal(s.watch.trail.length,30);
  assert.equal(audit(ctx).verified,120);
});
test('网站自行进入下一节时，旧播放快照不会触发重播',()=>{
  const s={},rows=[row(1,null),row(2)];
  survey(s,[{...view(rows,1),progress:{total:1,done:0}}]);
  const result=audit(survey(s,[view(rows,2)]));
  assert.equal(result.unknown,1);
  assert.equal(result.target,undefined);
});
const source={frame:7,doc:'old',ancestry:[0,1],origin:'https://course.example',path:'/work?workId=27&token=PRIVATE',
  sheet:{key:'old:1',pending:1,count:3}};
const submission={frame:'old',scope:['old','top'],prior:['before'],key:'old:1',until:90000,ref:paperRef(source)};
const result={...source,doc:'new',sheet:{key:'new:1',receipt:true,resultView:true},receiptId:'new:ok'};
const task={doc:'cards',node:'cards:2',id:'quiz27',pending:true,done:false};
const submitted=()=>({confirmPhase:'sent',awaitingSheet:true,submittedSheet:{...submission,
  top:'top',task,frameId:source.frame,origin:source.origin,ancestry:source.ancestry,part:2}});
const top={doc:'top',frame:0,part:{index:2},ancestry:[],progress:{remaining:1}};
const cards={doc:'cards',frame:2,ancestry:[0],progress:{total:1,done:1},jobs:[{...task,pending:false,done:true}]};
const graded={...result,path:'/graded',task:cards.jobs[0]};
test('63/64 成绩页换址、丢失作业编号，整节仍剩一个任务点，也能核实本卷',()=>{
  assert.equal(receiptEvidence(submitted(),[top,cards,graded],180000),'grade');
  for (const change of [{path:'/graded?workId=28'},{origin:'https://other.example'},{ancestry:[0,2]},
    {task:{node:'cards:3'}},{attemptOpen:true},{receiptId:'before'},{sheet:null},{partial:true}]) {
    assert(!receiptEvidence(submitted(),[top,cards,{...graded,...change}],180000));
  }
});
test('独立任务图标要配合原位置的同源新成绩页，不能单独作为回执',()=>{
  const state=submitted();
  state.submittedSheet.task=null;
  state.submittedSheet.singlePoint=cards.doc;
  assert.equal(receiptEvidence(state,[top,cards,graded],91000),'grade');
  for (const change of [{frame:8},{path:'/work?workId=29'},{origin:'https://else.example'},{receiptId:'before'}])
    assert(!receiptEvidence(state,[top,cards,{...graded,...change}],91000));
  assert(!receiptEvidence(state,[top,cards],1000000));
  assert(!receiptEvidence(state,[top,cards,{...result,doc:source.doc,path:'/work?workId=28'}],1000000));
});
test('任务框卸载后连续核对原任务，漏读或中途变回待完成重新计时',()=>{
  const state=submitted();
  const unloaded={...cards,jobs:[{...cards.jobs[0],id:null}]};
  const check=(now,frame=unloaded)=>receiptEvidence(state,[top,frame],now);
  assert(!check(0));
  assert(!check(3000,{...cards,unreadChild:true}));
  assert(!check(5000));
  assert(!check(8000,{...cards,jobs:[task]}));
  assert(!check(9000));
  assert(!check(11999));
  assert.equal(check(12000),'task');
});
test('目录或别的任务完成、原题框仍可编辑、未确认及缺页均不解锁',()=>{
  for (const frames of [[top], [top,{...cards,jobs:[{...cards.jobs[0],id:'other'}]}],
      [top,{...cards,jobs:cards.jobs.concat(cards.jobs)}],[{...top,part:{index:3}},cards],
      [top,{...cards,partial:true}],[top,{...cards,probe:{loading:true}}],[top,{...cards,dialogState:'warning'}],
      [top,cards,{...source,task}],[top,cards,{frame:8,task,maskedPaper:true}]]) {
    const state=submitted();
    assert(!receiptEvidence(state,frames,1000));
    assert(!receiptEvidence(state,frames,3600000));
  }
  for (const phase of ['waiting','warning','disabled','unknown','expired']) {
    const state={...submitted(),confirmPhase:phase};
    assert(!receiptEvidence(state,[top,cards],1000));
    assert(!receiptEvidence(state,[top,cards],3600000));
  }
});
test('第 91 秒仍接收同一份交卷回执，不放行旧提示或无关弹窗',()=>{
  const received={...source,receiptId:'ok',sheet:{key:'old:1',receipt:true}};
  for (const ms of [89000,91000,3600000]) assert(acceptsReceipt(submission,[received],ms));
  assert(!acceptsReceipt(submission,[{...received,receiptId:'before'}],3000));
  assert(!acceptsReceipt(submission,[{doc:'top',receiptId:'ok'}],91000));
  assert(!acceptsReceipt(submission,[{doc:'other',receiptId:'ok'}],1000));
  assert(!submission.ref.includes('PRIVATE'));
});
test('换文档后识别同卷，排除异卷、异源或不同层级回执',()=>{
  assert(acceptsReceipt(submission,[result],100000));
  for (const change of [{path:'/work?workId=28'},{origin:'https://else.example'},{ancestry:[1,0]}]){
    const s={};
    assert(trackPapers(s,[source]));
    assert(!acceptsReceipt(submission,[{...result,...change}],5000));
    assert(trackPapers(s,[{...result,...change}]));
    assert(!trackPapers(s,[result]));
  }
});
test('保护记录可迁移，页面短暂消失或扫描不全时保持保护',()=>{
  const s={};
  trackPapers(s,[source]);
  assert(trackPapers(s,[]));
  assert(trackPapers(s,[{...result,partial:true}]));
  assert(trackPapers(s,[{...source,doc:'new',sheet:{...source.sheet,key:'new:1'}}]));
  assert.deepEqual(s.heldPapers,{new:'new:1'});
  assert(!trackPapers(s,[result]));
});
test('空题仅对临时故障增加两轮重试，限制费用、尊重限流',()=>{
  const page={key:'a',tried:[1],retries:{1:1},lastTry:{1:0},after:15000};
  const detail={row:1,sheet:'a',stage:'empty',reason:'busy'};
  const pick=(time,until,change)=>nextEmptyRetry(page,[1],[{...detail,...change}],time,until);
  assert.deepEqual(pick(60000,70000),[]);
  assert.deepEqual(pick(70000,70000),[1]);
  for(const reason of ['key','budget','format','picture']) assert.deepEqual(pick(70000,0,{reason}),[]);
  assert.deepEqual(pick(70000,0,{conflict:true}),[]);
  page.retries[1]=2;
  assert.deepEqual(pick(179999),[]);
  assert.deepEqual(pick(180000),[1]);
  page.retries[1]=3;
  assert.deepEqual(pick(86400000),[]);
});
