import {advanceMilestones,milestones} from './progress.js';
import {askDevice,askRouter,promptData,prepareImage} from './advisor.js';
import {diagnose} from './providers.js';

export const actionNames={
  play:'重试播放器', read:'继续翻阅课件', locate:'定位未完成的任务点', retryResource:'点击课件或视频的重试按钮',
  moreQuestions:'查找尚未加载的题目', footer:'查看页面底部', wait:'等待页面更新'
};

// The extension alone identifies targets and applies the user's settings.
export function candidates(frames,autoRead=true) {
  const actions=new Map();
  for (const frame of frames) {
    if (frame.resourceRetry && !frame.q && !actions.has('retryResource')) {
      actions.set('retryResource',{frame,data:{key:frame.resourceRetry}});
    }
    const video=frame.videos.find(v=>!v.ended);
    if (video && !frame.q && !actions.has('play')) {
      actions.set('play',{frame,data:{key:video.key,recover:true}});
    }
    const reader=frame.readers.find(r=>!r.bottom);
    if (autoRead && reader && !frame.timed && !actions.has('read')) actions.set('read',{frame,data:{key:reader.key}});
    if (frame.sheet?.ready && frame.sheet.missing) actions.set('moreQuestions',{frame});
    if (frame.progress.done<frame.progress.total) actions.set('locate',{frame});
  }
  const main=frames.find(f=>f.frame===0);
  if (main && !frames.some(f=>f.next)) actions.set('footer',{frame:main});
  actions.set('wait',{});
  return actions;
}

export function issue(sample) {
  if (sample.awaiting && !sample.receipt) return 'receipt';
  if (sample.pendingAnswer || sample.missing) return 'question';
  if (sample.videos.some(v=>v.error)) return 'mediaError';
  if (sample.videos.some(v=>!v.ended)) return 'mediaStall';
  if (sample.readers.some(r=>!r.bottom)) return 'reader';
  if ((!sample.local && sample.remaining) || sample.total>sample.done) return 'task';
  return 'navigation';
}

export function madeProgress(before,after) {
  if (after.lessons!==before.lessons) return false;
  return advanceMilestones(milestones(before),after);
}

export function sortedChoices(actions,history) {
  const score=action=>{
    const stats=history[action];
    return stats?(stats.wins+1)/(stats.tries+2):0.5;
  };
  return [...actions.keys()].sort((a,b)=>score(b)-score(a));
}

export function updateHistory(history,action,success,details={}) {
  if (!Object.hasOwn(actionNames,action)) return;
  const stats=history[action] || {wins:0,tries:0};
  stats.attempts=(stats.attempts??stats.tries)+1;
  stats.successes=(stats.successes??stats.wins)+Number(success);
  stats.at=Date.now();
  stats.lastSuccess=success;
  stats.source=details.source || '本机规则';
  stats.cause=details.cause || 'unknown';
  // Bound the influence of old versions of a site's player.
  if (stats.tries>=20) {
    stats.wins=Math.round(stats.wins/2);
    stats.tries=10;
  }
  stats.tries++;
  if (success) stats.wins++;
  history[action]=stats;
}

export async function advise(tab,choices,history,sample,apiKey,context={}) {
  const [first]=choices;
  const best=history[first];
  if (best?.wins && best.lastSuccess!==false && best.wins*2>=best.tries) {
    return {action:first,source:'复用本机成功记录',...(best.cause && best.cause!=='unknown'?{cause:best.cause}:{})};
  }
  const {signal,trail=[],photo,shareImage=false}=context;
  const {domestic,faultId,deadline}=context;
  const prompt=promptData(issue(sample),sample,trail,choices);
  const allowedImage=shareImage && (domestic || apiKey) && !sample.login && !sample.needsUser &&
    !sample.pendingAnswer && !sample.questions && !sample.offline && !sample.summaryOnly && !sample.quizHint;
  const image=allowedImage && photo ? await prepareImage(photo):null;
  let note=shareImage && !image?'本次没有可发送的截图，使用运行摘要':'';
  const fallback=reason=>({action:first,source:'本机恢复策略',note:reason});
  if (signal?.aborted) return fallback('已取消分析');
  if (domestic) {
    const decision=await diagnose(domestic,faultId,prompt,choices,image,signal,deadline);
    if (note) decision.note=[note,decision.note].filter(Boolean).join(' · ');
    return decision;
  }
  if (!image) {
    const local=await askDevice(tab,prompt,choices);
    if (local) return {...local,source:'浏览器本地 AI',...(note?{note}:{})};
  }
  if (!apiKey || signal?.aborted) return fallback(note);
  const remote=await askRouter(apiKey,prompt,choices,image,signal,image?5400:6100);
  if (remote.action) return {...remote,source:'OpenRouter 免费模型',...(image?{vision:true}:{}),...(note?{note}:{})};
  if (image && [400,404,413,415,422,503,'invalid'].includes(remote.code) && !signal?.aborted) {
    const textOnly=await askRouter(apiKey,prompt,choices,null,signal,3200);
    note='图文分析未成功，改用运行摘要';
    if (textOnly.action) return {...textOnly,source:'OpenRouter 免费模型',note};
    return fallback(note+' · '+textOnly.error);
  }
  return fallback(remote.error);
}

