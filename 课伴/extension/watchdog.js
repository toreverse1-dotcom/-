import {advanceMilestones} from './progress.js';

// Keep the watermark across document replacement. Per-visit retry counters and
// cumulative answer counts can increase even when the same paper is reopened.
export function monitor(s,sample,doc,now) {
  const {catalog,unit,path,part}=s.lesson;
  const key=JSON.stringify([catalog || unit || path,part || 1]);
  const g=s.guard ||= {history:[],visits:[]};
  const moved=g.current?.key!==key;
  if (moved) {
    if (g.current) g.history.push(g.current);
    const index=g.history.findIndex(row=>row.key===key);
    g.current=index<0?{key,best:{}}:g.history.splice(index,1)[0];
    g.history=g.history.slice(-31);
  }
  const current=g.current;
  if (moved || doc!==g.doc) {
    g.visits=[...g.visits,key].slice(-24);
    g.doc=doc;
  }
  const attempts=(sample.retries||0)+(sample.nextAttempts||0);
  if (advanceMilestones(current.best,{...sample,answers:0})) {
    g.visits=[key];
    g.loop=false;
    current.since=now;
    current.attempts=0;
    delete current.retryAfter;
  } else current.attempts=(current.attempts||0)+Math.max(0,attempts-(current.previous||0));
  current.previous=attempts;
  current.since??=now;
  const loop=g.visits.filter(v=>v===key).length>=4 ||
    current.attempts>=4 && now-current.since>=15000;
  if (loop && !g.loop) g.loops=(g.loops||0)+1;
  g.loop=loop;
  return loop;
}

// Require a complete probe and then a second reading before resuming. Never
// reconstruct a submission intent or throw away a pending receipt on reconnect.
export function networkStep(s,frames,now) {
  if (frames.some(f=>f.offline)) {
    s.outage??={since:now};
    delete s.outage.doc;
    delete s.outage.checked;
    delete s.outage.probing;
    return 'offline';
  }
  if (!s.outage) return;
  const main=frames.find(f=>f.frame===0);
  if (!main || frames.some(f=>f.partial || f.login || f.needsUser || f.probe?.ready==='loading')) {
    delete s.outage.doc;
    s.outage.probing??=now;
    return 'waiting';
  }
  if (s.outage.doc!==main.doc) {
    s.outage.doc=main.doc;
    Object.assign(s,{media:null,seen:[],nav:null,ready:null,located:null,speedChecked:null,
      recovery:null,endSince:null,partialRetry:null,sheetReady:null,watch:null});
    if (s.guard?.current) {
      s.guard.current.attempts=s.guard.current.previous=0;
      s.guard.current.since=now;
      delete s.guard.current.retryAfter;
    }
    return 'rescan';
  }
  delete s.outage;
  const counts=s.counts ||= {};
  counts.reconnects=(counts.reconnects||0)+1;
  return 'restored';
}

export function safeReload(s,frames) {
  return !s.paperOpen && !s.awaitingSheet && !s.submitIntent && !s.reviewPage &&
    !s.handoff && !s.manualReading && !(s.submittedSheet && !s.submittedSheet.received) &&
    !Object.keys(s.savedRows || {}).length &&
    frames.some(f=>f.frame===0) && frames.every(f=>f.probe && f.probe.ready==='complete' &&
      !f.privateForm && !f.offline && !f.login && !f.needsUser && !f.partial && !f.editing && !f.dirty &&
      !f.q && !f.sheet && !f.feedback && !f.retry && !f.confirm && !f.maskedPaper && !f.unreadChild &&
      !f.probe.quizHint && !f.probe.fields && !f.probe.blocks && !f.probe.hiddenChildren &&
      !f.probe.children?.some(c=>c.role==='quiz' || c.role==='editor'));
}

// Reload is for broken content, not a slow counter, an unanswered question,
// or a missing Next button. At most one child and one top reload per location.
export function repairTarget(s,frames,now) {
  const current=s.guard?.current;
  if (!current || current.top || s.reloadAfter>now || !safeReload(s,frames)) return;
  const broken=frames.filter(f=>f.resourceRetry || f.broken ||
    f.videos.some(v=>!v.ended && (v.error || v.ready<2)) ||
    f.probe.loading && !f.videos.some(v=>!v.ended && !v.paused && v.ready>=2));
  if (!broken.length || frames.some(f=>f.videos.some(v=>!v.ended && !v.paused && v.ready>=2 && !v.error))) return;
  const child=broken.find(f=>f.frame!==0 && !f.probe.children?.length);
  return !current.child && child || frames.find(f=>f.frame===0);
}
