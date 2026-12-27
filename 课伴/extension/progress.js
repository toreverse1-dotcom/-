// A top-level lesson can contain many readers whose order, URL and title change independently.
export function lessonInfo(href,main) {
  const url=new URL(href);
  const ids=new Map([...url.searchParams].map(([k,v])=>[k.toLowerCase(),v]));
  const unit=['chapterid','knowledgeid','lessonid','unitid','sectionid','contentid','videoid','workid','quizid']
    .map(k=>ids.get(k)).find(Boolean) || '';
  const route=url.hash.match(/^#!?(\/[^?#]+|(?:chapter|lesson|unit|section)[=/][\w-]+)/i)?.[1] || '';
  return {path:url.pathname+route,unit,catalog:main.catalog || '',chapter:main.chapter || '',part:main.part?.index};
}

export function trackLesson(s,href,main) {
  const next=lessonInfo(href,main);
  const prev=s.lesson;
  // Some players replace only the course area after a click and leave the old
  // chapter ID in the address bar. Prefer a newly selected row in this case.
  const clicked=!!(s.nav?.tries || s.recovery?.skipAt || s.changedDocument);
  const hasIds=!!(prev?.unit && next.unit);
  const differentRow=prev?.catalog && next.catalog && prev.catalog!==next.catalog;
  const differentPart=prev?.part && next.part && prev.part!==next.part;
  const changedTitle=clicked && !prev?.catalog && !next.catalog && prev?.chapter && next.chapter && prev.chapter!==next.chapter;
  const changed=!!prev?.path && (prev.path!==next.path || !!differentPart ||
    (hasIds && prev.unit!==next.unit) || !!changedTitle || ((!hasIds || clicked) && !!differentRow));
  if (changed) s.counts.lessons++;
  if (!changed && prev) {
    next.chapter ||= prev.chapter;
    next.catalog ||= prev.catalog;
    next.unit ||= prev.unit;
    next.part ||= prev.part;
  }
  s.lesson=next;
  return changed || !prev?.path;
}

// A document id changes on reload. Work ids are scoped to a lesson and origin.
// Without a stable work id require the same browser frame, position and path.
function workIds(u) {
  return [...u.searchParams].filter(([k,v])=>/^(workid|quizid|workanswerid|paperid|testid)$/i.test(k) &&
    /^[\w-]{1,100}$/.test(v)).map(([k,v])=>[k.toLowerCase(),v]).sort();
}
export function paperRef(f) {
  if (!f?.path || !/^https?:\/\//.test(f.origin) || f.frame==null) return;
  const u=new URL(f.path,f.origin);
  const ids=workIds(u);
  return JSON.stringify([f.origin,f.ancestry,ids.length?ids:[f.frame,u.pathname]]);
}

const samePath=(a,b)=>Array.isArray(a) && a.length===b?.length && a.every((v,i)=>v===b[i]);
export function samePaper(paper,f) {
  return !!f && f.doc===paper.frame && f.sheet?.key===paper.key && !f.q &&
    !f.sheet.pending && !f.sheet.missing && !f.sheet.unreadable && (!paper.ref || paperRef(f)===paper.ref);
}
export function clearDrafts(state,paper,row) {
  if (!paper?.ref) return;
  const prefix=JSON.stringify(row==null?[paper.ref]:[paper.ref,row]).slice(0,-1)+',';
  for (const id of Object.keys(state.savedRows||{})) {
    if (id.startsWith(prefix)) delete state.savedRows[id];
  }
}
function conflictingWork(paper,f) {
  if (!paper.ref || !f.path || !/^https?:/.test(f.origin)) return false;
  const ids=JSON.parse(paper.ref)[2];
  return Array.isArray(ids[0]) && workIds(new URL(f.path,f.origin)).some(([key,value])=>
    ids.some(([k,v])=>key===k && value!==v));
}
function receiptFrame(paper,frames,now) {
  const original=frames.find(f=>f.doc===paper.frame);
  return frames.find(f=>{
    if (!f.receiptId || paper.prior.includes(f.receiptId)) return false;
    if (f.doc===paper.frame) {
      if (conflictingWork(paper,f)) return false;
      if (samePaper(paper,f) || f.sheet?.resultView) return true;
      return !f.q && !f.sheet?.count;
    }
    if (!original && paper.ref && paperRef(f)===paper.ref && f.sheet?.receipt &&
        !f.q && (f.sheet.resultView || !f.sheet.count)) return true;
    // A generic toast in a parent is only trustworthy during the original window.
    return now<=paper.until && paper.scope.includes(f.doc) && !f.sheet && !f.q && !f.maskedPaper;
  });
}
export function acceptsReceipt(paper,frames,now) {
  return !!receiptFrame(paper,frames,now);
}

// Only an observed transition on the enclosing task can replace a missing
// toast. Never use a catalog count, an unrelated green task or elapsed time.
function completedSubmission(state,frames) {
  const p=state.submittedSheet, task=p.task;
  if (task?.done || !frames.some(f=>f.frame===0 && f.doc===p.top) ||
      p.part && !frames.some(f=>f.part?.index===p.part) ||
      frames.some(f=>f.partial || f.login || f.offline || f.needsUser || f.dialogState ||
        f.probe?.ready==='loading' || f.probe?.loading || f.resourceRetry || f.retry)) return;
  const owner=frames.find(f=>f.doc===(task?.doc || p.singlePoint));
  if (!owner?.progress.done) return;
  const slot=frames.find(f=>f.frame===p.frameId || samePath(f.ancestry,p.ancestry));
  if (slot && (slot.origin!==p.origin || !samePath(slot.ancestry,p.ancestry) ||
      !p.ref || conflictingWork(p,slot) || !slot.sheet?.resultView ||
      !slot.receiptId || p.prior.includes(slot.receiptId) || slot.attemptOpen)) return;
  // Some pages put a single icon beside the entire frame instead of around
  // it. Require a fresh grade in the original browser frame in this case.
  if (!task) {
    if (slot && slot.frame===p.frameId && owner.progress.total===1 && state.confirmPhase==='sent') return 'grade';
    return;
  }
  // The job id may be stored only on the iframe that the site removed.
  const jobs=owner.jobs.filter(j=>task.id && j.id?j.id===task.id:j.node===task.node);
  if (jobs.length!==1 || !jobs[0].done) return;
  const inside=frames.filter(f=>f.task?.node===jobs[0].node);
  if (inside.some(f=>f.attemptOpen || f.maskedPaper || f.q || f.sheet && !f.sheet.receipt)) return;
  if (slot) return inside.includes(slot)?'grade':undefined;
  // The host can unload the entire quiz instead of opening a result page.
  // Require our own confirmation, a previously pending task and an empty slot.
  if (state.confirmPhase==='sent' && task.pending && !owner.unreadChild &&
      !inside.some(f=>f.unreadChild || f.probe?.quizHint || f.receiptId) &&
      !frames.some(f=>f.doc===p.frame || f.q || f.sheet && !f.sheet.receipt)) return 'task';
}

export function receiptEvidence(state,frames,now) {
  const paper=state.submittedSheet;
  const direct=receiptFrame(paper,frames,now);
  if (direct) return direct.sheet?.resultView?'grade':'receipt';
  const evidence=completedSubmission(state,frames);
  if (evidence!=='task') {
    delete paper.doneSince;
    return evidence;
  }
  paper.doneSince??=now;
  if (now-paper.doneSince>=3000) return evidence;
}

// The parent can still have a working "next" button while the paper iframe
// is temporarily absent. Only a receipt for that paper releases the guard.
export function trackPapers(state,frames) {
  const held=state.heldPapers ||= {};
  const refs=state.paperRefs ||= {};
  const submitted=state.submittedSheet;
  if (submitted?.received && held[submitted.frame]===submitted.key) delete held[submitted.frame];
  for (const f of frames) {
    const {sheet,doc}=f;
    if (!sheet) continue;
    const ref=paperRef(f);
    for (const row of sheet.editedRows||[]) clearDrafts(state,{ref},row);
    if (ref && (!sheet.receipt || sheet.resultView || !sheet.count)) {
      const old=Object.keys(held).filter(k=>refs[k]===ref && !frames.some(item=>item.doc===k));
      if (old.length===1 && !frames.some(item=>item.partial)) delete held[old[0]];
    }
    if (sheet.receipt) {
      if (held[doc]===sheet.key || !sheet.count || sheet.resultView) delete held[doc];
    } else if (sheet.pending || sheet.unreadable || sheet.missing || sheet.hasSubmit ||
        sheet.nextQuestion || sheet.count && !sheet.ready) {
      held[doc]=sheet.key;
      if (ref) refs[doc]=ref;
    }
  }
  for (const k of Object.keys(refs)) if (!held[k]) delete refs[k];
  state.paperOpen=!!(state.awaitingSheet || state.submitIntent || Object.keys(held).length);
  if (!state.paperOpen) state.reviewPage=null;
  return state.paperOpen;
}

// An explicit outstanding task wins over a stale check mark in the catalog.
export function completedLesson(frames,expected=0) {
  const local=frames.some(f=>f.local);
  if (!frames.some(f=>f.frame===0) || frames.some(f=>f.partial || (f.sheet && !f.sheet.receipt) || (!local && f.progress.remaining>0) ||
      f.progress.done<f.progress.total || f.login || f.needsUser || f.offline)) return false;
  if (!local && frames.some(f=>f.progress.catalogDone)) return true;
  const total=frames.reduce((n,f)=>n+f.progress.total,0);
  return (total>0 && total>=expected || frames.some(f=>f.progress.catalogDone)) &&
    !frames.some(f=>f.feedback || f.retry || ((f.sheet || f.q) && !f.sheet?.receipt));
}

// Only newly reached milestones restart the watchdog. Reordered frames,
// a reader bouncing at its lower edge or a transient rewind do not count.
export function milestones(sample) {
  return {
    answers:sample.answers||0,done:sample.done||0,receipt:Number(!!sample.receipt),
    remaining:sample.local || sample.remaining==null?null:-sample.remaining,
    questions:sample.questions||0,
    missing:sample.questions || sample.missing ? -(sample.missing||0):null,
    ended:sample.videos.filter(v=>v.ended).length,
    seconds:sample.videos.reduce((n,v)=>n+Math.max(0,v.second||0),0),
    bottoms:sample.readers.filter(r=>r.bottom).length,
    pixels:sample.readers.reduce((n,r)=>n+(r.bottom?r.height??r.position:r.position),0)
  };
}

export function advanceMilestones(best,sample) {
  let changed=false;
  for (const [key,value] of Object.entries(milestones(sample))) {
    if (value==null) continue;
    if (best[key]==null || value>best[key]) {
      if (best[key]!=null || value>0) changed=true;
      best[key]=value;
    }
  }
  return changed;
}

export function readyForFooter(frames) {
  let content=false;
  for (const f of frames) {
    if (f.login || f.needsUser || f.offline || f.feedback || f.retry || f.resourceRetry ||
      ((f.q || f.sheet) && !f.sheet?.receipt)) return false;
    if (f.videos.some(v=>!v.ended) || f.readers.some(r=>!r.bottom)) return false;
    if (f.videos.length || f.readers.length || f.sheet?.receipt) content=true;
  }
  return content;
}

