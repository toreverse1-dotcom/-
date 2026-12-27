// The catalog reports a section total. A zero on one tab never clears another
// tab's pending work. Persist data only, no DOM handles, URLs or question text.
const sectionKey=key=>'section:'+key;
export const bookFrame=frames=>frames.find(f=>f.frame===0 && f.outline) || frames.find(f=>f.outline);
const jobKey=(f,job,index)=>job.id?'id:'+job.id:'pos:'+(f.ancestry||[]).join('.')+':'+index+':'+job.kind;
function localTasks(frames) {
  return frames.flatMap(f=>(f.jobs||[]).map((job,index)=>({key:jobKey(f,job,index),kind:job.kind,done:job.done})));
}
function queueLocation(s,frames) {
  const book=bookFrame(frames);
  const section=book?.catalog || s.lesson?.catalog || s.lesson?.unit || s.lesson?.path;
  return {section,index:frames.find(f=>f.part)?.part.index || s.lesson?.part || 1};
}
// The queue stores only identifiers, reason codes and counters. It can also
// track courses without an outline, where a manual return still reconciles jobs.
export function queueTasks(s,frames,reason,label,now,onlyNode) {
  const {section,index}=queueLocation(s,frames);
  if (!section || frames.some(f=>f.partial || f.offline || f.login || f.needsUser)) return;
  const queue=s.queue ||= [];
  const tasks=localTasks(frames).filter(job=>!job.done && (!onlyNode || job.key===onlyNode));
  if (!tasks.length) tasks.push({key:'section',kind:'other'});
  for (const {key,kind} of tasks) {
    let job=queue.find(j=>j.section===section && j.index===index && j.key===key);
    if (!job) {
      job={section,index,key,kind,added:now,revisits:0};
      queue.push(job);
    }
    Object.assign(job,{label,reason});
  }
  return tasks.length;
}
export function reconcileTasks(s,frames,complete=false) {
  if (!s.queue?.length || frames.some(f=>f.partial || f.login || f.needsUser || f.offline)) return;
  const {section,index}=queueLocation(s,frames);
  const tasks=localTasks(frames);
  const removed=new Set();
  const keep=s.queue.filter(job=>{
    if (job.section!==section || job.index!==index) return true;
    const matches=tasks.filter(task=>task.key===job.key);
    const done=matches.length?matches.every(task=>task.done):complete && job.key==='section';
    if (done) removed.add(job.label);
    return !done;
  });
  if (!removed.size) return;
  s.queue.splice(0,s.queue.length,...keep);
  s.skipped=(s.skipped||[]).filter(label=>!removed.has(label) || keep.some(j=>j.label===label));
}
export function registerVisit(s,section,index) {
  for (const job of s.queue||[]) {
    if (job.section===section && (!index || job.index===index)) job.revisits++;
  }
}
export function survey(s,frames) {
  const book=bookFrame(frames);
  if (!book || !book.outline.length || frames.some(f=>f.partial)) return;
  const route=s.route ||= {rows:{},recent:[],visits:0};
  const rows=book.outline;
  const keys=new Set(rows.map(r=>r.key));
  if (keys.size!==rows.length || !keys.has(book.catalog)) {
    route.ambiguous=true;
    return;
  }
  route.ambiguous=false;
  for (const item of rows) {
    const row=route.rows[sectionKey(item.key)] ||= {parts:{},tries:0};
    if (item.remaining!=null && (row.best==null || item.remaining<row.best)) {
      row.best=item.remaining;
      row.tries=0;
    }
    row.remaining=item.remaining;
    row.done=item.done;
    row.locked=item.locked;
  }
  const key=sectionKey(book.catalog);
  const row=route.rows[key];
  const strip=frames.find(f=>f.part);
  const part=strip?.part;
  const index=part?.index || 1;
  row.count=Math.max(row.count||1,part?.count||1);
  const slot=row.parts[index] ||= {jobs:{}};
  if (part) slot.observed=true;
  const current=key+'/'+index;
  if (route.current!==current) {
    route.current=current;
    route.recent.push(current);
    route.recent=route.recent.slice(-24);
    route.loop=route.recent.filter(x=>x===current).length>=4;
    route.navigating=null;
    route.grace=null;
  }
  for (const f of frames) {
    for (const [i,job] of (f.jobs||[]).entries()) {
      const id=jobKey(f,job,i);
      slot.jobs[id]={kind:job.kind,done:job.done};
    }
  }
  if (frames.some(f=>f.progress.done<f.progress.total || f.sheet && !f.sheet.receipt)) {
    slot.state='active';
  }
  return {route,row,slot,index,book,strip,queue:s.queue ||= []};
}

export function markPart(s,ctx,state,label) {
  if (!ctx) return;
  const {slot}=ctx;
  slot.state=state;
  if (state==='deferred' && label) slot.label=label;
  if (state==='done') {
    if (slot.label && !s.queue?.some(job=>job.label===slot.label)) s.skipped=s.skipped.filter(v=>v!==slot.label);
    delete slot.label;
    for (const [id,job] of Object.entries(slot.jobs)) {
      if (!s.queue?.some(j=>j.section===ctx.book.catalog && j.index===ctx.index && j.key===id)) job.done=true;
    }
  }
}

function unfinished(row) {
  return Object.values(row.parts).some(p=>p.state==='active' || p.state==='deferred');
}
function missingPart(row,i) {
  const p=row.parts[i];
  return !p || (row.count>1 && !p.observed && !p.state && !Object.keys(p.jobs).length);
}
function uncovered(row) {
  return !!row.count && (Object.keys(row.parts).length<row.count || missingPart(row,1));
}
// Select only from the latest live outline. An unreadable counter is not zero.
// Prefer unvisited items over repeats so a persistently failing item cannot starve the rest.
export function audit(ctx) {
  const {route,book,row,index,strip}=ctx;
  const outstanding=[],targets=[];
  const items=[];
  let unknown=0,locked=0,verified=0;
  if (route.ambiguous) return {unknown:1,left:0,locked:0,verified};
  const visible=new Set();
  for (const item of book.outline) {
    const id=sectionKey(item.key);
    visible.add(id);
    const record=route.rows[id];
    // Native auto-next can remove a player before its final scan. A prior
    // in-progress sample alone is not evidence that it should be replayed.
    const queued=ctx.queue?.filter(j=>j.section===item.key) || [];
    const conflict=queued.length>0 || Object.values(record.parts).some(p=>p.state==='deferred' || p.label) ||
      item.key===book.catalog && unfinished(record);
    const entry={number:items.length+1,state:'unknown'};
    items.push(entry);
    if (item.done && !conflict) {entry.state='verified';verified++;continue;}
    if (item.locked) {entry.state='locked';locked++;continue;}
    const missing=uncovered(record);
    if (item.remaining>0 || conflict || missing) {
      entry.state='left';
      entry.remaining=item.remaining;
      entry.missing=[];
      for (let i=1;i<=(record.count||0);i++) if (missingPart(record,i)) entry.missing.push(i);
      entry.pending=[...new Set([...queued.map(j=>j.index),...Object.keys(record.parts)
        .filter(k=>['active','deferred'].includes(record.parts[k].state)).map(Number)])].sort((a,b)=>a-b);
      outstanding.push(item.key);
    }
    else unknown++;
    if (item.key===book.catalog || !item.target || record.tries>=2) continue;
    if (conflict || missing || item.remaining>0 || !record.count)
      targets.push({key:item.key,target:item.target,tries:record.tries,conflict,
        priority:queued.length?1:0,oldest:queued[0]?.added||0});
  }
  for (const key of Object.keys(route.rows)) if (!visible.has(key)) {
    unknown++;
    items.push({state:'unknown'});
  }
  const result={unknown,locked,verified,left:outstanding.length,items};
  // A direct link may land on the last tab. Inspect earlier tabs before leaving.
  const pending=ctx.queue?.filter(j=>j.section===book.catalog && j.revisits<2) || [];
  if (strip && (row.rewinds||0)<2 && (!row.done || unfinished(row) || pending.length)) {
    for (let i=1;i<index;i++) {
      const p=row.parts[i];
      if (missingPart(row,i) || p.state==='deferred' || p.state==='active' || pending.some(j=>j.index===i)) {
        result.part=i;break;
      }
    }
  }
  result.target=targets.sort((a,b)=>a.tries-b.tries || a.priority-b.priority || a.oldest-b.oldest)[0];
  return result;
}

// Only ordinal positions and counts leave this module. A lost outline or a
// collapsed group is a coverage gap and has no known number of sections.
export function finishList(s,ctx,inaccessible=0,result=ctx && audit(ctx)) {
  const {unknown,locked,left,verified,items}=result || {
    unknown:Object.keys(s.route?.rows || {}).length,locked:0,left:0,verified:0,items:[]
  };
  const complete=!!(verified && !inaccessible && !unknown && !locked && !left &&
    !s.queue?.length && !s.skipped?.length && !s.paperOpen);
  return {items:items||[],unknown,locked,left,verified,inaccessible,complete,
    queued:s.queue?.length||0,skipped:s.skipped?.length||0};
}

export function nextEmptyRetry(page,rows,trace,now,busyUntil) {
  return rows.filter(row=>{
    if (!page.tried.includes(row)) return now>=page.after;
    const failure=trace?.findLast(a=>a.sheet===page.key && a.row===row);
    const attempts=page.retries?.[row] || 1;
    return attempts<3 && failure?.stage==='empty' && !failure.conflict &&
      ['busy','network','timeout'].includes(failure.reason) &&
      now>=Math.max(busyUntil||0,(page.lastTry?.[row] ?? page.after)+(attempts===1?60000:180000));
  });
}
