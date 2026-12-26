// The catalog reports a section total. A zero on one tab never clears another
// tab's pending work. Persist data only, no DOM handles, URLs or question text.
const sectionKey=key=>'section:'+key;
export const bookFrame=frames=>frames.find(f=>f.frame===0 && f.outline) || frames.find(f=>f.outline);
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
      const id=job.id?'id:'+job.id:'pos:'+f.ancestry.join('.')+':'+i;
      slot.jobs[id]={kind:job.kind,done:job.done};
    }
  }
  if (frames.some(f=>f.progress.done<f.progress.total || f.sheet && !f.sheet.receipt)) {
    slot.state='active';
  }
  return {route,row,slot,index,book,strip};
}

export function markPart(s,ctx,state,label) {
  if (!ctx) return;
  const {slot}=ctx;
  slot.state=state;
  if (state==='deferred' && label) slot.label=label;
  if (state==='done') {
    if (slot.label) s.skipped=s.skipped.filter(v=>v!==slot.label);
    delete slot.label;
    // A verified local completion supersedes now-removed attachment nodes.
    for (const job of Object.values(slot.jobs)) job.done=true;
  }
}

function unfinished(row) {
  return Object.values(row.parts).some(p=>p.state==='active' || p.state==='deferred');
}
function uncovered(row) {
  return !!row.count && Object.keys(row.parts).length<row.count;
}
// Select only from the latest live outline. An unreadable counter is not zero.
// Prefer unvisited items over repeats so a persistently failing item cannot starve the rest.
export function audit(ctx) {
  const {route,book,row,index,strip}=ctx;
  const outstanding=[],targets=[];
  let unknown=0,locked=0,verified=0;
  if (route.ambiguous) return {unknown:1,left:0,locked:0,verified};
  const visible=new Set();
  for (const item of book.outline) {
    const id=sectionKey(item.key);
    visible.add(id);
    const record=route.rows[id];
    // Native auto-next can remove a player before its final scan. A prior
    // in-progress sample alone is not evidence that it should be replayed.
    const conflict=Object.values(record.parts).some(p=>p.state==='deferred' || p.label) ||
      item.key===book.catalog && unfinished(record);
    if (item.done && !conflict) {verified++;continue;}
    if (item.locked) {locked++;continue;}
    const missing=uncovered(record);
    if (item.remaining>0 || conflict || missing) outstanding.push(item.key);
    else unknown++;
    if (item.key===book.catalog || !item.target || record.tries>=2) continue;
    if (conflict || missing || item.remaining>0 || !record.count)
      targets.push({key:item.key,target:item.target,tries:record.tries,conflict});
  }
  for (const key of Object.keys(route.rows)) if (!visible.has(key)) unknown++;
  const result={unknown,locked,verified,left:outstanding.length};
  // A direct link may land on the last tab. Inspect earlier tabs before leaving.
  if (strip && (row.rewinds||0)<2 && (!row.done || unfinished(row))) {
    for (let i=1;i<index;i++) {
      const p=row.parts[i];
      if (!p || p.state==='deferred' || p.state==='active') {
        result.part=i;break;
      }
    }
  }
  result.target=targets.sort((a,b)=>a.tries-b.tries)[0];
  return result;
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
