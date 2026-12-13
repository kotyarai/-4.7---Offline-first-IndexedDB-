import { getOutbox, removeOp, updateOp, getAllTasks, putTask } from './db.js';

let isSyncing = false;
let progressCallback = null;

async function sendOperationToServer(op) {
  const options = { headers: { 'Content-Type': 'application/json' } };
  if (op.type === 'CREATE') {
    options.method = 'POST';
    options.body = JSON.stringify(op.payload);
    return fetch('/api/tasks', options);
  }
  if (op.type === 'UPDATE') {
    options.method = 'PATCH';
    options.body = JSON.stringify(op.payload);
    return fetch(`/api/tasks/${encodeURIComponent(op.taskId)}`, options);
  }
  if (op.type === 'DELETE') {
    options.method = 'DELETE';
    return fetch(`/api/tasks/${encodeURIComponent(op.taskId)}`, options);
  }
  throw new Error(`Unknown operation type: ${op.type}`);
}

async function markSyncedIfLatest(taskId) {
  const queue = await getOutbox();
  if (queue.some(op => op.taskId === taskId)) return;
  const tasks = await getAllTasks();
  const task = tasks.find(item => item.id === taskId);
  if (task) await putTask({ ...task, syncStatus: 'synced' });
}

export async function syncOutbox(onProgress) {
  if (isSyncing || !navigator.onLine) return { skipped: true, sent: 0 };
  isSyncing = true;
  let sent = 0;
  try {
    const queue = (await getOutbox()).sort((a, b) => a.opId - b.opId);
    for (const op of queue) {
      if (!navigator.onLine) break;
      try {
        const response = await sendOperationToServer(op);
        if (response.status >= 500) {
          await updateOp({ ...op, retries: (op.retries || 0) + 1, lastAttemptAt: new Date().toISOString() });
          break;
        }
        if (!response.ok) {
          // A permanent client error is logged and left in the queue for inspection.
          await updateOp({ ...op, retries: (op.retries || 0) + 1, lastAttemptAt: new Date().toISOString(), lastError: `HTTP ${response.status}` });
          break;
        }
        await removeOp(op.opId);
        if (op.type !== 'DELETE') await markSyncedIfLatest(op.taskId);
        sent += 1;
        if (onProgress) await onProgress({ op, sent });
        if (progressCallback) await progressCallback({ op, sent });
      } catch (error) {
        await updateOp({ ...op, retries: (op.retries || 0) + 1, lastAttemptAt: new Date().toISOString(), lastError: error.message });
        break;
      }
    }
    return { skipped: false, sent };
  } finally {
    isSyncing = false;
  }
}

export function setSyncProgressCallback(callback) {
  progressCallback = callback;
}
