import type {ProjectSave} from '@/lib/playground/project-storage';

let database: Promise<IDBDatabase> | undefined;
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('gareev-workspace-backups', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pending');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Workspace journal unavailable'));
  }).catch(error => { database = undefined; throw error; });
}

export async function journal(owner: string): Promise<ProjectSave | null> {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const get = db.transaction('pending').objectStore('pending').get(owner);
      get.onsuccess = () => resolve(get.result ?? null);
      get.onerror = () => reject(get.error);
    });
  } catch { return null; }
}

export async function store(save: ProjectSave, key = save.owner) {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore('pending').put(save, key);
    });
    return true;
  } catch { return false; }
}

export async function clear(owner: string, revision: string) {
  try {
    const db = await open();
    const tx = db.transaction('pending', 'readwrite');
    const pending = tx.objectStore('pending');
    const get = pending.get(owner);
    get.onsuccess = () => { if (get.result?.revision === revision) pending.delete(owner); };
  } catch { /* Cloud copy has already committed. */ }
}
