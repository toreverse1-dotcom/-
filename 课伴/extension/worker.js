import {solve,parseBank,answerPolicy} from './answers.js';
import {platform} from './platforms.js';
import {playbackPrefs} from './playback.js';
import {trackLesson,trackPapers,readyForFooter,completedLesson,paperRef,acceptsReceipt} from './progress.js';
import {survey,audit,markPart,nextEmptyRetry,bookFrame} from './itinerary.js';
import {observe,summarize,reportFor,capture,questionProblem,blankStatus} from './diagnostics.js';
import {storeReport,reportKeys,addPhoto,logRecovery,saveDiagnosis} from './archive.js';
import {causes,testConnection,freeBusyUntil} from './advisor.js';
import {testService} from './providers.js';
import {sealKey} from './keys.js';
import {initialLimits,limitsOf,budgetStatus} from './budget.js';
import {actionNames,candidates,issue,advise,madeProgress,sortedChoices,updateHistory} from './recovery.js';

const local = chrome.storage.local, session = chrome.storage.session;
const secured = local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
const defaults = {online:true, mute:true, brave:'', ai:'', model:'gpt-4.1-mini', bank:[], screenshots:true, threshold:90,
  ...playbackPrefs(),skipStuck:true,routerKey:'',shareImage:false,choiceImages:false,answerAI:false,randomFallback:true,strictReview:false,...initialLimits};
// Keep live playback changes independent of a pulse saving a newly visited URL.
const settings = async()=>{
  const {prefs,playback}=await local.get(['prefs','playback']);
  return {...defaults,provider:prefs?.routerKey?'router':'domestic',...prefs,...playbackPrefs(playback??prefs)};
};
const configured=p=>p.provider==='domestic' && !!(p.credentials?.deepseek || p.credentials?.zhipu);
const readRun = async()=>{
  const {run,playback}=await local.get(['run','playback']);
  return run && {...run,...playbackPrefs(playback??run)};
};
const readOwner = async()=>(await session.get('owner')).owner;
const working = new Map();
const abandoned = new WeakSet();
// Serialize session changes and ownership checks, never a scan, model call or capture.
let controlTail=Promise.resolve();
function control(operation) {
  const result=controlTail.then(operation);
  controlTail=result.catch(()=>{});
  return result;
}
function retire(token) {
  const task=working.get(token);
  if (task) {
    abandoned.add(task.run);
    if (task.state) abandoned.add(task.state);
    working.delete(token);
  }
  cancelAnalysis(token);
  cancelAnswer(token);
}
async function bounded(request,ms=6000) {
  let timer;
  try {
    return await Promise.race([request,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('课程页面响应超时')),ms);
    })]);
  } finally {clearTimeout(timer);}
}
const watchdog='course-heartbeat';
const footerGrace=15000;
const jobs=new Map();
const answering=new Map();
function cancelAnswer(token) {
  answering.get(token)?.abort();
  answering.delete(token);
}
function cancelAnalysis(token) {
  const job=jobs.get(token);
  if (job) {clearTimeout(job.timer);job.controller.abort();}
  jobs.delete(token);
}
// Bind the pending reply to the document, even when a reload preserves its URL.
function beginAnalysis(token,r,documentId,decide) {
  cancelAnalysis(token);
  const controller=new AbortController();
  const job={controller,id:crypto.randomUUID()};
  jobs.set(token,job);
  const until=Math.min(Date.now()+9500,r.startedAt+30000);
  r.pending={id:job.id,documentId,until};
  job.timer=setTimeout(()=>controller.abort(),Math.max(1,until-Date.now()));
  decide(controller.signal,until-350).then(answer=>{
    job.finishedAt=Date.now();
    job.answer=answer;
  },()=>{job.failed=true;});
}
const log = (s,line)=>{
  if (s.status===line) return;
  s.status=line;
  s.logs.push({at:Date.now(),line});
  if (s.logs.length>100) s.logs.shift();
};
function blankState() {
  return {status:'',logs:[],q:null,nav:null,media:null,skipped:[],seen:[],counts:{lessons:0,answers:0,guesses:0}};
}
const stateKey = token=>'state.'+token;
async function save(token,s) { if (!abandoned.has(s)) await local.set({[stateKey(token)]:s}); }
async function view() {
  const run=await readRun();
  const key=run && stateKey(run.token);
  const [stored,owner,keys,budget]=await Promise.all([key?local.get(key):{},readOwner(),
    bounded(reportKeys(),2000).catch(()=>[]),budgetStatus().catch(()=>null)]);
  return {run,state:stored[key],owner,reports:keys.length,budget};
}
async function owns(tab,url,claim=false) {
  const [run,owner]=await Promise.all([readRun(),readOwner()]);
  if (!run?.active) return null;
  if (claim && owner===undefined && url===run.url) {
    await session.set({owner:tab});
    await protectTab(tab);
  } else if (owner!==tab) return null;
  if (!url || !/^https?:/.test(url)) return null;
  const dest=new URL(url);
  const courseId=dest.searchParams.get('courseId') || dest.searchParams.get('courseid');
  if (run.origin!==dest.origin || (run.courseId && courseId && run.courseId!==courseId)) return null;
  return run;
}
// This is a per-tab hint. Remember the original preference, including false.
async function protectTab(tab) {
  const {pinnedCourse}=await session.get('pinnedCourse');
  if (pinnedCourse?.tab===tab) return;
  const info=await chrome.tabs.get(tab).catch(()=>null);
  if (!info?.autoDiscardable) return;
  await session.set({pinnedCourse:{tab}});
  await chrome.tabs.update(tab,{autoDiscardable:false}).catch(()=>{});
}
async function releaseTab() {
  const {pinnedCourse}=await session.get('pinnedCourse');
  if (!pinnedCourse) return;
  await chrome.tabs.update(pinnedCourse.tab,{autoDiscardable:true}).catch(()=>{});
  await session.remove('pinnedCourse');
}
async function scan(tab,run,state,selection) {
  const target={tabId:tab,...(selection || {allFrames:true})};
  // Capture prior dialogs just before submitting and check again while awaiting confirmation.
  const check=!!(state?.sheetReady || state?.submitIntent);
  const read=target=>chrome.scripting.executeScript({target,injectImmediately:true,
    func:(...args)=>globalThis.courseAssistant?globalThis.courseAssistant.inspect(...args):
      (document.body && /^https?:$/.test(location.protocol)?'missing':null),
    args:[platform(run.origin),run.token,check,run.resume||null]});
  let result=await bounded(read(target),selection?2000:6000);
  // An iframe inserted after startup may be missing the content script. Only
  // attach to the exact permitted document that returned the sentinel.
  const missing=result.filter(r=>r.result==='missing').map(r=>r.documentId);
  if (missing.length) {
    const scope={tabId:tab,documentIds:missing};
    await bounded(chrome.scripting.executeScript({target:scope,files:['course.js'],injectImmediately:true}),2000);
    result=[...result.filter(r=>r.result!=='missing'),...await bounded(read(scope),2000)];
    if (result.some(r=>r.result==='missing')) throw Error('课程页面响应超时');
  }
  return result.filter(r=>r.result).map(r=>({...r.result,frame:r.frameId,documentId:r.documentId}))
    .sort((a,b)=>a.frame-b.frame);
}

// Each document posts one independent response. IDs come from Chrome, never
// from course markup. Discard late, duplicate and unrelated tab responses.
const probes=new Map();
async function isolatedScan(tab,run,state,info) {
  const batch=crypto.randomUUID(),rows=new Map(),started=new Map(),finished=new Set();
  probes.set(batch,{tab,rows,started,finished});
  try {
    const args=[platform(run.origin),run.token,!!(state.sheetReady || state.submitIntent),run.resume||null];
    void chrome.tabs.sendMessage(tab,{type:'probeCourse',batch,args}).catch(()=>{});
    await new Promise(resolve=>setTimeout(resolve,700));
    if (!rows.has(0) && !abandoned.has(run)) {
      const top=await scan(tab,run,state,{frameIds:[0]}).catch(()=>[]);
      if (top[0]) rows.set(0,top[0]);
    }
    info.started=started.size;
    info.loading=[...started.values()].filter(ready=>ready==='loading').length;
    info.stalled=[...started.keys()].filter(doc=>!finished.has(doc)).length;
    return [...rows.values()];
  } finally {probes.delete(batch);}
}
function visibleTree(rows,info) {
  info.missing=info.missingQuiz=info.missingCards=0;
  delete info.depth;
  delete info.error;
  const byPath=new Map();
  for (const row of rows) {
    if (!Array.isArray(row.ancestry)) continue;
    const key=row.ancestry.join('.');
    byPath.set(key,byPath.has(key)?null:row);
  }
  const frames=[];
  function visit(path,role,done=false) {
    const f=byPath.get(path.join('.'));
    if (!f || f.error || (path.length===0)!==(f.frame===0)) {
      info.missing++;
      if (role==='quiz') info.missingQuiz++;
      if (role==='cards') info.missingCards++;
      info.depth??=path.length;
      if (f?.error) info.error=f.error;
      return;
    }
    // A cross-origin player/worksheet cannot inspect its enclosing green task.
    // Preserve privacy and receipt flags, but don't redo that task.
    if (done) {
      f.q=null;f.sheet=null;f.readers=[];f.videos=[];f.retry=null;f.feedback=null;f.resourceRetry=null;
      f.progress={total:0,done:0,remaining:null,catalogDone:false};
      f.probe.quizHint=false;
    }
    frames.push(f);
    for (const child of f.probe.children) {
      if (child.role==='editor') continue;
      const pathToChild=[...path,child.i];
      // Finished embedded resources are often unloaded by the site.
      if ((done || child.done) && !byPath.has(pathToChild.join('.'))) continue;
      visit(pathToChild,child.role,done || child.done);
    }
  }
  visit([],'main');
  return frames;
}
async function scanCourse(tab,run,state) {
  const at=Date.now();
  const info={mode:'whole'};
  let rows;
  if (!(state.isolateUntil>at)) {
    try {
      rows=await scan(tab,run,state);
      if (!rows.some(f=>f.frame===0)) {
        await bounded(chrome.scripting.executeScript({target:{tabId:tab,frameIds:[0]},files:['course.js'],injectImmediately:true}),2500);
        rows=await scan(tab,run,state);
      }
    } catch (e) {
      info.failure=e.message==='课程页面响应超时'?'timeout':'interrupted';
      state.isolateUntil=Date.now()+25000;
    }
  } else info.failure='cooldown';
  let frames=visibleTree(rows||[],info);
  if (info.missing && !abandoned.has(run)) {
    info.failure||='incomplete';
    const paper=state.submittedSheet;
    if (state.awaitingSheet && paper?.documentIds?.length && paper.until>Date.now()) {
      const scope=await scan(tab,run,state,{documentIds:paper.documentIds}).catch(()=>[]);
      if (paper.scope.every(doc=>scope.some(f=>f.doc===doc))) {
        info.mode='scope';rows=scope;
      }
    }
    if (info.mode!=='scope') {
      info.mode='isolated';
      if (info.failure!=='cooldown') {
        // A newly inserted page may not yet have reached document_end.
        void bounded(chrome.scripting.executeScript({target:{tabId:tab,allFrames:true},files:['course.js'],
          injectImmediately:true}),1800).catch(()=>{});
      }
      rows=await isolatedScan(tab,run,state,info);
    }
    frames=visibleTree(rows,info);
  }
  info.ms=Date.now()-at;
  info.responses=rows?.length || 0;
  state.scanInfo=info;
  const incomplete=info.missing>0 || info.mode==='scope' ||
    (info.mode==='isolated' && frames.length===1 && !frames[0].part && !frames[0].sheet && !frames[0].q);
  for (const f of frames) {
    f.partial=incomplete;
    f.isolated=info.mode!=='whole';
  }
  return frames;
}
async function boundedCapture(tab,run,frames,enabled) {
  try {return await bounded(capture(tab,run,frames,enabled),1600);}
  catch (e) {return {note:e.message==='课程页面响应超时'?'截图超时，仅保存文字记录':'截图失败，仅保存文字记录'};}
}
async function record(tab,run,s,frames,sample,manual) {
  if (abandoned.has(run)) return null;
  const record=reportFor(run,s,sample,manual);
  const live=await owns(tab,run.url);
  if (live?.token!==run.token) return null;
  const photo=await boundedCapture(tab,run,frames,live.screenshots!==false);
  if ((await owns(tab,run.url))?.token!==run.token) return null;
  Object.assign(record,photo);
  let id;
  try {
    id=await bounded(storeReport(record));
  } catch (error) {
    if (!record.image) throw error;
    delete record.image;
    record.note='图片保存失败，仅记录过程';
    id=await bounded(storeReport(record));
  }
  if (!manual && photo.deferred) {
    s.watch.pending={id,doc:frames.find(f=>f.frame===0)?.doc,until:Date.now()+600000};
  }
  return {note:record.note,id,...(!manual && photo.image?{photo:photo.image}:{})};
}

// Only supplement the original incident if the same document is still stuck on return.
async function supplement(tab,run,watch,frames,now) {
  const pending=watch.pending;
  const top=frames.find(f=>f.frame===0);
  if (now>pending.until || !top || top.doc!==pending.doc || run.screenshots===false) {
    delete watch.pending;
    return;
  }
  if (!top.foreground || now<pending.retryAt) return;
  pending.retryAt=now+10000;
  const photo=await boundedCapture(tab,run,frames,true);
  if (photo.deferred) return;
  delete watch.pending;
  if (!photo.image || (await owns(tab,run.url))?.token!==run.token) return;
  photo.note='课程回到前台时仍无进展，已补拍于 '+new Date(now).toLocaleTimeString('zh-CN');
  if (await addPhoto(pending.id,photo)) watch.note=photo.note;
}

async function checkProgress(tab,run,s,frames) {
  const sample=summarize(frames,s);
  const now=Date.now();
  const due=observe(s,sample,now,run.threshold || defaults.threshold);
  const protectedPage=trackPapers(s,frames);
  if (protectedPage) {
    if (s.recovery) {cancelAnalysis(run.token);s.recovery=null;}
    s.atEnd=false;s.ready=null;
  }
  if (!s.atEnd) s.endSince=null;
  const fast=s.atEnd && now-s.endSince>=footerGrace && run.skipStuck!==false;
  // The catalog often updates a few seconds after the last visible task.
  // An older inactivity timer must not shorten this separate grace period.
  if (s.atEnd && now-s.endSince<footerGrace) {
    s.watch.since=Math.max(s.endSince,s.watch.since);
    if (s.recovery && s.recovery.before.lessons!==sample.lessons) await recover(tab,run,s,frames,sample,false);
    else if (s.recovery && !s.recovery.skipAt) {cancelAnalysis(run.token);s.recovery=null;}
    return;
  }
  const saveEarly=fast && !s.watch.reported && !s.recovery?.reportId;
  let photo;
  try {
    if (s.watch.pending) await supplement(tab,run,s.watch,frames,now);
    if ((due || saveEarly) && !(s.watch.retryAt>now)) {
      const result=await record(tab,run,s,frames,sample,false);
      if (!result) return;
      photo=result.photo;
      s.watch.reportId=result.id;
      s.watch.lastReportAt=Date.now();
      s.watch.reported=true;
      s.watch.note=result.note;
      s.watch.warning='';
    }
  } catch {
    s.watch.warning='保存卡顿报告失败，请检查本机存储空间';
    s.watch.retryAt=now+60000;
  }
  // Keep the diagnostic, never run a navigation/reload policy on unsaved work.
  if (protectedPage || frames.some(f=>f.partial) || s.auditWait>Date.now() || abandoned.has(run)) return;
  // A legitimate countdown may outlast the shortest configured stall threshold.
  if (s.submitIntent?.until>now && s.confirmPhase==='disabled') return;
  if (fast || s.recovery || now-s.watch.since>=(run.threshold || defaults.threshold)*1000) {
    await recover(tab,run,s,frames,sample,fast,photo);
  }
}

async function trace(s,line) {
  log(s,line);
  const id=s.recovery?.reportId;
  if (id) await logRecovery(id,line).catch(()=>{s.watch.warning='报告里的恢复过程暂时未能保存';});
}

async function learn(s,success) {
  const r=s.recovery;
  if (!r.action) return;
  const history=(await local.get(r.historyKey))[r.historyKey] || {};
  updateHistory(history,r.action,success,r);
  await local.set({[r.historyKey]:history}).catch(()=>{s.watch.warning='存储空间不足，未能记住本次办法';});
  const name=actionNames[r.action];
  await trace(s,success?name+'后进度已推进，已记住本次办法':name+'后仍无进展');
  r.action=null;
}

async function recover(tab,run,s,frames,sample,fast,photo) {
  const now=Date.now();
  const previous=s.recovery;
  if (previous && previous.before.lessons!==sample.lessons) {
    cancelAnalysis(run.token);
    if (previous.skipAt) {
      const label=previous.deferredLabel || previous.label+' · 卡顿后转至后续课节，待复查';
      s.skipped=[...new Set([...s.skipped,label])].slice(-100);
      const history=(await local.get(previous.historyKey))[previous.historyKey] || {};
      history.skips=(history.skips||0)+1;
      history.lastSkip=now;
      await local.set({[previous.historyKey]:history}).catch(()=>{s.watch.warning='未能更新跳过统计';});
      await trace(s,'已转至后续课节，原课节记为待复查');
    } else await trace(s,'课节已切换，结束本次排查');
    s.recovery=null;
    return;
  }
  if (sample.manualReading || sample.login || sample.needsUser || sample.offline || !frames.some(f=>f.frame===0)) {
    cancelAnalysis(run.token);
    s.recovery=null;
    return;
  }
  if (previous?.fast && !s.atEnd) {
    await trace(s,'页面内容或任务状态已更新，重新检查本节');
    s.recovery=null;
    return;
  }
  if (previous && madeProgress(previous.before,sample) && !fast) {
    cancelAnalysis(run.token);
    if (previous.action && !previous.skipAt) await learn(s,true);
    else await trace(s,'检测到进度更新，结束本次排查');
    s.recovery=null;
    return;
  }
  if (previous?.skipAt && now-previous.skipAt<(previous.fast?7000:18000)) return;
  if (previous?.retryAt>now && (!fast || previous.fast)) return;
  const documentId=frames.find(f=>f.frame===0).documentId;
  const actions=candidates(frames,run.autoRead);
  const r=s.recovery ??= {
    before:sample,reportId:s.watch.reportId,tried:[],label:s.lesson?.chapter || '本次第 '+(sample.lessons+1)+' 节',
    historyKey:'recovery.'+run.origin+'.'+issue(sample),skipCount:0,startedAt:now
  };
  if (fast) {
    cancelAnalysis(run.token);
    delete r.pending;
    r.fast=true;
    r.reportId??=s.watch.reportId;
    r.action=null;
  }
  const recheck=r.action && r.tried.length===1 && !r.skipAt && !r.secondOpinion &&
    (r.source==='DeepSeek Flash' || r.source==='复用本机成功记录') &&
    [...actions.keys()].some(name=>name!=='wait' && !r.tried.includes(name));
  if (r.action) await learn(s,false);
  const expired=now-(r.startedAt??now)>=30000;
  if (expired && r.pending) {
    cancelAnalysis(run.token);
    delete r.pending;
  }
  if (!fast && !expired && !r.pending && ((!r.tried.length && !r.options) || (recheck && now-r.startedAt<24500))) {
    const history=(await local.get(r.historyKey))[r.historyKey] || {};
    const choices=sortedChoices(actions,history).filter(name=>!r.tried.includes(name));
    const prefs=await settings();
    const domestic=configured(prefs)?prefs:null;
    const router=prefs.provider==='router'?prefs.routerKey:'';
    if (!recheck || domestic) {
      r.options=choices;
      if (recheck) r.secondOpinion=true;
      const shareImage=prefs.shareImage && prefs.screenshots && !!(domestic || router);
      const trail=s.watch.trail;
      const live=await owns(tab,run.url);
      if (live?.token!==run.token) return;
      r.faultId??=run.token+'/'+s.watch.since;
      beginAnalysis(run.token,r,documentId,async(signal,deadline)=>{
        // A second diagnosis sees the results of the first attempt, never an old screenshot.
        const fresh=recheck && shareImage && !sample.pendingAnswer && !sample.questions?
          (await boundedCapture(tab,live,frames,true)).image:photo;
        return advise(tab,choices,history,sample,router,
          {signal,trail,shareImage,photo:shareImage?fresh:null,domestic,deadline,faultId:r.faultId});
      });
      await trace(s,recheck?'上次处理未见进展，排除已尝试的操作后重新分析':'正在分析卡顿原因，继续检查页面变化');
      return;
    }
  }
  if (r.pending) {
    const job=jobs.get(run.token);
    const samePage=r.pending.documentId===documentId;
    const valid=samePage && job?.id===r.pending.id && (job.finishedAt??now)<=r.pending.until;
    if (valid && !job.answer && !job.failed) return;
    if (!samePage) r.options=[...actions.keys()];
    const decision=valid && job.answer || {action:r.options[0],source:'本机恢复策略',
      note:samePage?'分析超时或中断，继续使用本机规则':'页面已刷新，丢弃旧建议并使用本机规则'};
    cancelAnalysis(run.token);
    delete r.pending;
    r.planned=decision.action;
    r.source=decision.source;
    r.cause=decision.cause;
    if (decision.backup) r.options=[decision.backup,...r.options.filter(k=>k!==decision.backup)];
    const diagnosis={...decision,at:now};
    if (r.reportId) await saveDiagnosis(r.reportId,diagnosis).catch(()=>{s.watch.warning='未能保存分析结果';});
    if (decision.note) await trace(s,decision.note);
    await trace(s,decision.source+(decision.vision?' · 截图与运行摘要':'')+
      (r.cause?' · '+causes[r.cause]:'')+' · 建议'+actionNames[r.planned]);
  }
  if (!fast && !expired && r.tried.length<2 && !r.skipAt) {
    const eligible=k=>!r.tried.includes(k) && actions.has(k);
    const name=r.planned && eligible(r.planned)?r.planned:
      (r.options||[]).find(k=>k!=='wait' && eligible(k));
    if (name!==r.planned) r.source='本机备选操作';
    r.planned=null;
    if (name && actions.has(name)) {
      const {frame,data}=actions.get(name);
      const started=name==='wait' || await act(tab,run,frame,name,data);
      r.tried.push(name);
      r.action=started?name:null;
      r.before=sample;
      r.retryAt=Date.now()+(started?8000:1800);
      await trace(s,'恢复尝试 '+r.tried.length+' · '+actionNames[name]+(started?'':'，页面已变化'));
      return;
    }
  }
  const live=await owns(tab,run.url);
  if (!live || live.token!==run.token || !live.active || live.url!==run.url) return;
  if (live.skipStuck===false) {
    r.retryAt=now+15000;
    log(s,'恢复未成功，已按设置留在本节');
    return;
  }
  const part=nextPart(frames);
  if (missingPart(s,frames)) {
    r.retryAt=now+4000;
    log(s,'等待当前小节标签重新加载');return;
  }
  const footer=frames.find(f=>f.partFooter && f.skipTarget);
  const usePart=part && part.part.target && (!footer || r.skipCount);
  const target=part?(usePart?part:footer):frames.find(f=>f.frame===0 && f.skipTarget) ||
    frames.find(f=>f.skipTarget && (f.chapter || f.explicit && !f.readers.length));
  const destination=usePart?part.part.target:!part && r.skipCount && target?.altTarget || target?.skipTarget;
  const ctx=survey(s,frames);
  if (ctx && (!target || r.skipCount>=2 || !part && (ctx.route.sweep || ctx.route.loop))) {
    const label=ctx.slot.label || s.place+' · 任务未确认';
    markPart(s,ctx,'deferred',label);
    if (!s.skipped.includes(label)) s.skipped=[...s.skipped,label].slice(-100);
    return finishOrRevisit(tab,run,s,frames,ctx);
  }
  if (r.skipCount>=2 && destination && r.lastTarget!==destination) r.skipCount=0;
  if (r.skipCount>=2 && now-r.skipAt>=60000) r.skipCount=0;
  if (!target || r.skipCount>=2) {
    if (!r.waiting) await trace(s,target?'换节未生效，稍后重试':'正在页底查找下一节入口');
    r.waiting=true;
    r.retryAt=target?r.skipAt+60000:now+4000;
    await act(tab,run,frames.find(f=>f.frame===0),'footer');
    return;
  }
  if (!fast && !expired && !r.skipAt && s.watch.since>now-12000) return;
  const currentTab=await chrome.tabs.get(tab);
  if (currentTab.url!==run.url || currentTab.pendingUrl) return;
  r.skipCount++;
  r.waiting=false;
  r.lastTarget=destination;
  r.skipAt=now;
  r.deferredLabel=ctx?.slot.label || s.place+' · 卡顿后转至后续课节，待复查';
  markPart(s,ctx,'deferred',r.deferredLabel);
  await trace(s,destination===target.altTarget?'页底入口未响应，尝试目录里的下一节':
    fast?'内容已结束，仍未确认完成，尝试进入下一节':'恢复未成功，尝试打开下一节并保留待复查记录');
  await save(run.token,s);
  const moved=usePart?await act(tab,run,part,'part',{...part.part,catalog:part.catalog,defer:true}):
    await act(tab,run,target,'defer',{target:destination,chapter:target.chapter,catalog:target.catalog,path:target.path,footer:fast});
  if (!moved) log(s,'正在核对课节是否已切换');
}

async function manualReport(tab) {
  const target=await chrome.tabs.get(tab);
  const run=await owns(tab,target.url);
  if (!run) throw Error('请在正在运行的课程标签页保存现场');
  const key=stateKey(run.token);
  const state=(await local.get(key))[key] || blankState();
  const frames=await scanCourse(tab,run,state);
  const result=await record(tab,run,state,frames,summarize(frames,state),true);
  if (!result) throw Error('课程运行已结束');
  return result;
}
async function act(tab,run,f,name,data={}) {
  const live=await readRun();
  if (!live?.active || live.token!==run.token || abandoned.has(run)) return false;
  if ((name==='defer' || data.defer) && (live.skipStuck===false || live.autoRead!==run.autoRead)) return false;
  if (name==='read' || name==='turnPage') {
    if (!live.autoRead) return false;
    data={...data,seconds:live.readSeconds};
  }
  if (name==='speed') data={...data,limit:live.speedLimit};
  try {
    const [r]=await bounded(chrome.scripting.executeScript({target:{tabId:tab,documentIds:[f.documentId]},injectImmediately:true,
      func:(name,data,token,until)=>Date.now()<until && globalThis.courseAssistant?.act(name,data,token),
      args:[name,data,run.token,Date.now()+5500]}));
    return r?.result;
  } catch {
    // A navigation or a native modal may interrupt the reply after the click.
    return name==='sheet' && data.submit?'unknown':false;
  }
}
const nextPart=frames=>frames.find(f=>f.part && f.part.index<f.part.count);
const missingPart=(s,frames)=>s.lesson?.part && !frames.some(f=>f.part || f.partFooter) && frames.some(f=>f.local);

async function finishOrRevisit(tab,run,s,frames,ctx) {
  if (s.paperOpen || frames.some(f=>f.partial || f.offline || f.login || f.needsUser)) return;
  const now=Date.now();
  let message=s.skipped.length?'已到目录末尾，有待复查的课节':'已到课程目录末尾';
  if (ctx) {
    const {book,strip,route,row}=ctx;
    const result=audit(ctx);
    const {unknown,locked,left,verified,target,part}=result;
    s.audit={unknown,locked,left,verified};
    if (route.navigating?.until>now) {
      s.auditWait=route.navigating.until;
      log(s,'正在核对回补目标是否已打开');return;
    }
    if (!route.grace && (left || locked || unknown)) route.grace=now;
    const grace=left || locked?footerGrace:3200;
    if (route.grace && now-route.grace<grace && (left || locked || unknown)) {
      s.auditWait=route.grace+grace;
      log(s,'正在复查课程目录 · 待完成 '+left+' 节，锁定 '+locked+' 节，状态未知 '+unknown+' 节');
      return;
    }
    if (part || target) {
      const frame=part?strip:book;
      const action=part?'returnPart':'revisit';
      const data={from:frame.catalog,index:frame.part?.index||0,
        ...(part?{part,count:strip.part.count}:target)};
      const live=await chrome.tabs.get(tab);
      if (live.url!==run.url || live.pendingUrl || abandoned.has(run)) return;
      if (part) row.rewinds=(row.rewinds||0)+1;
      else route.rows['section:'+target.key].tries++;
      route.sweep=true;
      route.visits++;
      route.navigating={until:now+12000};
      s.nav={key:'audit',at:now,tries:1};
      s.auditWait=route.navigating.until;
      s.recovery=null;
      s.ready=null;
      log(s,part?'回补第 '+part+' 个小节':'复查目录，正在回补第 '+(book.outline.findIndex(r=>r.key===target.key)+1)+' 节');
      await save(run.token,s);
      await act(tab,run,frame,action,data);
      return;
    }
    message=left || locked || unknown || s.skipped.length?
      '已复查目录 · 未完成 '+left+' 节，锁定 '+locked+' 节，未核实 '+unknown+' 节'+(s.skipped.length?'，请查看待复查记录':''):
      '已核实目录中全部 '+verified+' 节完成';
  }
  log(s,message);
  await control(async()=>{
    const live=await readRun();
    if (live?.active && live.token===run.token && !abandoned.has(run)) {
      await save(run.token,s);
      await stop(live);
    }
  });
}
function completion(frames,s) {
  const points=frames.map(f=>f.progress);
  const total=points.reduce((n,p)=>n+p.total,0);
  const done=points.reduce((n,p)=>n+p.done,0);
  const local=frames.some(f=>f.local);
  const remaining=local?0:Math.max(0,...points.map(p=>p.remaining||0));
  s.expected=Math.max(s.expected||0,total,remaining);
  if (remaining || done<total) return (local?'等待本小节任务点完成':'等待本节任务点完成')+' · '+done+'/'+total+' 个已确认'+(remaining?'，目录仍有 '+remaining+' 个待完成':'');
  const sheets=frames.filter(f=>f.sheet);
  if (s.awaitingSheet && !sheets.some(f=>f.sheet.receipt) && !points.some(p=>p.catalogDone) && !(total && total===done)) return '等待网站确认整页练习已提交';
  if (sheets.some(f=>!f.sheet.receipt && (f.sheet.missing || !f.sheet.ready || f.sheet.hasSubmit || f.sheet.nextQuestion))) return '正在核对本页练习的提交状态';
  if (frames.some(f=>f.q && !f.sheet?.receipt)) return '正在核对本页题目';
  if (points.some(p=>p.catalogDone)) return '';
  if (s.expected>done) return '等待平台确认先前识别到的任务点';
  if (total || sheets.some(f=>f.sheet.receipt || f.sheet.ready)) return '';
  if (local && frames.some(f=>f.part || f.explicit)) {
    if (frames.some(f=>f.probe?.quizHint && !f.sheet && !f.q && !f.receiptId)) return '测验区域已有内容，尚未定位题目';
    if (frames.some(f=>f.resourceRetry || f.probe?.loading || f.probe?.ready==='loading')) return '等待课程内容加载';
    return '';
  }
  if (frames.some(f=>f.strict) || !frames.some(f=>f.videos.length || (f.mooc && f.readers.length && f.readers.every(r=>r.bottom)))) return '尚未识别到本节完成标记，保留当前页面';
  return '';
}
async function advance(tab,run,s,frames,blocked,completed=false) {
  if (s.paperOpen) {log(s,'练习还没有提交回执，已暂停换节');return;}
  // A confirmation dialog can temporarily hide the tab strip. Only guard
  // navigation here: reading the paper and checking receipts must still run.
  if (missingPart(s,frames)) {
    s.ready=null;
    log(s,'等待当前小节标签重新加载');return;
  }
  if (blocked && run.skipStuck!==false && readyForFooter(frames)) {
    s.atEnd=true;
    if (s.endSince==null) {
      s.endSince=Date.now();
      await act(tab,run,frames.find(f=>f.frame===0),'footer');
      log(s,'已到页底 · 等待任务点同步，最多 15 秒');
    }
    return;
  }
  if (blocked) {s.ready=null;log(s,blocked);return;}
  const part=nextPart(frames),local=frames.some(f=>f.local);
  const footer=frames.find(f=>f.partFooter && f.next);
  const usePart=part && part.part.target && (!footer || s.nav?.tries);
  const n=part?(usePart?part:footer):frames.find(f=>f.explicit && f.next) ||
    (completed && frames.find(f=>f.directory)) || (!frames.some(f=>f.strict) && frames.find(f=>f.next));
  const fingerprint=JSON.stringify(completed?['done',s.counts.lessons,n?.doc,n?.chapter,n?.catalog,!!n?.next]:
    frames.map(f=>[f.doc,f.chapter,f.part?.index,local?[f.progress.done,f.progress.total]:f.progress,f.sheet?.key,f.next]).sort());
  const destination=n && {chapter:n.chapter,doc:n.doc,catalog:n.catalog,completed,local,index:n.part?.index,catalogDone:n.progress.catalogDone,
    directory:!part && completed && (!n.next || s.nav?.tries>0)?n.directory:null};
  if (s.ready?.key!==fingerprint) {
    s.ready={key:fingerprint,at:Date.now()};
    if (local || !n) {
      for (const frame of frames.filter(f=>f.frame===0 || f.part || f.progress.total || f.sheet))
        await act(tab,run,frame,'footer');
    }
    if (n && !usePart) await act(tab,run,n,'reveal',destination);
    log(s,local?(completed?'本小节已完成，正在核对页底入口':'正在复核本小节和页面底部入口'):
      completed?'本节已完成，复核后直接换节':'正在复核本节任务点和页面底部入口');return;
  }
  if (Date.now()-s.ready.at<2500) return;
  const ctx=survey(s,frames);
  if (ctx) {
    const confirmed=completed && (frames.some(f=>f.progress.total || f.sheet?.receipt) || ctx.row.done);
    if (confirmed || ctx.slot.state!=='deferred' && ctx.slot.state!=='active')
      markPart(s,ctx,confirmed?'done':'visited');
    const failed=s.nav?.tries>=2 && Date.now()-s.nav.at>=14000;
    if (failed || !part && (ctx.route.sweep || ctx.route.loop || !n))
      return finishOrRevisit(tab,run,s,frames,ctx);
  }
  if (!n) {
    if (!part && frames.some(f=>f.last)) {
      return finishOrRevisit(tab,run,s,frames,ctx);
    } else log(s,'正在等待下一节入口或课程目录');
    return;
  }
  const key=n.doc+'|'+(n.catalog || n.chapter || s.lesson.path);
  if (s.nav?.key===key && Date.now()-s.nav.at<(completed && n.directory?8500:14000)) return;
  if (s.nav?.key===key && s.nav.tries>=2) {
    log(s,'下一节入口未响应，等待页面恢复'); return;
  }
  const tries=s.nav?.key===key?s.nav.tries+1:1;
  s.nav={key,tries,at:Date.now()};
  if (usePart) {
    if (await act(tab,run,n,'part',{...n.part,catalog:n.catalog,completed}))
      log(s,'本页已核对，正在进入第 '+(n.part.index+1)+' 个小节');
  } else if (await act(tab,run,n,'next',destination)) {
    log(s,(destination.directory?'正在通过目录进入下一节':'本页已核对，正在进入下一节')+(n.chapter?'（从 '+n.chapter+'）':''));
  }
}
function submissionScope(frames,source) {
  const path=source.ancestry;
  return frames.filter(f=>f.frame===0 || f.doc===source.doc ||
    (path && f.ancestry && f.ancestry.length<path.length && f.ancestry.every((part,i)=>part===path[i])))
    .map(f=>f.doc);
}
function checkReceipt(s,frames,nav,now) {
  const paper=s.submittedSheet;
  if (!paper) return;
  const source=frames.find(f=>f.doc===paper.frame && f.sheet?.key===paper.key);
  // A toast can live outside the form and disappear before the next navigation check.
  if (!paper.received && s.awaitingSheet && acceptsReceipt(paper,frames,now)) {
    paper.received=true;
    paper.until=now+90000;
    s.awaitingSheet=false;s.submitIntent=null;s.confirmPhase='received';
    log(s,'已收到本页练习提交回执');
  }
  if (paper.received && source) source.sheet.receipt=true;
}
async function confirmSubmission(tab,run,s,frames,nav,now) {
  const intent=s.submitIntent;
  const docs=intent.scope || [intent.top,intent.frame];
  const related=frames.filter(f=>docs.includes(f.doc));
  const source=related.find(f=>f.doc===intent.frame);
  if (!s.awaitingSheet || nav.doc!==intent.top || source?.sheet?.receipt) {
    s.submitIntent=null;
    return false;
  }
  if (now>=intent.until) {
    s.submitIntent=null;
    if (s.confirmPhase==='waiting') s.confirmPhase='expired';
    return false;
  }
  const prompts=related.filter(f=>f.confirm && !intent.prior.includes(f.confirm));
  const changed=source?.sheet && (source.sheet.missing || source.sheet.unreadable || source.sheet.pending || source.q);
  if (changed || related.some(f=>f.dialogState==='warning')) {
    s.confirmPhase='warning';
    log(s,'提交前发现缺题或警告，保留当前答案');return true;
  }
  if (prompts.length>1 || related.some(f=>f.dialogState==='multiple')) {
    s.confirmPhase='multiple';
    log(s,'发现多个确认按钮，等待页面稳定');return true;
  }
  if (prompts.length===1) {
    const prompt=prompts[0];
    // Persist the intent as consumed before a click can navigate. Only a proven
    // pre-click DOM change may reopen it, never a timeout or a lost reply.
    s.submitIntent=null;s.confirmPhase='sent';
    await save(run.token,s);
    const ok=await act(tab,run,prompt,'confirmSheet',{key:prompt.confirm});
    if (ok==='changed') {
      s.submitIntent=intent;s.confirmPhase='waiting';
      log(s,'确认窗口已更新，正在重新核对');
    } else {
      if (!ok) s.confirmPhase='unknown';
      log(s,ok?'已点击确认提交，等待网站回执':'确认操作未返回结果，等待网站回执');
    }
    return true;
  }
  if (related.some(f=>f.dialogState==='disabled')) {
    if (source?.sheet?.key===s.submittedSheet?.key && intent.deadline)
      intent.until=Math.min(intent.deadline,now+60000);
    s.confirmPhase='disabled';
    log(s,'确认按钮尚不可用，等待倒计时结束');return true;
  }
  if (related.some(f=>f.confirm)) s.confirmPhase='prior';
  return false;
}
async function learnAnswers(key,items) {
  if (!items.length) return;
  const rows=(await local.get(key))[key] || [];
  const map=new Map([...rows,...items].map(row=>[JSON.stringify([row.题目,row.options]),row]));
  await local.set({[key]:[...map.values()].slice(-400)});
}
async function readGrades(tab,run,s,frames) {
  const paper=s.submittedSheet;
  if (!paper?.received || paper.graded || Date.now()>paper.until) return;
  const source=frames.find(f=>f.doc===paper.frame && f.sheet?.key===paper.key);
  if (!source) return;
  const entries=await act(tab,run,source,'gradeRows',{key:paper.key});
  if (!Array.isArray(entries)) return;
  paper.graded=entries.length===source.sheet.count || (paper.polls=(paper.polls||0)+1)>=3;
  const records=s.grades ||= [];
  const learned=[];
  for (const {row,correct,known} of entries) {
    const trace=s.answerTrace?.findLast(a=>a.sheet===paper.key && a.row===row && a.stage==='filled');
    if (!trace || trace.correct!=null) continue;
    trace.correct=correct;
    records.push({type:trace.type,correct,source:trace.random?'guess':trace.reviewed?'review':
      trace.attempts.at(-1)?.name || 'local'});
    if (known) learned.push(known);
  }
  s.grades=records.slice(-500);
  await learnAnswers('learned.'+run.origin,learned);
}
async function reviewPending(tab,run,s,frame,now) {
  const {key,pending,pendingRows,retryRows,manualRows}=frame.sheet;
  let page=s.reviewPage;
  if (page?.key!==key) {
    const delay=s.answerTrace?.some(a=>a.sheet===key && a.reason==='busy')?freeBusyUntil():0;
    page=s.reviewPage={key,tried:[],after:Math.max(now+15000,Math.min(delay,now+120000))};
  }
  Object.assign(page,{pendingRows,retryRows,manualRows,revision:frame.sheet.manualRevision});
  const cmd=(await session.get('paperAction')).paperAction;
  const requested=cmd?.token===run.token && cmd.key===key && cmd.until>=now;
  if (requested) await session.remove('paperAction');
  const manual=requested && cmd.manual;
  const retry=nextEmptyRetry(page,retryRows,s.answerTrace,now,freeBusyUntil());
  const ready=requested || retry.length;
  if (ready) {
    const rows=requested?cmd.rows:retry;
    if (await act(tab,run,frame,'reviewRows',{key,manual,rows,revision:cmd?.revision,automatic:!requested})) {
      page.tried=[...new Set([...page.tried,...rows])];
      page.retries ||= {};
      page.lastTry ||= {};
      for (const n of rows) {
        page.retries[n]=(page.retries[n]||0)+1;
        page.lastTry[n]=now;
      }
      page.after=now+15000;
      page.retryRows=[];page.manualRows=[];
      s.q=null;s.sheetReady=null;
      s.counts.review=Math.max(0,(s.counts.review||0)-rows.length);
      log(s,(manual?'已采纳手填，提交前将再回读':'正在重试待复查题')+' · 第 '+rows.join('、')+' 题');
      return;
    }
  }
  if (!page.draftAttempted) {
    page.draftAttempted=true;
    page.draftClicked=!!await act(tab,run,frame,'saveDraft',{key});
  }
  log(s,'等待复查 · 本页有 '+pending+' 道题待复查，未自动提交 · 第 '+pendingRows.slice(0,20).join('、')+
    ' 题 · 已暂停换节'+(nextEmptyRetry(page,retryRows,s.answerTrace,Infinity,0).length?'，稍后仅重试空题':'')+(page.draftClicked?' · 已请求网站暂存':''));
}
async function step(tab,run,s,frames) {
  const now=Date.now();
  s.speed=null;
  if (frames.some(f=>f.login)) { log(s,'等待登录后恢复');return; }
  if (frames.some(f=>f.needsUser)) { log(s,'课程需要本人验证，完成后继续');return; }
  if (frames.some(f=>f.offline)) { log(s,'浏览器已离线，等待网络恢复');return; }
  const nav=frames.find(f=>f.frame===0);
  if (!nav) { log(s,'等待课程页面加载'); return; }
  s.topDoc=nav.doc;
  const part=frames.find(f=>f.part)?.part;
  const book=bookFrame(frames);
  if (trackLesson(s,run.url,{...nav,part,catalog:book?.catalog || nav.catalog})) {
    s.place=(s.lesson.chapter || s.lesson.path)+(part?' · 小节 '+part.index:'');
    s.answerInfo=null;
    s.heldPapers={};s.paperRefs={};s.reviewPage=null;s.paperOpen=false;s.answerTrace=[];s.auditWait=null;
    s.endSince=null;s.q=null;s.nav=null;s.media=null;s.timers={};s.seen=[];s.retry=null;
    s.ready=null;s.expected=0;s.sheetAction=null;s.sheetReady=null;s.awaitingSheet=false;s.located=null;
    s.speedChecked=null;s.submitIntent=null;s.submittedSheet=null;s.confirmPhase=null;s.revealedIssues=null;
  }
  checkReceipt(s,frames,nav,now);
  trackPapers(s,frames);
  if (!nav.partial) await readGrades(tab,run,s,frames);
  if (nav.partial) {
    // A partial scan must never start a submission or advance a lesson.
    // Only finish the pending confirmation if every original document replied.
    const paper=s.submittedSheet;
    if (paper && paper.scope.every(doc=>frames.some(f=>f.doc===doc))) {
      checkReceipt(s,frames,nav,now);
      if (s.submitIntent && await confirmSubmission(tab,run,s,frames,nav,now)) return;
    }
    const readable=frames.find(f=>f.q && f.sheet && !f.sheet.receipt);
    if (readable && !s.awaitingSheet && !s.submitIntent && s.scanInfo.mode!=='scope') {
      return answerRow(tab,run,s,frames,readable,'learned.'+run.origin);
    }
    // Retry a resource in a responding frame, never reload the parent or
    // navigate while an embedded document is missing.
    const retry=frames.find(f=>f.resourceRetry && !f.q && !f.sheet);
    if (retry && !s.paperOpen && !s.scanInfo.missingQuiz && !frames.some(f=>f.probe.quizHint)) {
      const attempt=s.partialRetry ||= {count:0,after:now+15000};
      if (attempt.count<2 && now>=attempt.after) {
        attempt.count++;attempt.after=now+30000;
        await act(tab,run,retry,'retryResource',{key:retry.resourceRetry});
      }
    }
    s.ready=null;
    log(s,'页面长时间未响应，已读取 '+frames.length+' 个页面，暂缓提交和换节');return;
  }
  s.partialRetry=null;
  const blocked=completion(frames,s);
  survey(s,frames);
  if (!s.paperOpen && completedLesson(frames,s.expected)) return advance(tab,run,s,frames,'',true);
  if (blocked) s.ready=null;
  if (s.submitIntent && await confirmSubmission(tab,run,s,frames,nav,now)) return;
  if (s.awaitingSheet && !s.submittedSheet?.received) {
    log(s,now>s.submittedSheet?.until?'回执延迟 · 继续核对本卷，保留答案且不重复提交':'等待网站确认整页练习已提交');
    return;
  }
  if (part && !blocked && !s.expected && !s.awaitingSheet &&
      frames.every(f=>!f.timed && !f.q && !f.sheet && !f.feedback && !f.retry && !f.resourceRetry && !f.probe.quizHint)) {
    return advance(tab,run,s,frames,'',true);
  }
  const learnedKey='learned.'+run.origin;
  const review=frames.find(f=>f.q?.confirmed.length && rowKey(s,f)===s.q?.key);
  if (review && !s.q.recorded) {
    const q=review.q,options=JSON.stringify([...q.options].sort());
    await learnAnswers(learnedKey,[{题目:q.stem,答案:q.confirmed,options}]);
    s.q.recorded=true;log(s,'已记录网站公布的答案 · '+questionLabel(q));
  }
  const feed=frames.find(f=>f.feedback);
  if (feed) {
    if (s.feedback!==feed.feedback || now-(s.feedbackAt||0)>10000) {
      await act(tab,run,feed,'feedback',{key:feed.feedback});s.feedback=feed.feedback;s.feedbackAt=now;
    }
    log(s,'正在返回视频');return;
  }
  const failed=frames.find(f=>f.retry);
  if (failed && s.q && !s.q.unresolved) {
    const count=s.retry?.key===s.q.key?s.retry.count:0;
    if (count<2 && await act(tab,run,failed,'retry',{key:failed.retry})) {
      s.retry={key:s.q.key,count:count+1};s.q=null;
      log(s,'页面报告作答失败，正在重试');return;
    }
    if (count>=2) {log(s,'练习重试后仍未通过，等待平台反馈');return;}
  }
  const questions=frames.filter(f=>f.q && !f.sheet?.receipt && !(f.sheet && s.awaitingSheet));
  const f=questions.find(f=>!f.q.recheck) || questions[0];
  if (f) return answerRow(tab,run,s,frames,f,learnedKey);
  for (const frame of frames.filter(f=>f.sheet && !f.sheet.receipt)) {
    const sheet=frame.sheet;
    if (sheet.unreadable) {
      // A second visit can find an editor that loaded after the first scroll.
      // Do not keep scrolling a sheet that has stopped changing.
      if (s.revealedIssues?.key!==sheet.key || !s.revealedIssues.visits) s.revealedIssues={key:sheet.key,visits:{}};
      const visits=s.revealedIssues.visits;
      const issue=sheet.issues?.find(item=>!visits[item.row]) || sheet.issues?.find(item=>
        ['editor','fields','target'].includes(item.reason) && visits[item.row]?.count===1 && now-visits[item.row].at>=6000);
      if (issue) {
        visits[issue.row]={count:(visits[issue.row]?.count||0)+1,at:now};
        await act(tab,run,frame,'revealQuestion',{key:sheet.key,row:issue.row});
      }
      const first=issue || sheet.issues?.[0];
      const reason=questionProblem(first);
      log(s,'本页有 '+sheet.unreadable+' 道尚未识别的题'+(first?' · 第 '+first.row+' 题 · '+first.type:'')+(reason?' · '+reason:''));
      return;
    }
    if (sheet.missing && (sheet.ready || sheet.pending)) {
      await act(tab,run,frame,'moreQuestions');
      log(s,'正在向下查找余下的 '+sheet.missing+' 道题');return;
    }
    if (sheet.pending) return reviewPending(tab,run,s,frame,now);
    if (s.reviewPage?.key===sheet.key) s.reviewPage=null;
    const target=sheet.nextQuestion || sheet.submit;
    if (sheet.ready && target) {
      const key=JSON.stringify([sheet.key,target===sheet.submit]);
      const data={key:target,submit:target===sheet.submit,sheet:sheet.key};
      if (s.sheetReady?.key!==key) {
        await act(tab,run,frame,'revealSheet',data);
        s.sheetReady={key,at:now};log(s,'已定位练习页按钮，复核题目是否加载齐全');return;
      }
      if (sheet.missing || now-s.sheetReady.at<2500) return;
      if (s.sheetAction!==key) {
        s.sheetAction=key;s.awaitingSheet=target===sheet.submit;
        s.confirmPhase=s.awaitingSheet?'waiting':null;
        const context={frame:frame.doc,frameId:frame.frame,top:nav.doc,scope:submissionScope(frames,frame)};
        s.submittedSheet=s.awaitingSheet?{...context,key:sheet.key,ref:paperRef(frame),until:now+90000,
          documentIds:frames.filter(f=>context.scope.includes(f.doc)).map(f=>f.documentId),
          prior:frames.map(f=>f.receiptId).filter(Boolean)}:null;
        s.submitIntent=s.awaitingSheet?{...context,until:now+60000,deadline:now+300000,
          prior:frames.flatMap(f=>f.priorButtons || [])}:null;
        await save(run.token,s);
        if (!await act(tab,run,frame,'sheet',data)) {
          s.sheetAction=null;s.awaitingSheet=false;s.submitIntent=null;s.submittedSheet=null;s.confirmPhase=null;
          s.sheetReady=null;
          log(s,'提交前页面状态变化，重新核对本页');
          return;
        }
      }
      log(s,sheet.nextQuestion?'正在进入下一题':'本页题目已回读，等待网站提交结果');return;
    }
  }
  return playContent(tab,run,s,frames,nav,blocked);
}

// Ignore transient counters in query parameters; a lesson change resets s.q.
const rowKey=(s,f)=>JSON.stringify([s.place,f.path.split('?')[0],f.q.key]);
// Do not copy page text into activity logs, even when the quality check misses it.
function questionLabel(q) {
  const type=q.blanks?'填空 '+q.blanks+' 空':q.judge?'判断':q.multi?'多选':'单选';
  const route=q.visual?'题面图':q.hasPictures?'文字和配图':'文字';
  return (Number.isInteger(q.row)?'第 '+(q.row+1)+' 题 · ':'')+type+' · '+route;
}
async function answerRow(tab,run,s,frames,f,learnedKey) {
  const now=Date.now();
  s.sheetReady=null;
  const q=f.q,key=rowKey(s,f);
  if (q.repair) {
    const {index,reason}=q.repair;
    const result=await act(tab,run,f,'repairBlank',{key:q.key,index});
    s.q=null;
    if (!result || result==='ok') return;
    const retry=result==='retry';
    const status=retry?reason:result;
    s.answerInfo={row:q.row+1,blanks:q.blanks,slot:index+1,problem:status,stage:retry?'resync':'rejected'};
    if (!retry) s.counts.review=(s.counts.review||0)+1;
    log(s,(retry?'正在复核填空':'待复查')+' · 第 '+(q.row+1)+' 题第 '+(index+1)+' 空 · '+blankStatus(status)+
      (retry?'，已尝试重新同步':'，暂缓提交'));
    return;
  }
  if (s.q?.key===key && !(f.sheet && s.q.doc!==f.doc)) {
    if (s.q.unresolved) return;
    if (now-s.q.at>16000) {
      log(s,'已尝试作答，正在等待本题反馈');
    }
    return;
  }
  const label=questionLabel(q);
  const controller=new AbortController();
  answering.set(run.token,controller);
  const detail=s.answerInfo={row:(q.row??0)+1,blanks:q.blanks||0,pictures:!!q.hasPictures,visual:!!q.visual,stage:'checking',
    type:q.blanks?'fill':q.multi?'multi':q.judge?'judge':'single',sheet:f.sheet?.key,retry:!!(q.retrying || q.recheck),attempts:[]};
  let a,heartbeat;
  try {
    const p=answerPolicy(q,await settings());
    p.recordAttempt=attempt=>detail.attempts.push(attempt);
    const allowImage=q.blanks?p.questionImages:p.choiceImages;
    detail.ai=!!(p.answerAI && configured(p));
    detail.strict=!!(detail.ai && p.strictReview);
    if (detail.strict) p.randomFallback=false;
    detail.image=allowImage?'unused':'off';
    if (q.hasPictures && allowImage && p.answerAI && configured(p) && !q.complete && (q.recheck || !q.chosen?.length)) {
      q.picture=await act(tab,run,f,'formulaImage',{key:q.key});
      if (q.picture && !q.visual && detail.strict && !controller.signal.aborted) {
        q.layoutPicture=await act(tab,run,f,'formulaImage',{key:q.key,layout:true});
      }
      detail.image=q.picture?'ready':'unreadable';
      if (controller.signal.aborted) return;
    }
    if (detail.strict && (q.complete || q.chosen?.length)) {
      a={indices:[],review:true,source:'保留已有作答，未经双重复核，暂缓提交'};
    } else if (q.blanks && q.complete) {
      a={indices:[],keep:true,kind:'保留原填',source:'各空均已填写'};
    } else if (q.recheck) {
      log(s,'正在复答 · '+label);
      await save(run.token,s);
      a=p.answerAI && configured(p) && p.randomFallback?
        await solve(q,p,'',controller.signal):{indices:[],review:true,source:'答题设置已变化，暂缓提交'};
    } else if (q.chosen?.length) {
      const keep=p.answerAI && p.randomFallback && Number.isInteger(q.row) && !q.truncated &&
        (q.multi?q.chosen.length>=2:q.chosen.length===1);
      a={indices:keep?q.chosen:[],keep,kind:'保留原选',source:'已有选项，保留原选择'};
    }
    else {
      // A rejected submission may be retried by the page. Keep those retries free.
      if (s.retry?.key===key && p.answerAI) {
        p.credentials={zhipu:p.credentials?.zhipu};
      }
      log(s,(detail.strict?'正在核对题目 · 双重复核 · ':'正在核对题目 · ')+label);
      await save(run.token,s);
      if (!q.blanks) p.learned=(await local.get(learnedKey))[learnedKey] || [];
      const notes=p.answerAI || q.blanks?[]:await Promise.all(frames.map(frame=>act(tab,run,frame,'notes')));
      if (controller.signal.aborted) return;
      if (detail.strict) {
        // Keep only this question's bounded wait separate from the page watchdog.
        const job=working.get(run.token);
        if (job?.run===run) job.reviewUntil=Date.now()+(p.arbitrate?340000:220000);
        p.stillCurrent=()=>act(tab,run,f,'sameQuestion',{key:q.key});
        heartbeat=setInterval(async()=>{
          try {
            if (!await p.stillCurrent()) return controller.abort();
            if (controller.signal.aborted || answering.get(run.token)!==controller) return;
            log(s,'正在核对题目 · 双重复核 · '+label+' · 已等 '+Math.round((Date.now()-now)/1000)+' 秒');
            await save(run.token,s);
          } catch {controller.abort();}
        },15000);
      }
      a=await solve(q,p,notes.filter(v=>typeof v==='string').join('\n'),controller.signal);
      if (s.retry?.key===key && p.answerAI && !p.credentials.zhipu && (a.random || !a.indices.length))
        a.source='平台未接受上次答案，未重复调用 DeepSeek';
    }
  } catch {a={indices:[],source:'处理答案失败，未更改选项'};}
  finally {
    clearInterval(heartbeat);
    if (answering.get(run.token)===controller) {
      answering.delete(run.token);
      const job=working.get(run.token);
      if (job?.reviewUntil) {
        delete job.reviewUntil;
        job.since=Date.now();
        if (s.watch) s.watch.since=Date.now();
      }
    }
  }
  const live=await readRun();
  if (controller.signal.aborted || live?.token!==run.token || !live?.active) return;
  detail.stage=a.keep?'kept':a.values || a.indices.length?'answered':'empty';
  detail.random=!!a.random;
  detail.checked=a.checked || a.kind==='本机计算';
  detail.reviewed=!!a.reviewed;
  detail.conflict=!!a.conflict;
  detail.arbitrated=!!a.arbitrated;
  detail.ms=Date.now()-now;
  (s.answerTrace ||= []).push(detail);
  if (s.answerTrace.length>120) s.answerTrace.shift();
  // Only bounded categories may enter reports. Provider text can include
  // question contents, request IDs or details from the user's account.
  detail.reason=[[/超时/,'timeout'],[/限流|繁忙|429/,'busy'],[/密钥|401|403/,'key'],[/预算|上限/,'budget'],
    [/空数|答案格式|未返回有效选项|被截断|重复零占位/,'format'],[/未给出答案|返回内容为空/,'empty'],
    [/未授权|配图|题图/,'picture'],[/网络|连接/,'network']].find(([re])=>re.test(a.source))?.[1];
  const leave=async source=>{
    const mark=await act(tab,run,f,'leaveQuestion',{key:q.key,canSkip:live.skipStuck!==false,
      retryable:detail.ai && detail.stage==='empty' && !q.complete && !q.chosen?.length &&
        !q.truncated && (!q.hasPictures || detail.image!=='off')});
    if (!mark) {s.q=null;log(s,'题目已变化，未更改选项');return;}
    s.q={key,doc:f.doc,at:Date.now(),unresolved:true};
    s.counts.review=(s.counts.review||0)+1;
    log(s,'待复查 · '+label+' · '+source+(mark==='skipped'?' · 已跳过':''));
  };
  if (q.recheck && !a.review && !a.indices.length) a={indices:q.chosen,keep:true,kind:'保留原选',source:a.source};
  if (q.retrying && detail.strict && !a.checked && (a.values || a.indices.length) &&
      s.answerTrace.some(r=>r.sheet===detail.sheet && r.row===detail.row && r.conflict)) {
    detail.stage='empty';detail.reviewed=false;detail.conflict=true;
    return leave('此前复核有冲突，复答缺少本机验算依据');
  }
  if (!a.keep && !a.values && !a.indices.length) return leave(a.source);
  // Persist the attempt before clicking, including across a reload during submission.
  s.q={key,doc:f.doc,at:Date.now()};await save(run.token,s);
  const result=await act(tab,run,f,'answer',{key:q.key,attempt:crypto.randomUUID(),indices:a.indices,values:a.values,keep:!!a.keep,random:!!a.random,strict:detail.strict});
  if (!result) {detail.stage='changed';s.q=null;log(s,'题目页面发生变化，正在核对结果');return;}
  if (result==='changed') {detail.stage='changed';return leave(q.blanks?'已有填写与复核结果不符，保留原填':'等待期间选项已变化，保留原选择');}
  if (result==='unselected') {detail.stage='rejected';return leave('页面未接受选择');}
  detail.stage=a.keep?'kept':'filled';
  if (detail.checked) s.counts.checked=(s.counts.checked||0)+1;
  if (detail.reviewed) s.counts.reviewed=(s.counts.reviewed||0)+1;
  const picked=q.blanks?q.blanks+' 空，提交前再回读':a.indices.map(i=>String.fromCharCode(65+i)).join('、');
  if (q.recheck) {
    s.counts.rechecked=(s.counts.rechecked||0)+1;
    if (!a.keep) s.counts.random=Math.max(0,(s.counts.random||0)-1);
    log(s,(a.keep?'复答无结果，保留原选':'复答已更新')+' · '+label+' → '+picked.slice(0,100)+' · '+a.source);
    return;
  }
  s.counts.answers++;
  if (a.kind.includes('推测') || a.random) s.counts.guesses++;
  if (a.random) s.counts.random=(s.counts.random||0)+1;
  const outcome={submitted:'已提交',filled:'已填写，等待页面',auto:'已选答',preserved:'已核对'};
  log(s,(outcome[result]||'已处理')+' · '+a.kind+' · '+label+' → '+picked.slice(0,100)+' · '+a.source);
}

async function playContent(tab,run,s,frames,nav,blocked) {
  const now=Date.now(),place=s.place;
  const media=frames.flatMap(f=>f.videos.map(v=>({f,v})));
  if (s.seen.length && now-(s.recoverAt||0)>60000) {
    s.seen=[];s.media=null;s.recoverAt=now;
  }
  const pending=media.filter(({v})=>!v.ended && !s.seen.includes(v.key));
  if (!pending.length) {
    for (const frame of frames.filter(f=>f.timed)) {
      const {key,index,count,delay}=frame.timed;
      const timers=s.timers ||= {};
      if (timers[key]?.index!==index) timers[key]={index,at:now,tries:0};
      const timer=timers[key];
      if (now-timer.at<(Math.max(delay,run.readSeconds||0)+1)*1000) {
        s.manualReading=true;
        log(s,'计时阅读 · 第 '+(index+1)+' / '+count+' 页，等待阅读时间满足');
        return;
      }
      if (index===count-1) continue;
      if (!run.autoRead) {s.manualReading=true;log(s,'手动阅读中 · 请翻到下一页');return;}
      if (timer.tries<3 && !(timer.after>now)) {
        timer.after=now+8000;timer.tries++;
        await act(tab,run,frame,'turnPage',frame.timed);
      }
      log(s,'计时阅读 · 正在核对下一页');return;
    }
    for (const frame of frames) {
      const reader=frame.readers.find(r=>!r.bottom);
      if (reader) {
        if (!run.autoRead) {
          s.manualReading=true;
          log(s,'手动阅读中 · 翻到课件底部后继续');return;
        }
        await act(tab,run,frame,'read',{key:reader.key});
        log(s,'正在阅读课件 · 约 '+run.readSeconds+' 秒翻一屏');return;
      }
    }
    const pendingFrame=frames.find(f=>f.progress.total>f.progress.done);
    if (pendingFrame && !(run.skipStuck!==false && readyForFooter(frames))) {
      const key=JSON.stringify([pendingFrame.doc,pendingFrame.progress]);
      if (s.located!==key && await act(tab,run,pendingFrame,'locate')) s.located=key;
    }
    if (media.some(({v})=>!v.ended) && !frames.some(f=>f.progress.catalogDone || f.progress.total && f.progress.total===f.progress.done)) {
      log(s,'本节视频尚未完成，等待播放器恢复');return;
    }
    await advance(tab,run,s,frames,blocked);
    return;
  }
  const {f:player,v}=pending.find(({v})=>!v.paused) || pending[0];
  const speedLimit=run.speedLimit??defaults.speedLimit;
  s.speed=v.rate;
  if (!speedLimit) s.speedChecked=null;
  if (speedLimit && !v.error && (!s.speedChecked || s.speedChecked.limit!==speedLimit || s.speedChecked.key!==v.key ||
      s.speedChecked.rate!==v.rate || now-s.speedChecked.at>=(v.rate<Math.min(speedLimit,2)?3000:6000))) {
    const actual=await act(tab,run,player,'speed',{key:v.key,limit:speedLimit});
    if (actual?.actual) s.speed=actual.actual;
    s.speedChecked={key:v.key,limit:speedLimit,rate:s.speed,target:actual?.target,at:now};
  }
  if (s.q && !v.paused) {
    if (s.q.resumeTime===undefined) s.q.resumeTime=v.time;
    if (v.time-s.q.resumeTime>5) s.q=null;
  }
  let m=s.media;
  if (!m || m.key!==v.key || (now-m.progress>12000 && Math.abs(v.time-m.time)>0.05)) {
    m=s.media={key:v.key,time:v.time,progress:now,tries:0,last:0,gesture:false};
  }
  const stalled=now-m.progress>45000;
  if ((v.error || stalled) && m.tries>=2) {
    if (now-m.last<=12000) return;
    s.seen.push(v.key);
    s.recoverAt=now;
    const label=place.slice(0,160)+' · 视频未能继续播放';
    markPart(s,survey(s,frames),'deferred',label);
    s.skipped=[...new Set([...s.skipped,label])].slice(-100);
    log(s,'视频未能继续播放，检查本节其余任务点');return;
  }
  if ((v.paused || stalled || v.error) && now-m.last>4500) {
    const p=await settings();
    const result=await act(tab,run,player,'play',{key:v.key,recover:stalled || v.error,mute:m.gesture && p.mute});
    m.last=now;if (stalled || v.error) m.tries++;
    if (result==='gesture') m.gesture=true;
    log(s,result==='playing'?'正在播放'+(nav.chapter?' · '+nav.chapter:''):result==='gesture'?
      '有声播放受限，请在课程页点击一次以允许播放':'等待播放器缓冲');
  } else if (!v.paused && !stalled) log(s,'正在播放'+(nav.chapter?' · '+nav.chapter:''));
}
async function pulse(tab,url,discarded=false,frozen=false) {
  const run=await control(()=>owns(tab,url));
  if (!run) return {active:false};
  const previous=working.get(run.token);
  if (previous && (Date.now()-previous.since<55000 || previous.reviewUntil>Date.now())) return {active:true};
  if (previous) retire(run.token);
  const task={since:Date.now(),run};
  working.set(run.token,task);
  try {
    const k=stateKey(run.token);
    const s=(await local.get(k))[k] || blankState();
    if (abandoned.has(run)) return {active:false};
    task.state=s;
    // Exact timings are captured in the report trail. Don't rewrite the whole
    // local state every tick just because this scan took a millisecond longer.
    const stableState=()=>JSON.stringify({...s,scanInfo:s.scanInfo && {...s.scanInfo,ms:0}});
    const before=stableState();
    s.atEnd=false;
    s.manualReading=false;
    let frames=[];
    try {
      if (previous) log(s,'页面长时间未响应，已重新启动检查');
      else if (discarded || frozen) {
        s.recovery=null;
        if (discarded && s.safeReload && !s.paperOpen && !s.awaitingSheet && !s.submitIntent &&
            run.url===url && !(s.reloadAfter>Date.now())) {
          const current=await chrome.tabs.get(tab);
          if (current.discarded && !current.pendingUrl && current.url===url && !abandoned.has(run)) {
            s.reloadAfter=Date.now()+120000;
            log(s,'课程标签已被浏览器回收，尝试重新加载');
            await save(run.token,s);
            await chrome.tabs.reload(tab);
          }
        } else log(s,'课程标签已休眠，等待唤醒后继续');
        s.watch=null;
        await save(run.token,s);
        return {active:true};
      }
      else {
        s.safeReload=false;
        frames=await scanCourse(tab,run,s);
        if (abandoned.has(run)) return {active:false};
        // Content messages and the 30-second alarm may give different URL snapshots.
        // Use the actual document for both, and keep volatile query data out of lesson IDs.
        const href=frames.find(f=>f.frame===0)?.href;
        if (href && href!==run.url) {
          const changed=await control(async()=>{
            const live=await owns(tab,href);
            if (live?.token!==run.token || abandoned.has(run)) return false;
            run.url=href;
            await local.set({run:{...live,url:href}});
            return true;
          });
          if (!changed) return {active:false};
        }
        await step(tab,run,s,frames);
        s.safeReload=frames.some(f=>f.frame===0) && !s.paperOpen && !frames.some(f=>
          f.partial || f.q || f.sheet || f.probe.quizHint || f.privateForm || f.needsUser || f.login || f.offline ||
          f.probe.fields || f.probe.loading || f.probe.children.some(child=>child.role==='quiz'));
      }
    }
    catch (e) {log(s,e.message==='课程页面响应超时'?'页面长时间未响应，后台将重试':'课程页面正在变化，稍后重试');}
    if (abandoned.has(run)) return {active:false};
    try {await checkProgress(tab,run,s,frames);}
    catch {log(s,'排查暂时中断，下一轮重新检查');}
    if (!abandoned.has(run) && stableState()!==before) await save(run.token,s);
    return {active:!abandoned.has(run)};
  } finally {if (working.get(run.token)===task) working.delete(run.token);}
}
async function start(tabId) {
  const tab=await chrome.tabs.get(tabId);
  const u=new URL(tab.url);
  if (!/^https?:$/.test(u.protocol)) throw Error('请在网页课程标签页上启动');
  // A stalled child frame must not block a new session on the main page.
  let delayed=false;
  try {await bounded(chrome.scripting.executeScript({target:{tabId,frameIds:[0]},files:['course.js'],injectImmediately:true}),3500);}
  catch (e) {
    if (e.message!=='课程页面响应超时') throw Error('无法连接课程页，请刷新课程页并检查网站访问权限');
    delayed=true;
  }
  const previous=await readRun();
  if (previous) retire(previous.token);
  const prefs=await settings();
  const {threshold,screenshots,skipStuck}=prefs;
  const run={token:crypto.randomUUID(),active:true,url:u.href,origin:u.origin,threshold,screenshots,...playbackPrefs(prefs),skipStuck,courseId:u.searchParams.get('courseId')||u.searchParams.get('courseid')};
  let s=blankState();
  if (!delayed && previous && !previous.active && previous.url===u.href && await readOwner()===tabId) {
    const key=stateKey(previous.token);
    const prior=(await local.get(key))[key];
    if (prior?.paperOpen && prior.topDoc) {
      const top=await bounded(chrome.scripting.executeScript({target:{tabId,frameIds:[0]},
        func:()=>globalThis.courseAssistant?.documentKey}),2000).catch(()=>[]);
      if (top[0]?.result===prior.topDoc) {
        run.resume=previous.token;
        s=prior;s.q=null;s.sheetReady=null;s.watch=null;s.recovery=null;
      }
    }
  }
  log(s,run.resume?'已恢复当前练习，正在回读原有答案':delayed?'页面长时间未响应，已启动后台检查':'已启动，正在识别课程');
  observe(s,summarize([],s),Date.now(),threshold);
  await releaseTab();
  await session.set({owner:tabId});await local.set({run,[stateKey(run.token)]:s});
  await protectTab(tabId);
  await chrome.alarms.create(watchdog,{periodInMinutes:0.5});
  if (previous) await local.remove(stateKey(previous.token));
  void bounded(chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['course.js'],injectImmediately:true})).catch(()=>{});
  void bounded(chrome.tabs.sendMessage(tabId,{type:'wake',token:run.token},{frameId:0}),2000)
    .catch(()=>pulse(tabId,u.href)).catch(()=>{});
  if (delayed) void pulse(tabId,u.href).catch(()=>{});
  return true;
}
async function stop(run) {
  if (run) {
    retire(run.token);
    await local.set({run:{...run,active:false}});
  }
  await chrome.alarms.clear(watchdog);
  await releaseTab();
  return true;
}
async function handle(m,sender) {
  await secured;
  const tab=sender.tab?.id;
  if (m.type==='checkSession') {
    const run=await readRun();
    return Number.isInteger(tab) && run?.active && run.token===m.token && await readOwner()===tab;
  }
  if (m.type==='probeResult' || m.type==='probeStarted') {
    const pending=probes.get(m.batch);
    if (!pending || tab!==pending.tab || !sender.documentId || !Number.isInteger(sender.frameId)) return;
    if (m.type==='probeStarted') {
      pending.started.set(sender.documentId,m.ready);
      return;
    }
    pending.finished.add(sender.documentId);
    if (m.result && !pending.rows.has(sender.frameId)) {
      pending.rows.set(sender.frameId,{...m.result,frame:sender.frameId,documentId:sender.documentId});
    }
    return;
  }
  if (m.type==='hello' || m.type==='pulse') {
    if (!Number.isInteger(tab) || sender.frameId!==0) return {active:false};
    if (m.type==='hello') return control(async()=>({active:!!await owns(tab,sender.url,true)}));
    return pulse(tab,sender.url);
  }
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  if (m.type==='view') return view();
  if (m.type==='report') return manualReport(m.tab);
  if (m.type==='settings') {
    const {credentials,...prefs}=await settings();
    return {...prefs,hasDeepseek:!!credentials?.deepseek,hasZhipu:!!credentials?.zhipu};
  }
  if (m.type==='testService') {
    const prefs=await settings();
    if (!configured(prefs)) throw Error('请先保存国内模型设置。');
    return testService(prefs,m.service);
  }
  if (m.type==='testAI') return testConnection(m.key.trim(),!!m.vision);
  return control(()=>configure(m));
}
async function configure(m) {
  if (m.type==='reviewRows') {
    const run=await readRun();
    if (!run?.active || await readOwner()!==m.tab) throw Error('请回到正在值守的页面。');
    const k=stateKey(run.token);
    const page=(await local.get(k))[k]?.reviewPage;
    const rows=m.manual?page?.manualRows:page?.retryRows;
    if (page?.key!==m.key || !rows?.length || JSON.stringify(m.rows)!==JSON.stringify(rows))
      throw Error('题目已变化，请重新核对。');
    if (m.manual && m.revision!==page.revision) throw Error('手填内容已变化，请重新核对。');
    await session.set({paperAction:{key:m.key,token:run.token,manual:!!m.manual,rows,revision:m.revision,until:Date.now()+15000}});
    return true;
  }
  if (m.type==='start') return start(m.tab);
  if (m.type==='stop') return stop(await readRun());
  if (m.type==='answerAI') {
    const prefs=await settings();
    if (m.enabled && !configured(prefs)) throw Error('请先在下方保存 DeepSeek 或智谱密钥。');
    const run=await readRun();
    if (run) cancelAnswer(run.token);
    const {prefs:stored}=await local.get('prefs');
    await local.set({prefs:{...stored,answerAI:m.enabled===true,randomFallback:m.randomFallback??prefs.randomFallback,
      answerMode:['quick','balanced','precision','custom'].includes(m.answerMode)?m.answerMode:prefs.answerMode||'custom',
      strictReview:m.strictReview===undefined?prefs.strictReview:m.strictReview===true}});
    return true;
  }
  if (m.type==='playback') {
    await local.set({playback:playbackPrefs(m)});
    return true;
  }
  if (m.type==='save') {
    const {online,mute,brave,ai,model,bankText}=m;
    const prefs=await settings();
    const threshold=[30,90,180].includes(m.threshold)?m.threshold:prefs.threshold;
    const screenshots=m.screenshots??prefs.screenshots;
    const skipStuck=m.skipStuck??prefs.skipStuck;
    const routerKey=m.routerKey?.trim()??prefs.routerKey;
    const provider=m.provider??(m.routerKey && !configured(prefs)?'router':prefs.provider);
    if (!['domestic','router'].includes(provider)) throw Error('未识别的模型设置');
    const credentials={...prefs.credentials};
    for (const name of ['deepseek','zhipu']) {
      const key=m[name+'Key']?.trim();
      if (m['remove_'+name]) delete credentials[name];
      else if (key) {
        if (!/^[!-~]{8,512}$/.test(key)) throw Error('请检查密钥是否复制完整，密钥中不能包含空格。');
        credentials[name]=await sealKey(name,key);
      }
    }
    const limits=limitsOf({dailyCents:m.dailyCents??prefs.dailyCents,faultCalls:m.faultCalls??prefs.faultCalls});
    const enabled=provider==='router'?!!routerKey:!!(credentials.deepseek || credentials.zhipu);
    const shareImage=!!(enabled && screenshots && (m.shareImage??(provider===prefs.provider && prefs.shareImage)));
    const run=await readRun();
    const update={prefs:{online:!!online,mute:!!mute,brave:brave.trim(),ai:ai.trim(),model:model.trim(),bank:parseBank(bankText),threshold,screenshots,...playbackPrefs(prefs),skipStuck,routerKey,shareImage}};
    const domestic=provider==='domestic' && enabled;
    Object.assign(update.prefs,{provider,credentials,...limits,questionImages:!!(domestic && (m.questionImages??prefs.questionImages)),
      choiceImages:!!(domestic && (m.choiceImages??prefs.choiceImages)),answerAI:!!(prefs.answerAI && domestic),
      answerMode:prefs.answerMode||'custom',randomFallback:prefs.randomFallback,strictReview:prefs.strictReview});
    if (run) cancelAnswer(run.token);
    if (run && (prefs.routerKey!==routerKey || prefs.shareImage!==shareImage || prefs.provider!==provider ||
        prefs.dailyCents!==limits.dailyCents || prefs.faultCalls!==limits.faultCalls ||
        JSON.stringify(prefs.credentials||{})!==JSON.stringify(credentials))) cancelAnalysis(run.token);
    if (m.speedLimit!==undefined) update.playback=playbackPrefs({...prefs,...m});
    if (run?.active) update.run={...run,threshold,screenshots,skipStuck};
    await local.set(update);
    return true;
  }
}
chrome.alarms.onAlarm.addListener(async alarm=>{
  if (alarm.name!==watchdog) return;
  const owner=await readOwner();
  if (!Number.isInteger(owner)) {
    const run=await readRun();
    if (!run?.active) return;
    const candidates=(await chrome.tabs.query({})).filter(t=>t.url===run.url && !t.pendingUrl);
    if (candidates.length===1) await control(()=>owns(candidates[0].id,run.url,true));
    return;
  }
  try {const tab=await chrome.tabs.get(owner);if (tab.url) await pulse(owner,tab.url,tab.discarded,tab.frozen);} catch {}
});
chrome.runtime.onStartup.addListener(async()=>{
  if ((await readRun())?.active) await chrome.alarms.create(watchdog,{periodInMinutes:0.5});
});
// Chrome can replace the tab id when discarding a page. Only follow the
// browser's replacement event for the owned tab and the exact saved URL.
chrome.tabs.onReplaced.addListener((added,removed)=>control(async()=>{
  if (await readOwner()!==removed) return;
  const run=await readRun();
  if (!run?.active) return;
  const tab=await chrome.tabs.get(added).catch(()=>null);
  if (!tab || tab.url!==run.url || tab.pendingUrl && tab.pendingUrl!==run.url) return;
  retire(run.token);
  const {pinnedCourse}=await session.get('pinnedCourse');
  const update={owner:added};
  if (pinnedCourse?.tab===removed) update.pinnedCourse={tab:added};
  await session.set(update);
  if (tab.autoDiscardable && update.pinnedCourse)
    await chrome.tabs.update(added,{autoDiscardable:false}).catch(()=>{});
  return tab;
}).then(tab=>{
  if (tab) return pulse(added,tab.url,tab.discarded,tab.frozen);
}));
chrome.tabs.onRemoved.addListener(tab=>control(async()=>{
  if (await readOwner()===tab) {
    const run=await readRun();
    if (run) retire(run.token);
    await session.remove(['owner','pinnedCourse']);
  }
}));
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  handle(m,sender).then(value=>reply(value??null),err=>reply({error:String(err.message||err)}));
  return true;
});

