import {solve,parseBank,answerPolicy,lastAnswer,nextAttempt,attemptOrder} from './answers.js';
import {platform} from './platforms.js';
import {playbackPrefs} from './playback.js';
import {trackLesson,trackPapers,readyForFooter,completedLesson,paperRef,receiptEvidence,samePaper,clearDrafts} from './progress.js';
import {survey,audit,markPart,nextEmptyRetry,bookFrame,queueTasks,reconcileTasks,registerVisit,finishList} from './itinerary.js';
import {observe,summarize,reportFor,capture,questionProblem,blankStatus} from './diagnostics.js';
import {storeReport,reportKeys,addPhoto,logRecovery,saveDiagnosis} from './archive.js';
import {causes,testConnection,freeBusyUntil} from './advisor.js';
import {testService} from './providers.js';
import {sealKey,readKey} from './keys.js';
import {courseScope,compatiblePage,sameLocation,resumeOwner,locationKey,resumeTarget,
  restartState,waitStage,waitForOriginal,failedSubmission,independentTask} from './continuity.js';
import {initialLimits,limitsOf,budgetStatus} from './budget.js';
import {actionNames,candidates,issue,advise,madeProgress,sortedChoices,updateHistory} from './recovery.js';
import {monitor,networkStep,safeReload,repairTarget} from './watchdog.js';

const local = chrome.storage.local, session = chrome.storage.session;
const secured = local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
const defaults = {online:true, mute:true, brave:'', ai:'', model:'gpt-4.1-mini', bank:[], screenshots:true, threshold:90,
  ...playbackPrefs(),skipStuck:true,routerKey:'',shareImage:false,choiceImages:false,answerAI:false,randomFallback:true,strictReview:false,...initialLimits};
// Keep live playback changes independent of a pulse saving a newly visited URL.
const settings = async()=>{
  const {prefs,playback}=await local.get(['prefs','playback']);
  return {...defaults,provider:prefs?.routerKey || prefs?.credentials?.routerKey?'router':'domestic',...prefs,...playbackPrefs(playback??prefs)};
};
const legacyKeys=['routerKey','brave','ai'];
async function serviceKey(prefs,name) {
  if (prefs[name]) return prefs[name];
  return readKey(name,prefs.credentials?.[name]);
}
// Serialized with settings updates. Write all converted keys together or keep the
// previous preferences untouched. No saved key is sent to an extension view.
async function migrateKeys() {
  const {prefs}=await local.get('prefs');
  if (!prefs || !legacyKeys.some(k=>prefs[k])) return;
  const credentials={...prefs.credentials};
  for (const k of legacyKeys) {
    if (prefs[k]) credentials[k]=await sealKey(k,prefs[k]);
    delete prefs[k];
  }
  await local.set({prefs:{...prefs,credentials}});
}
const configured=p=>p.provider==='domestic' && !!(p.credentials?.deepseek || p.credentials?.zhipu);
const readRun = async()=>{
  const {run,playback}=await local.get(['run','playback']);
  return run && {...run,...playbackPrefs(playback??run)};
};
const readOwner = async()=>(await session.get('owner')).owner;
async function held(token) {
  const {handoff}=await session.get('handoff');
  return handoff?.token===token && handoff.until>Date.now();
}
const working = new Map();
const abandoned = new WeakSet();
// Serialize session changes and ownership checks, never a scan, model call or capture.
let controlTail=Promise.resolve();
function control(operation) {
  const result=controlTail.then(operation);
  controlTail=result.catch(()=>{});
  return result;
}
void secured.then(()=>control(migrateKeys)).catch(()=>{}); // Settings retries a failed migration.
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
  const state=stored[key];
  if (state) {
    delete state.savedRows;
    delete state.guard;
    state.queued=state.queue?.length || 0;
    delete state.queue;
    if (state.wait) {
      const {name,tries,until,side}=state.wait;
      state.wait={name,tries,until,working:!!side?.started};
    }
  }
  return {run,state,owner,reports:keys.length,budget};
}
async function owns(tab,url,claim=false) {
  const [run,owner]=await Promise.all([readRun(),readOwner()]);
  if (!run?.active) return null;
  if (!compatiblePage(run,url)) return null;
  if (claim && owner===undefined && sameLocation(url,run.url)) {
    if (resumeOwner(run,await chrome.tabs.query({}))?.id!==tab) return null;
    await session.set({owner:tab});
    await protectTab(tab);
  } else if (owner!==tab) return null;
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
  const check=!!(state?.sheetReady || state?.awaitingSheet || state?.submittedSheet?.received);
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
    const args=[platform(run.origin),run.token,!!(state.sheetReady || state.awaitingSheet || state.submittedSheet?.received),run.resume||null];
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
  function visit(path,role,done=false,task=null) {
    const f=byPath.get(path.join('.'));
    if (!f || f.error || (path.length===0)!==(f.frame===0)) {
      info.missing++;
      if (role==='quiz') info.missingQuiz++;
      if (role==='cards') info.missingCards++;
      info.depth??=path.length;
      if (f?.error) info.error=f.error;
      return;
    }
    // Keep evidence for the submitted worksheet even after the enclosing
    // cross-origin task turns green. Never present it as new work.
    f.task=task;
    if (done) {
      if (!f.sheet?.receipt) {
        f.maskedPaper=!!(f.q || f.sheet);
        f.sheet=null;
      }
      f.q=null;f.readers=[];f.videos=[];f.retry=null;f.feedback=null;f.resourceRetry=null;
      f.progress={total:0,done:0,remaining:null,catalogDone:false};
      f.probe.quizHint=false;
    }
    frames.push(f);
    for (const child of f.probe.children) {
      if (child.role==='editor') {
        if (byPath.get([...path,child.i].join('.'))?.editing) f.editing=true;
        continue;
      }
      const pathToChild=[...path,child.i];
      // Finished embedded resources are often unloaded by the site.
      if ((done || child.done) && !byPath.has(pathToChild.join('.'))) {
        f.unreadChild=true;
        continue;
      }
      const owner=child.task && f.jobs?.find(job=>job.node===child.task);
      visit(pathToChild,child.role,done || child.done,owner?{...owner,doc:f.doc}:task);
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
  const protectedPage=s.wait?.name==='等待小节加载' || trackPapers(s,frames);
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
  if (protectedPage || s.outage || frames.some(f=>f.partial) || s.auditWait>Date.now() || abandoned.has(run) ||
      s.wait?.name==='恢复小节' || s.wait?.name==='等待小节加载') return;
  // A legitimate countdown may outlast the shortest configured stall threshold.
  if (s.submitIntent?.until>now && s.confirmPhase==='disabled') return;
  if (fast || s.recovery || now-s.watch.since>=(run.threshold || defaults.threshold)*1000) {
    if (!fast && !s.recovery && s.watch.probed!==s.watch.since && !s.watch.paused && frames.length) {
      s.watch.probed=s.watch.since;
      s.isolateUntil=0;
      log(s,'未检测到实际进展 · 重新扫描全部页面');
      return;
    }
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

async function repairResource(tab,run,s,frames,sample) {
  const target=repairTarget(s,frames,Date.now());
  if (!target) return false;
  if (await held(run.token)) return true;
  // A prompt or editor may have appeared while a previous repair was running.
  const fresh=await scanCourse(tab,run,s);
  const live=await chrome.tabs.get(tab);
  const f=repairTarget(s,fresh,Date.now());
  if (!f || f.documentId!==target.documentId || fresh.length!==frames.length ||
      fresh.some((v,i)=>v.documentId!==frames[i].documentId || v.catalog!==frames[i].catalog ||
        v.part?.index!==frames[i].part?.index) || live.pendingUrl || live.url!==run.url ||
      fresh.find(v=>v.frame===0)?.href!==run.url || abandoned.has(run) ||
      madeProgress(sample,summarize(fresh,s))) {
    // Neither reload nor defer a lesson based on the invalidated scan.
    s.recovery=null;s.ready=null;
    log(s,'复核时页面已变化，取消本轮刷新与换节');
    return true;
  }
  const top=f.frame===0;
  s.guard.current[top?'top':'child']=true;
  s.reloadAfter=Date.now()+(top?120000:12000);
  s.recovery.retryAt=Date.now()+12000;
  s.ready=null;s.media=null;s.seen=[];s.nav=null;
  await trace(s,top?'已核对页面无未交内容，尝试刷新课程页':'尝试仅重新加载失效的内嵌资源');
  await save(run.token,s);
  await act(tab,run,f,'reloadResource',{doc:f.doc,catalog:f.catalog,part:f.part?.index,
    children:f.probe.children.map(c=>c.i).join(',')});
  return true;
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
    const router=prefs.provider==='router'?await serviceKey(prefs,'routerKey').catch(()=>''):'';
    if (!recheck || domestic) {
      r.options=choices;
      if (recheck) r.secondOpinion=true;
      const shareImage=prefs.shareImage && prefs.screenshots && !sample.summaryOnly && !!(domestic || router);
      const trail=s.watch.trail;
      const live=await owns(tab,run.url);
      if (live?.token!==run.token) return;
      r.faultId??=run.token+'/'+s.watch.since;
      beginAnalysis(run.token,r,documentId,async(signal,deadline)=>{
        // A second diagnosis sees the results of the first attempt, never an old screenshot.
        const fresh=(recheck || !photo) && shareImage && !sample.pendingAnswer && !sample.questions?
          (await boundedCapture(tab,live,frames,true)).image:photo;
        if (signal.aborted || (await owns(tab,run.url))?.token!==run.token) return;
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
  if (!fast && !r.skipAt && await repairResource(tab,run,s,frames,sample)) return;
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
  if (ctx && (!target || r.skipCount>=2 || s.guard?.loop || !part && (ctx.route.sweep || ctx.route.loop))) {
    const label=ctx.slot.label || s.place+' · 任务未确认';
    queueTasks(s,frames,issue(sample),label,now);
    markPart(s,ctx,'deferred',label);
    if (!s.skipped.includes(label)) s.skipped=[...s.skipped,label].slice(-100);
    return finishOrRevisit(tab,run,s,frames,ctx);
  }
  if (target && !ctx && delayLoop(s,now)) return;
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
  queueTasks(s,frames,issue(sample),r.deferredLabel,now);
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
  if (await held(run.token)) return name==='confirmSheet'?'changed':false;
  data={...data,motion:live.motion};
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
    return name==='retakeSheet' || name==='sheet' && data.submit?'unknown':false;
  }
}
const nextPart=frames=>frames.find(f=>f.part && f.part.index<f.part.count);
const missingPart=(s,frames)=>s.lesson?.part && !frames.some(f=>f.part || f.partFooter) && frames.some(f=>f.local);

async function expandCatalog(tab,run,s,frames,now) {
  if (s.paperOpen || s.awaitingSheet || s.submitIntent ||
      frames.some(f=>f.partial || f.q || f.sheet && !f.sheet.receipt || f.confirm)) return false;
  const main=frames.find(f=>f.frame===0);
  if (!main) return false;
  if (s.expansion?.doc!==main.doc) delete s.expansion;
  if (!s.expansion && !frames.some(f=>f.folds?.length)) return false;
  const expansion=s.expansion??={doc:main.doc,tries:{},count:0};
  if (expansion.until>now) return true;
  for (const f of frames) {
    const key=g=>f.frame+'-'+g.index;
    const group=f.folds?.find(g=>!g.pending && !expansion.tries[key(g)]);
    if (!group || expansion.count>=120) continue;
    expansion.tries[key(group)]=true;
    expansion.count++;
    expansion.until=now+2300;
    s.auditWait=expansion.until;
    s.ready=null;
    await act(tab,run,f,'expandCatalog',group);
    log(s,'展开课程目录 · 正在读取后续章节');
    return true;
  }
  if (frames.some(f=>f.folds?.some(g=>g.pending))) {
    expansion.waitUntil??=now+footerGrace;
    if (now<expansion.waitUntil) {
      s.auditWait=expansion.waitUntil;
      log(s,'已展开目录 · 等待网站返回章节列表');
      return true;
    }
  } else delete expansion.waitUntil;
  return false;
}
async function finishOrRevisit(tab,run,s,frames,ctx) {
  if (s.paperOpen || frames.some(f=>f.partial || f.offline || f.login || f.needsUser)) return;
  const now=Date.now();
  let message=s.skipped.length?'已到目录末尾，有待复查的课节':'已到课程目录末尾';
  if (await expandCatalog(tab,run,s,frames,now)) return;
  const inaccessible=frames.reduce((n,f)=>n+(f.folds?.length||0),0);
  let result;
  if (ctx) {
    const {book,strip,route,row}=ctx;
    result=audit(ctx);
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
      registerVisit(s,part?book.catalog:target.key,part);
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
    // No link can point to the current catalog entry. Give the last live
    // resource one local revisit without refreshing the course or a worksheet.
    if (ctx.slot.state==='deferred' && !frames.some(f=>f.q || f.sheet || f.privateForm || f.probe.quizHint) &&
        ctx.queue.some(j=>j.section===book.catalog && j.index===ctx.index && !j.revisits)) {
      const resource=frames.find(f=>f.resourceRetry);
      if (resource || frames.some(f=>f.videos.some(v=>!v.ended))) {
        registerVisit(s,book.catalog,ctx.index);
        s.seen=[];s.media=null;s.recovery=null;s.ready=null;s.watch=null;s.atEnd=false;
        route.visits++;
        log(s,'正在回补当前小节最后的未完成资源');
        await save(run.token,s);
        if (resource) await act(tab,run,resource,'retryResource',{key:resource.resourceRetry});
        return;
      }
    }
    message=left || locked || unknown || inaccessible || s.skipped.length || s.queue?.length?
      '已复查目录 · 未完成 '+left+' 节，锁定 '+locked+' 节，未核实 '+unknown+' 节'+(s.skipped.length?'，请查看待复查记录':''):
      '已核实目录中全部 '+verified+' 节完成';
  }
  s.checklist=finishList(s,ctx,inaccessible,result);
  if (!ctx) message+=' · 未取得完整目录';
  if (inaccessible) message+=' · 有 '+inaccessible+' 组目录未展开';
  log(s,message+(s.queue?.length?' · 待回补 '+s.queue.length+' 项':''));
  s.finished=true;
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
    if (frames.some(f=>f.broken || f.resourceRetry || f.probe?.loading || f.probe?.ready==='loading')) return '等待课程内容加载';
    return '';
  }
  if (frames.some(f=>f.strict) || !frames.some(f=>f.videos.length || (f.mooc && f.readers.length && f.readers.every(r=>r.bottom)))) return '尚未识别到本节完成标记，保留当前页面';
  return '';
}
function delayLoop(s,now) {
  const g=s.guard;
  if (!g?.loop) return false;
  const current=g.current;
  if (current.retryAfter && current.retryAfter<=now) {
    current.retryAfter=now+120000;
    return false;
  }
  current.retryAfter??=now+60000;
  log(s,'反复返回同一位置 · 暂缓重复点击，继续检查页面');
  return true;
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
  const confirmed=completed && (frames.some(f=>f.progress.total || f.sheet?.receipt) || ctx?.row.done);
  if (confirmed) reconcileTasks(s,frames,true);
  if (ctx) {
    if (confirmed || ctx.slot.state!=='deferred' && ctx.slot.state!=='active')
      markPart(s,ctx,confirmed?'done':'visited');
    const failed=s.nav?.tries>=2 && Date.now()-s.nav.at>=14000;
    if (failed || s.guard?.loop || !part && (ctx.route.sweep || ctx.route.loop || !n))
      return finishOrRevisit(tab,run,s,frames,ctx);
  }
  if (n && !ctx && delayLoop(s,Date.now())) return;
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
// A pass threshold is a different outcome from a missing receipt. Only act on
// the submitted form or its enclosing documents, never another quiz's dialog.
async function retryFailedSheet(tab,run,s,frames,now) {
  const paper=s.submittedSheet;
  if (!paper || paper.top!==s.topDoc) return false;
  const source=frames.find(f=>f.doc===paper.frame) || frames.find(f=>paper.ref && paperRef(f)===paper.ref);
  const prompts=frames.filter(f=>f.failedAttempt && (f===source || paper.scope.includes(f.doc)) &&
    !paper.oldFailures?.includes(f.failedAttempt.id));
  if (!prompts.length && !s.retake) return false;
  s.awaitingSheet=true;s.paperOpen=true;s.submitIntent=null;s.ready=null;
  paper.received=false;
  if (frames.some(f=>f.partial || f.probe.loading || f.probe.ready==='loading')) {
    log(s,'成绩未达标 · 等待练习页面加载完整');return true;
  }
  const prefs=await settings();
  if (!prefs.answerAI || !prefs.randomFallback || !configured(prefs)) {
    log(s,'成绩未达标 · 自动补答已关闭，保留现场');return true;
  }
  const current=source?.sheet?.attempt;
  const order=attemptOrder(paper.rows,current);
  if (!s.retake) {
    const failure=prompts[0].failedAttempt;
    const defer=reason=>{
      // Only queue a closed, graded attempt. An editable or unidentified
      // worksheet remains protected even after repeated failures.
      if (run.skipStuck!==false && source?.sheet?.resultView && !source.attemptOpen &&
          !frames.some(f=>f.q || f.maskedPaper || f.sheet && !f.sheet.receipt) &&
          receiptEvidence(s,frames,now)==='grade') {
        paper.received=true;paper.proof='grade';s.awaitingSheet=false;clearDrafts(s,paper);
        if (!trackPapers(s,frames)) {
          s.atEnd=true;s.endSince??=now;
          log(s,'成绩未达标 · '+reason+'，已交卷，准备转到后续内容并记入待复查');
          return true;
        }
      }
      waitStage(s,'核对重做入口',paper.key,now,[15000,35000]);
      log(s,'成绩未达标 · '+reason+'，保留现场');
      return true;
    };
    if (prompts.length!==1 || !failure.button || failure.barred) {
      return defer('未找到唯一可用的重做入口');
    }
    const rows=paper.rows?.map((row,i)=>{
      const known=s.retryHistory?.key===paper.key && s.retryHistory.correct?.[i];
      if (known && known.tag===row?.tag && known.choice===row.selected.join(',')) return {...row,correct:true};
      const match=order && current[order.indexOf(i)];
      if (!match || !row?.size || match.selected.join(',')!==row.selected.join(',')) return row;
      const {correct,published}=match;
      return {...row,correct,published,weak:correct===false && !row.manual?1:row.weak};
    });
    const history=paper.history || [];
    const pick=nextAttempt(rows,history);
    if (!pick || rows.some(r=>!r)) {
      return defer(history.length>=3?'本卷已重做 3 次':'没有可安全更换的低置信选项');
    }
    // Persist before the click. A delayed reply must never consume another try.
    s.retake={pick,at:now,history:[...history,rows.map(r=>r.selected || [])],
      correct:rows.map(r=>r.correct?{tag:r.tag,choice:r.selected.join(',')}:null)};
    s.confirmPhase='retake';
    await save(run.token,s);
    const ok=await act(tab,run,prompts[0],'retakeSheet',failure);
    s.retake.notSent=ok===false;
    if (ok===false && !abandoned.has(run)) log(s,'成绩未达标 · 重做入口已变化，正在核对页面');
    else log(s,'成绩未达标 · 已请求重做，保留其余答案');
    return true;
  }
  if (prompts.length || !order || !source.sheet.hasSubmit || source.sheet.receipt) {
    const due=waitStage(s,'重做页面',paper.key,now,[6000,15000,35000]);
    if (due===1) s.isolateUntil=now+4000;
    if (due && s.retake.notSent && !s.retake.retried && prompts.length===1 &&
        prompts[0].failedAttempt.button && !prompts[0].failedAttempt.barred) {
      s.retake.retried=true;s.retake.notSent=false;
      await save(run.token,s);
      await act(tab,run,prompts[0],'retakeSheet',prompts[0].failedAttempt);
      log(s,'成绩未达标 · 已重新定位更新后的重做入口');return true;
    }
    // A retake may generate entirely different questions. Do not transplant
    // old answers by position. Require a stable, complete form in this work.
    const changed=!prompts.length && !order && current?.length && current.every(Boolean) &&
      !s.retake.notSent && source.sheet.hasSubmit && !source.sheet.receipt && !source.sheet.missing &&
      !source.sheet.unreadable && (source.doc===paper.frame && paperRef(source)===paper.ref ||
        paper.ref && paperRef(source)===paper.ref && source.frame===paper.frameId);
    const signature=changed && JSON.stringify(current.map(r=>r.tag));
    if (!changed || signature!==s.retake.fresh) {
      s.retake.fresh=signature||null;s.retake.freshAt=now;
    } else if (now-s.retake.freshAt>=3500 && now-s.retake.at>=6000) {
      s.retryHistory={key:source.sheet.key,history:s.retake.history.map(()=>[])};
      s.counts.retakes=(s.counts.retakes||0)+1;
      s.retake=null;s.submittedSheet=null;s.sheetAction=null;s.sheetReady=null;
      s.awaitingSheet=false;s.confirmPhase=null;s.q=null;clearDrafts(s,paper);
      if (s.heldPapers?.[paper.frame]===paper.key) delete s.heldPapers[paper.frame];
      log(s,'重做核对 · 网站已更换试题，逐题重新识别');return true;
    }
    if (due===2) s.isolateUntil=now+5000;
    log(s,s.wait.until?'成绩未达标 · 等待原卷重新开放':'成绩未达标 · 尚未确认重做页面，保留现场，不重复消耗次数');return true;
  }
  const {pick,history}=s.retake;
  const target=order.indexOf(pick.index);
  for (const [i,row] of current.entries()) {
    if (!row.size) continue;
    const original=paper.rows[order[i]],indices=i===target?pick.indices:original.selected;
    const matched=row.selected.join(',')===indices.join(',');
    if (matched && row.owned) continue;
    if (!matched && row.selected.length && row.selected.join(',')!==original.selected.join(',')) {
      log(s,'成绩未达标 · 第 '+(i+1)+' 题已另行修改，保留现有答案');return true;
    }
    const due=waitStage(s,'重做写入',paper.key+'/'+i,now,[0,3800,12000]);
    if (!due) {
      if (!s.wait.until) log(s,'重做核对 · 控件未接受写入，保留其他答案，等待页面更新');
      return true;
    }
    if (due===3) s.isolateUntil=now+4000;
    s.retake.after=now+1200;
    const ok=await act(tab,run,source,'restoreChoice',{sheet:source.sheet.key,row:i,indices,tag:row.tag,
      before:row.selected,keep:matched,weak:i===target?(pick.published?0:1):original.weak,
      manual:original.manual,attempt:crypto.randomUUID()});
    log(s,ok==='filled' || ok==='preserved'?'重做核对 · 第 '+(i+1)+' 题'+(i===target?'已换用其他答案':'已保留原答案'):
      '重做核对 · 等待第 '+(i+1)+' 题控件恢复');
    return true;
  }
  s.retryHistory={key:source.sheet.key,history:history.map(attempt=>order.map(i=>attempt[i])),
    correct:order.map(i=>s.retake.correct?.[i] || null)};
  s.counts.retakes=(s.counts.retakes||0)+1;
  s.sheetAction=null;s.sheetReady=null;s.awaitingSheet=false;s.confirmPhase=null;s.q=null;
  s.retake=null;s.submittedSheet=null;
  if (s.heldPapers?.[paper.frame]===paper.key) delete s.heldPapers[paper.frame];
  log(s,'重做核对 · 已更新第 '+(target+1)+' 题，重新回读全卷');
  return true;
}
function checkReceipt(s,frames,now) {
  const paper=s.submittedSheet;
  if (!paper) return;
  const source=frames.find(f=>samePaper(paper,f));
  // A toast can live outside the form and disappear before the next navigation check.
  const proof=!paper.received && s.awaitingSheet && receiptEvidence(s,frames,now);
  if (proof) {
    clearDrafts(s,paper);
    paper.proof=proof;
    paper.received=true;
    paper.until=now+90000;
    s.awaitingSheet=false;s.submitIntent=null;s.sheetReady=null;s.confirmPhase='received';
    log(s,proof==='task'?'确认提交后，本卷任务点已稳定完成，答题框已关闭':
      proof==='grade'?'已核对本卷成绩和作答记录':'已收到本页练习提交回执');
  }
  if (paper.received && source) source.sheet.receipt=true;
  if (paper.received && !source && frames.some(f=>f.doc===paper.frame && f.sheet && !f.sheet.receipt)) {
    s.submittedSheet=null;s.sheetAction=null;s.sheetReady=null;s.confirmPhase=null;s.retryHistory=null;
  }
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
  const changed=!source || !s.submittedSheet || !samePaper(s.submittedSheet,source);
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
    records.push({type:trace.type,correct,source:trace.random || trace.candidate?'guess':trace.reviewed?'review':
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
  if (!requested && frame.sheet.syncIssue) {
    const sync=frame.sheet.syncIssue;
    const due=waitStage(s,'编辑器同步',key+'/'+sync.row+'/'+sync.slot,now,[8000,20000]);
    if (due===1) s.isolateUntil=now+4000;
    if (due===2 && await act(tab,run,frame,'retrySync',{key})) {
      s.q=null;s.sheetReady=null;
      s.counts.review=Math.max(0,(s.counts.review||0)-1);
      log(s,'正在复核填空 · 编辑器已重新连接，核对第 '+sync.row+' 题');return;
    }
  }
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
  if (!frame.sheet.syncIssue && !nextEmptyRetry(page,retryRows,s.answerTrace,Infinity,0).length)
    waitStage(s,'待复查题',key+'/'+pendingRows.join(','),now,[15000]);
  if (!page.draftAttempted) {
    page.draftAttempted=true;
    page.draftClicked=!!await act(tab,run,frame,'saveDraft',{key});
  }
  log(s,'等待复查 · 本页有 '+pending+' 道题待复查，未自动提交 · 第 '+pendingRows.slice(0,20).join('、')+
    ' 题 · 已暂停换节'+(nextEmptyRetry(page,retryRows,s.answerTrace,Infinity,0).length?'，稍后仅重试空题':'')+(page.draftClicked?' · 已请求网站暂存':''));
}
async function restorePosition(tab,run,s,frames,nav,now) {
  const point=s.checkpoint;
  if (!point || point.doc===nav.doc || point.location!==locationKey(run.url)) return false;
  const strip=resumeTarget(s,frames,nav,run.url);
  if (strip) {
    const action=waitStage(s,'恢复小节',nav.doc,now,[1200,9000,18000]);
    if (action===1 || action===2) {
      await act(tab,run,strip,'returnPart',{from:strip.catalog,index:strip.part.index,
        count:point.count,part:point.part,resume:true});
      log(s,'断点续学 · 正在返回第 '+point.part+' 个小节');
    }
    if (s.wait.tries<3) return true;
    if (s.awaitingSheet || s.paperOpen) {
      log(s,'断点续学 · 原卷尚未确认，等待第 '+point.part+' 个小节重新打开');
      return true;
    }
  }
  if (waitForOriginal(s,frames,nav,run.url)) {
    waitStage(s,'等待小节加载',nav.doc,now,[12000]);
    log(s,'断点续学 · 尚未核实原练习所在小节，保留答案并继续扫描');
    return true;
  }
  if (point.part && (!frames.some(f=>f.part) || frames.some(f=>f.partial || f.probe?.loading)) &&
      !frames.some(f=>f.part?.index===point.part)) {
    waitStage(s,'等待小节加载',nav.doc,now,[12000]);
    if (!s.wait.tries) return true;
  }
  return false;
}
async function retryPartial(tab,run,s,frames,now) {
  const retry=frames.find(f=>f.resourceRetry && !f.q && !f.sheet);
  if (!retry || s.paperOpen || s.awaitingSheet || s.submitIntent || s.scanInfo.missingQuiz ||
      frames.some(f=>f.probe.quizHint || f.login || f.offline || f.needsUser || f.editing || f.dirty)) return;
  const attempt=s.partialRetry ||= {count:0,after:now+15000};
  if (attempt.count<2 && now>=attempt.after) {
    attempt.count++;attempt.after=now+30000;
    await act(tab,run,retry,'retryResource',{key:retry.resourceRetry});
  }
}
async function step(tab,run,s,frames) {
  const now=Date.now();
  s.speed=null;
  if (frames.some(f=>f.login)) { log(s,'等待登录后恢复');return; }
  if (frames.some(f=>f.needsUser)) { log(s,'课程需要本人验证，完成后继续');return; }
  if (frames.some(f=>f.offline)) { log(s,'浏览器已离线，等待网络恢复');return; }
  const nav=frames.find(f=>f.frame===0);
  if (!nav) { log(s,'等待课程页面加载'); return; }
  if (s.topDoc && s.topDoc!==nav.doc) {
    const navigating=s.nav?.tries || s.recovery?.skipAt;
    const transfer=s.recovery?.skipAt?s.recovery:null;
    const rescanning=s.recovery?.pending && s.checkpoint?.location===locationKey(run.url)?s.recovery:null;
    if (s.recovery?.pending) cancelAnalysis(run.token);
    Object.assign(s,restartState(s,false));
    // Carry only a pending transfer through the document swap. recover()
    // records it after trackLesson proves that the destination changed.
    // Keep the pending document ID (never the answer) for the rescan.
    // recover() rebuilds local choices from the new document.
    if (transfer || rescanning) s.recovery=transfer || rescanning;
    if (navigating && !s.paperOpen) {
      s.checkpoint=null;
      s.changedDocument=true;
    } else {
      s.counts.resumes=(s.counts.resumes||0)+1;
      log(s,'断点续学 · 页面已重建，重新核对本节进度');
    }
  }
  s.topDoc=nav.doc;
  if (await restorePosition(tab,run,s,frames,nav,now)) return;
  const part=frames.find(f=>f.part)?.part;
  const book=bookFrame(frames);
  const changed=trackLesson(s,run.url,{...nav,part,catalog:book?.catalog || nav.catalog});
  if (changed && s.recovery?.skipAt) await recover(tab,run,s,frames,summarize(frames,s),false);
  if (!nav.partial && (changed || book || nav.catalog)) delete s.changedDocument;
  if (changed) {
    s.place=(s.lesson.chapter || s.lesson.path)+(part?' · 小节 '+part.index:'');
    s.answerInfo=null;
    s.heldPapers={};s.paperRefs={};s.reviewPage=null;s.paperOpen=false;s.answerTrace=[];s.auditWait=null;
    s.endSince=null;s.q=null;s.nav=null;s.media=null;s.timers={};s.seen=[];s.retry=null;
    s.ready=null;s.expected=0;s.sheetAction=null;s.sheetReady=null;s.awaitingSheet=false;s.located=null;
    s.speedChecked=null;s.submitIntent=null;s.submittedSheet=null;s.confirmPhase=null;s.revealedIssues=null;
    s.retake=null;s.retryHistory=null;
    s.savedRows={};s.resendKey=null;s.wait=null;s.paperRepair=null;
  }
  if (!nav.partial && (part || !s.lesson.part)) s.checkpoint={doc:nav.doc,location:locationKey(run.url),
    catalog:book?.catalog || nav.catalog,part:part?.index,count:part?.count};
  if (await retryFailedSheet(tab,run,s,frames,now)) return;
  checkReceipt(s,frames,now);
  trackPapers(s,frames);
  if (!nav.partial) await readGrades(tab,run,s,frames);
  if (nav.partial) {
    // A deliberately isolated scan can return just the top document. Don't
    // let this short probe restart the original phase and its retry budget.
    const probe=s.wait && s.wait.name!=='内嵌页面' && s.scanInfo.failure==='cooldown' && !s.scanInfo.missing;
    if (probe) s.waitActive=true;
    const due=!probe && waitStage(s,'内嵌页面',nav.doc,now,[8000,22000,45000]);
    if (due) {s.isolateUntil=0;s.partialRetry??={count:0,after:now+5000};}
    // A partial scan must never start a submission or advance a lesson.
    // Only finish the pending confirmation if every original document replied.
    const paper=s.submittedSheet;
    if (paper && paper.scope.every(doc=>frames.some(f=>f.doc===doc))) {
      if (s.submitIntent && await confirmSubmission(tab,run,s,frames,nav,now)) return;
    }
    const readable=frames.find(f=>f.q && f.sheet && !f.sheet.receipt);
    if (readable && !s.awaitingSheet && !s.submitIntent && s.scanInfo.mode!=='scope') {
      return answerRow(tab,run,s,frames,readable,'learned.'+run.origin);
    }
    // Retry a resource in a responding frame, never reload the parent or
    // navigate while an embedded document is missing.
    await retryPartial(tab,run,s,frames,now);
    s.ready=null;
    log(s,'页面长时间未响应，已读取 '+frames.length+' 个页面，暂缓提交和换节');return;
  }
  s.partialRetry=null;
  if (await expandCatalog(tab,run,s,frames,now)) return;
  const blocked=completion(frames,s);
  reconcileTasks(s,frames);
  const ctx=survey(s,frames);
  const wasLoop=s.guard?.loop;
  if (monitor(s,summarize(frames,s),nav.doc,now) && !wasLoop) {
    s.counts.loops=s.guard.loops;
    if (ctx) ctx.route.sweep=true;
    log(s,'检测到重复操作且没有新进展，核对遗漏任务');
  }
  if (!s.paperOpen && completedLesson(frames,s.expected)) return advance(tab,run,s,frames,'',true);
  if (blocked) s.ready=null;
  if (s.submitIntent && await confirmSubmission(tab,run,s,frames,nav,now)) return;
  if (s.awaitingSheet && !s.submittedSheet?.received) {
    const paper=s.submittedSheet;
    const source=frames.find(f=>f.doc===paper?.frame);
    if (paper && failedSubmission(paper,source,s) && !frames.some(f=>f.dialogState || f.failedAttempt || f.confirm)) {
      const due=waitStage(s,'提交被拒',source.rejection,now,[4000]);
      if (due) {
        s.resendKey=paper.key;
        s.submitIntent={frame:paper.frame,frameId:paper.frameId,top:paper.top,scope:paper.scope,
          until:now+60000,deadline:now+300000,prior:frames.flatMap(f=>f.priorButtons||[])};
        s.confirmPhase='waiting';
        await save(run.token,s);
        const ok=await act(tab,run,source,'sheet',{submit:true,key:source.sheet.submit,
          sheet:paper.key,rejection:source.rejection});
        log(s,ok?'网站明确提示提交失败，全卷回读后已重试一次':'提交前状态变化，保留本卷等待核对');
      } else log(s,'网站明确提示提交失败，正在重新核对原卷');
      return;
    }
    const due=waitStage(s,'交卷回执',paper?.key,now,[15000,45000,90000]);
    if (due) s.isolateUntil=now+4500;
    log(s,s.submittedSheet?.doneSince?'本卷任务点已完成，正在复核交卷状态':
      now>s.submittedSheet?.until?'回执延迟 · 已重新核对内嵌页面，保留答案且不重复提交':'等待网站确认整页练习已提交');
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
      const due=waitStage(s,'题型识别',sheet.key+'/'+sheet.unreadable,now,[7000,15000,30000]);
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
      if (due) {
        if (due===1) s.isolateUntil=now+4000;
        const prefs=await settings();
        const allowGuess=!!(prefs.answerAI && prefs.randomFallback && configured(prefs));
        if (due===2 && !s.revealedIssues.draft) {
          s.revealedIssues.draft=true;
          await act(tab,run,frame,'saveDraft',{key:sheet.key});
        }
        const target=sheet.issues?.[0];
        if (target) await act(tab,run,frame,'revealQuestion',{key:sheet.key,row:target.row,recover:true,allowGuess});
      }
      const first=issue || sheet.issues?.[0];
      const reason=questionProblem(first);
      log(s,'本页有 '+sheet.unreadable+' 道尚未识别的题'+(first?' · 第 '+first.row+' 题 · '+first.type:'')+(reason?' · '+reason:''));
      return;
    }
    if (sheet.missing && (sheet.ready || sheet.pending)) {
      const due=waitStage(s,'查找缺题',sheet.key+'/'+sheet.missing,now,[0,2200,5200,10000,18000,30000,45000]);
      if (due) await act(tab,run,frame,'moreQuestions');
      if (due===5) {s.isolateUntil=now+4500;await act(tab,run,frame,'saveDraft',{key:sheet.key});}
      log(s,'正在向下查找余下的 '+sheet.missing+' 道题');return;
    }
    if (sheet.pending) return reviewPending(tab,run,s,frame,now);
    if (s.reviewPage?.key===sheet.key) s.reviewPage=null;
    const target=sheet.nextQuestion || sheet.submit;
    if (sheet.ready && !target && sheet.hasSubmit) {
      const due=waitStage(s,'提交按钮',sheet.key,now,[8000,22000,45000]);
      if (due===1) await act(tab,run,frame,'footer');
      if (due===2) s.isolateUntil=now+4000;
      log(s,'等待网站启用提交按钮 · 保留全卷作答');return;
    }
    if (sheet.ready && target) {
      const key=JSON.stringify([paperRef(frame),sheet.key,target===sheet.submit]);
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
        const points=frames.filter(f=>f.progress.total);
        const singlePoint=points.length===1 && points[0].progress.total===1 && !points[0].progress.done &&
          context.scope.includes(points[0].doc)?points[0].doc:null;
        s.submittedSheet=s.awaitingSheet?{...context,key:sheet.key,ref:paperRef(frame),until:now+90000,
          task:frame.task,singlePoint,part:part?.index,ancestry:frame.ancestry,origin:frame.origin,
          rows:sheet.attempt,history:s.retryHistory?.key===sheet.key?s.retryHistory.history:[],
          oldFailures:frames.map(f=>f.failedAttempt?.id).filter(Boolean),
          oldRejections:frames.map(f=>f.rejection).filter(Boolean),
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
      if (sheet.nextQuestion) {
        const due=waitStage(s,'下一题入口',key,now,[8500,24000]);
        if (due===1) await act(tab,run,frame,'revealSheet',data);
        if (due===2) s.isolateUntil=now+4000;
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
function draftId(f) {
  const ref=paperRef(f),q=f.q;
  if (!f.sheet || !ref || !Number.isInteger(q?.row) || q.tag==null || q.truncated || f.privateForm) return;
  return JSON.stringify([ref,q.row,q.tag]);
}
async function restoreAnswer(tab,run,s,frame,id) {
  const row=s.savedRows?.[id],q=frame.q;
  if (!row || q.entered || q.chosen.length || q.userEdited || q.recheck || s.awaitingSheet || s.retake ||
      frame.partial || frame.sheet.receipt || row.doc===frame.doc && Date.now()-row.at<3500) return false;
  if (row.tries>=2) {
    const left=await act(tab,run,frame,'leaveQuestion',{key:q.key,canSkip:false});
    if (left) log(s,'断点续学 · 原答案重复丢失，保留本题待复查');
    return true;
  }
  let payload;
  try {payload=JSON.parse(await readKey('draft:'+id,row.box));}
  catch {delete s.savedRows[id];return false;}
  const applied=await act(tab,run,frame,'answer',{...payload,key:q.key,attempt:crypto.randomUUID(),resumeTag:q.tag});
  row.tries++;row.doc=frame.doc;row.at=Date.now();s.q=null;
  if (applied==='filled') {
    s.counts.restored=(s.counts.restored||0)+1;
    log(s,'断点续学 · 已恢复第 '+(q.row+1)+' 题，等待回读');
  } else log(s,'断点续学 · 第 '+(q.row+1)+' 题已变化，重新核对');
  return true;
}
async function answerRow(tab,run,s,frames,f,learnedKey) {
  const now=Date.now();
  s.sheetReady=null;
  const q=f.q,key=rowKey(s,f);
  const draft=draftId(f);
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
  if (draft && await restoreAnswer(tab,run,s,f,draft)) return;
  if (s.q?.key===key && !(f.sheet && s.q.doc!==f.doc)) {
    if (f.sheet && !s.waitActive) {
      const due=waitStage(s,'题目反馈',key,now,[8000,22000,45000]);
      if (due===1) s.isolateUntil=now+4000;
      if (due===2 && !q.entered && !q.chosen.length) {
        const left=await act(tab,run,f,'leaveQuestion',{key:q.key,canSkip:false,retryable:true});
        if (left) {s.q=null;log(s,'题目反馈超时，保留本题待复查，继续识别其余题目');return;}
      }
    }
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
  let a,heartbeat,finish=false;
  const candidates=[];
  try {
    const prefs=await settings(),p=answerPolicy(q,prefs);
    finish=!!(p.answerAI && configured(p) && prefs.randomFallback);
    if (finish) p.onCandidate=answer=>candidates.push(answer);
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
    if (q.controlsOnly && !q.chosen?.length) {
      a=finish && lastAnswer(q) || {indices:[],review:true,source:'选项文字尚未加载，未开启补答'};
      a.final=true;
    } else if (detail.strict && !finish && (q.complete || q.chosen?.length)) {
      a={indices:[],review:true,source:'保留已有作答，未经双重复核，暂缓提交'};
    } else if (q.blanks && q.complete) {
      a={indices:[],keep:true,kind:'保留原填',source:'各空均已填写'};
    } else if (q.recheck) {
      log(s,'正在复答 · '+label);
      await save(run.token,s);
      a=p.answerAI && configured(p) && p.randomFallback?
        await solve(q,p,'',controller.signal):{indices:[],review:true,source:'答题设置已变化，暂缓提交'};
    } else if (q.chosen?.length) {
      const keep=finish && Number.isInteger(q.row) && !q.truncated &&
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
      if (!p.answerAI && !q.blanks) {
        p.ai=await serviceKey(p,'ai');
        if (p.online) p.brave=await serviceKey(p,'brave');
      }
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
  const previous=s.answerTrace?.filter(r=>r.sheet===detail.sheet && r.row===detail.row) || [];
  const disputed=q.retrying && detail.strict && !a.checked && previous.some(r=>r.conflict);
  const why=a.source;
  // Keep the existing first pass and one targeted retry. Reuse earlier
  // parsed option indices when the retry could not read the image at all.
  if (finish && !a.keep && !q.recheck && !q.complete && !q.chosen?.length &&
      (disputed || !a.values && !a.indices.length) && !/已取消|题目已变化/.test(why)) {
    if (q.retrying || q.row==null || detail.image==='off' && q.hasPictures ||
        /预算|上限|密钥|未授权/.test(why) || q.blanks && candidates.length) {
      const pool=candidates.concat(previous.flatMap(r=>r.optionsTried || []));
      const pick=lastAnswer(q,pool);
      if (pick) a={...pick,final:true,conflict:!!(a.conflict || disputed)};
    } else if (!q.blanks && candidates.length) {
      detail.optionsTried=candidates.map(({indices,verified})=>({indices,verified}));
    }
  }
  detail.stage=a.keep?'kept':a.values || a.indices.length?'answered':'empty';
  detail.candidate=!!a.low;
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
    [/未授权|配图|题图/,'picture'],[/网络|连接/,'network']].find(([re])=>re.test(why))?.[1];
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
  if (disputed && !a.final && (a.values || a.indices.length)) {
    detail.stage='empty';detail.reviewed=false;detail.conflict=true;
    return leave('此前复核有冲突，复答缺少本机验算依据');
  }
  if (!a.keep && !a.values && !a.indices.length) return leave(a.source);
  // Persist the attempt before clicking, including across a reload during submission.
  s.q={key,doc:f.doc,at:Date.now()};await save(run.token,s);
  const weak=a.random || a.low?1:!a.keep && !a.reviewed && !detail.checked && /推测|线索/.test(a.kind)?2:0;
  const result=await act(tab,run,f,'answer',{key:q.key,attempt:crypto.randomUUID(),indices:a.indices,values:a.values,
    keep:!!a.keep,weak,random:!!a.random && !a.final,strict:detail.strict && !a.final});
  if (!result) {detail.stage='changed';s.q=null;log(s,'题目页面发生变化，正在核对结果');return;}
  if (result==='changed') {detail.stage='changed';return leave(q.blanks?'已有填写与复核结果不符，保留原填':'等待期间选项已变化，保留原选择');}
  if (result==='unselected') {detail.stage='rejected';return leave('页面未接受选择');}
  detail.stage=a.keep?'kept':'filled';
  if (draft && result==='filled' && !a.keep && !q.entered && !q.chosen.length && !s.awaitingSheet) {
    // Only the extension's own inputs are eligible. Do not store a manual
    // selection or a partially filled response as a reusable answer.
    try {
      const payload={indices:a.indices,values:a.values,weak,random:!!a.random && !a.final,strict:detail.strict && !a.final};
      const box=await sealKey('draft:'+draft,JSON.stringify(payload));
      const rows=s.savedRows ||= {};
      if (!rows[draft] && Object.keys(rows).length>=200) delete rows[Object.keys(rows)[0]];
      rows[draft]={doc:f.doc,at:Date.now(),box,tries:0};
    } catch {s.draftWarning=true;}
  } else if (draft && (a.keep || q.recheck || q.entered)) delete s.savedRows?.[draft];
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
  if (a.kind.includes('推测') || a.random || a.low) s.counts.guesses++;
  if (a.low) s.counts.candidates=(s.counts.candidates||0)+1;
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
    queueTasks(s,frames,'media',label,now,player.task?.id?'id:'+player.task.id:undefined);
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
async function continueIndependent(tab,run,s,frames) {
  const w=s.wait;
  if (!s.paperOpen || !w || w.until!=null || s.submitIntent || s.retake || !frames.some(f=>f.sheet) ||
      w.name==='恢复小节' || w.name==='等待小节加载') return;
  const item=independentTask(frames,run.autoRead);
  if (!item) return;
  const {frame,key,name,position}=item,now=Date.now();
  const id=JSON.stringify([frame.doc,key,position]);
  if (w.side?.id!==id) w.side={id,tries:0};
  if (w.side.tries>=2 || w.side.after>now) return;
  w.side.tries++;
  w.side.after=now+8000;
  w.side.started=!!await act(tab,run,frame,name,{key});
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
        const network=networkStep(s,frames,Date.now());
        if (network && network!=='restored') {
          cancelAnalysis(run.token);
          s.recovery=null;s.isolateUntil=0;s.safeReload=false;
          log(s,network==='offline'?'浏览器已离线，等待网络恢复':
            frames.some(f=>f.login || f.needsUser)?'网络已恢复，等待登录或本人验证':
            network==='waiting'?'等待网络和课程页面恢复':'网络已恢复 · 正在复核课程、播放器和未交练习');
          if (network==='waiting' && !frames.some(f=>f.login || f.needsUser || f.editing) && !await held(run.token)) {
            if (!s.outage.checked) {
              s.watch=null;s.outage.checked=true;s.partialRetry=null;
            }
            trackPapers(s,frames);
            await retryPartial(tab,run,s,frames,Date.now());
            await checkProgress(tab,run,s,frames);
            if (Date.now()-s.outage.probing>=45000)
              log(s,'网络已恢复，页面仍不完整 · 继续扫描，保护本页答案');
          }
          if (!abandoned.has(run) && stableState()!==before) await save(run.token,s);
          return {active:true};
        }
        if (network==='restored') log(s,'重连检查完成，继续本节');
        const draft=frames.some(f=>f.outsideDraft);
        if (draft || await held(run.token) || frames.some(f=>f.editing)) {
          if (s.recovery) cancelAnalysis(run.token);
          s.ready=null;s.sheetReady=null;s.recovery=null;s.endSince=null;s.manualReading=true;
          s.handoff=true;
          log(s,draft?'检测到未保存的手填内容 · 暂停翻页，保存或清空后继续':'手动操作中 · 暂停翻页、填写和提交');
        } else {
          s.handoff=false;
          s.waitActive=false;
          await step(tab,run,s,frames);
          if (!s.waitActive) s.wait=null;
          else await continueIndependent(tab,run,s,frames);
          delete s.waitActive;
        }
        s.safeReload=safeReload(s,frames) && !frames.some(f=>f.probe.loading);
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
  const run={token:crypto.randomUUID(),active:true,url:u.href,origin:u.origin,scope:courseScope(u.href),threshold,screenshots,...playbackPrefs(prefs),skipStuck,courseId:u.searchParams.get('courseId')||u.searchParams.get('courseid')};
  let s=blankState();
  if (previous && sameLocation(previous.url,u.href)) {
    const key=stateKey(previous.token);
    const prior=(await local.get(key))[key];
    if (prior?.topDoc && !prior.finished) {
      const top=delayed?[]:await bounded(chrome.scripting.executeScript({target:{tabId,frameIds:[0]},
        func:()=>globalThis.courseAssistant?.documentKey}),2000).catch(()=>[]);
      const same=top[0]?.result===prior.topDoc && await readOwner()===tabId;
      if (same && prior.paperOpen || run.scope.course && (prior.checkpoint || prior.paperOpen)) {
        if (same) run.resume=previous.token;
        s=restartState(prior,same);
      }
    }
  }
  log(s,run.resume?'已恢复当前练习，正在回读原有答案':s.lesson?'断点续学 · 正在核对课程和任务清单':
    delayed?'页面长时间未响应，已启动后台检查':'已启动，正在识别课程');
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
    const owner=await readOwner();
    if (Number.isInteger(owner)) void chrome.tabs.sendMessage(owner,{type:'cancelMotion',token:run.token}).catch(()=>{});
    await local.set({run:{...run,active:false}});
  }
  await chrome.alarms.clear(watchdog);
  await releaseTab();
  return true;
}
async function handle(m,sender) {
  await secured;
  const tab=sender.tab?.id;
  if (m.type==='handoff' && Number.isInteger(tab)) {
    const run=await readRun();
    if (!run?.active || run.token!==m.token || await readOwner()!==tab) return;
    await session.set({handoff:{token:m.token,until:Date.now()+6000}});
    cancelAnswer(m.token);cancelAnalysis(m.token);
    void chrome.tabs.sendMessage(tab,{type:'cancelMotion',token:m.token,manual:true}).catch(()=>{});
    return true;
  }
  if (m.type==='checkSession') {
    const run=await readRun();
    return Number.isInteger(tab) && run?.active && run.token===m.token && await readOwner()===tab && !await held(m.token);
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
    await control(migrateKeys);
    const {credentials,...prefs}=await settings();
    return {...prefs,ai:'',brave:'',routerKey:'',hasAi:!!credentials?.ai,hasBrave:!!credentials?.brave,
      hasRouterKey:!!credentials?.routerKey,hasDeepseek:!!credentials?.deepseek,hasZhipu:!!credentials?.zhipu};
  }
  if (m.type==='testService') {
    const prefs=await settings();
    if (!configured(prefs)) throw Error('请先保存国内模型设置。');
    return testService(prefs,m.service);
  }
  if (m.type==='testAI') return testConnection(m.key.trim() || (m.saved?await serviceKey(await settings(),'routerKey'):''),!!m.vision);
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
    const {online,mute,model,bankText}=m;
    await migrateKeys();
    const prefs=await settings();
    const threshold=[30,90,180].includes(m.threshold)?m.threshold:prefs.threshold;
    const screenshots=m.screenshots??prefs.screenshots;
    const skipStuck=m.skipStuck??prefs.skipStuck;
    const provider=m.provider??(m.routerKey && !configured(prefs)?'router':prefs.provider);
    if (!['domestic','router'].includes(provider)) throw Error('未识别的模型设置');
    const credentials={...prefs.credentials};
    for (const name of legacyKeys) {
      const key=m[name]?.trim();
      if (m['remove_'+name]) delete credentials[name];
      else if (key) credentials[name]=await sealKey(name,key);
    }
    for (const name of ['deepseek','zhipu']) {
      const key=m[name+'Key']?.trim();
      if (m['remove_'+name]) delete credentials[name];
      else if (key) {
        if (!/^[!-~]{8,512}$/.test(key)) throw Error('请检查密钥是否复制完整，密钥中不能包含空格。');
        credentials[name]=await sealKey(name,key);
      }
    }
    const limits=limitsOf({dailyCents:m.dailyCents??prefs.dailyCents,faultCalls:m.faultCalls??prefs.faultCalls});
    const enabled=provider==='router'?!!credentials.routerKey:!!(credentials.deepseek || credentials.zhipu);
    const shareImage=!!(enabled && screenshots && (m.shareImage??(provider===prefs.provider && prefs.shareImage)));
    const run=await readRun();
    const update={prefs:{online:!!online,mute:!!mute,model:model.trim(),bank:parseBank(bankText),threshold,screenshots,...playbackPrefs(prefs),skipStuck,shareImage}};
    const domestic=provider==='domestic' && enabled;
    Object.assign(update.prefs,{provider,credentials,...limits,questionImages:!!(domestic && (m.questionImages??prefs.questionImages)),
      choiceImages:!!(domestic && (m.choiceImages??prefs.choiceImages)),answerAI:!!(prefs.answerAI && domestic),
      answerMode:prefs.answerMode||'custom',randomFallback:prefs.randomFallback,strictReview:prefs.strictReview});
    if (run) cancelAnswer(run.token);
    if (run && (prefs.shareImage!==shareImage || prefs.provider!==provider ||
        prefs.dailyCents!==limits.dailyCents || prefs.faultCalls!==limits.faultCalls ||
        JSON.stringify(prefs.credentials||{})!==JSON.stringify(credentials))) cancelAnalysis(run.token);
    if (m.speedLimit!==undefined) update.playback=playbackPrefs({...prefs,...m});
    if (run?.active) update.run={...run,threshold,screenshots,skipStuck};
    await local.set(update);
    return true;
  }
}
async function wakeCourse() {
  let owner=await readOwner();
  if (!Number.isInteger(owner)) {
    const run=await readRun();
    if (!run?.active) return;
    const candidate=resumeOwner(run,await chrome.tabs.query({}));
    if (!candidate || !await control(()=>owns(candidate.id,candidate.url,true))) return;
    owner=candidate.id;
    void chrome.tabs.sendMessage(owner,{type:'wake',token:run.token},{frameId:0}).catch(()=>{});
  }
  try {const tab=await chrome.tabs.get(owner);if (tab.url) await pulse(owner,tab.url,tab.discarded,tab.frozen);} catch {}
}
chrome.alarms.onAlarm.addListener(alarm=>{if (alarm.name===watchdog) return wakeCourse();});
chrome.runtime.onStartup.addListener(async()=>{
  if ((await readRun())?.active) {
    await chrome.alarms.create(watchdog,{periodInMinutes:0.5});
    await wakeCourse();
  }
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

