import test from 'node:test';
import assert from 'node:assert/strict';
import {answerQuestion} from '../extension/providers.js';
import {requestModel,waitForFreeRetry} from '../extension/advisor.js';

const q={stem:'请多选',options:['蓝','黄','紫','红'],multi:true};
const ask=(recheck,signal)=>answerQuestion({...q,recheck},{credentials:{zhipu:'test'}},signal,async()=> 'mock');
const busy=seconds=>new Response(JSON.stringify({error:{code:'1305'}}),
  {status:429,headers:{'Retry-After':String(seconds)}});
const reply=(content,finish_reason='stop')=>Response.json({choices:[{message:{content},finish_reason}]});
const endpoint='https://open.bigmodel.cn/api/paas/v4/chat/completions';
test('无结果、截断和非法选项有独立提示，不回显响应文本',async t=>{
  const responses=[reply('{"answers":[]}'),reply('PRIVATE','length'),reply(''),reply('PRIVATE')];
  t.mock.method(globalThis,'fetch',async()=>responses.shift());
  for (const re of [/未给出答案/,/截断/,/为空/,/有效选项/]) {
    const a=await ask(false);
    assert.deepEqual(a.indices,[]);
    assert.match(a.source,re);
    assert.doesNotMatch(a.source,/PRIVATE/);
  }
});
test('首轮限流期间跳过，复答等待短暂的 Retry-After 后才能重试一次',async t=>{
  const times=[];
  t.mock.method(globalThis,'fetch',async()=>{
    times.push(Date.now());
    return times.length===1?busy(1):reply('{"answers":["CD"]}');
  });
  assert.match((await ask(false)).source,/1305/);
  assert.match((await ask(false)).source,/暂停/);
  assert.equal(times.length,1);
  const a=await ask(true);
  assert.deepEqual(a.indices,[2,3]);
  assert.match(a.source,/限流结束/);
  assert.equal(times.length,2);
  assert(times[1]-times[0]>=1000);
});
test('长时间限流不等待，不绕开冷却，密钥测试保留原行为',async t=>{
  const f=t.mock.method(globalThis,'fetch',async()=>busy(90));
  await requestModel({endpoint},'test','',[],null,null,1000,{manualTest:true});
  assert.equal(await waitForFreeRetry(Date.now()+45000),false);
  assert.match((await ask(true)).source,/暂停/);
  assert.equal(f.mock.callCount(),1);
});
