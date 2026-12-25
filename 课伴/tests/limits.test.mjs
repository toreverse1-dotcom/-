import test from 'node:test';
import assert from 'node:assert/strict';
import {requestModel} from '../extension/advisor.js';
test('智谱保留业务码，过滤服务端原文，自动请求遵守冷却期',async t=>{
  const service={endpoint:'https://open.bigmodel.cn/api/paas/v4/chat/completions',model:'glm-4.6v-flash'};
  const ask=manualTest=>requestModel(service,'FAKE','测试',['wait'],null,null,1000,{manualTest});
  let code,calls=0;
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;
    return Response.json({error:{code,message:'PRIVATE'}},{status:429,headers:{'Retry-After':'60'}});
  });
  for (const [value,label] of [['1113','账户'],['1308','使用上限'],['1302','请求过快'],['1305','模型当前繁忙']]) {
    code=value;
    const {error}=await ask(true);
    assert(error.includes(value) && error.includes(label) && !error.includes('PRIVATE'));
  }
  assert.match((await ask(false)).error,/暂停自动请求/);
  assert.equal(calls,4);
});
