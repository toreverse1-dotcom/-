import test from 'node:test';
import assert from 'node:assert/strict';
import {lastAnswer,nextAttempt,attemptOrder,answerPolicy} from '../extension/answers.js';

const q={stem:'颜色',options:['红','蓝','绿','黄']};
const row={size:4,weak:1,selected:[0]};
test('65/66 有有效候选先用候选，校验过的数据优先，候选不合法才随机',()=>{
  const picked=lastAnswer(q,[{indices:[0]},{indices:[1],verified:true},{indices:[6]}]);
  assert.deepEqual(picked.indices,[1]);
  assert(picked.low && !picked.random);
  for (const multi of [true,false]) for(let i=0;i<24;i++){
    const result=lastAnswer({...q,multi},[{indices:[-1]},{indices:[0,0]}]);
    assert(result.random);
    assert(multi?result.indices.length>=2:result.indices.length===1);
    assert(result.indices.every(i=>i>=0 && i<4));
    assert.equal(new Set(result.indices).size,result.indices.length);
  }
});
test('多空优先使用完整候选，无候选才逐空补数字，不覆盖已有作答或写入截断题',()=>{
  assert.deepEqual(lastAnswer({blanks:2},[{values:['水','火']}]).values,['水','火']);
  const values=lastAnswer({blanks:3},[{values:['A']}]).values;
  assert.equal(values.length,3);
  assert(values.every(x=>/^[1-9]$/.test(x)));
  for(const flags of [{truncated:true},{chosen:[0]},{complete:true},{blanks:14},{options:['一']},{repair:{}}])
    assert(!lastAnswer({...q,...flags}));
  assert.equal(answerPolicy(q,{answerMode:'quick',answerAI:true,randomFallback:false}).randomFallback,false);
});
test('未达标只枚举低置信选项，跳过手填、已判对和已尝试的组合，限制重做次数',()=>{
  const rows=[{...row,manual:true},{...row,correct:true},{...row,weak:0},row];
  assert.deepEqual(nextAttempt(rows,[ [[],[],[],[1]] ]),{index:3,indices:[2]});
  assert.equal(nextAttempt(rows,[[],[],[]]),undefined);
  assert.equal(nextAttempt(rows.slice(0,3)),undefined);
  assert.equal(nextAttempt([{...row,size:2}],[[[1]]]),undefined);
  assert.deepEqual(nextAttempt([{...row,multi:true,selected:[0,1]}],[[[0,2]]]),{index:0,indices:[1,2]});
  assert.deepEqual(nextAttempt([row,{...row,correct:false,published:[3]}]),{index:1,indices:[3],published:true});
});
test('重做时按整卷题目核对题序，题目不全、选项变化或顺序有歧义则拒绝套用',()=>{
  const tags=(...ids)=>ids.map(tag=>({tag}));
  assert.deepEqual(attemptOrder(tags(1,2,3),tags(3,1,2)),[2,0,1]);
  assert.equal(attemptOrder(tags(1,2),tags(1)),undefined);
  assert.equal(attemptOrder(tags(1,2),tags(1,3)),undefined);
  assert.equal(attemptOrder(tags(1,2),tags(1,1)),undefined);
  assert.equal(attemptOrder(tags(1,1,2),tags(1,2,1)),undefined);
});
