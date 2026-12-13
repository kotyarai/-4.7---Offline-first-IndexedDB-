const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'tasks.json');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, '[]', 'utf8');
}
function readTasks() {
  ensureDataFile();
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
function writeTasks(tasks) {
  ensureDataFile();
  const temp = DATA_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(tasks, null, 2), 'utf8');
  fs.renameSync(temp, DATA_FILE);
}

app.get('/api/tasks', (_req, res) => res.json({ items: readTasks() }));

app.post('/api/tasks', (req, res) => {
  const { id, title, priority = 'normal', done = false, updatedAt = new Date().toISOString() } = req.body || {};
  if (!id || !String(title || '').trim()) return res.status(400).json({ error: 'id and title are required' });
  const tasks = readTasks();
  const existing = tasks.find(task => task.id === id);
  if (existing) return res.status(200).json(existing);
  const task = { id: String(id), title: String(title).trim(), priority, done: Boolean(done), updatedAt };
  tasks.push(task);
  writeTasks(tasks);
  return res.status(201).json(task);
});

app.patch('/api/tasks/:id', (req, res) => {
  const tasks = readTasks();
  const index = tasks.findIndex(task => task.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'Task not found' });
  const allowed = ['title', 'done', 'priority', 'updatedAt'];
  for (const key of allowed) if (Object.hasOwn(req.body || {}, key)) tasks[index][key] = req.body[key];
  writeTasks(tasks);
  res.json(tasks[index]);
});

app.delete('/api/tasks/:id', (req, res) => {
  const tasks = readTasks();
  const next = tasks.filter(task => task.id !== req.params.id);
  if (next.length !== tasks.length) writeTasks(next);
  res.status(204).end();
});

app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));

ensureDataFile();
app.listen(PORT, () => console.log(`Offline-first Tracker: http://localhost:${PORT}`));
