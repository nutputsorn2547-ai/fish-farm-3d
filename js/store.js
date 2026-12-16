// tiny IndexedDB key-value store (much larger than localStorage: fish images + many tanks)
const DB = 'fishtank3d', ST = 'kv';
let dbp = null;
function db(){
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function req(mode, fn){
  return db().then(d => new Promise((res, rej) => {
    const tx = d.transaction(ST, mode), q = fn(tx.objectStore(ST));
    tx.oncomplete = () => res(q.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  }));
}
export const kvGet = k => req('readonly', s => s.get(k));
export const kvSet = (k, v) => req('readwrite', s => s.put(v, k));
export const kvDel = k => req('readwrite', s => s.delete(k));
