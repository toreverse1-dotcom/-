// Identifiers can be stable while expiring tokens and counters in the URL change.
// Never claim a different class, account, or a second tab on a weak URL match.
function address(href) {
  const url=new URL(href);
  const params=new Map([...url.searchParams].map(([k,v])=>[k.toLowerCase(),v]));
  const get=(...names)=>names.map(k=>params.get(k)).find(Boolean)||'';
  const course=get('courseid');
  const group=get('clazzid','classid'),user=get('cpi','userid','uid');
  return {course,group,user,scope:JSON.stringify([url.origin,course,group,user]),
    unit:get('chapterid','knowledgeid','lessonid','sectionid','unitid','contentid','videoid'),
    page:JSON.stringify([url.pathname,url.hash,get('workid'),get('quizid'),get('paperid'),get('workanswerid'),get('testid')])};
}
export function sameLocation(a,b) {
  if (!a || !b) return false;
  if (a===b) return true;
  const first=address(a),second=address(b);
  return !!first.course && !!first.unit && first.scope===second.scope &&
    first.unit===second.unit && first.page===second.page;
}
export function courseScope(href) {
  const {course,group,user}=address(href);
  return {course,group,user};
}
export function compatiblePage(run,href) {
  if (!href || !/^https?:/.test(href) || new URL(href).origin!==run.origin) return false;
  const before=run.scope || courseScope(run.url),after=courseScope(href);
  return Object.keys(after).every(k=>!before[k] || !after[k] || before[k]===after[k]);
}
export function resumeOwner(run,tabs) {
  if (!run?.active) return;
  const matches=tabs.filter(t=>sameLocation(run.url,t.pendingUrl || t.url));
  if (matches.length===1 && !matches[0].pendingUrl && compatiblePage(run,matches[0].url)) return matches[0];
}

// A stopped course may be resumed explicitly, but a finished run starts fresh.
// Drop transient DOM handles, in-flight requests and clocks, not pending papers.
export function restartState(prior,sameDocument) {
  const s={...prior,q:null,watch:null,recovery:null,wait:null,ready:null,sheetReady:null,
    media:null,seen:[],handoff:false,manualReading:false,endSince:null,partialRetry:null,
    isolateUntil:0,nav:null,speedChecked:null,located:null,revealedIssues:null,auditWait:null};
  if (!sameDocument) {
    s.reviewPage=null;s.submitIntent=null;s.timers={};
    if (!s.awaitingSheet) s.sheetAction=null;
  }
  if (s.route) s.route={...s.route,navigating:null,grace:null};
  return s;
}

// Record a transition only once, even if alarms and page heartbeats overlap.
// Times are absolute offsets within this stage, not repeated per-poll delays.
export function waitStage(s,name,key,now,offsets) {
  s.waitActive=true;
  if (s.wait?.name!==name || s.wait.key!==key) s.wait={name,key,since:now,tries:0};
  const w=s.wait;
  let due=0;
  if (w.tries<offsets.length && now-w.since>=offsets[w.tries]) due=++w.tries;
  w.until=w.tries<offsets.length?w.since+offsets[w.tries]:null;
  return due;
}

export function locationKey(href) {
  const {scope,unit,page}=address(href);
  return JSON.stringify([scope,unit,page]);
}
export function waitForOriginal(s,frames,nav,href) {
  const point=s.checkpoint;
  if (!point?.part || point.doc===nav.doc || point.location!==locationKey(href) ||
      !(s.paperOpen || s.awaitingSheet || s.submitIntent || Object.keys(s.savedRows||{}).length)) return false;
  const part=frames.find(f=>f.part)?.part;
  return part?.index!==point.part || part.count!==point.count ||
    !!point.catalog && !frames.some(f=>f.catalog===point.catalog);
}
export function resumeTarget(s,frames,nav,href) {
  const point=s.checkpoint;
  if (!point || !point.part || point.doc===nav.doc || point.location!==locationKey(href)) return;
  const strip=frames.find(f=>f.part);
  if (!strip || !Number.isInteger(point.part) || point.part<1 || strip.part.index===point.part || point.part>strip.part.count ||
      strip.part.count!==point.count || point.catalog && !frames.some(f=>f.catalog===point.catalog)) return;
  if (frames.some(f=>f.partial || f.needsUser || f.login || f.offline || f.editing || f.dirty || f.probe?.loading ||
      f.q || f.sheet && !f.sheet.receipt || f.dialogState || f.failedAttempt)) return;
  return strip;
}

export function failedSubmission(paper,frame,state) {
  const sheet=frame?.sheet;
  return !!(paper && state.awaitingSheet && !paper.received && !state.retake &&
    state.resendKey!==paper.key && frame?.doc===paper.frame && sheet?.key===paper.key &&
    !frame.partial && !frame.q && !frame.dialogState && !frame.receiptId && sheet.ready &&
    !sheet.pending && !sheet.missing && !sheet.unreadable && sheet.submit && frame.rejection &&
    !paper.oldRejections?.includes(frame.rejection));
}

// Never move the parent, interact with the worksheet, or start a second
// player. Only independent leaf tasks with their own unfinished markers qualify.
export function independentTask(frames,autoRead) {
  if (frames.some(f=>f.partial || f.offline || f.login || f.needsUser || f.editing ||
      f.dialogState || f.failedAttempt || f.confirm || f.probe?.loading ||
      f.videos?.some(v=>!v.paused && !v.ended))) return;
  const protectedFrame=f=>f.sheet || f.q || f.maskedPaper || f.privateForm || f.attemptOpen ||
    f.probe?.quizHint || f.probe?.fields || f.probe?.editors;
  for (const f of frames) {
    if (!f.frame || !f.task?.pending || !f.task.node || f.task.done || f.probe?.children?.length ||
        f.timed || f.feedback || f.retry || protectedFrame(f)) continue;
    if (frames.some(other=>other.task?.node===f.task.node && other.task.doc===f.task.doc &&
        protectedFrame(other))) continue;
    const media=f.videos?.find(v=>v.paused && !v.ended && !v.error);
    if (media) return {frame:f,name:'play',key:media.key};
    if (!autoRead || f.videos?.length || !['pdf','ppt','document','image'].includes(f.task.kind)) continue;
    const reader=f.readers?.find(r=>!r.bottom);
    if (reader) return {frame:f,name:'read',key:reader.key,position:reader.position};
  }
}
