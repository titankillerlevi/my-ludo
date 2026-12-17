// Ludo game server — plain Node.js, no packages needed.
// Serves the game page and relays game state over normal HTTPS requests
// (Server-Sent Events + POST, with polling fallback), which pass through firewalls.
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const rooms = new Map(); // code -> {state, clients:Set(res), seen:Map(uid->time), touched}
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function newCode() {
  for (let i = 0; i < 50; i++) {
    const c = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
    if (!rooms.has(c)) return c;
  }
  return null;
}
function validState(s) {
  return s && typeof s === 'object' && Number.isInteger(s.v) && Array.isArray(s.seats) && s.seats.length === 4 &&
    Array.isArray(s.pc) && s.pc.length === 16 && ['lobby', 'play'].includes(s.phase);
}
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function broadcast(room) {
  const data = 'event: state\ndata: ' + JSON.stringify(room.state) + '\n\n';
  for (const c of room.clients) c.write(data);
}
function update(room, state) { room.state = state; room.touched = Date.now(); broadcast(room); }
function readBody(req) {
  return new Promise((ok, bad) => {
    let b = '';
    req.on('data', d => { b += d; if (b.length > 50000) { bad(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { bad(e); } });
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean); // ['api','rooms',CODE,action]
  try {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
    }
    if (url.pathname === '/api/health') return send(res, 200, { ok: true, rooms: rooms.size });
    if (parts[0] !== 'api' || parts[1] !== 'rooms') return send(res, 404, { error: 'not_found' });

    // create room
    if (parts.length === 2 && req.method === 'POST') {
      const { s } = await readBody(req);
      if (!validState(s)) return send(res, 400, { error: 'bad_state' });
      const code = newCode(); if (!code) return send(res, 503, { error: 'busy' });
      s.v = 1;
      rooms.set(code, { state: s, clients: new Set(), seen: new Map(), touched: Date.now() });
      return send(res, 200, { code, state: s });
    }
    const code = (parts[2] || '').toUpperCase(), room = rooms.get(code), action = parts[3];
    if (!room) return send(res, 404, { error: 'room_not_found' });
    const uid = url.searchParams.get('uid');
    if (uid) room.seen.set(uid, Date.now());

    // live updates (Server-Sent Events)
    if (action === 'events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'
      });
      res.write(':' + ' '.repeat(2048) + '\n\n'); // padding defeats proxy buffering
      res.write('event: state\ndata: ' + JSON.stringify(room.state) + '\n\n');
      room.clients.add(res);
      const ping = setInterval(() => { res.write('event: ping\ndata: 1\n\n'); if (uid) room.seen.set(uid, Date.now()); }, 5000);
      req.on('close', () => { clearInterval(ping); room.clients.delete(res); });
      return;
    }
    // polling fallback
    if (!action && req.method === 'GET') return send(res, 200, { state: room.state });

    // join / rejoin
    if (action === 'join' && req.method === 'POST') {
      const b = await readBody(req), s = room.state;
      const name = String(b.name || 'Player').slice(0, 14);
      if (!b.uid) return send(res, 400, { error: 'bad_request' });
      room.seen.set(b.uid, Date.now());
      if (s.seats.some(x => x.uid === b.uid)) return send(res, 200, { state: s });
      if (s.phase !== 'lobby') return send(res, 200, { state: s, spectator: true });
      const i = s.seats.findIndex(x => x.t === 'h' && !x.uid);
      if (i < 0) return send(res, 403, { error: 'room_full' });
      const ns = JSON.parse(JSON.stringify(s));
      ns.seats[i] = { t: 'h', uid: b.uid, name }; ns.v++;
      update(room, ns);
      return send(res, 200, { state: ns });
    }
    // state change
    if (action === 'state' && req.method === 'POST') {
      const { s } = await readBody(req);
      if (!validState(s)) return send(res, 400, { error: 'bad_state' });
      if (s.v !== room.state.v + 1) return send(res, 409, { error: 'conflict', state: room.state });
      update(room, s);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not_found' });
  } catch (e) {
    return send(res, 400, { error: 'bad_request' });
  }
});

// free lobby seats of players who left; delete idle rooms
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.touched > 6 * 3600e3 && room.clients.size === 0) { rooms.delete(code); continue; }
    const s = room.state;
    if (s.phase !== 'lobby') continue;
    let changed = false; const ns = JSON.parse(JSON.stringify(s));
    ns.seats.forEach((x, i) => {
      if (x.uid && x.uid !== s.host && now - (room.seen.get(x.uid) || 0) > 20000) { ns.seats[i] = { t: 'h', uid: null, name: '' }; changed = true; }
    });
    if (changed) { ns.v++; update(room, ns); }
  }
}, 5000);

server.listen(PORT, () => console.log('Ludo server running on http://localhost:' + PORT));
