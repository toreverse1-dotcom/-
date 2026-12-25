// Bounded, one-line permutations on 1..n. No evaluation of model-generated
// expressions. Only solve a recognized task with exactly one matching result.
const compact=s=>s.normalize('NFKC').replace(/[\s$\\{}_*]/g,'').replace(/[−–]/g,'-')
  .replace(/[,，、]/g,',').replace(/(?:\.{3,}|…+|⋯+|cdots|ldots)/g,'…');
const digits='123456789';
const valid=s=>typeof s==='string' && s.length>=2 && s.length<=9 &&
  [...s].sort().join('')===digits.slice(0,s.length);
function inversions(s) {
  let count=0;
  for (let i=0;i<s.length;i++)
    for (let j=i+1;j<s.length;j++) if (s[i]>s[j]) count++;
  return count;
}
const parity=ch=>ch==='奇'?'Odd':'Even';
function recognize(source) {
  const s=compact(source).replace(/^(?:\d+[.、,]?)?【(?:单选|多选|填空)题】/,'')
    .replace(/\(\d+(?:\.\d+)?分\)$/,'').replace(/[(）).。?！!]+$/,'');
  let m=s.match(/^(?:求|计算)?(?:排列)?\(?([1-9]{2,9})\)?的逆序数(?:为|是|等于)?$/);
  if (m) return {goal:'inv',seq:m[1]};
  m=s.match(/^(?:下列|以下)?排列((?:\([1-9]{2,9}\),?){2,12})中(?:的)?(奇|偶)排列的?个数(?:为|是)?$/);
  if (m) return {goal:'count'+parity(m[2]),seq:m[1].match(/\d+/g)};
  m=s.match(/^(?:已知|若|设)?排列([1-9a-z]{3,9})(?:为|是)(奇|偶)排列,?(?:则|求)?([a-z])=,([a-z])=$/);
  if (m) return {goal:'fill'+parity(m[2]),seq:m[1],order:m[3]+m[4]};
  m=s.match(/^(?:设n(?:≥|>=|geq?)2,?(?:则)?)?排列n\(n-1\)…21(?:是|为)(奇|偶)排列的条件(?:是|为)?$/);
  if (m) return {goal:'desc'+parity(m[1])};
  if (/^(?:设|若)i1i2…in是1,2,…,n的一个排列,?且(?:它的|其)?逆序数(?:为|是)s,?则排列ini(?:\(n-1\)|n-1)…i2i1的逆序数(?:为|是)?$/.test(s))
    return {goal:'reverse'};
}
function optionsOf(q,check) {
  const list=q.options;
  if (check.options && (!Array.isArray(check.options) || check.options.length!==list.length)) return;
  const values=[];
  for (const [i,text] of list.entries()) {
    const uncertain=/^(?:见配图选项 [A-L]|\[图\d+\])$/.test(text);
    const read=check.options?.[i];
    if (read!=null && !(typeof read==='string' && read.length<=60 || Number.isSafeInteger(read))) return;
    if (uncertain && read==null) return;
    const value=compact(uncertain?String(read):text);
    if (!uncertain && read!=null && compact(String(read))!==value) return;
    values.push(value);
  }
  if (new Set(values).size===list.length) return values;
}
function numberAnswer(q,check,value) {
  if (q.blanks===1) return {values:[String(value)]};
  if (q.blanks || q.multi) return;
  const options=optionsOf(q,check);
  if (!options?.every(v=>/^\d{1,2}$/.test(v))) return;
  const hits=options.flatMap((v,i)=>Number(v)===value?[i]:[]);
  if (hits.length===1) return {indices:hits};
}
export function fillPair({seq,order,goal}) {
  if (typeof seq!=='string' || !/^[1-9a-z]{3,9}$/.test(seq) || new Set(seq).size!==seq.length ||
      typeof order!=='string' || !/^[a-z]{2}$/.test(order) || order[0]===order[1] ||
      !seq.includes(order[0]) || !seq.includes(order[1])) return;
  const missing=[...digits.slice(0,seq.length)].filter(d=>!seq.includes(d));
  if (missing.length!==2) return;
  const trial=seq.replace(order[0],missing[0]).replace(order[1],missing[1]);
  if (!valid(trial)) return;
  // Swapping two distinct entries always changes parity.
  if (inversions(trial)%2!==Number(goal==='fillOdd')) missing.reverse();
  return {values:missing};
}
function answer(q,check) {
  const {goal}=check;
  const seq=check.seq??(goal==='inv'?q.sequences?.[0]:q.sequences);
  if (q.sequences && JSON.stringify(q.sequences)!==JSON.stringify(Array.isArray(seq)?seq:[seq])) return;
  switch (goal) {
    case 'inv':
      if (valid(seq)) return numberAnswer(q,check,inversions(seq));
      break;
    case 'countOdd': case 'countEven':
      if (!Array.isArray(seq) || seq.length<2 || seq.length>12 ||
          !seq.every(s=>valid(s) && s.length===seq[0].length)) return;
      return numberAnswer(q,check,seq.filter(s=>inversions(s)%2===Number(goal==='countOdd')).length);
    case 'fillOdd': case 'fillEven':
      if (q.blanks===2) return fillPair(check);
      break;
    case 'descOdd': case 'descEven': {
      if (!q.multi || q.blanks) return;
      const options=optionsOf(q,check);
      if (options?.length!==4) return;
      const residues=options.map(v=>{
        const m=v.match(/^n=4k([+-][123])?$/);
        return m?(4+Number(m[1]||0))%4:-1;
      });
      if (residues.includes(-1) || new Set(residues).size!==4) return;
      // A decreasing arrangement has n(n-1)/2 inversions.
      return {indices:residues.flatMap((r,i)=>((r>=2)===(goal==='descOdd'))?[i]:[])};
    }
    case 'reverse': {
      if (q.blanks || q.multi) return;
      const options=optionsOf(q,check);
      // Reversal complements each pair. Accept only the exact expression.
      const hits=options?.flatMap((v,i)=>/^(?:n\(n-1\)\/2|d?fracn\(n-1\)2)-s$/.test(v)?[i]:[]);
      if (hits?.length===1) return {indices:hits};
    }
  }
}
export function permutationAnswer(q,transcript) {
  if (q.judge || q.truncated || (!q.blanks && !q.options?.length)) return;
  const check=q.hasPictures?transcript:recognize(q.stem);
  if (!check || typeof check.goal!=='string') return;
  return answer(q,check);
}
