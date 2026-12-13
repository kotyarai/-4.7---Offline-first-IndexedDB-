import {
  getAllTasks, putTask, deleteTaskLocal, enqueueOp, getOutbox, replaceAllSyncedTasks
} from './db.js';
import { syncOutbox, setSyncProgressCallback } from './sync.js';

const $ = selector => document.querySelector(selector);
const form = $('#taskForm');
const titleInput = $('#taskTitle');
const priorityInput = $('#taskPriority');
const taskList = $('#taskList');
const emptyState = $('#emptyState');
const queueCount = $('#queueCount');
const taskCount = $('#taskCount');
const networkStatus = $('#networkStatus');
const swStatus = $('#swStatus');
const syncButton = $('#syncButton');
const syncLog = $('#syncLog');

function log(message) {
  const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const item = document.createElement('li');
  item.textContent = `${time} — ${message}`;
  syncLog.prepend(item);
  while (syncLog.children.length > 12) syncLog.lastElementChild.remove();
}

function updateNetworkStatus() {
  const online = navigator.onLine;
  networkStatus.textContent = online ? 'Онлайн' : 'Офлайн';
  networkStatus.className = `pill ${online ? 'online' : 'offline'}`;
}

async function render() {
  const tasks = (await getAllTasks()).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  const queue = await getOutbox();
  taskList.replaceChildren();
  emptyState.hidden = tasks.length > 0;
  taskCount.textContent = `${tasks.length} ${tasks.length === 1 ? 'задача' : 'задач'}`;
  queueCount.textContent = queue.length;

  for (const task of tasks) {
    const li = document.createElement('li');
    li.className = 'task-row';

    const main = document.createElement('div');
    main.className = 'task-main';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = Boolean(task.done);
    checkbox.setAttribute('aria-label', `Выполнено: ${task.title}`);
    checkbox.addEventListener('change', () => toggleTask(task.id));

    const details = document.createElement('div');
    details.style.minWidth = '0';
    const title = document.createElement('div');
    title.className = `task-title ${task.done ? 'done' : ''}`;
    title.textContent = task.title;
    const meta = document.createElement('div');
    meta.className = 'task-meta';
    const priority = document.createElement('span');
    priority.className = 'priority';
    priority.textContent = `Приоритет: ${task.priority || 'normal'}`;
    const badge = document.createElement('span');
    badge.className = `badge ${task.syncStatus === 'synced' ? 'synced' : 'pending'}`;
    badge.textContent = task.syncStatus === 'synced' ? 'Синхронизировано' : 'Ожидает отправки';
    meta.append(priority, badge);
    details.append(title, meta);
    main.append(checkbox, details);

    const del = document.createElement('button');
    del.className = 'delete';
    del.type = 'button';
    del.textContent = 'Удалить';
    del.addEventListener('click', () => deleteTask(task.id));

    li.append(main, del);
    taskList.append(li);
  }
}

async function refreshFromServer() {
  if (!navigator.onLine) return;
  try {
    const response = await fetch('/api/tasks', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    await replaceAllSyncedTasks(data.items || []);
    await render();
  } catch (error) {
    log(`Не удалось загрузить серверные задачи: ${error.message}`);
  }
}

async function runSync() {
  if (!navigator.onLine) {
    log('Офлайн: синхронизация отложена.');
    await render();
    return;
  }
  syncButton.disabled = true;
  const result = await syncOutbox();
  if (result.sent) log(`Синхронизация: успешно отправлено операций — ${result.sent}.`);
  else if (!result.skipped) log('Очередь синхронизации проверена.');
  await render();
  syncButton.disabled = false;
}

async function createTask(title, priority) {
  const task = {
    id: crypto.randomUUID(),
    title: title.trim(),
    priority,
    done: false,
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending'
  };
  await putTask(task);
  await enqueueOp({ type: 'CREATE', taskId: task.id, payload: task, createdAt: Date.now(), retries: 0 });
  log(navigator.onLine ? 'Задача добавлена локально; отправка в очереди.' : 'Офлайн: операция CREATE добавлена в очередь.');
  await render();
  if (navigator.onLine) await runSync();
}

async function toggleTask(id) {
  const task = (await getAllTasks()).find(item => item.id === id);
  if (!task) return;
  const updated = { ...task, done: !task.done, updatedAt: new Date().toISOString(), syncStatus: 'pending' };
  await putTask(updated);
  await enqueueOp({ type: 'UPDATE', taskId: id, payload: { title: updated.title, done: updated.done, priority: updated.priority, updatedAt: updated.updatedAt }, createdAt: Date.now(), retries: 0 });
  log(navigator.onLine ? 'Изменение добавлено в очередь UPDATE.' : 'Офлайн: операция UPDATE добавлена в очередь.');
  await render();
  if (navigator.onLine) await runSync();
}

async function deleteTask(id) {
  await deleteTaskLocal(id);
  await enqueueOp({ type: 'DELETE', taskId: id, payload: {}, createdAt: Date.now(), retries: 0 });
  log(navigator.onLine ? 'Удаление добавлено в очередь DELETE.' : 'Офлайн: операция DELETE добавлена в очередь.');
  await render();
  if (navigator.onLine) await runSync();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const title = titleInput.value.trim();
  if (!title) return;
  await createTask(title, priorityInput.value);
  form.reset();
});

syncButton.addEventListener('click', runSync);
$('#clearLog').addEventListener('click', () => syncLog.replaceChildren());

window.addEventListener('online', async () => {
  updateNetworkStatus();
  log('Сеть восстановлена: запускается автоматическая синхронизация.');
  await runSync();
  await refreshFromServer();
});
window.addEventListener('offline', () => {
  updateNetworkStatus();
  log('Соединение потеряно. Изменения будут сохранены локально.');
});

setSyncProgressCallback(async ({ op }) => {
  log(`Отправлена операция ${op.type} для задачи ${op.taskId.slice(0, 8)}…`);
});

async function registerSW() {
  if (!('serviceWorker' in navigator)) {
    swStatus.textContent = 'Service Worker: не поддерживается';
    return;
  }
  try {
    const registration = await navigator.serviceWorker.register('/sw.js');
    swStatus.textContent = `Service Worker: активен (${registration.scope})`;
  } catch (error) {
    swStatus.textContent = 'Service Worker: ошибка регистрации';
    log(`Ошибка Service Worker: ${error.message}`);
  }
}

async function start() {
  updateNetworkStatus();
  await render(); // local-first: render IndexedDB before network
  await registerSW();
  if (navigator.onLine) {
    await runSync();
    await refreshFromServer();
  }
}
start().catch(error => log(`Ошибка запуска: ${error.message}`));
