const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_USERS = 3;      
const MAX_TEXT = 2000;    
const OPEN = 1;

const users = new Map();    
const sockets = new Map();  
const history = new Map();  

const chatKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
const send = (ws, obj) => { if (ws.readyState === OPEN) ws.send(JSON.stringify(obj)); };
const userList = () => [...users.keys()].map(u => ({ username: u, online: sockets.has(u) }));

function broadcastUsers() {
  const payload = JSON.stringify({ type: 'users', users: userList() });
  for (const ws of sockets.values()) if (ws.readyState === OPEN) ws.send(payload);
}

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    fs.readFile(path.join(__dirname, 'public', 'index.html'), (err, data) => {
      if (err) { res.writeHead(500); return res.end('index.html не найден'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
  } else {
    res.writeHead(404); res.end();
  }
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.username = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    handle(ws, msg);
  });

  ws.on('close', () => {
    if (ws.username && sockets.get(ws.username) === ws) {
      sockets.delete(ws.username);
      broadcastUsers();
    }
  });
});

function doLogin(ws, username) {
  const old = sockets.get(username);
  if (old && old !== ws) { old.username = null; old.close(); }
  ws.username = username;
  sockets.set(username, ws);
  send(ws, { type: 'loggedIn', username, users: userList() });
  broadcastUsers();
}

function handle(ws, msg) {
  if (msg.type === 'register' || msg.type === 'login') {
    if (ws.username) return send(ws, { type: 'error', message: 'Вы уже вошли' });

    const username = String(msg.username || '').trim();
    const password = String(msg.password || '');

    if (!/^[a-zA-Zа-яА-Я0-9_]{2,16}$/.test(username))
      return send(ws, { type: 'error', message: 'Логин: 2–16 символов (буквы, цифры, _)' });
    if (password.length < 3)
      return send(ws, { type: 'error', message: 'Пароль — минимум 3 символа' });

    if (msg.type === 'register') {
      if (users.size >= MAX_USERS)
        return send(ws, { type: 'error', message: `Сервер заполнен (максимум ${MAX_USERS} человека)` });
      if (users.has(username))
        return send(ws, { type: 'error', message: 'Такой логин уже занят' });

      users.set(username, { password });
      doLogin(ws, username);
    } else {
      const user = users.get(username);
      if (!user) return send(ws, { type: 'error', message: 'Пользователь не найден' });
      if (user.password !== password) return send(ws, { type: 'error', message: 'Неверный пароль' });
      doLogin(ws, username);
    }
    return;
  }

  if (!ws.username) return send(ws, { type: 'error', message: 'Сначала войдите' });

  if (msg.type === 'history') {
    const withUser = String(msg.with || '');
    const key = chatKey(ws.username, withUser);
    send(ws, { type: 'history', with: withUser, messages: history.get(key) || [] });
    return;
  }

  if (msg.type === 'send') {
    const to = String(msg.to || '');
    const text = String(msg.text || '').trim().slice(0, MAX_TEXT);
    if (!text) return;
    if (!users.has(to)) return send(ws, { type: 'error', message: 'Получатель не найден' });

    const entry = { from: ws.username, to, text, ts: Date.now() };
    const key = chatKey(ws.username, to);
    if (!history.has(key)) history.set(key, []);
    history.get(key).push(entry);

    send(ws, { type: 'message', ...entry });
    const target = sockets.get(to);
    if (target && target !== ws) send(target, { type: 'message', ...entry });
  }
}

server.listen(PORT, () => console.log(`Сервер: http://localhost:${PORT}`));
