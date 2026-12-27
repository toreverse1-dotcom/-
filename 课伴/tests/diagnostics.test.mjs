import test from 'node:test';
import assert from 'node:assert/strict';
import {observe,summarize,capture,questionProblem} from '../extension/diagnostics.js';
import {platform,sportTotals} from '../extension/platforms.js';

const sample={phase:'查看进度',lessons:1,answers:0,done:1,remaining:1,total:2,
  videos:[{second:0,ended:false}],readers:[{position:0,bottom:false}],retries:0};

test('分框超时、答题阶段和小节诊断不导出网页内容，缺页和登录分别提示',async()=>{
  const s={status:'PRIVATE',counts:{lessons:0,answers:0,guesses:0},answerInfo:{image:'off',stage:'empty',row:1,
    pictures:true,blanks:3,reason:'PRIVATE',source:'PRIVATE'},scanInfo:{mode:'isolated',failure:'timeout',
    error:'PRIVATE',responses:2,ms:6700,missing:1,missingQuiz:1}};
  const frame={frame:0,partial:true,part:{index:2,count:4,label:'PRIVATE',target:'PRIVATE'},
    probe:{fields:3,editors:2,quizHint:true,children:[{src:'PRIVATE'}]},progress:{done:0,total:1},videos:[],readers:[]};
  const result=summarize([frame],s);
  assert.match(result.scan,/整页超时.*6700.*疑似测验框/);
  assert.match(result.answer,/填空 3 空.*配图未授权/);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
  assert.match((await capture(1,{},[],true)).note,/主页面未返回/);
  assert.match((await capture(1,{},[frame],true)).note,/分框读取/);
});

test('真实进度重置计时，重复点击和状态变化不重置，单次卡顿只记录一次',()=>{
  const state={};
  assert.equal(observe(state,sample,0,90),false);
  const later={...sample,phase:'正在播放',retries:2};
  assert.equal(observe(state,later,90000,90),true);
  state.watch.reported=true;state.watch.lastSaved=90000;
  assert.equal(observe(state,later,310000,90),false);
  for (const index of [1,2,3]) {
    const changed={...later,videos:[{second:index,ended:false}]};
    assert.equal(observe(state,changed,310000+index*85000,90),false);
  }
  const scrolled={...later,readers:[{position:100,bottom:false}]};
  assert.equal(observe(state,scrolled,590000,90),false);
  assert.equal(observe(state,scrolled,680000,90),true);
});
test('报告记录只取状态和数值，排除网址、题目、姓名、密钥和答案',()=>{
  const state={status:'正在播放 · PRIVATE',counts:{lessons:0,answers:0,guesses:0},logs:['PRIVATE']};
  const frame={chapter:'PRIVATE',path:'/study?token=PRIVATE',q:{stem:'PRIVATE'},progress:{total:1,done:0},
    videos:[{key:'PRIVATE',time:67.8}],readers:[]};
  const s=summarize([frame],state);
  assert.equal(s.videos[0].second,67);
  assert.ok(!JSON.stringify(s).includes('PRIVATE'));
  for(let n=0;n<70;n++) observe(state,{...s,answers:n},n*5000,90);
  assert.equal(state.watch.trail.length,30);
  assert.ok(!JSON.stringify(state.watch).includes('PRIVATE'));
});
test('选项诊断显示具体位置，过滤网页内容并兼容旧报告',()=>{
  const state={status:'本页有 1 道尚未识别的题',counts:{lessons:0,answers:1,guesses:0}};
  const base={row:1,type:'单选题',title:true,options:4,fields:0,pictures:22};
  const sheet={count:2,unreadable:1,missing:0,issues:[{...base,reason:'target',hidden:4,option:2,raw:'PRIVATE'}]};
  const sample=()=>summarize([{frame:3,sheet,videos:[],readers:[],progress:{total:1,done:0}}],state);
  const s=sample();
  assert.equal(s.issues[0].hidden,4);
  assert.equal(questionProblem(s.issues[0]),'B 项 · 找不到可见的选项按钮');
  assert.equal(questionProblem(base),'');
  assert.doesNotMatch(JSON.stringify(s),/PRIVATE/);
  sheet.issues=[{...base,reason:'PRIVATE',option:13}];
  assert.deepEqual(sample().issues,[base]);
  sheet.issues=[{...base,layout:{slots:3,editors:3,painted:0,keys:'PRIVATE',page:'PRIVATE',opened:-1}}];
  const layout=sample().issues[0].layout;
  assert.equal(layout.slots,3);
  assert.equal(layout.keys,0);
  assert.equal(layout.opened,0);
  assert.doesNotMatch(JSON.stringify(layout),/PRIVATE|page/);
});
test('仅有测验提示、已屏蔽题目、未核实子页面时诊断只能用摘要',()=>{
  const base={frame:0,progress:{done:0,total:0},videos:[],readers:[]};
  const state={status:'',counts:{}};
  assert(!summarize([base],state).summaryOnly);
  for (const flag of [{probe:{quizHint:true}},{probe:{children:[{role:'editor'}]}},{maskedPaper:true},
    {unreadChild:true},{privateForm:true},{dirty:true},{isolated:true},{partial:true}]) {
    assert.equal(summarize([{...base,...flag}],state).summaryOnly,true);
  }
});
test('登录、隐藏页和截图期间标签页切换只留下文字过程',async()=>{
  const run={url:'https://course.chaoxing.com/study'};
  const frame={frame:0,documentId:'doc',videos:[{}]};
  let active=false,shots=0;
  globalThis.chrome={
    windows:{get:async()=>({focused:true})},
    scripting:{executeScript:async()=>[{documentId:'doc',result:{visible:true,url:run.url}}]},
    tabs:{get:async()=>({active,windowId:1,url:run.url}),captureVisibleTab:async()=>{shots++;active=false;return 'data:image/jpeg;base64,TEST';}}
  };
  for (const flag of [{unreadChild:true},{partial:true},{isolated:true}]) {
    assert.match((await capture(7,run,[frame,flag],true)).note,/未核实/);
  }
  assert.equal(shots,0);
  assert.equal((await capture(7,run,[frame],true)).image,undefined);
  active=true;
  assert.equal((await capture(7,run,[{...frame,login:true}],true)).image,undefined);
  assert.equal((await capture(7,run,[frame],false)).image,undefined);
  assert.equal(shots,0);
  assert.equal((await capture(7,run,[frame],true)).image,undefined);
  assert.equal(shots,1);
});
test('慕课域名精确匹配，云运动只提取带明确标签的汇总数据',()=>{
  assert.equal(platform('https://www.icourse163.org/learn').name,'中国大学 MOOC');
  assert.equal(platform('https://www.imooc.com/video/1').name,'慕课网');
  assert.equal(platform('https://www.xuetangx.com/').name,'学堂在线');
  assert.equal(platform('https://fakeimooc.com/').name,'通用课程页');
  assert.deepEqual(sportTotals('有效健跑次数：12次\n累计里程 36.75 km'),{count:12,km:36.75});
  assert.deepEqual(sportTotals('今日 2.3 公里，配速 6.0，目标 40 次'),{count:null,km:null});
});

