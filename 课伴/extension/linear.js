// Optional independent arithmetic on a model's transcription. Only accept a
// small integer augmented matrix, never formulas or executable expressions.
// With n <= 4 and |entry| <= 216 even 4! * 216^4 is exactly representable.
const integer=x=>Number.isInteger(x) && Math.abs(x)<=100;
const terms=new Map([['a',1],['a^2',2],['a^3',3],['-a',-1],['-a^2',-2],['-a^3',-3]]);
function det(rows) {
  if (rows.length===1) return rows[0][0];
  return rows[0].reduce((sum,x,j)=>x?sum+(j%2?-x:x)*det(rows.slice(1).map(r=>r.filter((_,k)=>k!==j))):sum,0);
}
function rank(rows) {
  if (!rows.length || !rows[0].length) return 0;
  const [first,...rest]=rows;
  const i=first.findIndex(v=>v!==0);
  if (i<0) return rank(rest);
  // Cross multiplication with exact integers avoids near-zero pivot tests.
  const next=rest.map(row=>row.map((v,j)=>first[i]*v-row[i]*first[j]).filter((_,j)=>j!==i));
  if (next.some(row=>row.some(x=>!Number.isSafeInteger(x)))) return NaN;
  return 1+rank(next);
}
const coefficients=rows=>rows.map(row=>row.slice(0,-1));
const substitute=(rows,a)=>rows.map(row=>row.map(x=>{
  const power=terms.get(x);
  return power?Math.sign(power)*a**Math.abs(power):x;
}));

export function checkLinear(check,q) {
  const rows=check?.rows;
  if (!Array.isArray(rows) || rows.length<2 || rows.length>4) return;
  const n=rows.length,m=rows[0]?.length-1;
  if (m<2 || m>4 || rows.some(row=>!Array.isArray(row) || row.length!==m+1 ||
      row.some(x=>!integer(x) && !terms.has(x)))) return;
  const variables=rows.flat().filter(x=>terms.has(x));
  if (q.blanks) {
    if (check.goal!=='ordered' || q.blanks!==m || m!==n || variables.length) return;
    const a=coefficients(rows),d=det(a);
    if (!d) return;
    const values=a.map((_,j)=>det(a.map((row,i)=>row.map((v,k)=>k===j?rows[i][m]:v)))/d);
    if (!values.every(Number.isSafeInteger) ||
        a.some((row,i)=>row.reduce((sum,x,j)=>sum+x*values[j],0)!==rows[i][m])) return;
    return {values:values.map(String)};
  }
  const opts=check.options;
  if (q.multi || q.judge || !variables.length || !Array.isArray(opts) ||
      opts.length!==q.options.length || new Set(opts).size!==opts.length) return;
  if (check.goal==='except') {
    // Never override the selected letter using a conflicting transcription.
    if (q.options.some((label,i)=>{
      const number=String(label).trim().replace(/^[A-L][.、．]\s*/i,'').replace('−','-');
      return /^[+-]?\d+$/.test(number) && Number(number)!==opts[i];
    })) return;
    // Exactly one row varies linearly. A full-rank minor is affine in a.
    // If it vanishes at an inconsistent value it cannot vanish elsewhere.
    if (n>m || variables.some(x=>Math.abs(terms.get(x))!==1) ||
        rows.filter(row=>row.some(x=>terms.has(x))).length!==1 ||
        opts.some(a=>!integer(a) || Math.abs(a)>6)) return;
    const bad=[];
    let full=false;
    for (const [i,a] of opts.entries()) {
      const matrix=substitute(rows,a),r=rank(coefficients(matrix));
      if (r===n) full=true;
      else if (rank(matrix)>r) bad.push(i);
    }
    if (full && bad.length===1) return {indices:bad};
  }
  if (check.goal==='classify' && n===m && opts.length===4 &&
      ['always','never','ifUnique','ifMany'].every(label=>opts.includes(label))) {
    // n constant independent columns in [A|b] prove its rank for every a.
    // Then every consistent system has a unique solution. Require a witness
    // for both consistency and inconsistency to rule out the other choices.
    const fixed=rows.map(row=>row.filter((_,j)=>rows.every(r=>integer(r[j]))));
    if (fixed[0].length!==n || !det(fixed)) return;
    const ds=[-2,-1,0,1,2].map(a=>det(coefficients(substitute(rows,a))));
    if (ds.includes(0) && ds.some(d=>d!==0)) return {indices:[opts.indexOf('ifUnique')]};
  }
}
