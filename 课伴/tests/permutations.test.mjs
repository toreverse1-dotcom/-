import test from 'node:test';
import assert from 'node:assert/strict';
import {solve} from '../extension/answers.js';
import {parseAnswers} from '../extension/providers.js';
import {permutationAnswer} from '../extension/permutations.js';

const opt=['1','2','3','4'];
const reverse=['s','n-s','n(n-1)/2-s','n(n+1)/2-s'];
const residues=['n=4k','n=4k+1','n=4k+2','n=4k+3'];
const images=opt.map((_,i)=>'见配图选项 '+'ABCD'[i]);
const rows=[
  {stem:'1【单选题】排列(24153), (25314), (43251), (34251)中偶排列的个数为(  ). （5.0分）',options:opt},
  {stem:'2【多选题】设 n≥2，则排列n(n−1)⋯21是奇排列的条件是？（5.0分）',options:residues,multi:true},
  {stem:'3【填空题】排列451326的逆序数为_____. （5.0分）',options:[],blanks:1},
  {stem:'4【填空题】若排列1274j56k9是奇排列，则 j=___, k=____. （5.0分）',options:[],blanks:2},
  {stem:'5【单选题】设i_1 i_2…i_n是1,2,…,n的一个排列，且它的逆序数为s，则排列i_n i_{n-1}…i_2 i_1的逆序数为(  ).（5.0分）',options:reverse}
];
const expected=[[1],[2,3],['7'],['3','8'],[2]];
test('五种可读排列题本机独立计算，不访问模型或搜索',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected');});
  for (const [i,row] of rows.entries()) {
    const a=await solve(row,{answerAI:true,provider:'domestic',randomFallback:true},'');
    assert.equal(a.kind,'本机计算',row.stem);
    assert.deepEqual(a.values??a.indices,expected[i],row.stem);
  }
  assert.equal(fetch.mock.callCount(),0);
});
test('图片转写与实际可见数字相符时复核，选项和空序改变后按新位置计算',()=>{
  const ask=(q,answers,check)=>parseAnswers(JSON.stringify({answers,check}),{...q,hasPictures:true,visual:true});
  const first={options:['2','4','1','3'],sequences:['24153','25314','43251','34251']};
  assert.deepEqual(ask(first,['C'],{goal:'countEven'}).indices,[0]);
  assert.deepEqual(ask({multi:true,options:residues.toReversed()},['ACD'],{goal:'descOdd'}).indices,[0,1]);
  const third={blanks:1,sequences:['451326']};
  assert.deepEqual(ask(third,['000000'],{goal:'inv'}).values,['7']);
  assert.equal(ask(third,['000000'],{goal:'inv',seq:'451236'}),null);
  assert.equal(ask(third,['000000']),null);
  assert.deepEqual(ask({blanks:2},[0,8],{goal:'fillOdd',seq:'1274j56k9',order:'kj'}).values,['8','3']);
  assert.deepEqual(ask({options:images},['D'],{goal:'reverse',options:reverse.toReversed()}).indices,[1]);
});
test('所有二至七阶排列用插入排序交换次数作独立对照',()=>{
  function* permutations(rest,prefix='') {
    if (!rest) yield prefix;
    for (const ch of rest) yield* permutations(rest.replace(ch,''),prefix+ch);
  }
  for (let n=2;n<=7;n++) for (const s of permutations('1234567'.slice(0,n))) {
    const a=[...s];let count=0;
    for (let i=1;i<a.length;i++) for (let j=i;j && a[j]<a[j-1];j--) {
      [a[j-1],a[j]]=[a[j],a[j-1]];count++;
    }
    const result=permutationAnswer({blanks:1,stem:'排列'+s+'的逆序数是'});
    assert.deepEqual(result.values,[String(count)]);
  }
});
test('方向、题目类型或输入不明确时不猜测，负号和分母不能互换',()=>{
  assert.deepEqual(permutationAnswer({...rows[1],stem:'排列n(n-1)...21为偶排列的条件是'}).indices,[0,1]);
  assert.deepEqual(permutationAnswer({...rows[3],stem:'设排列1274j56k9是偶排列,则j=_,k=_'}).values,['8','3']);
  assert.deepEqual(permutationAnswer({...rows[0],stem:'排列(213),(312),(321)中奇排列的个数'}).indices,[1]);
  for (const stem of ['排列1132的逆序数','排列1230的逆序数','排列451326的逆序数加一','排列321的逆序数不是','填入验证码000000']) {
    assert.equal(permutationAnswer({blanks:1,stem}),undefined);
  }
  const q={options:opt,hasPictures:true};
  assert.equal(permutationAnswer(q,{goal:'countOdd',seq:['123','211']}),undefined);
  assert.equal(permutationAnswer(q,{goal:'countEven',seq:['123','4321']}),undefined);
  assert.equal(permutationAnswer({...q,blanks:2},{goal:'fillOdd',seq:'9845jk',order:'jk'}),undefined);
  assert.equal(permutationAnswer({...q,options:images},{goal:'reverse',options:['s','-s','n(n+1)/2-s','n(n-1)/3-s']}),undefined);
  assert.equal(permutationAnswer({...q,options:residues,multi:true},{goal:'descOdd',options:residues.toReversed()}),undefined);
});
test('只在多选时接受完整的紧凑字母列表，拒绝解释、重复和越界',()=>{
  const ask=answers=>parseAnswers(JSON.stringify({answers}),rows[1]);
  for (const x of ['CD',['CD'],['C、D'],['d，c']]) assert.deepEqual(ask(x),{indices:[2,3]});
  for (const x of ['答案CD',['C、C'],['C、E'],'C or D','C.D',[],['D','C','D']]) assert.equal(ask(x),null);
  assert.equal(parseAnswers('{"answers":["CD"]}',rows[0]),null);
});
