import {platform} from './platforms.js';
import {limits,intervals} from './playback.js';
import {yuan} from './budget.js';
import {gradeSummary} from './diagnostics.js';

const $ = id=>document.getElementById(id);
const request = async m=>{
  const r=await chrome.runtime.sendMessage(m);
  if (r?.error) throw Error(r.error);
  return r;
};
function notify(message,error=false,source='') {
  $('message').dataset.source=source;
  $('message').classList.toggle('error',error);
  $('message').textContent=message;
}
const tell=err=>notify(err.message || String(err),true);
$('appearance').onchange=({target})=>{
  const root=document.documentElement;
  try {
    localStorage.setItem('uiTheme',target.value);
    root.dataset.theme=target.value;
    if ($('message').dataset.source==='appearance') notify('外观已保存');
  } catch {
    $('appearance').querySelector('[value="'+root.dataset.theme+'"]').checked=true;
    notify('界面外观未保存，请重试',true,'appearance');
  }
};
$('uiMotion').checked=!document.documentElement.hasAttribute('data-still');
$('uiMotion').onchange=({target})=>{
  try {
    localStorage.setItem(target.id,target.checked?'on':'off');
    document.documentElement.toggleAttribute('data-still',!target.checked);
    if ($('message').dataset.source==='appearance') notify('界面动效已保存');
  } catch {
    target.checked=!target.checked;
    notify('界面动效未保存，请重试',true,'appearance');
  }
};
function expand(button,open) {
  button.setAttribute('aria-expanded',String(open));
  $(button.getAttribute('aria-controls')).hidden=!open;
}
for (const button of document.querySelectorAll('button[aria-controls]')) {
  button.onclick=()=>expand(button,button.getAttribute('aria-expanded')!=='true');
}
// Keep input values and scroll positions intact while changing views.
for (const drawer of document.querySelectorAll('details[name=drawer]')) {
  drawer.ontoggle=()=>{if (!$('message').classList.contains('error')) notify('');};
}
document.addEventListener('keydown',event=>{
  if (event.key!=='Escape' || event.defaultPrevented) return;
  const drawer=document.querySelector('details[open]');
  if (!drawer) return;
  event.preventDefault();
  drawer.open=false;
  drawer.querySelector('summary').focus();
});
function revealSetting(input) {
  $('preferences').open=true;
  const section=input.closest('.group');
  if (section) expand(section.querySelector('.groupTitle'),true);
  input.focus({preventScroll:true});
  input.scrollIntoView({block:'center'});
}
$('setupKey').onclick=()=>revealSetting($('provider').value==='domestic'?$('deepseekKey'):$('provider'));
document.addEventListener('invalid',event=>revealSetting(event.target),true);
let tab, origin, pattern, preferences, starting=false;
function playbackHint(prefix) {
  const auto=$('autoRead').checked;
  $('readSeconds').disabled=!auto;
  $('playbackHint').textContent=prefix;
  $('playbackHint').classList.toggle('quiet',auto && ['已保存','修改后自动保存'].includes(prefix));
  if (!auto) $('playbackHint').textContent+=' · 手动翻到底后继续';
}
let changeId=0;
$('playback').onchange=async()=>{
  const id=++changeId;
  const values={speedLimit:Number($('speedLimit').value),autoRead:$('autoRead').checked,
    readSeconds:Number($('readSeconds').value),motion:$('motion').checked};
  playbackHint('正在保存');
  try {
    await request({type:'playback',...values});
    if (id!==changeId) return;
    playbackHint('已保存');
    if ($('message').dataset.source==='playback') notify('播放设置已保存');
  } catch (error) {
    if (id!==changeId) return;
    playbackHint('未保存，请重试');
    notify(error.message || String(error),true,'playback');
  }
};
const builtIn=host=>/(^|\.)(chaoxing\.com|xueyinonline\.com)$/.test(host);
async function setup() {
  [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  try {
    const u=new URL(tab.url);
    if (u.protocol==='https:' || (u.protocol==='http:' && ['localhost','127.0.0.1'].includes(u.hostname))) {
      origin=u;pattern=u.protocol+'//'+u.hostname+'/*';
    }
  } catch {}
  const p=preferences=await request({type:'settings'});
  for (const n of limits) {
    const label=n===16?'播放器最高档':n===0?'手动选择':n===1?'1×（原速）':n+'×';
    $('speedLimit').add(new Option(label,String(n)));
  }
  for (const n of intervals) {
    const label=n<1?n+' 秒 / 屏 · '+1/n+' 屏/秒':n+' 秒 / 屏';
    $('readSeconds').add(new Option(label,String(n)));
  }
  for (const k of ['model','speedLimit','readSeconds']) $(k).value=p[k];
  for (const k of ['online','mute','screenshots','skipStuck','autoRead','shareImage','questionImages','choiceImages']) $(k).checked=!!p[k];
  renderServices();
  $('motion').checked=p.motion!==false;
  playbackHint('修改后自动保存');
  $('playback').disabled=false;
  $('threshold').value=p.threshold;
  $('bank').value=p.bank.length?JSON.stringify(p.bank,null,2):'';
  await refresh();
}
let lastLog,lastCounts,refreshId=0,refreshing=false;
let lastList;
function renderList(list) {
  const stamp=JSON.stringify(list);
  if (lastList===stamp) return;
  lastList=stamp;
  $('completion').hidden=!list;
  if (!list) {
    $('completionList').replaceChildren();
    $('exportList').onclick=null;
    return;
  }
  const labels={verified:'已确认',left:'待完成',locked:'锁定',unknown:'未核实'};
  const summary=[list.items.length?'已确认 '+list.verified+' 节 · 待完成 '+list.left+' 节 · 锁定 '+list.locked+' 节 · 未核实 '+list.unknown+' 节':'未取得完整目录，无法核实全课',
    list.inaccessible && list.inaccessible+' 组目录未展开',list.queued && list.queued+' 项任务待回补',
    list.skipped && list.skipped+' 条待复查记录'].filter(Boolean).join(' · ');
  $('completionSummary').textContent=summary;
  const lines=[summary];
  $('completionList').replaceChildren(...list.items.map(item=>{
    const li=document.createElement('li');
    li.className=item.state;
    li.textContent=[item.number?'第 '+item.number+' 节':'目录已不显示',labels[item.state],
      item.remaining>0?'剩余 '+item.remaining+' 项':'',
      item.missing?.length?'未访问小节 '+item.missing.join('、'):'',
      item.pending?.length?'待复查小节 '+item.pending.join('、'):''].filter(Boolean).join(' · ');
    lines.push(li.textContent);
    return li;
  }));
  $('exportList').onclick=()=>{
    const a=document.createElement('a');
    a.download='课伴-课程核查清单.txt';
    a.href=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/plain;charset=utf-8'}));
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
}
function renderCounts(state,speed) {
  const c=state?.counts;
  const rows=c?[
    speed,'切换 '+c.lessons+' 次','已答 '+c.answers+' 题','随机 '+(c.random||0)+' 题',
    c.reconnects && '断线恢复 '+c.reconnects+' 次',c.loops && '循环排查 '+c.loops+' 次',
    c.candidates && '候选补答 '+c.candidates+' 题',c.retakes && '重做 '+c.retakes+' 次',
    c.checked && '本机计算 '+c.checked+' 题',c.reviewed && '双重复核 '+c.reviewed+' 题',
    c.rechecked && '已复答 '+c.rechecked+' 题',c.review && '待复查 '+c.review+' 题',
    ...gradeSummary(state.grades),state.route?.visits && '回补尝试 '+state.route.visits+' 次',
    state.queued && '待回补 '+state.queued+' 项',c.restored && '恢复 '+c.restored+' 题'
  ].filter(Boolean):[];
  const stamp=JSON.stringify(rows);
  if (stamp===lastCounts) return;
  lastCounts=stamp;
  $('counts').replaceChildren(...rows.map(text=>{
    const item=document.createElement('span');item.textContent=text;return item;
  }));
  if (!rows.length) $('counts').textContent='开始学习后，这里会显示统计。';
}
async function refresh() {
  const id=++refreshId;
  const {run,state,owner,reports,budget}=await request({type:'view'});
  if (id!==refreshId) return;
  renderBudget(budget);
  const url=run?.active?run.origin:origin;
  $('platform').textContent=url?platform(url).name:'课程状态';
  $('reportCount').hidden=!reports;
  $('reportCount').textContent=String(reports || 0);
  $('snapshot').hidden=!(run?.active && tab?.id===owner);
  const page=state?.reviewPage;
  $('reviewActions').hidden=$('snapshot').hidden || !page?.pendingRows?.length || !state.paperOpen;
  if (!$('reviewActions').hidden) {
    $('reviewHelp').textContent='已保护本页。可手填后核对并采纳，全部通过回读后会自动交卷。请勿刷新页面。';
    for (const [manual,id,rows] of [[false,'retryEmpty',page.retryRows],[true,'acceptManual',page.manualRows]]) {
      $(id).hidden=!rows.length;
      $(id).textContent=(manual?'采纳手填并继续':'重试空题')+'（第 '+rows.join('、')+' 题）';
      $(id).onclick=async()=>{
        try {
          await request({type:'reviewRows',key:page.key,rows,manual,revision:page.revision,tab:tab.id});
          notify('已请求重新核对当前题目');
        } catch(e) {tell(e);}
      };
    }
  }
  const watch=state?.watch;
  const recent=watch?.trail?.at(-1);
  if (run?.active && recent?.part) {
    $('platform').textContent=platform(url).name+' · 小节 '+recent.part;
  }
  const seconds=run?.threshold??preferences?.threshold??90;
  const screen=(run?.active?run.screenshots:preferences?.screenshots)!==false;
  const priority=(run?.active?run.skipStuck:preferences?.skipStuck)!==false;
  const hint=(priority?'任务点同步最多等 15 秒 · ':'')+'一般卡顿 '+seconds+' 秒后'+(screen?'尝试截图并记录':'保存记录');
  $('monitor').textContent=run?.active && watch?.warning ? watch.warning :
    run?.active && watch?.reported ? '已保存报告 · '+watch.note : hint;
  let status=run?.active?(state?.status||'正在启动'):run?(/^已(?:到|核实|复查)/.test(state?.status)?state.status:'自动操作已停止'):'准备开始学习';
  if (!origin && !run?.active) status='请先打开课程网页';
  if (run?.active && tab?.id!==owner) status+='（其他课程标签页）';
  if ($('status').textContent!==status) $('status').textContent=status;
  document.body.dataset.state=run?.active?(state?.handoff || state?.manualReading?'manual':'active'):run?'stopped':'idle';
  $('status').classList.toggle('long',status.length>10);
  $('safety').textContent=(priority?'任务点同步 15 秒 · ':'')+'卡顿排查 '+seconds+' 秒';
  const c=state?.counts;
  if (run?.active && state?.handoff) {
    $('monitor').textContent='已让出操作 · 停手约 6 秒并退出编辑框后继续';
  } else if (run?.active && state?.manualReading) {
    $('monitor').textContent='手动阅读期间暂停卡顿计时和自动跳过';
  } else if (run?.active && state?.recovery) {
    const r=state.recovery;
    $('monitor').textContent=r.pending?'正在分析运行记录 · 页面继续检查':r.waiting?'等待可用的下一节入口':r.skipAt?'正在确认是否已换节':
      '卡顿排查中 · 已尝试 '+r.tried.length+' 种办法';
  }
  const target=state?.speedChecked?.target;
  if (watch?.lastReportAt && reports) $('monitor').textContent+=' · 最近自动报告 '+new Date(watch.lastReportAt).toLocaleTimeString('zh-CN');
  if (run?.active && recent?.part) {
    const points=recent.total?'本页已确认 '+recent.done+'/'+recent.total:'本页未见任务点';
    $('monitor').textContent=(recent.absent?'页面读取不完整':points)+(recent.remaining!=null?' · 整节目录 '+recent.remaining:'')+
      (recent.method==='isolated'?' · 分框读取':'')+'　'+$('monitor').textContent;
  }
  const speed=run?.active && state?.speed?'实播 '+state.speed+'×'+
    (target && target!==state.speed?'（已请求 '+target+'×）':
      target && target<2 && state.speedChecked.limit>=2?'（可用最高档）':''):'';
  renderCounts(state,speed);
  renderList(state?.checklist);
  if (run?.active && state?.wait && !state.handoff) {
    const {name,tries,until,working}=state.wait;
    $('monitor').textContent+=' · '+name+(until!=null?'，已检查 '+tries+' 次':
      working?'，已尝试处理同页其他任务':'，保留现场并持续检查变化');
  }
  if (state?.draftWarning) $('monitor').textContent+=' · 本地答案备份未成功，请在网站暂存';
  const points=run?.active && recent?.total && !recent.absent?'本页完成 '+recent.done+' / '+recent.total:'';
  const progress=$('taskProgress');
  progress.hidden=!(points && recent.total>0 && Number.isFinite(recent.done) && recent.done>=0);
  if (!progress.hidden) {
    progress.max=recent.total;
    progress.value=Math.min(recent.done,recent.total);
  }
  const live=[points,run?.active && state?.speed?'实播 '+state.speed+'×':'',
    c?.answers?'已答 '+c.answers+' 题':'',state?.queued?'待回补 '+state.queued+' 项':''].filter(Boolean);
  $('context').textContent=run?.active?live.slice(0,2).join('  ·  '):!origin?'在课程标签页中打开课伴':
    run && c?'已切换 '+c.lessons+' 次  ·  已答 '+c.answers+' 题':'自动播放、翻阅与换节';
  const attention=run?.active && (watch?.warning || state?.handoff || state?.manualReading ||
    state?.recovery || state?.draftWarning || recent?.absent || state?.wait?.until===null);
  $('alert').hidden=!attention;
  const alert=attention?$('monitor').textContent:'';
  if ($('alert').textContent!==alert) $('alert').textContent=alert;
  $('reviewBadge').hidden=!(state?.skipped?.length || c?.review || state?.checklist?.complete===false);
  $('historyTitle').textContent='运行记录'+(state?.skipped?.length?' · 待复查 '+state.skipped.length+' 项':'');
  $('stop').hidden=!run?.active;$('start').hidden=!!run?.active && tab?.id===owner;
  $('start').disabled=!origin || starting;
  $('skipped').textContent=state?.skipped?.length?'待复查：'+state.skipped.join('；'):'';
  const rows=state?.logs || [];
  const stamp=JSON.stringify([run?.token,rows.length,rows.at(-1)]);
  if (lastLog===stamp) return;
  lastLog=stamp;
  rows.reverse();
  $('logs').replaceChildren(...rows.map(r=>{
    const li=document.createElement('li'),time=document.createElement('time');
    time.textContent=new Date(r.at).toLocaleTimeString('zh-CN',{hour12:false});
    li.append(time,document.createTextNode(r.line));return li;
  }));
  if (!rows.length) $('logs').textContent='暂无运行记录';
}
$('start').onclick=async()=>{
  if (starting) return;
  starting=true;
  try {
    $('start').disabled=true;
    $('start').textContent='正在连接课程…';
    if (!builtIn(origin.hostname)) {
      const ok=await chrome.permissions.request({origins:[pattern]});
      if (!ok) throw Error('需要当前课程网站的访问权限才能启动');
      const id='site-'+Array.from(origin.protocol+origin.hostname).map(c=>c.charCodeAt(0).toString(16)).join('');
      if (!(await chrome.scripting.getRegisteredContentScripts({ids:[id]})).length) {
        await chrome.scripting.registerContentScripts([{id,matches:[pattern],js:['course.js'],allFrames:true,runAt:'document_idle'}]);
      }
    }
    await request({type:'start',tab:tab.id});notify('');await refresh();
  } catch(e) {tell(e);$('status').textContent=e.message;} finally {
    starting=false;$('start').disabled=!origin;$('start').textContent='开始无人值守';
  }
};
$('stop').onclick=async()=>{try {await request({type:'stop'});await refresh();} catch(e){tell(e);}};
$('snapshot').onclick=async()=>{
  $('snapshot').disabled=true;
  try {
    const result=await request({type:'report',tab:tab.id});
    notify('报告已保存 · '+result.note);
    await refresh();
  } catch(e){tell(e);}
  finally {$('snapshot').disabled=false;}
};
$('reports').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('desk.html')});
$('knowledge').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('desk.html')+'#knowledge'});
$('sports').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('desk.html')+'?from='+(origin?tab.id:'')+'#sports'});
const services={deepseek:{saved:'hasDeepseek',label:'DeepSeek',host:'https://api.deepseek.com/*'},
  zhipu:{saved:'hasZhipu',label:'智谱',host:'https://open.bigmodel.cn/*'}};
const removing=new Set();
let modified=false;
function renderAnswerMode() {
  const p=preferences;
  const available=p.provider==='domestic' && (p.hasDeepseek || p.hasZhipu);
  const paid=!!(p.hasDeepseek && p.dailyCents && p.faultCalls);
  const route=paid?(p.hasZhipu?'DeepSeek → 智谱':'DeepSeek'):'智谱免费模型';
  $('answerAI').disabled=!available;
  $('answerAI').hidden=!available;
  $('setupKey').hidden=!!available;
  $('answerHint').hidden=!available;
  $('answerAI').checked=!!(available && p.answerAI);
  const mode=p.answerMode || 'custom';
  $('answerMode').value=mode;
  $('modeRow').hidden=!$('answerAI').checked;
  $('answerMode').disabled=false;
  $('strictRow').hidden=!$('answerAI').checked || mode!=='custom';
  $('strictReview').checked=!!p.strictReview;
  $('strictReview').disabled=false;
  $('fallbackRow').hidden=!$('answerAI').checked;
  $('randomFallback').checked=p.randomFallback!==false;
  $('randomFallback').disabled=false;
  $('answerHint').textContent=!available?'请在设置的「模型与预算」中保存国内模型密钥。':
    !paid && !p.hasZhipu?'没有可用模型。请填写智谱密钥或调高上限。':
    p.answerAI && mode==='precision'?'逐题独立复核。冲突时再验算一次。复核未通过时按上方补答设置处理。':
    p.answerAI && mode==='balanced'?'配图、填空、多选和常见数学题独立复核，普通题先答一次。':
    p.answerAI && mode==='custom' && p.strictReview?route+' · 分两次独立作答。仅有一家可用时由同一家回答两次。沿用每日预算。':
    p.answerAI?route+' · 选择题和填空题共用每日预算。'+(p.randomFallback?'复答仍失败时会提交随机选项。':'无结果时留空待复查。'):
    '开启后发送题干与选项，DeepSeek 按用量扣费。'+(p.randomFallback?'无结果先随机补选，复答后提交。':'无结果时留空待复查。');
}
$('answerAI').onchange=$('randomFallback').onchange=$('strictReview').onchange=$('answerMode').onchange=async()=>{
  const input=$('answerAI');
  input.disabled=$('randomFallback').disabled=$('strictReview').disabled=$('answerMode').disabled=true;
  const answerMode=$('answerMode').value;
  const randomFallback=$('randomFallback').checked;
  const strictReview=$('strictReview').checked;
  try {
    await request({type:'answerAI',enabled:input.checked,randomFallback,strictReview,answerMode});
    preferences.answerMode=answerMode;
    preferences.answerAI=input.checked;
    preferences.strictReview=strictReview;
    preferences.randomFallback=randomFallback;
    notify('答题设置已保存');
  } catch(e) {tell(e);}
  finally {renderAnswerMode();}
};
function renderBudget(budget) {
  if (!preferences) return;
  const cap=preferences.dailyCents*10000;
  const off=!cap || !preferences.faultCalls || !preferences.hasDeepseek;
  const full=!budget || budget.used>=cap;
  $('usageMoney').textContent=(budget?yuan(budget.used):'暂不可用')+' / '+yuan(cap);
  $('usageCount').textContent='DeepSeek '+(budget?.calls??'—')+' 次';
  $('usageBar').value=budget && cap?Math.min(1,budget.used/cap):0;
  $('usageBar').classList.toggle('exhausted',full);
  const route=preferences.hasZhipu?'智谱免费模型':'本机恢复';
  $('budgetHint').textContent=(!budget?'预算异常，改用'+route:off?'优先使用'+route:full?'达到上限，改用'+route:
    '高峰价估算，含预留')+' · 北京时间零点重置';
}
function renderServices() {
  const p=preferences;
  renderAnswerMode();
  removing.clear();
  modified=false;
  $('provider').value=p.provider;
  $('dailyLimit').value=(p.dailyCents/100).toFixed(2);
  $('faultCalls').value=p.faultCalls;
  for (const [name,saved] of Object.entries({brave:p.hasBrave,ai:p.hasAi,routerKey:p.hasRouterKey})) {
    const input=$(name),remove=$('remove_'+name);
    input.value='';input.disabled=false;
    input.placeholder=saved?'已保存 · 留空保持原密钥':'粘贴密钥（选填）';
    remove.checked=false;
    remove.parentElement.hidden=!saved;
    remove.onchange=()=>{input.disabled=remove.checked;markChanged();};
  }
  for (const [name,{saved,label}] of Object.entries(services)) {
    const input=$(name+'Key');
    input.value='';
    input.disabled=false;
    input.placeholder=p[saved]?'已保存 · 如需更换请粘贴新密钥':'填写'+label+(name==='zhipu'?'模型标准 API':' API')+' 密钥';
    $('remove_'+name).hidden=!p[saved];
    $('remove_'+name).textContent='移除密钥';
    $('test_'+name).disabled=!p[saved] || p.provider!=='domestic';
  }
  syncImage();
}
const activeKey=name=>!removing.has(name) && (!!$(name+'Key').value.trim() || preferences?.[services[name].saved]);
function syncImage() {
  const domestic=$('provider').value==='domestic';
  $('domestic').hidden=!domestic;
  $('router').hidden=domestic;
  $('dailyLimit').disabled=!domestic;
  $('testAI').hidden=domestic;
  const names=domestic?Object.keys(services).filter(activeKey).map(k=>services[k].label).join(' 或 '):
    !$('remove_routerKey').checked && ($('routerKey').value.trim() || preferences?.hasRouterKey)?'OpenRouter 和模型提供方':'';
  const enabled=$('screenshots').checked && !!names;
  $('shareImage').disabled=!enabled;
  if (!enabled) $('shareImage').checked=false;
  $('visionHint').textContent=enabled?
    '先遮挡顶部和右侧，再发给 '+names+'。画面仍可能含个人信息。':
    '请先配置密钥，并在「卡顿与播放」中开启前台截图。未授权时不发送图片。';
}
let revision=0;
function markChanged() {
  modified=true;
  revision++;
  syncImage();
  $('testResult').textContent='设置有修改，请保存后测试。';
  delete $('testResult').dataset.ok;
}
for (const id of ['screenshots','shareImage','questionImages','choiceImages','routerKey','dailyLimit','faultCalls','provider','zhipuKey','deepseekKey']) $(id).oninput=()=>{
  if (id==='provider' || (id==='zhipuKey' && !preferences.hasZhipu) ||
      (id==='deepseekKey' && !preferences.hasDeepseek)) $('shareImage').checked=false;
  markChanged();
};
for (const [name,{label}] of Object.entries(services)) {
  $('remove_'+name).onclick=()=>{
    if (removing.has(name)) removing.delete(name);
    else removing.add(name);
    $(name+'Key').disabled=removing.has(name);
    $('remove_'+name).textContent=removing.has(name)?'撤销移除':'移除密钥';
    markChanged();
  };
  $('test_'+name).onclick=async()=>{
    const status=$('testResult'),button=$('test_'+name);
    const id=++revision;
    delete status.dataset.ok;
    status.scrollIntoView({block:'nearest'});
    if (modified) {status.textContent='请先保存当前设置再测试。';return;}
    button.disabled=true;
    status.textContent='正在测试 '+label+'…';
    try {
      const answer=await request({type:'testService',service:name});
      if (id!==revision) return;
      status.dataset.ok=String(answer.ok);
      status.textContent=label+' · '+answer.message;
      status.scrollIntoView({block:'nearest'});
      await refresh();
    } catch (e) {status.dataset.ok='false';status.textContent=e.message;}
    finally {button.disabled=!preferences[services[name].saved];}
  };
}
async function allowRouter(key) {
  if (key && !await chrome.permissions.request({origins:['https://openrouter.ai/*']})) {
    throw Error('使用免费模型需要允许访问 OpenRouter。移除密钥可使用本机恢复。');
  }
}
$('testAI').onclick=async()=>{
  const id=++revision;
  const key=$('routerKey').value.trim();
  const vision=$('shareImage').checked;
  const result=$('testResult');
  $('testAI').disabled=true;
  delete result.dataset.ok;
  result.textContent=vision?'正在用模拟图片测试…':'正在测试文字连接…';
  try {
    if ($('remove_routerKey').checked) throw Error('请先撤销移除，再测试连接。');
    await allowRouter(key || preferences.hasRouterKey);
    const reply=await request({type:'testAI',key,vision,saved:preferences.hasRouterKey && !$('remove_routerKey').checked});
    if (id!==revision) return;
    result.dataset.ok=String(reply.ok);
    result.textContent=reply.message+(reply.ok?' 请保存设置。':'');
  } catch(e) {
    if (id===revision) { result.dataset.ok='false';result.textContent=e.message; }
  } finally { $('testAI').disabled=false; }
};
$('settings').onsubmit=async event=>{
  event.preventDefault();
  const saves=document.querySelectorAll('button[type=submit]');
  if (!preferences || saves[0].disabled) return;
  for (const button of saves) button.disabled=true;
  try {
    const routerKey=$('routerKey').value.trim();
    const provider=$('provider').value;
    const domestic=provider==='domestic';
    const data={provider,remove_ai:$('remove_ai').checked,remove_brave:$('remove_brave').checked,
      remove_routerKey:!domestic && $('remove_routerKey').checked};
    if (domestic) {
      data.questionImages=$('questionImages').checked;
      data.choiceImages=$('choiceImages').checked;
      const origins=Object.keys(services).filter(activeKey).map(k=>services[k].host);
      data.dailyCents=Math.round($('dailyLimit').valueAsNumber*100);
      data.faultCalls=Number($('faultCalls').value);
      for (const name of Object.keys(services)) {
        data[name+'Key']=$(name+'Key').value.trim();
        data['remove_'+name]=removing.has(name);
      }
      if (origins.length && !await chrome.permissions.request({origins})) throw Error('需要允许访问已配置的模型网站。');
    } else if (!data.remove_routerKey) await allowRouter(routerKey || preferences.hasRouterKey);
    const monitor={threshold:Number($('threshold').value),screenshots:$('screenshots').checked,
      skipStuck:$('skipStuck').checked,routerKey:domestic?preferences.routerKey:routerKey,shareImage:$('shareImage').checked,...data};
    await request({type:'save',online:$('online').checked,mute:$('mute').checked,ai:$('ai').value,brave:$('brave').value,model:$('model').value,bankText:$('bank').value,...monitor});
    preferences=await request({type:'settings'});
    renderServices();
    await refresh();
    notify('设置已保存');
    revision++;
    $('testResult').dataset.ok='true';
    const online=domestic?preferences.hasDeepseek || preferences.hasZhipu:preferences.hasRouterKey;
    const diagnosis=preferences.shareImage?'排查时可发送截图和摘要':online?'排查时只发送摘要':'使用本机恢复';
    const types=[preferences.questionImages && '填空题',preferences.choiceImages && '选择题和判断题'].filter(Boolean);
    $('testResult').textContent='已保存 · '+diagnosis+(types.length?' · 已允许发送'+types.join('、')+'配图':'');
  } catch(e){tell(e);$('testResult').dataset.ok='false';$('testResult').textContent=e.message;}
  finally {for (const button of saves) button.disabled=false;}
};
async function initialize() {
  for (let attempt=0;attempt<3;attempt++) {
    try {await setup();return;}
    catch (e) {
      if (preferences || attempt===2) {tell(e);return;}
      await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
    }
  }
}
void initialize();
setInterval(async()=>{
  if (refreshing || starting) return;
  refreshing=true;
  try {await refresh();} catch (e) {tell(e);} finally {refreshing=false;}
},1800);

