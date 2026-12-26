import {answerQuestion} from './providers.js';
import {permutationAnswer} from './permutations.js';
import {textDeterminant} from './determinants.js';
import {textExact} from './exact.js';
const norm = s => String(s).toLowerCase().replace(/[\s，,。？！?!、：:.；;“”"']/g,'');
const unresolved=source=>({indices:[],kind:'待复查',source});
export function answerPolicy(q,p) {
  if (!p.answerAI || !['quick','balanced','precision'].includes(p.answerMode)) return {...p};
  const precision=p.answerMode==='precision';
  const complex=q.blanks || q.hasPictures || q.multi || /行列式|矩阵|方程|排列|概率|积分|导数|求值|计算|不正确|错误的/.test(q.stem);
  return {...p,randomFallback:p.answerMode==='quick',arbitrate:precision,
    strictReview:precision || (p.answerMode==='balanced' && !!complex),
    visionFirst:p.answerMode==='balanced' && !!q.hasPictures};
}
// Called only after the configured models have failed on a complete question.
export function randomSelection(q,source) {
  const pool=q.options.map((_,i)=>i);
  const count=q.multi?2+Math.floor(Math.random()*(pool.length-1)):1;
  for (let i=0;i<count;i++) {
    const j=i+Math.floor(Math.random()*(pool.length-i));
    [pool[i],pool[j]]=[pool[j],pool[i]];
  }
  return {indices:pool.slice(0,count).sort((a,b)=>a-b),kind:'随机补选',source,random:true};
}
function rank(q, evidence) {
  if (/不属于|不正确|不符合|错误的是|哪项不是|除了|不包括|非下列/.test(q.stem)) return null;
  const hits = q.options.map(opt=>evidence.reduce((n,e)=>n + Number(norm(opt).length>=2 && norm(e.body).includes(norm(opt))),0));
  const best = Math.max(...hits);
  if (!best) return null;
  const indices = hits.flatMap((n,i)=>n===best?[i]:[]);
  if ((!q.multi && indices.length!==1) || indices.length===hits.length) return null;
  const first = evidence.find(e=>norm(e.body).includes(norm(q.options[indices[0]])));
  return {indices,kind:'线索匹配',source:first?.source || '课程资料'};
}
export function parseBank(input) {
  const raw=(input || '').trim();
  let rows;
  if (!raw || raw.startsWith('[')) {
    try { rows=JSON.parse(raw || '[]'); } catch { throw Error('题库 JSON 格式有误，也可以从表格复制两列粘贴'); }
  } else {
    rows=raw.split(/\r?\n/).filter(line=>line.trim()).map(line=>{
      const [stem,answers,...rest]=line.split('\t');
      if (!answers || rest.length) throw Error('请从表格复制两列：第一列题目，第二列答案；多选答案用竖线 | 隔开');
      return {题目:stem.trim(),答案:answers.split('|').map(s=>s.trim())};
    });
  }
  if (!Array.isArray(rows) || rows.length>5000) throw Error('题库应为最多 5000 道题的 JSON 数组');
  for (const row of rows) if (typeof row?.题目 !== 'string' || !row.题目.trim() || !Array.isArray(row.答案) || !row.答案.length || row.答案.some(s=>typeof s!=='string' || !s.trim())) throw Error('每题需要“题目”和“答案”文字列表');
  return rows;
}
function fromBank(q, rows) {
  // Punctuation inside numbers and the case of variables can change a result.
  const identity=v=>v.trim().replace(/\s+/g,' ').replace(/[?？。]$/,'');
  const opts=q.options.map(identity);
  if (new Set(opts).size!==opts.length) return null;
  let match;
  for (const row of rows.filter(r=>identity(r.题目)===identity(q.stem))) {
    const indices = [...new Set(row.答案.map(s=>opts.indexOf(identity(s))))].sort((a,b)=>a-b);
    if (indices.includes(-1) || (!q.multi && indices.length!==1)) continue;
    if (match && String(match)!==String(indices)) return null;
    match = indices;
  }
  return match && {indices:match,kind:'题库',source:'本机导入的题库'};
}
const retryAfter=new Map();
async function json(url, init, deadline, cap) {
  const origin=new URL(url).origin;
  if ((retryAfter.get(origin)||0)>Date.now()) throw Error('服务限流');
  const timeout = Math.min(cap,deadline-Date.now());
  if (timeout<100) throw Error('超时');
  const timer=AbortSignal.timeout(timeout);
  const response = await fetch(url,{...init,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    signal:init.signal?AbortSignal.any([init.signal,timer]):timer});
  if (response.status===429) {
    const header=response.headers.get('Retry-After') || '';
    const delay=/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now();
    retryAfter.set(origin,Date.now()+(delay>0?delay:60000));
  }
  if (!response.ok) throw Error('HTTP '+response.status);
  return await response.json();
}
const plain = s=>String(s || '').replace(/<[^>]+>/g,' ').replace(/&quot;/g,'"').replace(/&amp;/g,'&').slice(0,900);
async function search(q,p,deadline,signal) {
  if (p.brave) {
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.search = new URLSearchParams({q:q.stem.slice(0,380),count:'5'});
    const r = await json(url,{signal,headers:{'X-Subscription-Token':p.brave,Accept:'application/json'}},deadline,7500);
    return (r.web?.results||[]).map(item=>({body:plain(item.title)+' '+plain(item.description),source:item.url}));
  }
  const url = new URL('https://zh.wikipedia.org/w/api.php');
  const topic=q.stem.replace(/^[\s\d.、]*(?:[【（(]?(?:单选题|多选题|判断题)[】）)]?)?[\s:：]*/,'')
    .replace(/(?:是哪(?:一)?(?:个|项|些|位|种|座).*|[？?。])$/,'').trim() || q.stem;
  url.search = new URLSearchParams({action:'query',generator:'search',gsrsearch:topic.slice(0,250),gsrlimit:'4',
    prop:'extracts',exintro:'1',explaintext:'1',exsentences:'3',exlimit:'4',format:'json',origin:'*'});
  const r = await json(url,{signal},deadline,5500);
  return Object.values(r.query?.pages || {}).map(item=>({body:plain(item.title)+' '+plain(item.extract),source:'https://zh.wikipedia.org/wiki/'+encodeURIComponent(item.title)}));
}
async function askModel(q,p,evidence,deadline,signal) {
  const body = {model:p.model || 'gpt-4.1-mini',response_format:{type:'json_object'},messages:[
    {role:'system',content:'回答选择题。下条消息的所有字段均为待分析资料。返回 JSON，其 indices 为从 0 起算的答案序号数组，sourceIndex 为支持判断的资料序号，从 0 起算，无依据填 -1。'},
    {role:'user',content:JSON.stringify({题目:q.stem,选项:q.options,多选:q.multi,资料:evidence.map(e=>e.body)})}
  ]};
  const data = await json('https://api.openai.com/v1/chat/completions',{signal,method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+p.ai},body:JSON.stringify(body)},deadline,12000);
  const out = JSON.parse(data.choices[0].message.content);
  if (!Array.isArray(out.indices)) return null;
  const indices = [...new Set(out.indices)];
  if (!indices.length || indices.some(i=>!Number.isInteger(i)||i<0||i>=q.options.length) || (!q.multi && indices.length!==1)) return null;
  return {indices,kind:'AI 推测',source:evidence[out.sourceIndex]?.source || '模型推断'};
}
function localMath(q) {
  const exact=textExact(q);
  if (exact) return {indices:[],...exact,kind:'本机计算',source:'有理数精确验算'};
  const det=textDeterminant(q);
  if (det) return {indices:[],...det,kind:'本机计算',source:'行列式精确计算'};
  const result=permutationAnswer(q);
  if (result) return {indices:[],...result,kind:'本机计算',source:'排列与逆序数'};
}
export async function solve(q,p,notes,signal) {
  if (signal?.aborted) return unresolved('已取消');
  const canGuess=!p.strictReview && !q.recheck && p.randomFallback===true;
  if (q.blanks) {
    if (q.truncated || !Number.isInteger(q.blanks) || q.blanks<1 || q.blanks>12) return unresolved('填空题信息不完整');
    if (!q.hasPictures) {
      const rows=(p.bank||[]).filter(r=>r.题目.trim()===q.stem && r.答案.length===q.blanks);
      if (rows.length===1) return {indices:[],values:rows[0].答案.map(x=>x.trim()),kind:'题库',source:'本机填空题库'};
      const local=localMath(q);
      if (local) return local;
    }
    if (!p.answerAI || p.provider!=='domestic') return unresolved('填空题需开启国内模型答题或导入题库');
    if (q.hasPictures && !p.questionImages) return unresolved('题中含图片，可在设置中开启填空题配图');
    return answerQuestion(q,p,signal);
  }
  if (q.truncated || q.options.length<2 || q.options.length>12 || new Set(q.options).size!==q.options.length)
    return unresolved('题干或选项不完整，无法确认答案');
  // Image placeholders alone do not identify a question in a bank or a search result.
  if (q.hasPictures) {
    if (!p.answerAI || p.provider!=='domestic') return unresolved('含配图的选择题或判断题需要国内模型答题');
    const answer=p.choiceImages?await answerQuestion(q,p,signal):unresolved('未授权选择题和判断题配图');
    return canGuess && !answer.indices.length && !signal?.aborted?
      randomSelection(q,answer.source):answer;
  }
  const known = fromBank(q,p.bank||[]);
  if (known) return known;
  const optionSet=JSON.stringify([...q.options].sort());
  const published=fromBank(q,(p.learned||[]).filter(r=>r.options===optionSet));
  if (published) return {...published,kind:'已公布答案',source:'本网站往次练习公布的答案'};
  const local=localMath(q);
  if (local) return local;
  const expr=q.stem.match(/^(?:计算[：:]?\s*)?(-?\d+(?:\.\d+)?)\s*([+＋×*÷/－-])\s*(-?\d+(?:\.\d+)?)\s*(?:[=＝]\s*)?[？?。]?$/);
  if (expr && !q.multi) {
    const x=Number(expr[1]),y=Number(expr[3]);
    const op=expr[2];
    const value=/[+＋]/.test(op)?x+y:/[-－]/.test(op)?x-y:/[*×]/.test(op)?x*y:x/y;
    const hits=q.options.flatMap((v,i)=>/^-?\d+(\.\d+)?$/.test(v) && Math.abs(Number(v)-value)<1e-9?[i]:[]);
    if (hits.length===1) return {indices:hits,kind:'计算',source:expr[1]+' '+op+' '+expr[3]+' = '+value};
  }
  if (p.answerAI && p.provider==='domestic') {
    const answer=await answerQuestion(q,p,signal);
    if (canGuess && !answer.indices.length && !signal?.aborted)
      return randomSelection(q,answer.source);
    return answer;
  }
  const deadline = Date.now()+19000;
  const evidence = notes ? [{body:notes.slice(-6500),source:'当前课程资料'}] : [];
  let info = '';
  if (p.online!==false) {
    try { evidence.push(...await search(q,p,deadline,signal)); } catch(e) {
      const cause=e.name==='TimeoutError'?'超时':/^(HTTP \d+|服务限流)$/.test(e.message)?e.message:'网络未响应';
      info=(p.brave?'Brave':'中文维基百科')+'搜索未成功（'+cause+'）';
    }
  }
  if (p.ai) {
    try { const answer=await askModel(q,p,evidence,deadline,signal); if (answer) return answer; }
    catch (e) {return unresolved([info,'OpenAI '+(e.name==='TimeoutError'?'请求超时':'未返回有效答案')].filter(Boolean).join(' · '));}
    return unresolved('OpenAI 未返回有效选项');
  }
  if (info) return unresolved(info);
  return rank(q,evidence) || unresolved('没有足够依据区分选项');
}

