import {actionNames,sortedChoices} from './recovery.js';
import {issueNames,causes} from './advisor.js';

export function summarizeKnowledge(records) {
  const summary={attempts:0,successes:0,skips:0,groups:[]};
  for (const [key,history] of Object.entries(records)) {
    if (!key.startsWith('recovery.') || !history) continue;
    const index=key.lastIndexOf('.');
    const kind=key.slice(index+1);
    if (!Object.hasOwn(issueNames,kind)) continue;
    let host;
    try {host=new URL(key.slice('recovery.'.length,index)).host;} catch {continue;}
    const actions=new Map(Object.keys(actionNames).filter(k=>history[k]?.tries>0).map(k=>[k,history[k]]));
    const rows=sortedChoices(actions,history).map(action=>{
      const entry=history[action];
      const attempts=entry.attempts??entry.tries,successes=entry.successes??entry.wins;
      summary.attempts+=attempts;
      summary.successes+=successes;
      return {action,name:actionNames[action],attempts,successes,at:entry.at,
        cause:causes[entry.cause],source:entry.source,lastSuccess:entry.lastSuccess};
    });
    const skips=history.skips||0;
    summary.skips+=skips;
    const at=Math.max(history.lastSkip||0,...rows.map(row=>row.at||0));
    if (rows.length || skips) summary.groups.push({key,host,issue:issueNames[kind],rows,at,skips});
  }
  summary.groups.sort((a,b)=>b.at-a.at);
  return summary;
}

export async function readKnowledge() {
  const local=chrome.storage.local;
  const keys=local.getKeys?await local.getKeys():Object.keys(await local.get(null));
  return summarizeKnowledge(await local.get(keys.filter(k=>k.startsWith('recovery.'))));
}

