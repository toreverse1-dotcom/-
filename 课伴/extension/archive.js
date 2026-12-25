const limit=15;
let database;
function open() {
  if (!database) {
    database=new Promise((resolve,reject)=>{
      const request=indexedDB.open('course-reports',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('reports',{keyPath:'id',autoIncrement:true});
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result;
        db.onversionchange=db.onclose=()=>{database=null;db.close();};
        resolve(db);
      };
    }).catch(error=>{database=null;throw error;});
  }
  return database;
}

async function transaction(mode,operation) {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('reports',mode);
    tx.onabort=()=>reject(tx.error || Error('本机记录操作失败'));
    const request=operation(tx.objectStore('reports'));
    tx.oncomplete=()=>resolve(request.result);
  });
}

export async function storeReport(record) {
  return transaction('readwrite',store=>{
    const added=store.add(record);
    const keys=store.getAllKeys();
    keys.onsuccess=()=>{
      for (const key of keys.result.slice(0,-limit)) store.delete(key);
    };
    return added;
  });
}
export const removeReport=id=>transaction('readwrite',store=>store.delete(id));
function updateReport(id,patch) {
  return transaction('readwrite',store=>{
    const request=store.get(id);
    request.onsuccess=()=>{
      const record=request.result;
      const changes=record && patch(record);
      if (changes) store.put(Object.assign(record,changes));
    };
    return request;
  });
}
export const saveDiagnosis=(id,diagnosis)=>updateReport(id,()=>({diagnosis}));
export const logRecovery=(id,line)=>updateReport(id,record=>({
  recovery:[...(record.recovery||[]),{at:Date.now(),line}].slice(-12)
}));
export const addPhoto=(id,photo)=>updateReport(id,record=>!record.image && photo);
// One consistent list, without retaining every screenshot while rendering.
export const listReports=()=>transaction('readonly',store=>{
  const result=[],request=store.openCursor(null,'prev');
  request.onsuccess=()=>{
    const cursor=request.result;
    if (!cursor) return;
    const {id,platform,at,reason,image}=cursor.value;
    result.push({id,platform,at,reason,image:!!image});
    cursor.continue();
  };
  return {result};
});
export const getReport=id=>transaction('readonly',store=>store.get(id));
export const reportKeys=()=>transaction('readonly',store=>store.getAllKeys());

