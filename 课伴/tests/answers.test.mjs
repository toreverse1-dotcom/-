import test from 'node:test';
import assert from 'node:assert/strict';
import {parseBank,solve,randomSelection} from '../extension/answers.js';
import {answerQuestion,parseAnswers} from '../extension/providers.js';

const q={stem:'哪座城市是我国首都？',options:['上海','北京','天津'],multi:false};
const offline={online:false};
test('填空逐个核对答案数量和类型，允许重复答案和数值零',()=>{
  const blanks={blanks:3};
  assert.deepEqual(parseAnswers('{"answers":[0,"0","-1/2"]}',blanks).values,['0','0','-1/2']);
  for (const answers of [['1','2'],['1','','3'],[null,1,2],['A','<br>','C'],['1','未知','2']])
    assert.equal(parseAnswers(JSON.stringify({answers}),blanks),null);
});
test('填空题库精确匹配，无有效结果时不随机写入，配图单独授权',async()=>{
  const q={blanks:2,stem:'填空题测试',options:[]};
  const bank=[{题目:q.stem,答案:['0','1']}];
  const p={answerAI:true,provider:'domestic',randomFallback:true};
  assert.deepEqual((await solve(q,{bank},'')).values,['0','1']);
  const unknown=await solve(q,p,'');
  assert(!unknown.random && !unknown.values);
  assert.match((await solve({...q,hasPictures:true},{...p,bank},'')).source,/配图/);
});
test('判断题和选择题图片独立授权，图片不可读时不按相同占位符匹配题库',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('意外请求');});
  const question={stem:'判定 [图1]',options:['错误','正确'],judge:true,hasPictures:true};
  const bank=[{题目:question.stem,答案:['正确']}];
  const prefs={answerAI:true,provider:'domestic',questionImages:true,bank};
  const a=await solve({...question,picture:'PRIVATE'},prefs,'');
  assert.deepEqual(a.indices,[]);
  assert.match(a.source,/未授权/);
  assert.match((await solve(question,{...prefs,choiceImages:true},'')).source,/无法读取/);
  assert((await solve(question,{...prefs,randomFallback:true},'')).random);
  assert(!(await solve({...question,recheck:true},{...prefs,randomFallback:true},'')).random);
  assert.equal(mock.mock.callCount(),0);
});
test('表格题库按答案文字匹配，多选允许重排',async()=>{
  const bank=parseBank('颜色有哪些？\t红色|蓝色');
  const result=await solve({stem:'颜色有哪些？',options:['蓝色','橙色','红色'],multi:true},{...offline,bank},'');
  assert.deepEqual(result.indices,[0,2]);
  assert.throws(()=>parseBank('残缺的一行'));
});
test('相互冲突的题库答案会降级，否定题不会仅凭关键词命中',async()=>{
  const bank=q.options.slice(0,2).map(opt=>({题目:q.stem,答案:[opt]}));
  assert.deepEqual((await solve(q,{...offline,bank},'')).indices,[]);
  assert.deepEqual((await solve({...q,stem:'哪一项不属于直辖市？'},offline,'上海是直辖市')).indices,[]);
});
test('学习记录须匹配当前选项，支持简单四则运算',async()=>{
  const learned=[{题目:q.stem,答案:['北京'],options:JSON.stringify([...q.options].sort())}];
  assert.equal((await solve(q,{...offline,learned},'')).kind,'已公布答案');
  assert.deepEqual((await solve({...q,options:['北京','广州']},{...offline,learned},'')).indices,[]);
  const calc=await solve({stem:'2.5 × 4 = ?',options:['9','10','12'],multi:false},offline,'');
  assert.deepEqual(calc.indices,[1]);assert.equal(calc.kind,'计算');
});
test('百科摘要和 Brave 摘要都可用于选项匹配并记录出处',async t=>{
  const fake=t.mock.method(globalThis,'fetch',async()=>Response.json({query:{pages:{1:{title:'中华人民共和国',extract:'首都为北京。'}}}}));
  const first=await solve(q,{},'');
  assert.deepEqual(first.indices,[1]);assert.equal(first.kind,'线索匹配');
  assert.match(first.source,/zh\.wikipedia\.org/);
  fake.mock.mockImplementation(async(url,opts)=>{
    assert.equal(opts.headers['X-Subscription-Token'],'test-key');
    return Response.json({web:{results:[{title:'城市资料',description:'首都是北京。',url:'https://example.org/source'}]}});
  });
  const second=await solve(q,{brave:'test-key'},'');
  assert.equal(second.source,'https://example.org/source');assert.deepEqual(second.indices,[1]);
});
test('AI 结果校验选项范围，服务异常必须留空',async t=>{
  const reply=indices=>Response.json({choices:[{message:{content:JSON.stringify({indices,sourceIndex:-1})}}]});
  const fake=t.mock.method(globalThis,'fetch',async()=>reply([2]));
  assert.deepEqual((await solve(q,{...offline,ai:'test'},'')).indices,[2]);
  fake.mock.mockImplementation(async()=>reply([50]));
  assert.deepEqual((await solve(q,{...offline,ai:'test'},'')).indices,[]);
  fake.mock.mockImplementation(async()=>new Response(null,{status:429}));
  const last=await solve(q,{online:true},'');
  assert.equal(last.kind,'待复查');assert.deepEqual(last.indices,[]);assert.match(last.source,/搜索未成功/);
});
test('单选和多选严格校验字母，拒绝越界、重复、空答案和错误格式',()=>{
  assert.deepEqual(parseAnswers('{"answers":["b"]}',q),{indices:[1]});
  assert.deepEqual(parseAnswers('{"answers":["C","A"]}',{...q,multi:true}),{indices:[0,2]});
  for (const answers of [['D'],['A','B'],[],['A','A'],[1],['A B'],[''],['a.'],'A',null]) {
    assert.equal(parseAnswers(JSON.stringify({answers}),q),null);
  }
  assert.equal(parseAnswers('{"answers":["A","a"]}',{...q,multi:true}),null);
  assert.equal(parseAnswers('请选择第二项',q),null);
});
test('开启国内模型后不先访问搜索或旧模型，本机题库命中仍优先',async t=>{
  const fake=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected');});
  const p={provider:'domestic',answerAI:true,online:true,ai:'old',bank:parseBank('哪座城市是我国首都？\t北京')};
  assert.deepEqual((await solve(q,p,'')).indices,[1]);
  assert.deepEqual((await solve(q,{...p,bank:[]},'上海')).indices,[]);
  assert.equal(fake.mock.callCount(),0);
});
test('只填 DeepSeek，服务不通时提供可诊断的失败原因',async t=>{
  const before=globalThis.chrome;
  t.after(()=>{globalThis.chrome=before;});
  const store={};
  globalThis.chrome={storage:{local:{get:async()=>store,set:async delta=>Object.assign(store,delta)}}};
  const fake=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:402}));
  const p={credentials:{deepseek:'mock'},dailyCents:10,faultCalls:1};
  const run=()=>answerQuestion(q,p,undefined,async()=> 'local-test');
  assert.match((await run()).source,/DeepSeek.*额度/);
  fake.mock.mockImplementation(async()=>{throw new DOMException('timeout','TimeoutError');});
  const timed=await run();
  assert.deepEqual(timed.indices,[]);
  assert.match(timed.source,/DeepSeek.*超时/);
  p.dailyCents=0;
  assert.deepEqual((await run()).indices,[]);
  assert.equal(fake.mock.callCount(),2);
});
test('随机补选可关闭，只处理完整题目，单选和多选都不越界，取消后不作答',async()=>{
  const p={provider:'domestic',answerAI:true,randomFallback:true,online:false};
  const fallback=await solve(q,p,'');
  assert.equal(fallback.kind,'随机补选');
  assert.equal(fallback.indices.length,1);
  for(let i=0;i<60;i++) {
    const {indices}=randomSelection({...q,multi:true},'测试');
    assert(indices.length>=2 && indices.length<=3);
    assert.equal(new Set(indices).size,indices.length);
    assert(indices.every(i=>i>=0 && i<q.options.length));
  }
  assert.deepEqual((await solve(q,p,'',AbortSignal.abort())).indices,[]);
  assert.deepEqual((await solve({...q,truncated:true},p,'')).indices,[]);
  assert.deepEqual((await solve(q,{...p,randomFallback:false},'')).indices,[]);
});

