// Only bounded data are accepted. No expression evaluator and no floating
// point pivots. A failed precondition means the checker has no verdict.
const fail=()=>{throw new RangeError('unsupported');};
function fraction(n,d=1n) {
  if (!d) fail();
  if (d<0n) {n=-n;d=-d;}
  let a=n<0n?-n:n,b=d;
  while (b) [a,b]=[b,a%b];
  return [n/a,d/a];
}
function read(v) {
  if (typeof v!=='number' && typeof v!=='string') fail();
  const m=String(v).trim().replace(/−/g,'-').match(/^(-?)(\d{1,9})(?:\/(\d{1,9})|\.(\d{1,8}))?$/);
  if (!m) fail();
  return fraction(BigInt(m[1]+m[2]+(m[4]||'')),m[4]?10n**BigInt(m[4].length):BigInt(m[3]||1));
}
const str=([n,d])=>d===1n?String(n):n+'/'+d;
const add=([a,b],[c,d])=>fraction(a*d+c*b,b*d);
const mul=([a,b],[c,d])=>fraction(a*c,b*d);
const sub=(x,[a,b])=>add(x,[-a,b]);
const div=(x,[a,b])=>mul(x,[b,a]);
const pow=([a,b],n)=>fraction(a**BigInt(n),b**BigInt(n));
const sum=xs=>xs.reduce(add,[0n,1n]);
function integer(n,min,max) {
  if (!Number.isInteger(n) || n<min || n>max) fail();
  return n;
}
function matrix(rows) {
  if (!Array.isArray(rows)) fail();
  integer(rows.length,1,8);
  const width=integer(rows[0]?.length,1,9);
  return rows.map(row=>{
    if (!Array.isArray(row) || row.length!==width) fail();
    return row.map(read);
  });
}
function reduce(rows,width) {
  let pivot=0;
  for (let j=0;j<width && pivot<rows.length;j++) {
    const r=rows.findIndex((row,i)=>i>=pivot && row[j][0]!==0n);
    if (r<0) continue;
    [rows[pivot],rows[r]]=[rows[r],rows[pivot]];
    const unit=rows[pivot]=rows[pivot].map(x=>div(x,rows[pivot][j]));
    for (let i=0;i<rows.length;i++) if (i!==pivot) {
      const factor=rows[i][j];
      if (factor[0]) rows[i]=rows[i].map((x,k)=>sub(x,mul(factor,unit[k])));
    }
    pivot++;
  }
  return pivot;
}
function choose(n,k) {
  integer(n,0,100);integer(k,0,n);
  let v=1n;
  for (let i=1;i<=k;i++) v=v*BigInt(n-i+1)/BigInt(i);
  return [v,1n];
}
export const exactGoal=g=>['rank','productEntry','inverseEntry','rationalSystem',
  'choose','binomial','mean','variance','derivativeAt','integral'].includes(g);
function compute(c,record) {
  const {goal}=c;
  const scalar=(name,value=read(c[name]))=>{record[name]=str(value);return value;};
  const index=(name,max)=>integer(record[name]=c[name],1,max)-1;
  if (goal==='choose' || goal==='binomial') {
    const {n,k}=c,comb=choose(n,k);
    Object.assign(record,{n,k});
    if (goal==='choose') return [comb];
    const p=scalar('p');
    if (p[0]<0n || p[0]>p[1] || n>30) fail();
    return [mul(comb,mul(pow(p,k),pow(sub(read(1),p),n-k)))];
  }
  if (['mean','variance','derivativeAt','integral'].includes(goal)) {
    const polynomial=goal==='derivativeAt' || goal==='integral';
    const list=polynomial?c.coeffs:c.data;
    if (!Array.isArray(list)) fail();
    integer(list.length,1,polynomial?11:50);
    const values=list.map(read);
    record.values=values.map(str);
    if (goal==='derivativeAt') {
      const x=scalar('x');
      return [sum(values.slice(1).map((v,i)=>mul(mul(v,read(i+1)),pow(x,i))))];
    }
    if (goal==='integral') {
      const a=scalar('a'),b=scalar('b');
      return [sum(values.map((v,i)=>mul(div(v,read(i+1)),sub(pow(b,i+1),pow(a,i+1)))))];
    }
    const n=read(values.length),mean=div(sum(values),n);
    if (goal==='mean') return [mean];
    record.ddof=integer(c.ddof,0,1);
    return [div(sum(values.map(v=>pow(sub(v,mean),2))),read(values.length-c.ddof))];
  }
  const rows=matrix(c.rows),n=rows.length,m=rows[0].length;
  record.rows=rows.map(r=>r.map(str));
  if (goal==='rank') return [read(reduce(rows,m))];
  if (goal==='rationalSystem') {
    if (m!==n+1 || reduce(rows,n)!==n) fail();
    return rows.map(r=>r[n]);
  }
  const i=index('i',n);
  if (goal==='productEntry') {
    const right=matrix(c.right),j=index('j',right[0].length);
    if (right.length!==m) fail();
    record.right=right.map(r=>r.map(str));
    return [sum(rows[i].map((x,k)=>mul(x,right[k][j])))];
  }
  if (goal!=='inverseEntry' || n!==m) fail();
  const j=index('j',n);
  rows.forEach((row,k)=>row.push(read(k===j?1:0)));
  if (reduce(rows,n)!==n) fail();
  return [rows[i][n]];
}
export function checkExact(q,c) {
  if (!exactGoal(c?.goal) || q.judge || q.multi || q.truncated) return;
  try {
    const reading={goal:c.goal};
    const values=compute(c,reading).map(str);
    if (values.some(s=>s.length>120)) return;
    if (q.blanks) return q.blanks===values.length?{answer:{values},reading}:undefined;
    if (values.length!==1 || !q.options?.length) return;
    const options=q.options.map((v,i)=>str(read(/见配图选项|\[图\d+\]/.test(v)?c.options?.[i]:v)));
    const indices=options.flatMap((s,i)=>s===values[0]?[i]:[]);
    if (indices.length===1) return {answer:{indices},reading:{...reading,options}};
  } catch {return;}
}
// Match only whole unambiguous tasks, never part of a word problem.
export function textExact(q) {
  if (q.hasPictures || !q.stem || q.stem.length>1000) return;
  const s=q.stem.replace(/^\s*(?:\d+[.、]?\s*)?【(?:单选题|填空题)】/,'').replace(/\s/g,'')
    .replace(/[（(]\d+(?:\.\d+)?分[)）]$/,'').replace(/(?:为|是|=|：)?(?:\(\)|（）|[_?？。.])*$/,'');
  let m=s.match(/^(?:计算|求)?(?:组合数)?C[(（](\d{1,3})[,，](\d{1,3})[)）]$/i);
  if (m) return checkExact(q,{goal:'choose',n:+m[1],k:+m[2]})?.answer;
  m=s.match(/^(?:求|计算)?(?:数据)?\[?(-?\d+(?:\.\d+)?(?:[,，、]-?\d+(?:\.\d+)?)+)\]?的(平均数|平均值|总体方差|无偏样本方差)$/);
  if (m) return checkExact(q,{goal:m[2].includes('方差')?'variance':'mean',
    data:m[1].split(/[,，、]/),ddof:m[2]==='无偏样本方差'?1:0})?.answer;
  m=s.match(/^(?:计算|求)?(?:矩阵)?(?:[A-Z]=)?(\[\[.+\]\])的秩$/);
  if (m) {
    try {return checkExact(q,{goal:'rank',rows:JSON.parse(m[1])})?.answer;} catch {return;}
  }
}
