import test from 'node:test';
import assert from 'node:assert/strict';
import {checkExact,textExact} from '../extension/exact.js';
import {answerPolicy,solve} from '../extension/answers.js';
import {trackPapers,completedLesson} from '../extension/progress.js';
import {reportFor,gradeSummary} from '../extension/diagnostics.js';
import {parseAnswers} from '../extension/providers.js';

const one={blanks:1,options:[],stem:'独立验算'};
const rows=[[2,1],[1,2]];
const fixtures=[
  [{goal:'rank',rows:[[1,2,3],[2,4,6],[1,3,4]]},['2']],
  [{goal:'rank',rows:[[0,0],[0,0]]},['0']],
  [{goal:'inverseEntry',rows,i:2,j:1},['-1/3']],
  [{goal:'inverseEntry',rows:[[0,1],[3,4]],i:1,j:1},['-4/3']],
  [{goal:'productEntry',rows,right:[[1,2,3],[1,2,4]],i:1,j:3},['10']],
  [{goal:'rationalSystem',rows:[[2,1,1],[1,2,0]]},['2/3','-1/3']],
  [{goal:'rationalSystem',rows:[[0,'1/3',1],['0.5',-1,0]]},['6','3']],
  [{goal:'choose',n:60,k:30},['118264581564861424']],
  [{goal:'binomial',n:4,k:2,p:'1/2'},['3/8']],
  [{goal:'binomial',n:4,k:0,p:0},['1']],
  [{goal:'mean',data:['1/2',-1,'0.5']},['0']],
  [{goal:'variance',data:[1,2,3],ddof:0},['2/3']],
  [{goal:'variance',data:[1,2,3],ddof:1},['1']],
  [{goal:'derivativeAt',x:-2,coeffs:[1,0,-1,3]},['40']],
  [{goal:'integral',a:1,b:0,coeffs:[1,0,1]},['-4/3']]
];
test('固定样例分别统计可验算覆盖与正确数，模型首答刻意给错',()=>{
  let covered=0,correct=0;
  for (const [check,expected] of fixtures) {
    const q={...one,blanks:expected.length,hasPictures:true};
    const answer=parseAnswers(JSON.stringify({answers:expected.map(()=>99),check}),q,true);
    if (answer?.reading) covered++;
    if (JSON.stringify(answer?.values)===JSON.stringify(expected)) correct++;
    assert.deepEqual(answer?.values,expected);
  }
  assert.deepEqual([covered,correct],[fixtures.length,fixtures.length]);
});
test('拒绝歧义、越界、非法矩阵和表达式，选项数值等价需要唯一',()=>{
  for (const c of [
    {goal:'rank',rows:[[1,2],[3]]},{goal:'productEntry',rows,right:[[1]],i:1,j:1},
    {goal:'inverseEntry',rows:[[2,2],[3,3]],i:1,j:1},{goal:'inverseEntry',rows,i:0,j:1},
    {goal:'rationalSystem',rows:[[1,1,0],[1,1,0]]},{goal:'choose',n:101,k:4},
    {goal:'mean',data:['1/0']},{goal:'binomial',n:3,k:2,p:2},{goal:'variance',data:[1,2]},
    {goal:'derivativeAt',coeffs:['alert(1)'],x:1},{goal:'integral',coeffs:[1],a:0}
  ]) assert.equal(checkExact(one,c),undefined);
  const c={goal:'mean',data:[0,1]};
  assert.deepEqual(checkExact({options:['2','0.5','3']},c).answer,{indices:[1]});
  assert.equal(checkExact({options:['1/2','0.5']},c),undefined);
  assert.equal(checkExact({...one,multi:true},c),undefined);
});
test('纯文字整题模式不误触发局部数学片段，精确题库不混淆小数点',async()=>{
  const val=stem=>textExact({...one,stem})?.values;
  assert.deepEqual(val('1【填空题】组合数C(8,3)为____。（5.0分）'),['56']);
  assert.deepEqual(val('C(8,3)'),['56']);
  assert.deepEqual(val('矩阵[[1,2],[2,4]]的秩为__'),['1']);
  assert.deepEqual(val('数据1，2，3的总体方差是____'),['2/3']);
  assert.equal(val('若组合数C(8,3)为x，求x+2'),undefined);
  const picked=await solve({stem:'数值',options:['15','1.5']},{bank:[{题目:'数值',答案:['1.5']}]},'');
  assert.deepEqual(picked.indices,[1]);
});
test('策略按题型区分，升级保留自定义设置，严格模式不启用随机',()=>{
  const p={answerAI:true,strictReview:false,randomFallback:true,answerMode:'balanced'};
  assert.equal(answerPolicy({stem:'请选择'},p).strictReview,false);
  assert.equal(answerPolicy(one,p).strictReview,true);
  assert.equal(answerPolicy({...one,hasPictures:true},p).visionFirst,true);
  assert.equal(answerPolicy(one,p).randomFallback,false);
  assert.equal(answerPolicy(one,{...p,answerMode:'precision'}).arbitrate,true);
  assert.equal(answerPolicy(one,{...p,answerMode:'quick'}).randomFallback,true);
  const legacy={...p,answerMode:'custom'};
  assert.deepEqual(answerPolicy(one,legacy),legacy);
});
test('目录已打勾、漏读子框、无关回执都无法解除未交卷保护',()=>{
  const main={frame:0,doc:'root',progress:{total:0,done:0,catalogDone:true}};
  const paper={frame:1,doc:'sub',sheet:{key:'sheet1',pending:2,count:24},progress:{total:0,done:0}};
  const s={};
  assert.equal(completedLesson([main,paper]),false);
  assert(trackPapers(s,[main,paper]));
  assert(trackPapers(s,[main]));
  assert(trackPapers(s,[]));
  assert(trackPapers(s,[main,{doc:'sibling',sheet:{receipt:true}}]));
  s.submittedSheet={frame:'sub',key:'sheet1',received:true};
  assert.equal(trackPapers(s,[main]),false);
  assert(trackPapers(s,[main,{...paper,sheet:{key:'sheet2',hasSubmit:true}}]));
});
test('逐题诊断只含分类和计数，缺失判分不计入正确率',t=>{
  const saved=globalThis.chrome;
  globalThis.chrome={runtime:{getManifest:()=>({version:'test'})}};
  t.after(()=>{globalThis.chrome=saved;});
  const privateValue='PRIVATE';
  const state={answerTrace:[{row:7,sheet:privateValue,type:'fill',blanks:2,strict:true,conflict:true,
    stage:'empty',attempts:[{name:'deepseek',ms:123,input:20,output:11,body:privateValue},
      {name:privateValue,ms:privateValue,input:privateValue,outcome:privateValue}]}],
    grades:[{type:'fill',correct:false,source:'review'},{type:'fill',correct:true,source:'local'},{type:'fill',source:'review'}]};
  const origin='https://course.chaoxing.com';
  const report=reportFor({url:origin,origin},state,{},true);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
  assert.match(report.answerTrace[0],/第 7 题.*复核结果冲突.*DeepSeek.*20.*11/);
  assert.match(gradeSummary(state.grades).join(','),/答对 1\/2.*填空 1\/2.*独立复核 0\/1/);
});
