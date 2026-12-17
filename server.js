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
    if ([6,16,26,36].includes(i)) tiles.push({ name: '機會', type: 'chance' });
    else if ([3,13,23,33].includes(i)) tiles.push({ name: '命運', type: 'fate' });
    else if (i === 20) tiles.push({ name: '拉斯維加斯賭場', type: 'casino' });
    else if (i === 30) tiles.push({ name: '監獄', type: 'prison' });
    else tiles.push({ name: CITIES[ci++], type: 'prop', res: RES[(i - 1) % 4], price: Math.round((1500 + Math.floor(i / 4) * 330) / 100) * 100, owner: -1, level: 1, mort: false });
  }
  return tiles;
}
function code() { let c; do { c = Math.random().toString(36).slice(2, 7).toUpperCase(); } while (rooms.has(c)); return c; }
function pub(room) {
  return { code: room.code, started: room.started, winCash: room.winCash, quick: !!room.quick, maxRounds: room.maxRounds||0, paused: !!room.paused, cur: room.cur, round: room.round, rolled: room.rolled, upgraded: room.upgraded, pending: room.pending, notice: room.notice||'', tiles: room.tiles, log: room.log.slice(0, 30),
    players: room.players.map(p => ({ name: p.name, cash: p.cash, pos: p.pos, hero: p.hero, alive: p.alive, res: p.res, connected: p.connected, host: p.host, shield: p.shield||0, freeBuy: p.freeBuy||0, freeUpgrade: p.freeUpgrade||0, negPositive: !!p.negPositive, skip: p.skip||0 })) };
}
function emit(room) { io.to(room.code).emit('state', pub(room)); }
function log(room, s) { room.log.unshift(s); }
function rent(t) { return Math.round(t.price * 0.15 * [0, 1, 1.8, 2.8, 4][t.level] / 100) * 100; }
function alive(room) { return room.players.filter(p => p.alive); }
function ranking(room){ return room.players.map((p,i)=>({name:p.name,cash:p.cash,alive:p.alive,props:room.tiles.filter(t=>t.owner===i).length})).sort((a,b)=>(b.alive-a.alive)||(b.cash-a.cash)); }
function checkWin(room) {
  if (room.started && room.maxRounds && room.round > room.maxRounds) { const w = alive(room).sort((x,y)=>y.cash-x.cash)[0]; room.pending = { type: 'gameover', ranking: ranking(room), msg: `${room.maxRounds}回合結束，${w.name} 現金最多獲勝！$${w.cash.toLocaleString()}` }; log(room, room.pending.msg); return true; }
  const rich = room.players.find(p => p.alive && p.cash >= room.winCash);
  const a = alive(room);
  if (room.started && (rich || a.length === 1)) { const w = rich || a[0]; room.pending = { type: 'gameover', ranking: ranking(room), msg: `${w.name} 獲勝！現金 $${w.cash.toLocaleString()}` }; log(room, room.pending.msg); return true; }
  return false;
}
function armTimer(room){ clearTimeout(room.timer); if(!room.started)return; const cur=room.cur; room.timer=setTimeout(()=>{ if(room.started&&room.cur===cur&&room.pending?.type!=='gameover'){ log(room,`${room.players[cur].name} 超過60秒未行動，自動結束回合`); room.pending=null; room.rolled=true; nextTurn(room);} },60000); }
function nextTurn(room) {
  if (checkWin(room)) return emit(room);
  let n = room.cur;
  while (true) { n = (n + 1) % room.players.length; if (n === 0) room.round++; const q = room.players[n]; if (!q.alive) continue; if (q.skip > 0) { q.skip--; log(room, `${q.name} 在監獄暫停一回合`); continue; } break; }
  if (checkWin(room)) return emit(room); room.cur = n; room.rolled = false; room.upgraded = false; room.bought = []; room.doubles = 0; room.pending = null;
  log(room, `輪到 ${room.players[n].name}`); armTimer(room); emit(room);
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

function shieldUse(room,p){ if(p.shield>0){p.shield--; log(room,`${p.name} 使用🛡️護盾抵銷負面效果`); return true;} return false; }
function positiveBlocked(room,p){ if(p.negPositive){p.negPositive=false; log(room,`${p.name} 的正面效果被抵銷`); return true;} return false; }
function settleStart(room){ const p=room.players[room.cur]; const salary=(2000+p.hero*500)+(room.quick?1500:0); p.cash+=salary; let div=0; room.tiles.forEach(t=>{if(t.owner===room.cur&&!t.mort){div+=(room.quick?400:200)*t.level; p.res[t.res]++;}}); p.cash+=div; let bought=[]; ['food','water'].forEach(r=>{ if(p.res[r]>0)p.res[r]--; else {p.cash-=500; bought.push(r==='food'?'食物':'水');} }); const msg=`${p.name} 起點結算：薪水 $${salary.toLocaleString()} + 股息 $${div.toLocaleString()}，消耗食物與水各1${bought.length?`，${bought.join('、')}不足，自動用現金購買 -$${(bought.length*500).toLocaleString()}`:''}`; room.notice=msg; log(room,msg); }
function moveSteps(room,steps){ const p=room.players[room.cur]; for(let i=0;i<steps;i++){p.pos=(p.pos+1)%40; if(p.pos===0)settleStart(room);} }
function makeChoice(room,action,msg,options){ room.pending={type:'choice',player:room.cur,action,msg,options}; }
function info(room,msg){ room.pending={type:'info',player:room.cur,msg}; log(room,msg); }
const CHANCE_NAMES=['隨機獲得一地產×1','骰骰子奇數+3000、偶數-3000','下次正面效果無效','持有地擇一升級×2','你沒機會(ﾟωﾟ)','資產×1.2','直達起點','自由選擇前進1–6步','🛡️下次負面效果減一回','🏛️政府振興補助'];
const FATE_NAMES=['下一次買地免費','全員資產×0.8','傳送門','食物×2/3','水×2/3','礦物×2/3','再抽一次命運','搶奪對方任意地產','任意兩人金錢交換','再骰骰子一次'];
function drawPick(room,kind){ const cards=[1,2,3,4,5,6,7,8,9,10].sort(()=>Math.random()-.5).slice(0,4); room.pendingDraw={kind,cards}; makeChoice(room,kind==='chance'?'chancePick':'fatePick',kind==='chance'?'🎴 機會：選一張卡':'🔮 命運：選一張卡',[0,1,2,3].map(i=>({label:`${kind==='chance'?'🎴':'🔮'} 卡片 ${i+1}`,value:i}))); }
function drawChance(room,card){ const p=room.players[room.cur]; room.notice=`🎴 抽到機會卡：${CHANCE_NAMES[card-1]}`; log(room,`${p.name} 抽機會卡 ${card}`);
 if(card===1){ if(positiveBlocked(room,p))return info(room,'機會：隨機獲得地產×1，但正面效果被抵銷'); const free=room.tiles.map((t,i)=>[t,i]).filter(([t])=>t.type==='prop'&&t.owner===-1).sort(()=>Math.random()-.5).slice(0,1); free.forEach(([t])=>{t.owner=room.cur;t.level=1;t.mort=false;}); return info(room,`機會：免費獲得 ${free.map(([t])=>t.name).join('、')||'無無主地'}`); }
 if(card===2){ return makeChoice(room,'chanceDice','🎲 機會：親自擲一顆骰子，奇數 +$3,000、偶數 -$3,000',[{label:'🎲 擲骰子',value:'roll'}]); }
 if(card===3){ if(shieldUse(room,p))return info(room,'機會：下次正面無效，護盾抵銷'); p.negPositive=true; return info(room,'機會：下次正面效果無效'); }
 if(card===4){ if(positiveBlocked(room,p))return info(room,'機會：地產升級×2，但正面效果被抵銷'); const own=room.tiles.map((t,i)=>[t,i]).filter(([t])=>t.owner===room.cur&&t.level<4); if(!own.length)return info(room,'機會：沒有可升級的地產'); return makeChoice(room,'upgrade2','機會：選一塊地免費連升2級',own.map(([t,i])=>({label:`${t.name} Lv${t.level}`,value:i}))); }
 if(card===5)return info(room,'你沒機會(ﾟωﾟ)');
 if(card===6){ if(positiveBlocked(room,p))return info(room,'機會：資產×1.2，但正面效果被抵銷'); p.cash=Math.round(p.cash*1.2); return info(room,`機會：現金×1.2，變成 $${p.cash.toLocaleString()}`); }
 if(card===7){ p.pos=0; settleStart(room); return info(room,'機會：直達起點並結算'); }
 if(card===8)return makeChoice(room,'steps','機會：自由選擇前進步數',[1,2,3,4,5,6].map(n=>({label:`${n} 步`,value:n})));
 if(card===9){ p.shield=(p.shield||0)+1; return info(room,'機會：獲得🛡️負面減免護盾'); }
 const mort=room.tiles.map((t,i)=>[t,i]).filter(([t])=>t.owner===room.cur&&t.mort);
 if(mort.length)return makeChoice(room,'freeRedeem','政府振興補助：選一塊抵押地免費贖回',mort.map(([t,i])=>({label:t.name,value:i})));
 p.freeUpgrade=(p.freeUpgrade||0)+1; return info(room,'政府振興補助：獲得🆓免費升級券');
}
function drawFate(room,card){ const p=room.players[room.cur]; room.notice=`🔮 抽到命運卡：${FATE_NAMES[card-1]}`; log(room,`${p.name} 抽命運卡 ${card}`);
 if(card===1){ if(positiveBlocked(room,p))return info(room,'命運：下一次買地免費，但正面效果被抵銷'); p.freeBuy=(p.freeBuy||0)+1; return info(room,'命運：獲得🆓免費買地券'); }
 if(card===2){ room.players.forEach(q=>{if(q.alive&&!shieldUse(room,q))q.cash=Math.round(q.cash*.8);}); return info(room,'命運：全員現金×0.8（護盾者免疫）'); }
 if(card>=4&&card<=6){ const res=['food','water','ore'][card-4],label={food:'食物',water:'水',ore:'礦物'}[res]; if(shieldUse(room,p))return info(room,`命運：${label}×2/3，護盾免疫`); p.res[res]=Math.floor(p.res[res]*2/3); return info(room,`命運：${label}變為 ${p.res[res]}`); }
 if(card===3)return makeChoice(room,'teleport','傳送門：選擇要傳送到的格子',room.tiles.map((t,i)=>({label:`${i}. ${t.name}`,value:i})));
 if(card===7){ return drawPick(room,'fate'); }
 if(card===8){ if(positiveBlocked(room,p))return info(room,'命運：搶奪地產，但正面效果被抵銷'); const opts=room.tiles.map((t,i)=>[t,i]).filter(([t])=>t.type==='prop'&&t.owner>=0&&t.owner!==room.cur&&!t.mort); if(!opts.length)return info(room,'命運：沒有可搶奪的地產'); return makeChoice(room,'steal','命運：選一塊對手地產搶過來',opts.map(([t,i])=>({label:`${t.name}（${room.players[t.owner].name} Lv${t.level}）`,value:i}))); }
 if(card===9){ const opts=[]; for(let i=0;i<room.players.length;i++)for(let j=i+1;j<room.players.length;j++)if(room.players[i].alive&&room.players[j].alive)opts.push({label:`${room.players[i].name} ↔ ${room.players[j].name}`,value:`${i}-${j}`}); return makeChoice(room,'swap','命運：選兩位玩家交換現金',opts); }
 if(positiveBlocked(room,p))return info(room,'命運：再骰一次，但正面效果被抵銷'); room.rolled=false; return info(room,'命運：再骰骰子一次');
}

function land(room) {
  const p = room.players[room.cur], t = room.tiles[p.pos];
  if (t.type === 'chance') drawPick(room,'chance');
  else if (t.type === 'fate') drawPick(room,'fate');
  else if (t.type === 'prison') { if (shieldUse(room,p)) info(room,'監獄：護盾抵銷，免暫停'); else { p.skip=(p.skip||0)+1; info(room,'監獄：暫停一回合'); } }
  else if (t.type === 'casino') { const amounts=[500,1000,2000,5000].filter(a=>a<=p.cash); makeChoice(room,'casinoBet','🎰 拉斯維加斯賭場：選擇投注金額，賭一顆骰子奇偶，猜中贏得等額獎金',[...amounts.map(a=>({label:`投注 $${a.toLocaleString()}`,value:a})),{label:'不賭',value:0}]); }
  else if (t.type === 'start') { room.pending = { type: 'info', player: room.cur, msg: '停在出發機場，休息一下。' }; }
  else if (t.owner === -1) room.pending = { type: 'buy', player: room.cur, tile: p.pos, msg: p.freeBuy>0 ? `使用🆓免費買地券買下「${t.name}」？` : `是否以 $${t.price.toLocaleString()} 購買「${t.name}」？` };
  else if (t.owner === room.cur) room.pending = { type: 'info', player: room.cur, msg: `「${t.name}」是你的地產。` };
  else if (t.mort) room.pending = { type: 'info', player: room.cur, msg: `「${t.name}」抵押中，免過路費。` };
  else {
    let r = Math.round(rent(t)*(room.quick?1.5:1)/100)*100; let homeUsed=false; if(p.res.home>0&&r>=500){p.res.home--;r=Math.round(r/2/100)*100;homeUsed=true;} p.cash -= r; room.players[t.owner].cash += r;
    log(room, `${p.name} 在 ${t.name} 付過路費 $${r.toLocaleString()}${homeUsed?'（消耗1住所，租金減半）':''} 給 ${room.players[t.owner].name}`);
    if (p.cash < 0) return debtCheck(room, t.owner);
    const price = Math.round(t.price * 1.5 / 100) * 100;
    room.pending = { type: 'offer', player: room.cur, tile: p.pos, price, msg: `已付過路費 $${r.toLocaleString()}${homeUsed?'（住所抵半）':''}。要出價收購「${t.name}」嗎？可自訂金額，建議 $${price.toLocaleString()}。` };
  }
  emit(room);
}

io.on('connection', socket => {
  let room = null, idx = -1;
  socket.on('create', ({ name, winCash, quick, maxRounds }, cb) => {
    const c = code();
    room = { code: c, started: false, quick: !!quick, maxRounds: +maxRounds||0, winCash: +winCash || 25000, cur: 0, round: 1, rolled: false, upgraded: false, bought: [], doubles: 0, pending: null, tiles: buildTiles(), log: [], players: [] };
    rooms.set(c, room);
    idx = 0; room.players.push({ id: socket.id, name: name || '玩家 1', cash: room.quick?18000:15000, pos: 0, hero: 1, alive: true, connected: true, host: true, res: { food: 3, water: 3, ore: 3, home: 3 }, shield: 0, freeBuy: 0, freeUpgrade: 0, negPositive: false, skip: 0 });
    socket.join(c); log(room, `${room.players[0].name} 建立房間 ${c}`); cb({ ok: true, code: c, idx }); emit(room);
  });
  socket.on('join', ({ name, roomCode }, cb) => {
    room = rooms.get(String(roomCode || '').trim().toUpperCase());
    if (!room) return cb({ ok: false, error: '找不到房間，請確認代碼。' });
    const existing = room.players.findIndex(p => p.name === name);
    if (existing >= 0) { idx = existing; room.players[idx].id = socket.id; room.players[idx].connected = true; }
    else {
      if (room.started) return cb({ ok: false, error: '遊戲已開始，無法加入。' });
      if (room.players.length >= 4) return cb({ ok: false, error: '房間已滿（最多4人）。' });
      idx = room.players.length;
      room.players.push({ id: socket.id, name: name || `玩家 ${idx + 1}`, cash: (room.quick?18000:15000)+(idx===3?1000:0), pos: 0, hero: 1, alive: true, connected: true, host: false, res: { food: 3, water: 3, ore: 3, home: 3 }, shield: 0, freeBuy: 0, freeUpgrade: 0, negPositive: false, skip: 0 });
    }
    socket.join(room.code); log(room, `${room.players[idx].name} 加入房間`); cb({ ok: true, code: room.code, idx }); emit(room);
  });
  socket.on('sync', () => { if (room) socket.emit('state', pub(room)); });
  socket.on('start', () => { if (room && idx === 0 && room.players.length >= 2 && !room.started) { room.started = true; log(room, '遊戲開始！每回合限時60秒'); armTimer(room); emit(room); } });
  socket.on('roll', () => {
    if (!room || !room.started || room.paused || idx !== room.cur || room.rolled || room.pending) return;
    const p = room.players[idx]; room.rolled = true;
    const a = 1 + Math.floor(Math.random() * 6), b = 1 + Math.floor(Math.random() * 6);
    room.dice = [a, b]; log(room, `${p.name} 擲出 ${a}+${b}=${a + b}`);
    if (a === b) { room.doubles++; if (room.doubles >= 3) { p.cash -= 1000; log(room, `${p.name} 連續三次相同點數，罰款 $1,000`); } else room.rolled = false; }
    moveSteps(room, a + b);
    io.to(room.code).emit('dice', [a, b]); land(room);
  });
  socket.on('decision', ({ choice }) => {
    if (!room || room.paused || !room.pending) return; const pen = room.pending, p = room.players[room.cur];
    if (pen.type === 'choice' && idx === pen.player) { const opt = pen.options.find(o => String(o.value) === String(choice)); if (!opt) return; const v = opt.value; room.pending = null;
      if (pen.action === 'chancePick' || pen.action === 'fatePick') { const card=room.pendingDraw.cards[+v]; room.pendingDraw=null; if(pen.action==='chancePick')drawChance(room,card); else drawFate(room,card); }
      else if (pen.action === 'chanceDice') { const d=1+Math.floor(Math.random()*6); io.to(room.code).emit('dice',[d,d]); if(d%2===1){ if(positiveBlocked(room,p))info(room,`🎲 骰出 ${d} 奇數，但正面效果被抵銷`); else {p.cash+=3000; info(room,`🎲 骰出 ${d} 奇數，+$3,000`);} } else if(shieldUse(room,p))info(room,`🎲 骰出 ${d} 偶數，護盾抵銷扣款`); else {p.cash-=3000; info(room,`🎲 骰出 ${d} 偶數，-$3,000`); if(p.cash<0)return debtCheck(room);} }
      else if (pen.action === 'upgrade2') { const t=room.tiles[v]; t.level=Math.min(4,t.level+2); log(room,`${p.name} 的 ${t.name} 免費升至 Lv${t.level}`); }
      else if (pen.action === 'freeRedeem') { room.tiles[v].mort=false; log(room,`${p.name} 免費贖回 ${room.tiles[v].name}`); }
      else if (pen.action === 'steal') { const t=room.tiles[v]; log(room,`${p.name} 搶奪 ${t.name}`); t.owner=idx; }
      else if (pen.action === 'swap') { const [i,j]=String(v).split('-').map(Number); [room.players[i].cash,room.players[j].cash]=[room.players[j].cash,room.players[i].cash]; log(room,`${room.players[i].name} 與 ${room.players[j].name} 交換現金`); }
      else if (pen.action === 'steps') { moveSteps(room,+v); return land(room); }
      else if (pen.action === 'teleport') { p.pos=+v; return land(room); }
      else if (pen.action === 'casinoBet') { if (+v===0) log(room,`${p.name} 在賭場不下注`); else makeChoice(room,'casinoSide',`投注 $${(+v).toLocaleString()}，賭骰子奇數還是偶數？`,[{label:'奇數',value:`${v}-odd`},{label:'偶數',value:`${v}-even`}]); }
      else if (pen.action === 'casinoSide') { const [amt,side]=String(v).split('-'); const bet=+amt,d=1+Math.floor(Math.random()*6),win=(d%2===1)===(side==='odd'); p.cash+=win?bet:-bet; info(room,`🎰 賭場骰出 ${d}，${win?`猜中！贏 $${bet.toLocaleString()}`:`沒中，輸 $${bet.toLocaleString()}`}`); if(p.cash<0)return debtCheck(room); }
    }
    else if (pen.type === 'buy' && idx === pen.player) { const t = room.tiles[pen.tile]; if (choice === 'yes' && (p.freeBuy>0 || p.cash >= t.price)) { if(p.freeBuy>0)p.freeBuy--; else p.cash -= t.price; t.owner = idx; room.bought.push(pen.tile); log(room, `${p.name} 買下 ${t.name}`); } room.pending = null; }
    else if (pen.type === 'offer' && idx === pen.player) { const amt=String(choice).startsWith('offer:')?Math.floor(+String(choice).slice(6)):pen.price; if (choice === 'yes' || String(choice).startsWith('offer:')) { if (!amt||amt<100||p.cash < amt) { room.pending = { type: 'info', player: idx, msg: '出價金額無效或現金不足，無法出價。' }; } else room.pending = { type: 'offerReply', player: room.tiles[pen.tile].owner, tile: pen.tile, price: amt, from: idx, msg: `${p.name} 出價 $${amt.toLocaleString()} 收購「${room.tiles[pen.tile].name}」，接受嗎？` }; } else room.pending = null; }
    else if (pen.type === 'offerReply' && idx === pen.player) { const t = room.tiles[pen.tile]; if (choice === 'yes') { room.players[pen.from].cash -= pen.price; p && 0; room.players[idx].cash += pen.price; t.owner = pen.from; log(room, `${room.players[pen.from].name} 收購 ${t.name}`); } room.pending = null; }
    else if (pen.type === 'info' && idx === pen.player) { room.pending = null; if (p.cash < 0) return debtCheck(room); }
    else if (pen.type === 'debt' && idx === pen.player && choice === 'giveup') return eliminate(room, idx, pen.creditor);
    else return;
    emit(room);
  });
  socket.on('shop', ({ res }) => { if (!room || !room.started || idx !== room.cur || room.pending) return; const p = room.players[idx]; if (!['food','water','ore'].includes(res) || p.cash < 500) return; p.cash -= 500; p.res[res]++; log(room, `${p.name} 商店購買 ${res}`); emit(room); });
  socket.on('hero', () => { if (!room || !room.started || idx !== room.cur || room.pending) return; const p = room.players[idx], cost = p.hero * 3000; if (p.cash < cost || p.res.ore < p.hero) return; p.cash -= cost; p.res.ore -= p.hero; p.hero++; log(room, `${p.name} 主角升至 Lv.${p.hero}`); emit(room); });
  socket.on('upgrade', ({ tile }) => { if (!room || !room.started || idx !== room.cur || room.pending || room.upgraded) return; const t = room.tiles[tile], p = room.players[idx]; if (!t || t.owner !== idx || t.mort || t.level >= 4 || room.bought.includes(tile)) return; let cost = Math.round(t.price * [0, .6, 1.1, 1.6][t.level] / 100) * 100; if (p.freeUpgrade>0){p.freeUpgrade--;cost=0;} if (p.cash < cost) return; p.cash -= cost; t.level++; room.upgraded = true; log(room, `${p.name} 升級 ${t.name} 至 Lv.${t.level}`); emit(room); });
  socket.on('mortgage', ({ tile }) => { if (!room || !room.started || idx !== room.cur) return; const t = room.tiles[tile]; if (!t || t.owner !== idx || t.mort) return; t.mort = true; room.players[idx].cash += Math.round(t.price * .6); log(room, `${room.players[idx].name} 抵押 ${t.name}`); if (room.pending?.type === 'debt' && room.players[idx].cash >= 0) room.pending = null; emit(room); });
  socket.on('redeem', ({ tile }) => { if (!room || !room.started || idx !== room.cur || room.pending) return; const t = room.tiles[tile], cost = Math.round(t.price * .7); if (!t || t.owner !== idx || !t.mort || room.players[idx].cash < cost) return; room.players[idx].cash -= cost; t.mort = false; log(room, `${room.players[idx].name} 贖回 ${t.name}`); emit(room); });
  socket.on('end', () => { if (room && idx === room.cur && room.rolled && !room.pending) nextTurn(room); });
  socket.on('pause', () => { if (!room || !room.started) return; room.paused = !room.paused; if (room.paused) { clearTimeout(room.timer); log(room, `${room.players[idx].name} 暫停遊戲`); } else { log(room, `${room.players[idx].name} 繼續遊戲`); armTimer(room); } emit(room); });
  socket.on('disconnect', () => { if (room && room.players[idx]) { room.players[idx].connected = false; log(room, `${room.players[idx].name} 斷線（可用同名字重連）`); emit(room); } });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Listening on ' + PORT));
