import {platform} from './platforms.js';
import {advanceMilestones} from './progress.js';

// A report is built from an allowlist. Raw activity logs can contain answers, URLs and page text.
const stages = [
  ['成绩未达标','成绩未达标，核对重做条件'],['重做核对','重新核对本卷答案'],
  ['正在复查课程目录','复查课程目录'],['复查目录','回补待完成章节'],['回补第','回补小节'],
  ['计时阅读','计时阅读'],['回执延迟','等待本卷回执'],['课程标签已休眠','标签页已休眠'],
  ['本卷任务点已完成','复核交卷后的任务点'],['已核对本卷成绩','成绩页已确认'],['确认提交后','任务点已确认'],
  ['等待本小节','等待当前小节任务点'],['本小节已完成','复核小节入口'],['测验区域已有','测验区域未定位题目'],
  ['正在核对题目','寻找本题答案'],['题目页面发生变化','写入前题面变化'],['题目已变化','未写入，题面变化'],
  ['页面长时间未响应','课程页面响应超时'],['本节已完成','已完成，直接换节'],['正在通过目录','尝试目录换节'],
  ['已启动','开始识别课程'], ['正在播放','播放视频'], ['有声播放','有声播放受限'],
  ['等待播放器','等待视频缓冲'], ['视频未能','播放器恢复失败'], ['本节视频','等待视频恢复'],
  ['正在阅读','翻阅课件'], ['手动阅读','手动阅读课件'], ['正在向下','查找更多题目'], ['正在进入下一题','切换题目'],
  ['已到页底','已到页底，任务点待确认'], ['内容已结束','已到页底，任务点待确认'],
  ['已提交','已尝试提交本题'], ['已填写','已填写选项'], ['已选答','已选答'],
  ['正在复答','复答随机题'], ['复答已更新','复答完成'], ['复答无结果','复答保留原选'], ['已点击确认提交','等待整页提交回执'],
  ['已收到本页','网站已确认提交'],['确认按钮尚不可用','确认按钮倒计时'],['发现多个确认','多个确认按钮'],['提交前发现','提交前出现缺题或警告'],
  ['确认窗口已更新','确认弹窗刷新'],['确认操作未返回','确认操作结果未知'],['待复查','本题待复查'],
  ['页面未接受','页面未接受选项'], ['已定位练习','复核练习页'],
  ['本页题目','等待整页提交回执'], ['等待网站确认','等待整页提交回执'], ['已尝试作答','等待本题反馈'],
  ['正在核对本页','核对练习状态'], ['页面报告','练习重试'], ['等待复查','练习待复查，已暂停换节'],
  ['正在重试待复查','重新核对待复查题'],['本页有','存在未识别的题型'],
  ['正在返回','返回视频'], ['等待本节','等待任务点完成'], ['等待平台','等待平台确认任务点'],
  ['尚未识别','等待完成标记'], ['正在复核填空','填空回读异常'], ['正在复核','复核换节条件'], ['下一节入口','下一节入口未响应'],
  ['正在等待下一','等待换节入口'], ['本页已核对','已尝试换节'], ['已到','目录末尾'],
  ['课程页面正在','等待页面稳定'], ['等待课程','等待页面加载'], ['等待登录','等待登录'],
  ['正在等待课程','等待课程内容'], ['当前页面','等待课程页'], ['等待标签页','标签页已休眠']
];
const blankStatuses=new Map([['empty','编辑框回读为空'],['sync','编辑框有值，提交栏仍为空'],
  ['changed','内容已变化'],['invalid','输入未被接受'],['different','提交栏与编辑框不一致'],['editor','编辑器未打开']]);
export const blankStatus=reason=>blankStatuses.get(reason) || '无法核实填写结果';
const confirmationPhases=new Map([
  ['retake','未达标，已请求重做'],
  ['waiting','尚未找到新的确认按钮'],['warning','出现缺题或警告，未确认'],['multiple','多个确认按钮，未确认'],
  ['disabled','确认按钮尚不可用'],['prior','按钮在提交前已存在'],['expired','等待确认窗口超时'],
  ['sent','已触发确认操作'],['unknown','确认操作未返回结果']
]);

const questionProblems=new Map([
  ['fields','填写框数不足或暂时不可写'],['editor','嵌入式编辑器尚未就绪或不可读'],
  ['stem','题干节点没有可读内容'],['count','可用选项数量异常'],['judge','无法区分判断题的对错选项'],
  ['target','找不到可见的选项按钮'],['content','没有读到选项文字或配图'],['shared','多个选项指向同一按钮']
]);
export function questionProblem(item) {
  if (!questionProblems.has(item?.reason)) return '';
  const letter=Number.isInteger(item.option) && item.option>0 && item.option<=12?String.fromCharCode(64+item.option)+' 项 · ':'';
  return letter+questionProblems.get(item.reason);
}
const count=value=>Number.isSafeInteger(value) && value>=0?value:0;
const waitNames=new Set(['恢复小节','等待小节加载','题目反馈','重做页面','核对重做入口','重做写入',
  '编辑器同步','内嵌页面','提交被拒','交卷回执','题型识别','查找缺题','提交按钮','下一题入口','待复查题']);
const layoutCounts=['slots','opened','editors','readable','writable','painted','aria','labels','letters','keys','native'];
function scanSummary(scan) {
  if (!scan) return;
  const mode=new Map([['whole','整页读取'],['isolated','分框读取'],['scope','提交范围复查']]).get(scan.mode);
  const reason=new Map([['timeout','整页超时'],['cooldown','上次读取中断，暂用分框模式'],
    ['interrupted','整页读取中断'],['incomplete','整页缺少可见页面']]).get(scan.failure);
  const error=new Map([['access','页面访问受限'],['snapshot','页面解析异常']]).get(scan.error);
  return [mode,reason,error,count(scan.ms)+' 毫秒',count(scan.responses)+' 个响应',
    scan.started!=null?'脚本开始 '+count(scan.started)+' 个，其中未返回 '+count(scan.stalled)+' 个':'',
    scan.loading?'加载中 '+count(scan.loading)+' 个':'',
    scan.missing?'缺少 '+count(scan.missing)+' 个可见页面，首处在第 '+count(scan.depth)+' 层':'',
    scan.missingCards?'课程框缺少 '+count(scan.missingCards)+' 个':'',
    scan.missingQuiz?'疑似测验框缺少 '+count(scan.missingQuiz)+' 个':''].filter(Boolean).join(' · ');
}
const questionTypes=new Map([['fill','填空'],['single','单选'],['multi','多选'],['judge','判断']]);
const routes=new Map([['review','独立复核'],['guess','随机'],['deepseek','DeepSeek'],['zhipu','智谱'],['local','本机']]);
export function gradeSummary(grades=[]) {
  const valid=grades.filter(g=>questionTypes.has(g.type) && routes.has(g.source) && typeof g.correct==='boolean');
  if (!valid.length) return [];
  const rate=rows=>rows.filter(r=>r.correct).length+'/'+rows.length;
  const group=(key,labels)=>[...labels].flatMap(([code,name])=>{
    const rows=valid.filter(r=>r[key]===code);
    return rows.length?[name+' '+rate(rows)]:[];
  });
  return ['网站已明确判分的题目 · 答对 '+rate(valid),...group('type',questionTypes),...group('source',routes)];
}
function attemptSummary(a) {
  const outcome=new Map([['valid','有效'],['busy','限流'],['budget','预算拦截'],['failed','无结果']]).get(a.outcome);
  return [routes.get(a.name),a.layout?'题面图':'',outcome,count(a.ms)+' ms',
    count(a.input)?'输入 '+count(a.input)+' / 输出 '+count(a.output)+' token':'用量未知',
    a.checked?'已验算':''].filter(Boolean).join(' ');
}
function answerSummary(a) {
  if (!a) return;
  const stage=new Map([['checking','查找答案中'],['answered','核对答案中'],['kept','保留已有填写'],['filled','已写入'],
    ['changed','页面发生变化或写入无响应'],['rejected','页面未接受填写'],['resync','重试同步'],['empty','无有效答案']]).get(a.stage);
  const image=new Map([['off','配图未授权'],['ready','已读取配图'],['unused','未读取配图'],['unreadable','题图读取失败']]).get(a.image);
  const reason=new Map([['timeout','请求超时'],['busy','服务繁忙或限流'],['budget','预算或调用上限'],['format','答案格式或空数不符'],
    ['key','密钥或权限问题'],['picture','配图受限'],['network','网络异常'],['empty','模型未给出答案']]).get(a.reason);
  return ['第 '+count(a.row)+' 题',a.blanks?'填空 '+count(a.blanks)+' 空':questionTypes.get(a.type)||'选项题',
    a.slot?'第 '+count(a.slot)+' 空 · '+blankStatus(a.problem):a.ai?'已配置模型':'模型未启用或未配置',
    a.visual && '题面文字异常',
    a.pictures && image,stage,a.checked && '经过本机计算',a.random && (a.blanks?'随机补空':'随机补选'),a.candidate && '候选补答',
    a.arbitrated?'第三次验算确认':a.reviewed?'双重复核一致':a.conflict?'复核结果冲突':a.strict && a.stage==='empty'?'未通过双重复核':'',
    a.retry && '复答',a.correct===true?'网站判对':a.correct===false?'网站判错':'',reason].filter(Boolean).join(' · ');
}
export function summarize(frames, state) {
  const videos=frames.flatMap(f=>f.videos);
  const readers=frames.flatMap(f=>f.readers);
  const sheets=frames.flatMap(f=>f.sheet ? [f.sheet] : []);
  const sync=sheets.find(s=>s.syncIssue)?.syncIssue;
  const remaining=frames.map(f=>f.progress.remaining).filter(Number.isFinite);
  const phase=stages.find(([prefix])=>state.status.startsWith(prefix))?.[1] || '核对页面状态';
  const part=frames.find(f=>f.part)?.part;
  const partName=/^(?:教学内容|自测题|章节测验|课后作业|教学课件|课前预习|随堂练习|课后练习|课后测试|学习资料|拓展阅读)$/.test(part?.label)?part.label:'';
  const partInfo=part?count(part.index)+' / '+count(part.count)+(partName?' · '+partName:''):undefined;
  return {
    local:frames.some(f=>f.local),part:partInfo,scan:scanSummary(state.scanInfo),
    answer:sync?'第 '+count(sync.row)+' 题第 '+count(sync.slot)+' 空 · '+blankStatus(sync.problem)+' · 暂缓提交':answerSummary(state.answerInfo),
    method:['whole','scope','isolated'].includes(state.scanInfo?.mode)?state.scanInfo.mode:undefined,
    absent:count(state.scanInfo?.missing),quizHint:frames.some(f=>f.probe?.quizHint),
    summaryOnly:frames.some(f=>f.unreadChild || f.maskedPaper || f.probe?.quizHint || f.q || f.sheet ||
      f.privateForm || f.dirty || f.partial || f.isolated || f.probe?.children?.some(c=>c.role==='quiz' || c.role==='editor')),
    entry:frames.some(f=>f.partFooter)?'页底下一小节':frames.some(f=>f.part?.target)?'相邻小节标签':
      frames.some(f=>f.explicit)?'页底下一节':frames.some(f=>f.directory)?'目录下一节':undefined,
    phase, frames:frames.length, partial:frames.some(f=>f.partial),login:frames.some(f=>f.login), offline:frames.some(f=>f.offline),
    lessons:state.counts.lessons, answers:state.counts.answers, guesses:state.counts.guesses,review:state.counts.review||0,
    rechecked:state.counts.rechecked||0,
    done:frames.reduce((sum,f)=>sum+f.progress.done,0),
    total:frames.reduce((sum,f)=>sum+f.progress.total,0),
    remaining:remaining.length ? Math.max(...remaining) : null,
    videos:videos.map(v=>({second:Math.floor(v.time), duration:v.duration, ended:v.ended, paused:v.paused,
      error:v.error, errorCode:v.errorCode, ready:v.ready,rate:v.rate})),
    regions:frames.map(f=>({main:f.frame===0,videos:f.videos.length,readers:f.readers.length,
      depth:count(f.ancestry?.length),children:count(f.probe?.children?.length),
      loading:f.probe?.ready==='loading' || !!f.probe?.loading,hint:!!f.probe?.quizHint,fields:count(f.probe?.fields),editors:count(f.probe?.editors),
      pictures:count(f.probe?.images),blocks:count(f.probe?.blocks),
      questions:f.sheet?.count??Number(!!f.q),done:f.progress.done,total:f.progress.total,next:!!f.next})),
    readers:readers.map(r=>({position:r.position, height:r.height, bottom:r.bottom})),
    questions:sheets.reduce((sum,s)=>sum+s.count,0), missing:sheets.reduce((sum,s)=>sum+s.missing+s.unreadable,0),
    confirmation:state.awaitingSheet?confirmationPhases.get(state.confirmPhase):undefined,
    queued:count(state.queue?.length),
    wait:waitNames.has(state.wait?.name)?{name:state.wait.name,tries:count(state.wait.tries),
      holding:state.wait.until==null}:undefined,
    issues:sheets.flatMap(s=>s.issues || []).slice(0,8).map(item=>({
      type:/^(?:判断|单选|多选|填空|简答|论述|计算)题$/.test(item.type)?item.type:'未知题型',
      row:Number(item.row)||0,title:!!item.title,options:Number(item.options)||0,
      ...(questionProblems.has(item.reason)?{reason:item.reason}:{}),
      ...(Number.isInteger(item.option) && item.option>0 && item.option<=12?{option:item.option}:{}),
      ...(Number.isInteger(item.hidden) && item.hidden>0?{hidden:item.hidden}:{}),
      ...(item.layout?{layout:Object.fromEntries(layoutCounts.map(k=>[k,count(item.layout[k])]))}:{}),
      fields:Number(item.fields)||0,pictures:Number(item.pictures)||0
    })),
    deferred:sheets.reduce((sum,s)=>sum+(s.pending||0),0),
    pendingAnswer:frames.some(f=>!!f.q), receipt:!!state.submittedSheet?.received || !state.awaitingSheet && sheets.some(s=>s.receipt),
    receiptProof:['task','grade'].includes(state.submittedSheet?.proof)?state.submittedSheet.proof:undefined,
    awaiting:!!state.awaitingSheet,
    needsUser:frames.some(f=>f.needsUser),manualReading:!!state.manualReading,
    footerPending:!!state.atEnd,
    next:frames.some(f=>f.next || f.skipTarget || f.part?.target), retries:state.media?.tries||0,
    nextAttempts:(state.nav?.tries||0)+(state.recovery?.skipCount||0)
  };
}

function reason(p) {
  if (p.login) return '课程需要重新登录';
  if (p.needsUser) return '等待本人验证';
  if (p.offline) return '浏览器报告网络已断开';
  if (p.partial) return p.frames>1?'内嵌页面读取不完整，暂缓换节':'内嵌页面未完全响应，仅能读取主页面';
  if (!p.frames && p.scan) return '主页面没有返回可用内容';
  if (!p.frames) return ['标签页已休眠','课程页面响应超时'].includes(p.phase) ? p.phase : '课程内容尚未加载';
  if (p.footerPending) return '内容已结束，任务点尚未确认';
  if (p.issues?.some(i=>['target','editor','fields'].includes(i.reason))) return '已定位题目，部分答题控件仍不可用';
  if (p.missing) return '练习题未加载齐全或题型未识别';
  if (p.awaiting && !p.receipt) return '未收到练习提交回执';
  if (p.deferred) return '练习题已识别，仍有答案待复查';
  if (p.pendingAnswer && !p.receipt) return '练习页面没有继续';
  if (p.quizHint && !p.questions && !p.receipt) return '发现测验特征，未能定位完整题目';
  if (p.videos.some(v=>v.error)) return '播放器报告错误';
  if (p.videos.some(v=>!v.ended)) return '视频播放时间没有推进';
  if (p.readers.some(r=>!r.bottom)) return '课件阅读位置没有变化';
  if ((!p.local && p.remaining) || p.done<p.total) return '任务点仍待确认';
  if (p.nextAttempts) return '已尝试换节，页面没有改变';
  if (!p.next) return '尚未找到下一节入口';
  return '页面进度没有变化';
}

// Retry counters, timers, unstable element IDs and status text are not proof of progress.
export function observe(state, sample, now, threshold) {
  const watch=state.watch ??= {trail:[]};
  const newLesson=watch.lesson!==sample.lessons || !watch.best;
  if (newLesson) {
    watch.lesson=sample.lessons;
    watch.best={};
    delete watch.retryAt;
  }
  const progressed=advanceMilestones(watch.best,sample) || (sample.review||0)>(watch.review||0) ||
    (sample.rechecked||0)>(watch.rechecked||0);
  watch.rechecked=sample.rechecked||0;
  watch.review=sample.review||0;
  const paused=!!(sample.manualReading || sample.login || sample.needsUser || sample.offline);
  if (newLesson || progressed || (watch.paused && !paused) || sample.manualReading) {
    watch.since=now;
    watch.reported=false;
    delete watch.pending;
    delete watch.reportId;
    delete watch.warning;
  }
  watch.paused=paused;
  const last=watch.trail.at(-1);
  if (!last || last.phase!==sample.phase || last.answers!==sample.answers || last.lessons!==sample.lessons ||
      last.done!==sample.done || last.total!==sample.total || last.remaining!==sample.remaining || last.nextAttempts!==sample.nextAttempts ||
      last.method!==sample.method || last.frames!==sample.frames || last.questions!==sample.questions ||
      last.absent!==sample.absent || last.part!==sample.part || last.answer!==sample.answer ||
      last.retries!==sample.retries || now-last.at>=30000) {
    watch.trail.push({at:now,phase:sample.phase,lessons:sample.lessons,answers:sample.answers,
      done:sample.done,total:sample.total,remaining:sample.remaining,nextAttempts:sample.nextAttempts,retries:sample.retries,
      frames:sample.frames,method:sample.method,scan:sample.scan,part:sample.part,absent:sample.absent,
      questions:sample.questions,answer:sample.answer,
      second:sample.videos.find(v=>!v.ended)?.second,scroll:sample.readers.find(r=>!r.bottom)?.position});
    watch.trail=watch.trail.slice(-30);
  }
  // A second stall after actual progress deserves its own report, even in the same lesson.
  return !sample.manualReading && !watch.reported && now-watch.since>=threshold*1000;
}

export function reportFor(run,state,sample,manual,at=Date.now()) {
  const watch=state.watch;
  const route=new URL(run.url);
  return {
    at, version:chrome.runtime.getManifest().version, platform:platform(run.origin).name,
    site:route.hostname, manual, reason:manual?'手动保存现场':reason(sample),
    seconds:Math.max(0,Math.floor((at-(watch?.since??at))/1000)), sample, trail:watch?.trail || [],
    paperOpen:!!state.paperOpen, pendingRows:(state.reviewPage?.pendingRows||[]).map(count).slice(0,120),
    grades:gradeSummary(state.grades),
    answerTrace:(state.answerTrace||[]).slice(-120).map(a=>[answerSummary(a),count(a.ms)+' ms',
      ...(a.attempts||[]).slice(0,4).map(attemptSummary)].join(' · '))
  };
}

async function safeTarget(tabId,run,docId) {
  const tab=await chrome.tabs.get(tabId);
  if (!tab.active || tab.discarded || tab.incognito || tab.url!==run.url || tab.pendingUrl ||
      (tab.splitViewId!=null && tab.splitViewId>=0)) return null;
  const window=await chrome.windows.get(tab.windowId);
  if (!window.focused || window.state==='minimized') return null;
  const [probe]=await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},func:()=>({
    url:location.href,visible:!document.hidden,
    secret:!!document.querySelector('input[type="password"],[autocomplete="one-time-code"],[autocomplete^="cc-"]')
  })});
  if (probe?.documentId!==docId || probe.result?.url!==run.url || !probe.result?.visible || probe.result.secret) return null;
  return tab.windowId;
}

export async function capture(tabId,run,frames,enabled) {
  if (!enabled) return {note:'已关闭自动截图'};
  const top=frames.find(f=>f.frame===0);
  if (!top) return {note:'主页面未返回，无法核对截图范围，仅记录过程'};
  if (frames.some(f=>f.partial || f.isolated || f.unreadChild)) return {note:'分框读取或页面不完整，未核实全部截图区域，仅记录过程'};
  if (!top || frames.some(f=>f.login || f.privateForm || f.needsUser) || /\/(?:login|auth|signin|passport|payment)(?:\/|\.|$)/i.test(new URL(run.url).pathname)) {
    return {note:'登录、敏感表单或页面状态无法确认，仅记录过程'};
  }
  if (!frames.some(f=>f.videos.length || f.readers.length || f.sheet || f.q || f.progress.total ||
    f.progress.remaining!=null || f.chapter || f.next) && !/\/(?:learn|studentstudy|courseware|video|lesson|study)(?:\/|\.|$)/i.test(new URL(run.url).pathname)) {
    return {note:'未识别到课程区域，仅记录过程'};
  }
  try {
    const windowId=await safeTarget(tabId,run,top.documentId);
    if (windowId==null) return {deferred:true,note:'课程页未在前台或不适合截图，仅记录过程'};
    const image=await chrome.tabs.captureVisibleTab(windowId,{format:'jpeg',quality:74});
    if (await safeTarget(tabId,run,top.documentId)!==windowId) return {note:'截图时页面已切换，已丢弃图片'};
    if (!image?.startsWith('data:image/jpeg;base64,') || image.length>3200000) return {note:'截图不可用或过大，仅记录过程'};
    return {image,note:'已保存课程页可见区域'};
  } catch {
    return {note:'浏览器未能截图。可回到课程页点课伴，再手动保存现场。'};
  }
}

