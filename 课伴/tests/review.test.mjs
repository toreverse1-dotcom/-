import test from 'node:test';
import assert from 'node:assert/strict';
import {answerQuestion} from '../extension/providers.js';
import {solve} from '../extension/answers.js';
import {budgetStatus,reserveAmount} from '../extension/budget.js';
import {requestModel} from '../extension/advisor.js';

const q={stem:'选择示例',options:['蓝','红','白']};
const prefs={strictReview:true,credentials:{deepseek:'paid',zhipu:'free'},dailyCents:10,faultCalls:1};
const reply=(answers,extra={})=>Response.json({choices:[{message:{content:JSON.stringify({answers,...extra})}}],
  usage:{prompt_tokens:120,completion_tokens:10}});
const stream=(raw,finish='stop',done=true)=>{
  const data=[{choices:[{delta:{reasoning_content:'PRIVATE'}}]},
    {choices:[{delta:{content:raw}}]},
    {choices:[{delta:{},finish_reason:finish}],usage:{prompt_tokens:100,completion_tokens:100}}];
  const bytes=new TextEncoder().encode(': keep-alive\r\n\r\n'+data.map(item=>'data: '+JSON.stringify(item)+'\r\n\r\n').join('')+
    (done?'data: [DONE]\n\n':''));
  const body=new ReadableStream({start(controller){
    for (let i=0;i<bytes.length;i+=2) controller.enqueue(bytes.slice(i,i+2));
    controller.close();
  }});
  return new Response(body,{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
};
function setup(t,responses) {
  const saved=globalThis.chrome,store={},requests=[];
  globalThis.chrome={storage:{local:{get:async k=>({[k]:structuredClone(store[k])}),
    set:async delta=>Object.assign(store,structuredClone(delta))}}};
  t.after(()=>{globalThis.chrome=saved;});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const body=JSON.parse(options.body);
    requests.push({body,reserved:(await budgetStatus()).used});
    const result=responses.shift();
    return typeof result==='function'?result():result;
  });
  return {requests,run:(question=q,p=prefs,signal)=>answerQuestion(question,p,signal,async(_,v)=>v)};
}
test('两家互不传递回复，流式分片和用量正常，按新上限预留并结算',async t=>{
  const {run,requests}=setup(t,[stream('{"answers":["蓝色"],"unused":"PRIVATE"}'),reply(['蓝色'])]);
  const a=await run({stem:'天空颜色',blanks:1,options:[]});
  assert.deepEqual(a.values,['蓝色']);
  assert(a.reviewed);
  assert.equal(requests.length,2);
  const [ds,glm]=requests.map(r=>r.body);
  assert.equal(ds.thinking.type,'enabled');
  assert.equal(ds.stream,true);
  assert.equal(ds.max_tokens,4096);
  assert.equal(requests[0].reserved,reserveAmount(ds.messages[0].content,ds.messages[1].content,false,4096));
  assert.equal((await budgetStatus()).used,1000);
  assert.equal(glm.model,'glm-4.6v-flash');
  assert.notEqual(ds.messages[0].content,glm.messages[0].content);
  assert.doesNotMatch(JSON.stringify([glm,a]),/PRIVATE/);
  assert.doesNotMatch(JSON.stringify(glm),/蓝色/);
});
test('两次答案冲突不投票，不调用第三次，也不按旧设置随机补选',async t=>{
  const {run,requests}=setup(t,[reply(['A']),reply(['B'])]);
  const a=await run();
  assert.deepEqual(a.indices,[]);
  assert(a.conflict && a.review);
  assert.equal(requests.length,2);
  const p={strictReview:true,randomFallback:true,answerAI:true,provider:'domestic'};
  for (const question of [q,{...q,hasPictures:true}]) {
    const miss=await solve(question,p,'');
    assert(!miss.random && !miss.indices.length);
  }
});
test('高准确第三次独立验算，必须有两次原数据和复算结果同时相同',async t=>{
  const rank=rows=>reply([7],{check:{goal:'rank',rows}});
  const a=[[1,2],[2,4]],b=[[1,2],[2,3]];
  const {run,requests}=setup(t,[rank(a),rank(b),rank(a),rank(a),rank(b),rank([[2,1],[4,2]]),
    reply(['B']),reply(['A']),reply(['A'])]);
  const p={...prefs,dailyCents:100,arbitrate:true,questionImages:true};
  const matrix={stem:'矩阵的秩 [图1]',hasPictures:true,picture:'numbered',layoutPicture:'layout',blanks:1,options:[]};
  const result=await run(matrix,p);
  assert.deepEqual(result.values,['1']);
  assert(result.arbitrated && result.checked);
  assert.equal(requests[1].body.messages[1].content[1].image_url.url,'layout');
  assert.equal(requests[2].body.messages.length,2);
  assert((await run(matrix,p)).conflict);
  assert((await run(q,p)).conflict);
  assert.equal(requests.length,9);
});
test('单服务复核两次，多选忽略顺序，每次付费均核对预算',async t=>{
  const {run,requests}=setup(t,[reply(['B','A']),reply(['AB']),reply(['A']),reply(['A'])]);
  const p={...prefs,credentials:{deepseek:'paid'}};
  assert.deepEqual((await run({...q,multi:true},p)).indices,[0,1]);
  assert.equal((await budgetStatus()).calls,2);
  assert.equal((await budgetStatus()).used,640);
  const small=await run(q,{...p,dailyCents:2});
  assert.match(small.source,/预算/);
  assert.equal(requests.length,2);
});
test('第二份失效时最多尝试一次原服务，无第二份时保留复查',async t=>{
  const {run,requests}=setup(t,[reply(['B']),new Response(null,{status:503}),reply(['B']),reply(['A']),reply([])]);
  assert((await run()).reviewed);
  assert.deepEqual(requests.map(r=>r.body.model),['deepseek-flash','glm-4.6v-flash','deepseek-flash']);
  const a=await run(q,{...prefs,credentials:{zhipu:'free'}});
  assert.match(a.source,/未取得第二份/);
  assert(!a.indices.length && !a.reviewed);
});
test('收到第一份时取消，不写答案、不启动后续请求',async t=>{
  const cancel=new AbortController();
  const {run,requests}=setup(t,[()=>{cancel.abort();return reply(['A']);}]);
  const a=await run(q,prefs,cancel.signal);
  assert(!a.indices.length);
  assert.match(a.source,/取消/);
  assert.equal(requests.length,1);
});
test('复核前题面更换时不发第二次请求，不能沿用旧题结果',async t=>{
  const {run,requests}=setup(t,[reply(['A'])]);
  const a=await run(q,{...prefs,stillCurrent:async()=>false});
  assert(a.review && !a.indices.length);
  assert.match(a.source,/题目已变化/);
  assert.equal(requests.length,1);
});
test('流未结束、超长截断或被拒时均不能把部分结果当作有效答案',async t=>{
  const raw='{"answers":["A"]}';
  const list=[stream(raw,'length'),stream(raw,'stop',false),stream(raw,'content_filter')];
  t.mock.method(globalThis,'fetch',async()=>list.shift());
  for (let i=0;i<3;i++) {
    const result=await requestModel({endpoint:'mock',model:'mock'},'key','text',null,null,null,5000,
      {deep:true,parse:()=>({indices:[0]})});
    assert(result.error && !result.indices);
  }
});
