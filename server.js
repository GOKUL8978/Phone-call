// Phone Call Tracker - zero-dependency Node server.
// Phone (MacroDroid/Tasker) -> POST/GET /api/call  ->  live dashboard via Server-Sent Events.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
let TOKEN = process.env.TOKEN;
if (!TOKEN) {
  TOKEN = crypto.randomBytes(12).toString('hex');
  console.log('No TOKEN env var set. Generated one for this run: ' + TOKEN);
}
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'calls.json');
const MAX_CALLS = 500;
const RING_TIMEOUT_MS = 90 * 1000; // a call still "ringing" after this is marked missed

let calls = [];
try { calls = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { calls = []; }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(DATA_FILE, JSON.stringify(calls), () => {});
  }, 500);
}

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
function authOK(key) {
  if (!key) return false;
  return crypto.timingSafeEqual(sha(key), sha(TOKEN));
}

const clients = new Set();
function broadcast(obj) {
  const msg = 'data: ' + JSON.stringify(obj) + '\n\n';
  for (const res of clients) res.write(msg);
}

const STATE_MAP = {
  ringing: 'ringing', incoming: 'ringing', ring: 'ringing',
  answered: 'answered', offhook: 'answered', connected: 'answered', answer: 'answered',
  ended: 'ended', idle: 'ended', disconnected: 'ended', hangup: 'ended', end: 'ended',
  missed: 'missed', rejected: 'missed',
};

const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const lastWhere = (fn) => { for (let i = calls.length - 1; i >= 0; i--) if (fn(calls[i])) return calls[i]; return null; };

function handleEvent(p) {
  const state = STATE_MAP[clip(p.state, 20).toLowerCase()];
  if (!state) return { ok: false, error: 'state must be ringing, answered, ended or missed' };
  const number = clip(p.number, 40);
  const name = clip(p.name, 80);
  const now = Date.now();
  let call = null;

  if (state === 'ringing') {
    const dup = lastWhere((c) => c.status === 'ringing' && now - c.startedAt < 5000 && c.number === number);
    if (dup) return { ok: true, call: dup, duplicate: true };
    call = { id: crypto.randomBytes(6).toString('hex'), number, name, startedAt: now, status: 'ringing' };
    calls.push(call);
    if (calls.length > MAX_CALLS) calls = calls.slice(-MAX_CALLS);
  } else if (state === 'answered') {
    call = lastWhere((c) => c.status === 'ringing');
    if (!call) {
      call = { id: crypto.randomBytes(6).toString('hex'), number, name, startedAt: now, status: 'answered', answeredAt: now };
      calls.push(call);
    } else {
      call.status = 'answered';
      call.answeredAt = now;
    }
  } else if (state === 'ended') {
    call = lastWhere((c) => c.status === 'ringing');
    if (call) {
      call.status = 'missed';
      call.endedAt = now;
    } else {
      call = lastWhere((c) => c.status === 'answered');
      if (!call) return { ok: true, ignored: true };
      call.status = 'ended';
      call.endedAt = now;
      call.duration = Math.round((now - call.answeredAt) / 1000);
    }
  } else if (state === 'missed') {
    call = lastWhere((c) => c.status === 'ringing');
    if (call) {
      call.status = 'missed';
      call.endedAt = now;
    } else {
      call = { id: crypto.randomBytes(6).toString('hex'), number, name, startedAt: now, status: 'missed', endedAt: now };
      calls.push(call);
    }
  }
  // fill in caller details if a later event carries them
  if (call && number && !call.number) call.number = number;
  if (call && name && !call.name) call.name = name;
  save();
  broadcast({ type: 'update', call });
  return { ok: true, call };
}

setInterval(() => {
  const now = Date.now();
  for (const c of calls) {
    if (c.status === 'ringing' && now - c.startedAt > RING_TIMEOUT_MS) {
      c.status = 'missed';
      c.endedAt = now;
      save();
      broadcast({ type: 'update', call: c });
    }
  }
}, 5000);

setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (d) => { data += d; if (data.length > 10000) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', () => resolve(''));
  });
}

function parseBody(raw, contentType) {
  if (!raw) return {};
  if ((contentType || '').includes('json')) { try { return JSON.parse(raw); } catch (e) { return {}; } }
  const out = {};
  for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
  if (!Object.keys(out).length) { try { return JSON.parse(raw); } catch (e) { /* ignore */ } }
  return out;
}

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type || 'application/json', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const route = u.pathname;

  if (route === '/' || route === '/index.html') {
    return fs.readFile(path.join(__dirname, 'index.html'), (err, buf) => {
      if (err) return send(res, 500, 'index.html missing', 'text/plain');
      send(res, 200, buf, 'text/html; charset=utf-8');
    });
  }
  if (route === '/health') return send(res, 200, 'ok', 'text/plain');

  if (route === '/api/call') {
    const raw = req.method === 'POST' ? await readBody(req) : '';
    const body = parseBody(raw, req.headers['content-type']);
    const p = Object.assign({}, Object.fromEntries(u.searchParams), body);
    const key = p.token || p.key || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!authOK(key)) return send(res, 401, { ok: false, error: 'bad token' });
    const result = handleEvent(p);
    return send(res, result.ok ? 200 : 400, result);
  }

  if (route === '/api/calls') {
    if (!authOK(u.searchParams.get('key'))) return send(res, 401, { ok: false, error: 'bad key' });
    return send(res, 200, calls.slice().reverse());
  }

  if (route === '/events') {
    if (!authOK(u.searchParams.get('key'))) return send(res, 401, 'bad key', 'text/plain');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    res.write('data: ' + JSON.stringify({ type: 'snapshot', calls: calls.slice().reverse(), now: Date.now() }) + '\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  send(res, 404, 'not found', 'text/plain');
});

server.listen(PORT, () => console.log('Call tracker running on port ' + PORT));
