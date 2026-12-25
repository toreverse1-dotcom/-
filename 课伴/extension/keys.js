// Only called from the extension service worker. Keep the two new secrets out
// of popup responses, logs, reports and plaintext preferences. The local profile
// is still a trust boundary: anyone controlling the browser can use its keys.
let opening;
function openKeyStore() {
  return opening??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('course-key-store',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('keys');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  }).catch(error=>{opening=null;throw error;});
}
async function localKey(create) {
  const db=await openKeyStore();
  const candidate=create?await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']):null;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('keys',create?'readwrite':'readonly');
    const store=tx.objectStore('keys');
    const get=store.get('diagnosis');
    get.onsuccess=()=>{if (!get.result && candidate) store.add(candidate,'diagnosis');};
    tx.onabort=()=>reject(tx.error);
    tx.oncomplete=()=>resolve(get.result||candidate);
  });
}
function params(name,iv) {
  return {name:'AES-GCM',iv:new Uint8Array(iv),additionalData:new TextEncoder().encode(name)};
}
export async function sealKey(name,value) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt(params(name,iv),await localKey(true),new TextEncoder().encode(value));
  return {iv:[...iv],data:[...new Uint8Array(data)]};
}
export async function readKey(name,box) {
  if (!box) return '';
  const data=await crypto.subtle.decrypt(params(name,box.iv),await localKey(false),new Uint8Array(box.data));
  return new TextDecoder().decode(data);
}
