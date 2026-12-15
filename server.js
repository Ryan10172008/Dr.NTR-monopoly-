 const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.json({ ok: true }));

const RES = ['food', 'water', 'ore', 'home'];
const CITIES = ['下北澤','台北','首爾','曼谷','新加坡','雪梨','孟買','杜拜','伊斯坦堡','雅典','羅馬','巴黎','倫敦','柏林','阿姆斯特丹','馬德里','里斯本','雷克雅維克','紐約','多倫多','芝加哥','墨西哥城','利馬','聖地牙哥','布宜諾斯艾利斯','里約','開普敦','奈洛比','開羅','耶路撒冷','德黑蘭','喀布爾','德里','加德滿都','仰光','河內'];
const rooms = new Map();

function buildTiles() {
  const tiles = [{ name: '出發機場', type: 'start' }];
  let ci = 0;
  for (let i = 1; i < 40; i++) {
    if (i === 10) tiles.push({ name: '命運航線', type: 'chance' });
    else if (i === 20) tiles.push({ name: '環球市集', type: 'market' });
    else if (i === 30) tiles.push({ name: '海關稅', type: 'tax' });
    else tiles.push({ name: CITIES[ci++], type: 'prop', res: RES[(i - 1) % 4], price: 1200 + Math.floor(i / 4) * 500, owner: -1, level: 1, mort: false });
  }
  return tiles;
}
function code() { let c; do { c = Math.random().toString(36).slice(2, 7).toUpperCase(); } while (rooms.has(c)); return c; }
function pub(room) {
  return { code: room.code, started: room.started, winCash: room.winCash, cur: room.cur, round: room.round, rolled: room.rolled, upgraded: room.upgraded, pending: room.pending, tiles: room.tiles, log: room.log.slice(0, 30),
    players: room.players.map(p => ({ name: p.name, cash: p.cash, pos: p.pos, hero: p.hero, alive: p.alive, res: p.res, connected: p.connected, host: p.host })) };
}
function emit(room) { io.to(room.code).emit('state', pub(room)); }
function log(room, s) { room.log.unshift(s); }
function rent(t) { return Math.round(t.price * 0.15 * [0, 1, 1.8, 2.8, 4][t.level] / 100) * 100; }
function alive(room) { return room.players.filter(p => p.alive); }
function checkWin(room) {
  const rich = room.players.find(p => p.alive && p.cash >= room.winCash);
  const a = alive(room);
  if (room.started && (rich || a.length === 1)) { const w = rich || a[0]; room.pending = { type: 'gameover', msg: `${w.name} 獲勝！現金 $${w.cash.toLocaleString()}` }; log(room, room.pending.msg); return true; }
  return false;
}
function nextTurn(room) {
  if (checkWin(room)) return emit(room);
  let n = room.cur;
  do { n = (n + 1) % room.players.length; if (n === 0) room.round++; } while (!room.players[n].alive);
  room.cur = n; room.rolled = false; room.upgraded = false; room.bought = []; room.doubles = 0; room.pending = null;
  log(room, `輪到 ${room.players[n].name}`); emit(room);
}
function eliminate(room, i, creditor = -1) {
  const p = room.players[i]; p.alive = false;
  room.tiles.forEach(t => { if (t.owner === i) { if (creditor >= 0) { t.owner = creditor; } else { t.owner = -1; t.level = 1; t.mort = false; } } });
  log(room, `${p.name} 破產淘汰`);
  if (!checkWin(room) && i === room.cur) nextTurn(room); else emit(room);
}
function debtCheck(room, creditor = -1) {
  const p = room.players[room.cur];
  if (p.cash >= 0) { room.pending = null; return emit(room); }
  const assets = room.tiles.some(t => t.owner === room.cur && !t.mort);
  if (assets) { room.pending = { type: 'debt', player: room.cur, creditor, msg: `現金不足（$${p.cash.toLocaleString()}），請抵押地產還清，或放棄淘汰。` }; emit(room); }
  else eliminate(room, room.cur, creditor);
}
function land(room) {
  const p = room.players[room.cur], t = room.tiles[p.pos];
  if (t.type === 'chance') {
    const ev = [['環球大獎 +$2,500', () => p.cash += 2500], ['行李遺失 -$1,200', () => p.cash -= 1200], ['補給：食物與水 +2', () => { p.res.food += 2; p.res.water += 2; }], ['礦脈發現：礦物 +3', () => p.res.ore += 3]][Math.floor(Math.random() * 4)];
    ev[1](); log(room, `${p.name} 命運航線：${ev[0]}`); room.pending = { type: 'info', player: room.cur, msg: ev[0] };
  } else if (t.type === 'tax') { p.cash -= 1500; log(room, `${p.name} 繳海關稅 $1,500`); room.pending = { type: 'info', player: room.cur, msg: '繳海關稅 $1,500' }; }
  else if (t.type === 'market') { p.res.food++; p.res.water++; room.pending = { type: 'info', player: room.cur, msg: '環球市集：食物與水各 +1' }; }
  else if (t.type === 'start') { room.pending = { type: 'info', player: room.cur, msg: '停在出發機場，休息一下。' }; }
  else if (t.owner === -1) room.pending = { type: 'buy', player: room.cur, tile: p.pos, msg: `是否以 $${t.price.toLocaleString()} 購買「${t.name}」？` };
  else if (t.owner === room.cur) room.pending = { type: 'info', player: room.cur, msg: `「${t.name}」是你的地產。` };
  else if (t.mort) room.pending = { type: 'info', player: room.cur, msg: `「${t.name}」抵押中，免過路費。` };
  else {
    const r = rent(t); p.cash -= r; room.players[t.owner].cash += r;
    log(room, `${p.name} 在 ${t.name} 付過路費 $${r.toLocaleString()} 給 ${room.players[t.owner].name}`);
    if (p.cash < 0) return debtCheck(room, t.owner);
    const price = Math.round(t.price * 1.5 / 100) * 100;
    room.pending = { type: 'offer', player: room.cur, tile: p.pos, price, msg: `已付過路費 $${r.toLocaleString()}。要出價 $${price.toLocaleString()} 收購「${t.name}」嗎？` };
  }
  emit(room);
}

io.on('connection', socket => {
  let room = null, idx = -1;
  socket.on('create', ({ name, winCash }, cb) => {
    const c = code();
    room = { code: c, started: false, winCash: +winCash || 50000, cur: 0, round: 1, rolled: false, upgraded: false, bought: [], doubles: 0, pending: null, tiles: buildTiles(), log: [], players: [] };
    rooms.set(c, room);
    idx = 0; room.players.push({ id: socket.id, name: name || '玩家 1', cash: 15000, pos: 0, hero: 1, alive: true, connected: true, host: true, res: { food: 3, water: 3, ore: 3, home: 3 } });
    socket.join(c); log(room, `${room.players[0].name} 建立房間 ${c}`); cb({ ok: true, code: c, idx }); emit(room);
  });
  socket.on('join', ({ name, roomCode }, cb) => {
    room = rooms.get(String(roomCode || '').trim().toUpperCase());
    if (!room) return cb({ ok: false, error: '找不到房間，請確認代碼。' });
    const existing = room.players.findIndex(p => p.name === name && !p.connected);
    if (existing >= 0) { idx = existing; room.players[idx].id = socket.id; room.players[idx].connected = true; }
    else {
      if (room.started) return cb({ ok: false, error: '遊戲已開始，無法加入。' });
      if (room.players.length >= 4) return cb({ ok: false, error: '房間已滿（最多4人）。' });
      idx = room.players.length;
      room.players.push({ id: socket.id, name: name || `玩家 ${idx + 1}`, cash: 15000, pos: 0, hero: 1, alive: true, connected: true, host: false, res: { food: 3, water: 3, ore: 3, home: 3 } });
    }
    socket.join(room.code); log(room, `${room.players[idx].name} 加入房間`); cb({ ok: true, code: room.code, idx }); emit(room);
  });
  socket.on('sync', () => { if (room) socket.emit('state', pub(room)); });
  socket.on('start', () => { if (room && idx === 0 && room.players.length >= 2 && !room.started) { room.started = true; log(room, '遊戲開始！'); emit(room); } });
  socket.on('roll', () => {
    if (!room || !room.started || idx !== room.cur || room.rolled || room.pending) return;
    const p = room.players[idx]; room.rolled = true;
    const a = 1 + Math.floor(Math.random() * 6), b = 1 + Math.floor(Math.random() * 6);
    room.dice = [a, b]; log(room, `${p.name} 擲出 ${a}+${b}=${a + b}`);
    if (a === b) { room.doubles++; if (room.doubles >= 3) { p.cash -= 1000; log(room, `${p.name} 連續三次相同點數，罰款 $1,000`); } else room.rolled = false; }
    for (let s = 0; s < a + b; s++) { p.pos = (p.pos + 1) % 40; if (p.pos === 0) { p.cash += 2500; let div = 0; room.tiles.forEach(t => { if (t.owner === idx && !t.mort) { div += 200 * t.level; p.res[t.res]++; } }); p.cash += div; p.res.food = Math.max(0, p.res.food - 1); p.res.water = Math.max(0, p.res.water - 1); log(room, `${p.name} 經過起點，薪水 $2,500 + 股息 $${div.toLocaleString()}，消耗食物與水各1`); } }
    io.to(room.code).emit('dice', [a, b]); land(room);
  });
  socket.on('decision', ({ choice }) => {
    if (!room || !room.pending) return; const pen = room.pending, p = room.players[room.cur];
    if (pen.type === 'buy' && idx === pen.player) { const t = room.tiles[pen.tile]; if (choice === 'yes' && p.cash >= t.price) { p.cash -= t.price; t.owner = idx; room.bought.push(pen.tile); log(room, `${p.name} 買下 ${t.name}`); } room.pending = null; }
    else if (pen.type === 'offer' && idx === pen.player) { if (choice === 'yes') { if (p.cash < pen.price) { room.pending = { type: 'info', player: idx, msg: '現金不足，無法出價。' }; } else room.pending = { type: 'offerReply', player: room.tiles[pen.tile].owner, tile: pen.tile, price: pen.price, from: idx, msg: `${p.name} 出價 $${pen.price.toLocaleString()} 收購「${room.tiles[pen.tile].name}」，接受嗎？` }; } else room.pending = null; }
    else if (pen.type === 'offerReply' && idx === pen.player) { const t = room.tiles[pen.tile]; if (choice === 'yes') { room.players[pen.from].cash -= pen.price; p && 0; room.players[idx].cash += pen.price; t.owner = pen.from; log(room, `${room.players[pen.from].name} 收購 ${t.name}`); } room.pending = null; }
    else if (pen.type === 'info' && idx === pen.player) { room.pending = null; if (p.cash < 0) return debtCheck(room); }
    else if (pen.type === 'debt' && idx === pen.player && choice === 'giveup') return eliminate(room, idx, pen.creditor);
    else return;
    emit(room);
  });
  socket.on('shop', ({ res }) => { if (!room || idx !== room.cur || room.pending) return; const p = room.players[idx]; if (!['food','water','ore'].includes(res) || p.cash < 1000) return; p.cash -= 1000; p.res[res]++; log(room, `${p.name} 商店購買 ${res}`); emit(room); });
  socket.on('hero', () => { if (!room || idx !== room.cur || room.pending) return; const p = room.players[idx], cost = p.hero * 3000; if (p.cash < cost || p.res.ore < p.hero) return; p.cash -= cost; p.res.ore -= p.hero; p.hero++; log(room, `${p.name} 主角升至 Lv.${p.hero}`); emit(room); });
  socket.on('upgrade', ({ tile }) => { if (!room || idx !== room.cur || room.pending || room.upgraded) return; const t = room.tiles[tile], p = room.players[idx]; if (!t || t.owner !== idx || t.mort || t.level >= 4 || room.bought.includes(tile)) return; const cost = Math.round(t.price * [0, .6, 1.1, 1.6][t.level] / 100) * 100; if (p.cash < cost) return; p.cash -= cost; t.level++; room.upgraded = true; log(room, `${p.name} 升級 ${t.name} 至 Lv.${t.level}`); emit(room); });
  socket.on('mortgage', ({ tile }) => { if (!room || idx !== room.cur) return; const t = room.tiles[tile]; if (!t || t.owner !== idx || t.mort) return; t.mort = true; room.players[idx].cash += Math.round(t.price * .6); log(room, `${room.players[idx].name} 抵押 ${t.name}`); if (room.pending?.type === 'debt' && room.players[idx].cash >= 0) room.pending = null; emit(room); });
  socket.on('redeem', ({ tile }) => { if (!room || idx !== room.cur || room.pending) return; const t = room.tiles[tile], cost = Math.round(t.price * .7); if (!t || t.owner !== idx || !t.mort || room.players[idx].cash < cost) return; room.players[idx].cash -= cost; t.mort = false; log(room, `${room.players[idx].name} 贖回 ${t.name}`); emit(room); });
  socket.on('end', () => { if (room && idx === room.cur && room.rolled && !room.pending) nextTurn(room); });
  socket.on('disconnect', () => { if (room && room.players[idx]) { room.players[idx].connected = false; log(room, `${room.players[idx].name} 斷線（可用同名字重連）`); emit(room); } });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Listening on ' + PORT));
