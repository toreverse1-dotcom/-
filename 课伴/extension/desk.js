import {getReport,removeReport,listReports} from './archive.js';
import {sportTotals} from './platforms.js';
import {readKnowledge} from './knowledge.js';
import {causes} from './advisor.js';
import {actionNames} from './recovery.js';
import {questionProblem} from './diagnostics.js';

const $=id=>document.getElementById(id);
function element(tag,label) {
  const node=document.createElement(tag);
  node.textContent=label;
  return node;
}
function guard(task) {
  return async event=>{
    $('error').textContent='';
    try {await task(event);}
    catch { $('error').textContent='操作失败，请检查页面授权和本机存储空间后重试。'; }
  };
}
function dateTime(at) {return new Date(at).toLocaleString('zh-CN',{hour12:false});}
function download(name,blob) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download='课伴-'+report.id+'-'+name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
let report;
let screenshot;
const screen=$('screen');
const ctx=screen.getContext('2d');
const masks=[];
let drag;
function redraw() {
  ctx.drawImage(screenshot,0,0);
  ctx.fillStyle='#182f2b';
  for (const box of masks) ctx.fillRect(...box);
  $('undo').disabled=!masks.length;
}
function point(event) {
  const rect=screen.getBoundingClientRect();
  return [(event.clientX-rect.left)*screen.width/rect.width,(event.clientY-rect.top)*screen.height/rect.height];
}
screen.onpointerdown=event=>{
  if (drag || !screenshot) return;
  screen.setPointerCapture(event.pointerId);
  drag=point(event);
  masks.push([...drag,0,0]);
};
screen.onpointermove=event=>{
  if (!drag || !screen.hasPointerCapture(event.pointerId)) return;
  const [x,y]=point(event);
  masks[masks.length-1]=[...drag,x-drag[0],y-drag[1]];
  redraw();
};
screen.onlostpointercapture=()=>{drag=null;};
$('undo').onclick=()=>{masks.pop();redraw();};

function facts(record) {
  const s=record.sample;
  const rows=[
    '当前步骤　'+s.phase,'无进展　'+record.seconds+' 秒',
    '本页任务点　'+(s.total?s.done+' / '+s.total+' 个已确认':'未识别到页内标记'),'右侧目录（整节）　'+(s.remaining??'未显示'),
    '已换节　'+s.lessons+' 次','已处理　'+s.answers+' 题，其中推测 '+s.guesses+' 题',
    '读取页面和内嵌框　'+s.frames+' 个','换节入口　'+(s.next?'已找到':'未找到'),
    '视频重试　'+s.retries+' 次','尝试换节　'+s.nextAttempts+' 次'
  ];
  if (s.local) rows.push('小节　'+(s.part || '序号未识别')+' · 按本页任务点判断');
  if (s.entry) rows.push('可见入口　'+s.entry);
  if (s.scan) rows.push('页面检查　'+s.scan);
  if (s.answer) rows.push('最近一次答题　'+s.answer);
  if (record.paperOpen) rows.push('练习尚未确认提交，已暂停换节');
  if (record.pendingRows?.length) rows.push('待复查题号　'+record.pendingRows.join('、'));
  if (record.grades?.length) rows.push(record.grades.join(' · '));
  if (s.quizHint && !s.pendingAnswer && !s.questions && !s.receipt) rows.push('发现测验特征，尚未读到题目');
  if (s.footerPending) rows.push('内容已结束，优先尝试进入下一节');
  if (s.offline) rows.push('浏览器离线');
  if (s.login) rows.push('检测到登录页');
  if (s.questions || s.pendingAnswer || s.awaiting) rows.push('本页练习　'+s.questions+' 题，待识别 '+s.missing+' 题');
  if (s.questions || s.pendingAnswer || s.awaiting || s.receipt) rows.push('提交回执　'+
    (s.receiptProof==='task'?'确认提交后原任务点已完成':s.receiptProof==='grade'?'已核对本卷成绩和作答记录':s.receipt?'已收到':'未发现'));
  if (s.confirmation) rows.push('提交确认　'+s.confirmation);
  if (s.queued) rows.push('待回补任务　'+s.queued+' 项');
  if (s.wait) rows.push('当前步骤　'+s.wait.name+' · 检查 '+s.wait.tries+' 次'+(s.wait.holding?' · 保留现场继续监测':''));
  if (s.deferred) rows.push('答案待复查　'+s.deferred+' 题');
  for (const item of s.issues || []) {
    const reason=questionProblem(item);
    rows.push('第 '+item.row+' 题 · '+item.type+' · '+(item.title?'已定位题干':'未定位题干')+
      ' · 选项 '+item.options+(item.hidden?'（隐藏控件 '+item.hidden+' 个）':'')+
      ' · 候选输入控件 '+item.fields+' · 图 '+item.pictures+(reason?' · '+reason:''));
    const layout=item.layout;
    if (layout) {
      const details=item.fields
        ? '已打开 '+layout.opened+'/'+layout.slots+' 个编号空 · 可读取编辑器 '+layout.readable+'/'+layout.editors+' · 当前可写 '+layout.writable
        : '原生选项 '+layout.native+' · 对应标签 '+layout.labels+' · 可见字母 '+layout.letters+' · 带编号或字母的控件 '+layout.keys;
      rows.push('第 '+item.row+' 题布局　'+details+' · 实际显示控件 '+layout.painted+' · 其中辅助功能隐藏 '+layout.aria);
    }
  }
  s.videos.forEach((v,i)=>{
    const status=v.error?'出错':v.ended?'已播完':v.paused?'已暂停':v.ready<3?'缓冲中':'播放中';
    const problem=['','加载中止','网络错误','解码错误','格式或来源不可用'][v.errorCode];
    rows.push('视频 '+(i+1)+'　'+v.second+' / '+(v.duration??'?')+' 秒 · '+(problem || status)+(v.rate?' · '+v.rate+'×':''));
  });
  s.readers.forEach((r,i)=>rows.push('课件 '+(i+1)+'　'+r.position+' / '+r.height+' 像素'+(r.bottom?' · 已到底':'')));
  if (s.regions?.length) {
    s.regions.forEach((r,i)=>{
      const contents=[];
      if (r.loading) contents.push('加载中');
      if (r.depth) contents.push('第 '+r.depth+' 层');
      if (r.children) contents.push('内嵌框 '+r.children);
      if (r.hint) contents.push('发现测验特征');
      if (r.blocks || r.hint) contents.push('题块 '+r.blocks);
      if (r.fields || r.hint) contents.push('可见输入区 '+r.fields+'（内嵌编辑器 '+r.editors+'）');
      if (r.pictures) contents.push('页面图像 '+r.pictures);
      if (r.total) contents.push('任务点 '+r.done+'/'+r.total);
      if (r.videos) contents.push('视频 '+r.videos);
      if (r.readers) contents.push('课件 '+r.readers);
      if (r.questions) contents.push('练习 '+r.questions);
      if (r.next) contents.push('换节入口');
      if (contents.length) rows.push((r.main?'主页面':'内嵌框 '+i)+'　'+contents.join(' · '));
    });
  }
  return rows;
}
function actionLine(event) {
  const parts=[event.phase,'换节 '+event.lessons+' 次','处理 '+event.answers+' 题','确认 '+event.done+' 个任务点'];
  if (event.part) parts.push('小节 '+event.part);
  if (event.remaining!=null) parts.push('整节目录 '+event.remaining);
  if (event.scan) parts.push(event.scan+' · 读到 '+event.frames+' 页 · '+event.questions+' 题');
  if (event.answer) parts.push(event.answer);
  if (event.second!=null) parts.push('视频 '+event.second+' 秒');
  if (event.scroll!=null) parts.push('滚动 '+event.scroll+' 像素');
  if (event.retries) parts.push('重试 '+event.retries+' 次');
  if (event.nextAttempts) parts.push('尝试换节 '+event.nextAttempts+' 次');
  return parts.join(' · ');
}
function diagnosisLines(record) {
  const d=record.diagnosis;
  if (!d) return [];
  return [
    d.source+(d.vision?' · 截图与运行摘要':/OpenRouter|DeepSeek|智谱/.test(d.source)?' · 运行摘要':''),
    '模型或规则推测　'+(causes[d.cause] || record.reason),
    '建议操作　'+actionNames[d.action]+(d.backup?'，无进展时尝试'+actionNames[d.backup]:''),
    d.note
  ].filter(Boolean);
}
function plainReport() {
  return ['课伴 · '+report.reason,$('metadata').textContent,...diagnosisLines(report),...facts(report),report.note,
    ...(report.answerTrace?.length?['','本小节逐题记录（最近 120 次）',...report.answerTrace]:[]),'','运行过程',
    ...report.trail.map(e=>dateTime(e.at)+'  '+actionLine(e)),
    ...(report.recovery||[]).map(e=>dateTime(e.at)+'  '+e.line)].join('\n');
}
$('textOnly').onclick=()=>download('过程.txt',new Blob(['\ufeff',plainReport()],{type:'text/plain;charset=utf-8'}));
$('saveImage').onclick=()=>screen.toBlob(blob=>download('现场.jpg',blob),'image/jpeg',0.93);
$('export').onclick=()=>{
  const body=element('pre',plainReport());
  const img=document.createElement('img');
  if (screenshot) img.src=screen.toDataURL('image/jpeg',0.93);
  const html='<!doctype html><meta charset="utf-8"><title>课伴现场报告</title>'+
    '<style>body{margin:3% auto;max-width:1140px;padding:1rem;color:#163c33}pre{font:16px/1.7 system-ui;white-space:pre-wrap}img{max-width:100%}</style>'+
    body.outerHTML+(screenshot?img.outerHTML:'');
  download('报告.html',new Blob([html],{type:'text/html;charset=utf-8'}));
};
let selection=0;
async function showReport(id) {
  const serial=++selection;
  $('detail').hidden=true;
  const record=await getReport(id);
  if (serial!==selection) return;
  if (!record) return loadReports();
  report=record;
  for (const item of $('list').children) {
    if (Number(item.dataset.id)===id) item.setAttribute('aria-current','true');
    else item.removeAttribute('aria-current');
  }
  $('reason').textContent=report.reason;
  const lines=diagnosisLines(report);
  $('diagnosis').hidden=!lines.length;
  if (lines.length) {
    $('analysisSource').textContent=lines[0];
    $('cause').textContent=lines[1];
    $('advice').textContent=lines.slice(2).join(' · ');
  }
  $('metadata').textContent=[report.platform,report.site,dateTime(report.at),'课伴 '+report.version].join('　·　');
  const rows=facts(report).map(line=>{
    const split=line.indexOf('　');
    const row=element('div','');
    if (split<0 || split>12) {
      row.className='wide';row.textContent=line;
    } else {
      row.append(element('span',line.slice(0,split)),element('b',line.slice(split+1)));
    }
    return row;
  });
  // Keep the summary, unresolved work and redaction controls in easy reach.
  // The complete, unabridged data is still used for every export.
  const overview=rows.slice(0,4),extra=[];
  rows.slice(4).forEach(row=>{
    if (/^(练习尚未确认|待复查题号|提交回执|浏览器离线|检测到登录页)/.test(row.textContent)) overview.push(row);
    else extra.push(row);
  });
  $('facts').replaceChildren(...overview);
  if (extra.length) {
    const details=element('details',''),grid=element('div','');
    grid.className='factGrid';
    grid.append(...extra);
    details.append(element('summary','诊断详情（'+extra.length+' 项）'),grid);
    $('facts').append(details);
  }
  if (report.answerTrace?.length) {
    const detail=element('details','');
    detail.append(element('summary','逐题记录（'+report.answerTrace.length+' 次）'),
      ...report.answerTrace.map(line=>element('p',line)));
    $('facts').append(detail);
  }
  $('note').textContent=report.note;
  $('timeline').replaceChildren(...[...report.trail,...(report.recovery||[])].map(e=>{
    const item=document.createElement('li');
    item.append(element('time',new Date(e.at).toLocaleTimeString('zh-CN',{hour12:false})),element('span',e.line || actionLine(e)));
    return item;
  }));
  masks.length=0;
  drag=null;
  screenshot=null;
  screen.width=0;
  if (report.image) {
    const img=new Image();
    img.src=report.image;
    try {
      await img.decode();
      if (serial!==selection) return;
      screenshot=img;
      screen.width=img.naturalWidth;
      screen.height=img.naturalHeight;
      redraw();
    } catch {
      if (serial!==selection) return;
      $('note').textContent='图片无法打开，仍可查看过程。';
    }
  }
  $('saveImage').hidden=$('photo').hidden=!screenshot;
  $('detail').hidden=false;
}
async function loadReports() {
  const serial=++selection;
  const records=await listReports();
  if (serial!==selection) return;
  $('number').textContent='最近记录 · '+records.length;
  $('empty').hidden=records.length>0;
  $('detail').hidden=true;
  $('list').replaceChildren(...records.map(record=>{
    const button=element('button',record.reason);
    button.dataset.id=record.id;
    button.append(element('small',record.platform+' · '+dateTime(record.at)+(record.image?' · 有图':'')));
    button.onclick=guard(()=>showReport(record.id));
    return button;
  }));
  if (records.length) await showReport(records[0].id);
  else {report=screenshot=null;screen.width=0;}
}
$('refresh').onclick=guard(loadReports);
$('delete').onclick=guard(async()=>{
  if (confirm('删除这份报告及本机截图？')) {
    await removeReport(report.id);
    await loadReports();
  }
});

const fields=['count','km','goalCount','goalKm','end'];
function renderSport() {
  $('balance').replaceChildren();
  const targets=[['count','goalCount','次'],['km','goalKm','公里']];
  const gaps=[];
  for (const [field,target,unit] of targets) {
    const total=$(target).valueAsNumber;
    const value=$(field).valueAsNumber;
    if (!(total>0) || !(value>=0)) continue;
    const left=Math.max(0,Math.round((total-value)*100)/100);
    const line=element('div','');
    line.className='stat';
    line.append(element('b',value+' / '+total+' '+unit),element('span',left?'还差 '+left+' '+unit:'已达目标'));
    const bar=document.createElement('progress');
    bar.max=total;bar.value=Math.min(value,total);
    bar.setAttribute('aria-label',unit==='次'?'运动次数进度':'运动里程进度');
    $('balance').append(line,bar);
    gaps.push(left);
  }
  if (!gaps.length) $('balance').textContent='填写已完成的次数或里程及对应目标，查看剩余进度。';
  const now=new Date();
  const today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
  const days=($('end').valueAsNumber-today)/86400000;
  $('deadline').textContent=Number.isNaN(days)?'':days<0?'已过截止日':days===0?'今天截止':'距截止日还有 '+days+' 天';
}
function fillSport(record={}) {
  for (const field of fields) $(field).value=record[field]??'';
  $('updated').textContent=record.at?'上次保存 '+dateTime(record.at):'';
  renderSport();
}
$('totals').oninput=()=>{renderSport();$('saved').textContent='修改尚未保存';};
$('totals').onsubmit=guard(async event=>{
  event.preventDefault();
  const sport=Object.fromEntries(fields.map(field=>[field,$(field).value]));
  sport.at=Date.now();
  await chrome.storage.local.set({sport});
  fillSport(sport);
  $('saved').textContent='已保存到本机';
});
$('reset').onclick=guard(async()=>{
  if (!confirm('清除课伴本机保存的云运动进度？')) return;
  await chrome.storage.local.remove('sport');
  fillSport();
  $('saved').textContent='本机进度已清除';
});
function applyTotals(result) {
  const names=[];
  if (result.count!=null) {$('count').value=result.count;names.push('次数');}
  if (result.km!=null) {$('km').value=result.km;names.push('里程');}
  $('imported').textContent=names.length?'已填入'+names.join('、')+'，请核对后保存。':'未识别出有效次数或累计里程，可直接填入本学期进度。';
  if (names.length) $('saved').textContent='修改尚未保存';
  renderSport();
}
$('parse').onclick=()=>applyTotals(sportTotals($('sportText').value));
const sourceId=Number(new URLSearchParams(location.search).get('from'));
$('readPage').disabled=!sourceId;
$('readPage').onclick=guard(async()=>{
  const [page]=await chrome.scripting.executeScript({target:{tabId:sourceId},func:sportTotals});
  applyTotals(page.result);
});
function preview(file) {
  if (!file) return;
  if (!['image/jpeg','image/webp','image/png'].includes(file.type)) {
    $('imported').textContent='请选择 JPG、PNG 或 WebP 图片。';return;
  }
  const img=$('reference');
  if (img.src) URL.revokeObjectURL(img.src);
  img.src=URL.createObjectURL(file);
  img.hidden=false;
}
$('file').onchange=()=>preview($('file').files[0]);
document.addEventListener('paste',event=>{
  if (!$('sports').hidden) preview(event.clipboardData.files[0]);
});
async function loadKnowledge() {
  const {attempts,successes,skips,groups}=await readKnowledge();
  const rate=attempts?Math.round(successes*100/attempts)+'%':'—';
  $('metrics').replaceChildren(...[['恢复率',rate],['已验证的尝试',attempts],['恢复成功',successes],['已跳过的课节',skips]].map(([label,count])=>{
    const card=element('div','');
    card.className='card';
    card.append(element('small',label),element('strong',count));
    return card;
  }));
  $('solutions').replaceChildren();
  $('clearKnowledge').disabled=!groups.length;
  if (!groups.length) $('solutions').append(element('p','还没有恢复记录。首次排查结束后，这里会显示操作和效果。'));
  for (const group of groups) {
    const card=element('article',''),heading=element('div','');
    card.className='card';
    heading.className='heading';
    const forget=element('button','忘记这组');
    forget.onclick=guard(async()=>{
      if (!confirm('删除这个网站下这类故障的解决办法和统计？卡顿报告会保留。')) return;
      await chrome.storage.local.remove(group.key);
      await loadKnowledge();
    });
    heading.append(element('h3',group.issue+' · '+group.host),forget);
    card.append(heading,element('small',(group.at?'最近更新 '+dateTime(group.at)+'　':'')+'跳过 '+group.skips+' 次'));
    for (const row of group.rows) {
      const method=element('div',''),result=element('div','恢复 '+row.successes+' / '+row.attempts+' 次');
      method.className='method';
      result.className='rate';
      const bar=element('progress','');
      bar.max=row.attempts;bar.value=row.successes;bar.setAttribute('aria-label',row.name+'恢复率');
      result.append(bar);
      const summary=[row.cause,row.source,row.lastSuccess==null?'旧版记录':row.lastSuccess?'上次已恢复':'上次无进展'].filter(Boolean);
      method.append(element('strong',row.name),result,element('small',summary.join(' · ')));
      card.append(method);
    }
    if (!group.rows.length) card.append(element('p','本次只记录了换节，尚未验证有效的解决办法。'));
    $('solutions').append(card);
  }
}
$('refreshStats').onclick=guard(loadKnowledge);
$('clearKnowledge').onclick=guard(async()=>{
  if (!confirm('清空所有故障解决办法和统计？卡顿报告、设置和题库会保留。')) return;
  const {groups}=await readKnowledge();
  await chrome.storage.local.remove(groups.map(g=>g.key));
  await loadKnowledge();
});
function route() {
  const current=['#sports','#knowledge'].includes(location.hash)?location.hash:'#reports';
  for (const link of document.querySelectorAll('nav a')) {
    const active=link.hash===current;
    $(link.hash.slice(1)).hidden=!active;
    if (active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
    if (active) document.title='课伴 · '+link.textContent;
  }
  if (current==='#reports') return loadReports();
  if (current==='#knowledge') return loadKnowledge();
}
window.onhashchange=guard(route);
guard(async()=>{
  fillSport((await chrome.storage.local.get('sport')).sport);
  await route();
})();

