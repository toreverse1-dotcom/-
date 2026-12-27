import test from 'node:test';
import assert from 'node:assert/strict';
import {reserve,settle,budgetStatus,limitsOf,dayInChina,reserveAmount,usageCost,yuan} from '../extension/budget.js';
import {diagnose} from '../extension/providers.js';
import {instruction} from '../extension/advisor.js';

const prefs={credentials:{deepseek:'ds-test',zhipu:'glm-test'},dailyCents:10,faultCalls:1};
const vision='data:image/jpeg;base64,masked';
const valid={action:'play',cause:'paused',backup:'wait'};
function install(t) {
  const saved=globalThis.chrome,network=globalThis.fetch;
  const store={},requests=[];
  globalThis.chrome={storage:{local:{
    get:async k=>({[k]:structuredClone(store[k])}),
    set:async data=>Object.assign(store,structuredClone(data))
  }}};
  t.after(()=>{globalThis.chrome=saved;globalThis.fetch=network;});
  const responses=[];
  globalThis.fetch=async (url,options)=>{
    const body=JSON.parse(options.body);
    requests.push({url,model:body.model,key:options.headers.Authorization,image:Array.isArray(body.messages[1].content),
      thinking:body.thinking.type,used:body.model==='deepseek-flash'?(await budgetStatus()).used:null});
    const next=responses.shift()??valid;
    if (next==='timeout') throw Error('timeout');
    if (typeof next==='number') return {ok:false,status:next};
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(next)}}],
      usage:next.noUsage?undefined:{prompt_tokens:120,completion_tokens:10}})};
  };
  const run=(id='fault1',settings={},picture=vision,signal)=>diagnose({...prefs,...settings},id,'summary',
    ['play','wait'],picture,signal,Date.now()+9000,async (_,v)=>v);
  return {store,requests,responses,run};
}

test('预算账本异常时不能当作跨日清空',async t=>{
  const {store}=install(t);
  for (const bad of [{day:''},{day:'2025-02-30'},{calls:-1}]) {
    store['diagnosisBudget.v1']={day:dayInChina(Date.now()),calls:1,used:10000,faultCount:1,...bad};
    await assert.rejects(reserve(prefs,'other',1000),/异常/);
  }
});
test('预留写入期间取消且未发请求，返还金额、次数和原故障额度',async t=>{
  const {requests,run,store}=install(t),controller=new AbortController();
  await reserve(prefs,'previous',1000);
  const initial=structuredClone(store);
  const save=chrome.storage.local.set;
  chrome.storage.local.set=async data=>{await save(data);controller.abort();};
  await run('new',{},null,controller.signal);
  assert.equal(requests.length,0);
  assert.deepEqual(store,initial);
});
test('预算精度、零开关、输入范围和北京时间零点',()=>{
  assert.equal(dayInChina(Date.parse('2026-03-20T15:59:59Z')),'2026-03-20');
  assert.equal(dayInChina(Date.parse('2026-03-20T16:00:00Z')),'2026-03-21');
  assert.equal(usageCost({prompt_tokens:120,completion_tokens:10}),320);
  assert.equal(usageCost({prompt_tokens:0,completion_tokens:-8}),null);
  assert.equal(yuan(320),'¥0.00032');
  assert.equal(yuan(100000),'¥0.10');
  assert.deepEqual(limitsOf({}),{dailyCents:10,faultCalls:1});
  for (const bad of [{dailyCents:NaN},{dailyCents:-1},{dailyCents:1.2},{faultCalls:3},{faultCalls:-1}]) {
    assert.throws(()=>limitsOf(bad));
  }
});
test('先预留再请求，并发连接测试无法超支或清除故障次数',async t=>{
  install(t);
  const a={...prefs,dailyCents:1};
  const batch=await Promise.all([reserve(a,'f',6000),reserve(a,null,6000),reserve(a,null,4000)]);
  assert.match(batch[1].error,/预算/);
  assert.equal((await budgetStatus()).used,10000);
  await settle(batch[0],320);
  assert.equal((await budgetStatus()).used,4320);
  assert.match((await reserve(a,'f',1000)).error,/故障/);
  assert.equal((await reserve(a,'new',1000)).amount,1000);
  assert.equal((await budgetStatus()).calls,3);
});
test('跨天清零，迟到的旧账单不抵扣今天的费用，同一次故障仍有限次',async t=>{
  install(t);
  const now=Date.now;
  t.after(()=>{Date.now=now;});
  Date.now=()=>Date.parse('2026-03-20T15:59:59Z');
  const ticket=await reserve(prefs,'same',6000);
  Date.now=()=>Date.parse('2026-03-20T16:00:01Z');
  assert.equal((await budgetStatus()).used,0);
  assert.match((await reserve(prefs,'same',6000)).error,/故障/);
  await reserve(prefs,'other',4000);
  await settle(ticket,100);
  assert.equal((await budgetStatus()).used,4000);
});
test('同一故障已调用一次后转智谱，模型、图片、密钥严格隔离',async t=>{
  const {run,requests}=install(t);
  const first=await run();
  assert.equal(first.source,'DeepSeek Flash');
  assert.equal(first.vision,true);
  assert.equal(requests[0].used,reserveAmount(instruction,'summary',true));
  assert.equal((await budgetStatus()).used,320);
  const second=await run();
  assert.match(second.source,/智谱/);
  assert.match(second.note,/故障.*上限/);
  assert.deepEqual(requests.map(r=>[r.url,r.model,r.key,r.image,r.thinking]),[
    ['https://api.deepseek.com/chat/completions','deepseek-flash','Bearer ds-test',true,'disabled'],
    ['https://open.bigmodel.cn/api/paas/v4/chat/completions','glm-4.6v-flash','Bearer glm-test',true,'disabled']
  ]);
  assert.equal((await budgetStatus()).calls,1);
  assert.doesNotMatch(JSON.stringify([first,second]),/ds-test|glm-test|masked|prompt_tokens/);
});
test('两次上限允许图文转文字重试，新故障可单独调用',async t=>{
  const {run,requests,responses}=install(t);
  responses.push(400);
  assert.equal((await run('a',{faultCalls:2})).source,'DeepSeek Flash');
  assert.deepEqual(requests.map(r=>r.image),[true,false]);
  assert.match((await run('a',{faultCalls:2})).source,/智谱/);
  assert.equal((await run('b')).source,'DeepSeek Flash');
  assert.equal((await budgetStatus()).calls,3);
});
test('未填付费密钥、禁用、剩余预算不足或账本异常都直接尝试免费模型',async t=>{
  const {run,requests}=install(t);
  for(const settings of [{dailyCents:0},{faultCalls:0},{credentials:{zhipu:'glm-test'}}]) {
    assert.match((await run('a',settings)).source,/智谱/);
  }
  await reserve(prefs,'a',99000);
  assert.match((await run('b')).note,/预算/);
  chrome.storage.local.get=async()=>{throw Error('unavailable');};
  assert.match((await run('c')).source,/智谱/);
  assert.equal(requests.length,5);
  assert(requests.every(r=>r.key==='Bearer glm-test'));
});
test('写入失败时不发付费请求，只有智谱请求能发出',async t=>{
  const {run,requests}=install(t);
  chrome.storage.local.set=async()=>{throw Error('quota');};
  assert.match((await run()).source,/智谱/);
  assert.deepEqual(requests.map(r=>r.model),['glm-4.6v-flash']);
});
test('无效密钥、余额不足、限流、网络失败、模型指令不合法都自动切换',async t=>{
  const {run,requests,responses}=install(t);
  for(const failure of [401,402,429,503,'timeout',{action:'defer'}]) {
    responses.push(failure);
    const answer=await run(String(failure),{},null);
    assert.match(answer.source,/智谱/);
    assert.equal(answer.action,'play');
  }
  assert.equal(requests.length,12);
  assert(requests.every(r=>!r.image));
  assert.equal((await budgetStatus()).calls,6);
  assert.equal((await budgetStatus()).used,2*reserveAmount(instruction,'summary',false)+320);
});
test('用量缺失保留预留金额；两家均失败或缺少备用密钥回到本机，取消后不再调用',async t=>{
  const {run,responses,requests}=install(t);
  responses.push({...valid,noUsage:true},402,429,401);
  assert.match((await run('a')).note,/预留/);
  assert.equal((await budgetStatus()).used,reserveAmount(instruction,'summary',true));
  assert.equal((await run('b')).source,'本机恢复策略');
  assert.match((await run('c',{credentials:{deepseek:'ds-test'}})).note,/未设置智谱/);
  await run('d',{},null,AbortSignal.abort());
  assert.equal(requests.length,4);
});
