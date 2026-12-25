import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDeterminant,textDeterminant} from '../extension/determinants.js';
import {parseAnswers} from '../extension/providers.js';
import {solve} from '../extension/answers.js';

const numeric=[[1,2,3,4],[0,2,0,0],[0,0,3,0],[1,0,0,4]];
const xRows=[['x+1',2,-1],[2,'x+2',-2],[3,0,'x+3']];
const block=[['a',0,0,'b'],[0,'a','b',0],[0,'c','d',0],['c',0,0,'d']];
const options=['(a²-b²)(b²-d²)','a^2d^2-b^2c^2','(ad-bc)^2','(ad+bc)^2'];
const single={hasPictures:true,stem:'行列式 [图1] =___',blanks:1};
const choice={hasPictures:true,stem:'四阶行列式',options:options.map((_,i)=>'[图'+(i+2)+']')};
const read=(q,check,answers)=>parseAnswers(JSON.stringify({answers,check}),q);
test('四道错题，错误的初选值由独立运算纠正，选项重排仍能定位',()=>{
  assert.deepEqual(read(single,{goal:'det',rows:numeric},[24]).values,['0']);
  const pair={...single,blanks:2,stem:'当[图1]、[图2]时项取负号'};
  const check={goal:'termNeg',seq:'2j1k3',order:'jk'};
  assert.deepEqual(read(pair,check,[4,5]).values,['5','4']);
  assert.deepEqual(read(pair,{...check,order:'kj'},[4,5]).values,['4','5']);
  assert.equal(read(pair,{...check,goal:'termPos'},[4,5]),null);
  assert.deepEqual(read(single,{goal:'coeff',power:2,rows:xRows},[-1]).values,['6']);
  assert.deepEqual(read(choice,{goal:'det',rows:block,options},['A']).indices,[2]);
  assert.deepEqual(read(choice,{goal:'det',rows:block,options:options.toReversed()},['A']).indices,[1]);
});
test('纯文本含完整方阵时可以离线计算，含糊的问法不套用',async()=>{
  const stem='1【填空题】计算行列式 D_2 = \\begin{vmatrix}2&3\\\\4&5\\end{vmatrix} = ___ (5.0分)';
  const q={stem,options:[],blanks:1};
  assert.deepEqual((await solve(q,{online:false},'')).values,['-2']);
  assert.deepEqual(textDeterminant({...q,stem:'det([[1,2],[2,4]])=___'}),{values:['0']});
  assert.deepEqual(textDeterminant({...q,stem:'已知行列式 det('+JSON.stringify(xRows)+')，则D3中x²的系数为____'}),{values:['6']});
  assert.equal(textDeterminant({...q,stem:stem.replace('计算','计算代数余子式')}),undefined);
  assert.equal(textDeterminant({...q,hasPictures:true}),undefined);
});
test('转写异常、非多项式、超限、选项歧义或文字与图中选项冲突均拒绝验算',()=>{
  assert.equal(checkDeterminant({...single,stem:'四阶行列式'}, {goal:'det',rows:[[1,0],[0,2]]}),undefined);
  assert.equal(checkDeterminant({...single,stem:'行列式中 x^{2} 的系数为____'}, {goal:'coeff',power:1,rows:xRows}),undefined);
  assert.equal(checkDeterminant({...single,stem:'当 j=___， k=___ 时，5阶行列式中某项取负号',blanks:2},
    {goal:'termNeg',seq:'2j1k3',order:'kj'}),undefined);
  for (const extra of ['a/2','a.1','window.foo()','a^9','(ab)^6','1 4','x-','1e9','a**2','√a','a⁻¹']) {
    assert.equal(read(single,{goal:'det',rows:[[0,extra],[0,1]]},[42]),null,extra);
  }
  for (const rows of [[],[1,2],[[1,2],[1,2,3]],[[1,2],[true,3]],[[null,1],[2,3]],Array(6).fill(Array(6).fill(1))])
    assert.equal(checkDeterminant(single,{goal:'det',rows}),undefined);
  assert.equal(checkDeterminant(single,{goal:'coeff',power:2,rows:block}),undefined);
  assert.equal(checkDeterminant(choice,{goal:'det',rows:block,options:[...options.slice(0,3),'(bc-ad)^2']}),undefined);
  assert.equal(checkDeterminant({...choice,options},{goal:'det',rows:block,options:options.toReversed()}),undefined);
  assert.equal(checkDeterminant(choice,{goal:'det',rows:block,options:['1','2','3','4']}),undefined);
});
test('用独立的整数行消元核对 400 个方阵，含负数、换行和奇异情形',()=>{
  let seed=71;
  const next=()=>((seed=seed*16807%2147483647)%15)-7;
  for (let n=2;n<=5;n++) for (let sample=0;sample<100;sample++) {
    const rows=Array.from({length:n},()=>Array.from({length:n},next));
    if (sample%10===0) rows[0]=[...rows[n-1]];
    const m=rows.map(r=>r.map(BigInt));
    let d=1n,sign=1n;
    for (let i=0;i<n-1;i++) {
      const pivot=m.findIndex((r,k)=>k>=i && r[i]);
      if (pivot<0) {sign=0n;break;}
      if (pivot!==i) {[m[i],m[pivot]]=[m[pivot],m[i]];sign=-sign;}
      for (let j=i+1;j<n;j++) for (let k=i+1;k<n;k++)
        m[j][k]=(m[i][i]*m[j][k]-m[j][i]*m[i][k])/d;
      d=m[i][i];
    }
    assert.deepEqual(checkDeterminant(single,{goal:'det',rows}).answer.values,[String(sign*m[n-1][n-1])]);
  }
});
