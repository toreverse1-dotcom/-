import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAnswers} from '../extension/providers.js';
import {checkLinear} from '../extension/linear.js';

const choice={options:['A','B','C','D'],hasPictures:true};
const blanks={blanks:3,hasPictures:true};
const ordered={goal:'ordered',rows:[[1,1,1,1],[2,-1,2,2],[3,2,-4,3]]};
const except={goal:'except',rows:[[1,3,2,1,1],[0,1,'a','-a',-1],[1,2,0,3,3]],options:[0,1,2,3]};
const classify={goal:'classify',rows:[[1,1,1,1],[1,2,'a',2],[1,4,'a^3',3]],
  options:['always','never','ifUnique','ifMany']};
test('连续的数字零保留位置，按增广矩阵校验整数解',()=>{
  for (const answers of [[1,0,0],['1','0','0'],[3,1,-1]]) {
    const result=parseAnswers(JSON.stringify({answers,check:ordered}),blanks);
    assert.deepEqual(result.values,['1','0','0']);
    assert.match(result.check,Number(answers[0])===1?/相符/:/修正/);
  }
  assert.equal(parseAnswers(JSON.stringify({answers:[1,0],check:ordered}),blanks),null);
  assert.deepEqual(checkLinear({goal:'ordered',rows:[[1,2,7],[1,-1,-2]]},{blanks:2}),{values:['1','3']});
});
test('参数条件题检查秩，选项反序后跟随选项字母',()=>{
  assert.equal(checkLinear({...except,options:[2,3,0,1]},{options:['0','1','2','3']}),undefined);
  assert.deepEqual(checkLinear(except,choice),{indices:[2]});
  assert.deepEqual(checkLinear({...except,options:[2,3,0,1]},choice),{indices:[0]});
  assert.deepEqual(checkLinear(classify,choice),{indices:[2]});
  assert.deepEqual(checkLinear({...classify,options:classify.options.toReversed()},choice),{indices:[1]});
});
test('转写不完整、目标不明确、无唯一证据或超出范围时不接管模型答案',()=>{
  for (const check of [null,{}, {rows:[{},{}]}, {...except,options:[1,1,2,3]},
    {...except,options:[0,'1',2,3]}, {...except,rows:[[1,0,2],[0,'a',0]]},
    {...except,rows:[[1,0,2],[0,'a^2',1]]}, {...except,rows:[[1,0,2],[0,'a+1',1]]},
    {...classify,rows:[[1,0,0],[0,'a',0]]}, {...classify,rows:[[1,0,1],[0,101,2]]},
    {...classify,rows:[[1,2,2],[2,'a',3]]}]) {
    assert.equal(checkLinear(check,choice),undefined);
    assert.deepEqual(parseAnswers(JSON.stringify({answers:['D'],check}),choice),{indices:[3]});
  }
  assert.equal(checkLinear(except,{...choice,multi:true}),undefined);
  assert.equal(checkLinear(classify,{...choice,judge:true}),undefined);
  assert.equal(checkLinear({...ordered,rows:[[1,1,0],[2,2,0]]},{blanks:2}),undefined);
  assert.equal(checkLinear({...ordered,rows:[[1,1,1],[1,-1,0]]},{blanks:2}),undefined);
  assert.deepEqual(parseAnswers(JSON.stringify({answers:['B'],check:except}),{...choice,hasPictures:false}),{indices:[1]});
});
