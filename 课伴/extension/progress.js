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
  const clicked=!!(s.nav?.tries || s.recovery?.skipAt);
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

// The parent can still have a working "next" button while the paper iframe
// is temporarily absent. Only a receipt for that paper releases the guard.
export function trackPapers(state,frames) {
  const held=state.heldPapers ||= {};
  const submitted=state.submittedSheet;
  if (submitted?.received && held[submitted.frame]===submitted.key) delete held[submitted.frame];
  for (const {sheet,doc} of frames) {
    if (!sheet) continue;
    if (sheet.receipt) {
      if (held[doc]===sheet.key || !sheet.count || sheet.resultView) delete held[doc];
    } else if (sheet.pending || sheet.unreadable || sheet.missing || sheet.hasSubmit ||
        sheet.nextQuestion || sheet.count && !sheet.ready) held[doc]=sheet.key;
  }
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

