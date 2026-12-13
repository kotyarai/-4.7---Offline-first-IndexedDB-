const DB_NAME = 'offline-tracker-db';
const DB_VERSION = 1;

export function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('tasks')) db.createObjectStore('tasks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'opId', autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function runStore(storeName, mode, action) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let request;
    try { request = action(store); } catch (error) { reject(error); return; }
    let result;
    if (request) {
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error);
    }
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = () => { db.close(); reject(tx.error || (request && request.error)); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('IndexedDB transaction aborted')); };
  });
}

export const getAllTasks = () => runStore('tasks', 'readonly', store => store.getAll());
export const putTask = task => runStore('tasks', 'readwrite', store => store.put(task));
export const deleteTaskLocal = id => runStore('tasks', 'readwrite', store => store.delete(id));
export const getOutbox = () => runStore('outbox', 'readonly', store => store.getAll());
export const enqueueOp = op => runStore('outbox', 'readwrite', store => store.add(op));
export const removeOp = opId => runStore('outbox', 'readwrite', store => store.delete(opId));
export const updateOp = op => runStore('outbox', 'readwrite', store => store.put(op));

export async function replaceAllSyncedTasks(serverTasks) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['tasks', 'outbox'], 'readwrite');
    const tasksStore = tx.objectStore('tasks');
    const outboxStore = tx.objectStore('outbox');
    const pendingIds = new Set();
    const queueReq = outboxStore.getAll();
    queueReq.onsuccess = () => {
      for (const op of queueReq.result) pendingIds.add(op.taskId);
      const allReq = tasksStore.getAll();
      allReq.onsuccess = () => {
        const local = allReq.result;
        for (const task of local) {
          if (task.syncStatus === 'synced' && !serverTasks.some(s => s.id === task.id)) tasksStore.delete(task.id);
        }
        for (const task of serverTasks) {
          if (!pendingIds.has(task.id)) tasksStore.put({ ...task, syncStatus: 'synced' });
        }
      };
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
