// Small, exact polynomials. A sorted monomial is the key, e.g. a^2*b -> aab.
// No code evaluation, floating-point probes or general expression language.
import {fillPair} from './permutations.js';

const constant=n=>new Map(BigInt(n)?[['',BigInt(n)]]:[]);
const maxCoefficient=10n**48n;
function add(a,b,sign=1n) {
  const out=new Map(a);
  for (const [k,v] of b) {
    const n=(out.get(k)||0n)+sign*v;
    if (n) out.set(k,n);
    else out.delete(k);
  }
  if (out.size>128) throw RangeError();
  return out;
}
function multiply(a,b) {
  if (a.size*b.size>2048) throw RangeError();
  const out=new Map();
  for (const [s,x] of a) for (const [t,y] of b) {
    if (s.length+t.length>8) throw RangeError();
    const k=[...s+t].sort().join('');
    const n=(out.get(k)||0n)+x*y;
    if (n) out.set(k,n);
    else out.delete(k);
    if (out.size>128 || n>maxCoefficient || n< -maxCoefficient) throw RangeError();
  }
  return out;
}
const canonical=p=>JSON.stringify([...p].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,String(v)]));

// Only integer coefficients, variables a..d or x, + - * parentheses and small powers.
function polynomial(value) {
  if (typeof value!=='string' && !Number.isSafeInteger(value)) throw TypeError();
  if (String(value).length>80 || /\d\s+\d/u.test(String(value))) throw SyntaxError();
  // NFKC would turn a⁻¹ into a−1 and silently change its meaning.
  const s=String(value).replace(/²/g,'^2').replace(/³/g,'^3')
    .replace(/[−–]/g,'-').replace(/·|×|\\cdot|\\times/g,'*').replace(/\s/g,'')
    .replace(/\^\{([1-6])\}/g,'^$1');
  if (!s || /[^0-9abcdx+*()^-]/.test(s)) throw SyntaxError();
  let i=0;
  function atom(depth) {
    if (depth>5) throw RangeError();
    let p;
    const ch=s[i];
    if (ch==='(') {
      i++;
      p=sum(depth+1);
      if (s[i++]!==')') throw SyntaxError();
    } else if (ch && 'abcdx'.includes(ch)) {
      i++;
      p=new Map([[ch,1n]]);
    } else {
      const m=/^(?:0|[1-9]\d{0,5})(?!\d)/.exec(s.slice(i));
      if (!m) throw SyntaxError();
      p=constant(m[0]);
      i+=m[0].length;
    }
    if (s[i]==='^') {
      const n=Number(s[i+1]);
      if (!(n>=1 && n<=6)) throw SyntaxError();
      i+=2;
      const base=p;
      for (let j=1;j<n;j++) p=multiply(p,base);
    }
    return p;
  }
  function sum(depth) {
    let out=constant(0);
    do {
      const sign=s[i]==='-'?-1n:1n;
      if (s[i]==='-' || s[i]==='+') i++;
      let p=atom(depth);
      while (s[i] && '*abcdx('.includes(s[i])) {
        if (s[i]==='*') i++;
        p=multiply(p,atom(depth));
      }
      out=add(out,p,sign);
    } while (s[i]==='+' || s[i]==='-');
    return out;
  }
  const p=sum(0);
  if (i!==s.length) throw SyntaxError();
  return p;
}

function determinant(rows) {
  if (rows.length===1) return rows[0][0];
  return rows[0].reduce((sum,p,j)=>{
    if (!p.size) return sum;
    const minor=rows.slice(1).map(row=>row.filter((_,k)=>j!==k));
    return add(sum,multiply(p,determinant(minor)),j%2?-1n:1n);
  },constant(0));
}
export const determinantGoal=goal=>['det','coeff','termNeg','termPos'].includes(goal);
export const determinantHint=q=>/行列式|\\begin\{vmatrix\}|\bdet\s*\(/i.test(q.stem||'');

// Keep a canonical transcription only while comparing independent readings.
// Equal answers alone cannot establish that the models read the same matrix.
export function checkDeterminant(q,c) {
  if (!determinantGoal(c?.goal) || q.judge || q.multi || q.truncated ||
      (!q.hasPictures && !determinantHint(q))) return;
  const {goal,rows,seq,order,power}=c;
  const stem=q.visual?'':(q.stem||'').replace(/\s/g,'');
  const n=stem.match(/(\d+|[二三四五六七八九])阶行列式/)?.[1];
  const size=n?Number(n) || '零一二三四五六七八九'.indexOf(n):0;
  const exponent=stem.match(/x(?:\^\{?([0-8])\}?|([²³]))的系数/);
  if (exponent && (goal!=='coeff' || power!==Number(exponent[1] || (exponent[2]==='²'?2:3)))) return;
  if (goal==='termNeg' || goal==='termPos') {
    const labels=[...stem.matchAll(/([a-z])(?:=|＝)_{2,}/g)].map(m=>m[1]);
    if (q.blanks!==2 || typeof seq!=='string' || typeof order!=='string' ||
        (labels.length===2 && labels.join('')!==order) ||
        (size>0 && seq.length!==size) || (/负号/.test(stem) && goal!=='termNeg') ||
        (/正号/.test(stem) && goal!=='termPos')) return;
    // Columns are in ascending row order. Negative terms have odd parity.
    const answer=fillPair({seq,order,goal:goal==='termNeg'?'fillOdd':'fillEven'});
    if (answer) return {answer,reading:[goal,seq,order]};
    return;
  }
  if (!Array.isArray(rows) || rows.length<2 || rows.length>5 || (size>0 && size!==rows.length) ||
      rows.some(r=>!Array.isArray(r) || r.length!==rows.length)) return;
  try {
    const matrix=rows.map(r=>r.map(polynomial));
    const reading=[goal,matrix.map(r=>r.map(canonical))];
    let result=determinant(matrix);
    if (goal==='coeff') {
      if (!Number.isInteger(power) || power<0 || power>8 ||
          matrix.flat().some(p=>[...p.keys()].some(k=>/[^x]/.test(k)))) return;
      reading.push(power);
      result=constant(result.get('x'.repeat(power))||0n);
    }
    if (q.blanks) {
      if (q.blanks!==1 || [...result.keys()].some(k=>k!=='')) return;
      return {answer:{values:[String(result.get('')||0n)]},reading};
    }
    if (!Array.isArray(q.options) || q.options.length<2 || q.options.length>12 ||
        (c.options!=null && (!Array.isArray(c.options) || c.options.length!==q.options.length))) return;
    const options=q.options.map((text,i)=>{
      const fromImage=/^(?:见配图选项 [A-L]|\[图\d+\])$/.test(text);
      const value=canonical(polynomial(fromImage?c.options?.[i]:text));
      if (!fromImage && c.options && value!==canonical(polynomial(c.options[i]))) throw SyntaxError();
      return value;
    });
    const hit=options.indexOf(canonical(result));
    if (hit<0 || new Set(options).size!==options.length) return;
    reading.push(options);
    return {answer:{indices:[hit]},reading};
  } catch {return;}
}

// Recognize only a complete, unambiguous text question. Other wording is
// routed to the model rather than guessing the intended operation.
export function textDeterminant(q) {
  if (q.hasPictures || !determinantHint(q)) return;
  const s=q.stem.replace(/^\s*(?:\d+[.、]?\s*)?【(?:单选|填空)题】/,'')
    .replace(/[（(]\d+(?:\.\d+)?分[）)]\s*$/,'').replace(/\$/g,'').trim();
  const m=s.match(/^(?:计算|求|已知)?\s*(?:行列式)?\s*(?:D_?\d?\s*=\s*)?(?:\\begin\{vmatrix\}([^{}]+)\\end\{vmatrix\}|det\s*\((\[\s*\[[^\(\)]+\]\s*\])\))\s*([^\n]*)$/);
  if (!m) return;
  const suffix=m[3].replace(/\s/g,'').replace(/[。.?？_（）()]+$/,'');
  const coeff=suffix.match(/^[,，]?(?:则)?(?:D_?\d?)?中x(?:\^\{?([1-8])\}?|²)的系数(?:为|是|=)?$/);
  if (!coeff && !/^(?:=|为|是|的值为)?$/.test(suffix)) return;
  let rows;
  try {
    rows=m[1]?m[1].split('\\\\').map(r=>r.split('&').map(v=>v.trim())):JSON.parse(m[2]);
  } catch {return;}
  return checkDeterminant(q,{goal:coeff?'coeff':'det',power:Number(coeff?.[1]||2),rows})?.answer;
}
