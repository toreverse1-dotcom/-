// Integer micro-yuan. Charge our local guard at the published peak rate even
// during off-peak hours or on a cache hit. No API balance or key is recorded.
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
// https://api-docs.deepseek.com/zh-cn/guides/vision/
export const initialLimits={dailyCents:10,faultCalls:1};
export const maxOutput=160;
const ledgerKey='diagnosisBudget.v1';
export function limitsOf(prefs) {
  const {dailyCents,faultCalls}={...initialLimits,...prefs};
  if (!Number.isInteger(dailyCents) || dailyCents<0 || dailyCents>10000 ||
      !Number.isInteger(faultCalls) || faultCalls<0 || faultCalls>2) {
    throw Error('每日上限应为 0 至 100 元，单次故障可选 0、1 或 2 次。');
  }
  return {dailyCents,faultCalls};
}
export const dayInChina=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
export function reserveAmount(instruction,prompt,vision,output=maxOutput) {
  // One token per UTF-8 byte is deliberately conservative for our short
  // text prompts. Include chat wrappers and one image at its maximum.
  const bytes=new TextEncoder().encode(instruction+prompt).length;
  return 2*(bytes+256+(vision?1024:0))+8*output;
}
export const yuan=micros=>'¥'+(micros/1000000).toFixed(6).replace(/(\.\d{2,}?)0+$/,'$1');
export function usageCost(usage) {
  const input=usage?.prompt_tokens,output=usage?.completion_tokens;
  if (!Number.isSafeInteger(input) || input<=0 || !Number.isSafeInteger(output) || output<0) return null;
  return 2*input+8*output;
}

// Only the service worker writes this key. Serialize read-modify-write, not fetch.
// A worker restart, interruption, or missing usage leaves the reservation intact.
let tail=Promise.resolve();
function ordered(task) {
  const result=tail.then(task);
  tail=result.catch(()=>{});
  return result;
}
async function ledger() {
  const raw=(await chrome.storage.local.get(ledgerKey))[ledgerKey];
  const day=dayInChina(Date.now());
  if (raw!==undefined && (!Number.isSafeInteger(raw?.used) || raw.used<0 || !Number.isSafeInteger(raw.calls) || raw.calls<0 ||
      !Number.isSafeInteger(raw.faultCount) || raw.faultCount<0 || typeof raw.day!=='string' ||
      !/^\d{4}-\d\d-\d\d$/.test(raw.day) || raw.day>day || !Number.isFinite(Date.parse(raw.day)) ||
      new Date(raw.day).toISOString().slice(0,10)!==raw.day)) {
    throw Error('预算记录或系统日期异常');
  }
  return raw?.day===day?raw:{day,used:0,calls:0,faultId:raw?.faultId||'',faultCount:raw?.faultCount||0};
}
export async function budgetStatus() {
  const {day,used,calls}=await ledger();
  return {day,used,calls};
}
export function reserve(prefs,faultId,amount,signal) {
  return ordered(async()=>{
    const {dailyCents,faultCalls}=limitsOf(prefs);
    if (!dailyCents || !faultCalls) return {error:'已关闭 DeepSeek 付费调用'};
    if (!Number.isSafeInteger(amount) || amount<=0) throw Error('无效预留金额');
    const data=await ledger();
    if (signal?.aborted) return {error:'已取消'};
    const before={...data};
    if (data.used+amount>dailyCents*10000) return {error:'今日预算不足以预留本次费用'};
    if (faultId) {
      if (data.faultId!==faultId) { data.faultId=faultId;data.faultCount=0; }
      if (data.faultCount>=faultCalls) return {error:'本次故障的 DeepSeek 调用已达上限'};
      data.faultCount++;
    }
    data.used+=amount;
    data.calls++;
    await chrome.storage.local.set({[ledgerKey]:data});
    // The request cannot have left this worker until reserve resolves.
    if (signal?.aborted) {
      await chrome.storage.local.set({[ledgerKey]:before});
      return {error:'已取消'};
    }
    return {day:data.day,amount};
  });
}
export function settle(ticket,cost) {
  if (cost===null) return Promise.resolve();
  return ordered(async()=>{
    const data=await ledger();
    if (ticket.day!==data.day) return;
    data.used+=cost-ticket.amount;
    await chrome.storage.local.set({[ledgerKey]:data});
  });
}
