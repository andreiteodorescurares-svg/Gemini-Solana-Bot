'use strict';

// ============================================================================
// GEMINI BOT - motore di trading simulato (paper trading) su Solana
// Node.js 18 o superiore, zero dipendenze: solo http, fs e fetch nativo.
//
// Variabili ambiente:
//   TELEGRAM_TOKEN     token del bot Telegram
//   TELEGRAM_CHAT_ID   chat autorizzata (notifiche e comandi)
//   PORT               porta HTTP (default 8000)
//   STATE_FILE         opzionale, default ./state.json
//   SCAN_MS            opzionale, intervallo di scansione in ms (default 15000)
//
// Avvio: node index.js
// ============================================================================

var fs = require('fs');
var http = require('http');

var TOKEN = String(process.env.TELEGRAM_TOKEN || '').trim();
var CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || '').trim();
var PORT = parseInt(process.env.PORT || '8000', 10);
if (!(PORT > 0)) PORT = 8000;
var STATE_FILE = process.env.STATE_FILE || './state.json';

var CFG = {
  startEquity: 10.0,
  scanMs: parseInt(process.env.SCAN_MS || '15000', 10) || 15000,
  // filtri universo (solo campi reali di DexScreener)
  maxAgeH: 24,
  minLiq: 10000,
  minVol5m: 2000,
  minBuyRatio: 0.55,
  maxCh1: 300,
  minSignals: 1,
  // fallback del rug check (se l'API RugCheck non risponde)
  fbMinLiq: 15000,
  fbMinLiqFdv: 0.02,
  // sizer
  sizePct: 0.30,
  minTradeUsd: 1.0,
  maxPositions: 2,
  // uscite
  hardStopMult: 0.88,
  trailMult: 0.75,
  tp1Mult: 2.0,
  tp1Frac: 0.40,
  tp2Mult: 4.0,
  tp2Frac: 0.30,
  timeStopMs: 25 * 60 * 1000,
  tranche2DelayMs: 30 * 1000,
  // protezioni e backup
  ddStopPct: 30,
  backupMs: 6 * 60 * 60 * 1000
};

var DEX_OK = { raydium: 1, pumpfun: 1, pumpswap: 1, meteora: 1 };
var DEX_LABEL = { raydium: 'Raydium', pumpfun: 'Pump.fun', pumpswap: 'PumpSwap', meteora: 'Meteora' };
var B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
var NL = String.fromCharCode(10);

var state = null;
var tgOffset = 0;
var tgChain = Promise.resolve();
var failStreak = 0;
var cycleCount = 0;
var bootAt = Date.now();
var lastCycle = { at: 0, tokens: 0, cands: 0 };
var rugCache = {};
var rugBlockedUntil = 0;
var lastSaveErr = 0;

// ---------------------------------------------------------------------------
// Utilita
// ---------------------------------------------------------------------------

function has(o, k) {
  return Object.prototype.hasOwnProperty.call(o, k);
}

function num(x) {
  var n = Number(x);
  return isFinite(n) ? n : 0;
}

function round2(x) {
  return Math.round(num(x) * 100) / 100;
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function log(msg) {
  console.log(new Date().toISOString() + ' ' + msg);
}

function money(n) {
  n = num(n);
  return (n < 0 ? '-' : '') + '$' + Math.abs(n).toFixed(2);
}

function smoney(n) {
  n = num(n);
  return (n >= 0 ? '+' : '-') + '$' + Math.abs(n).toFixed(2);
}

function priceFmt(p) {
  p = num(p);
  if (p <= 0) return '$0';
  if (p < 0.00001) return '$' + p.toFixed(8);
  if (p < 0.01) return '$' + p.toFixed(6);
  return '$' + p.toFixed(4);
}

function fmtK(n) {
  n = num(n);
  var s;
  if (n >= 1000000) s = (n / 1000000).toFixed(2) + 'M';
  else if (n >= 1000) s = (n / 1000).toFixed(1) + 'k';
  else s = n.toFixed(0);
  s = s.split('.0k').join('k');
  return '$' + s;
}

function pct(x) {
  return (num(x) * 100).toFixed(0) + '%';
}

function esc(s) {
  return String(s).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;');
}

function fmtDur(ms) {
  var s = Math.max(0, Math.floor(ms / 1000));
  var d = Math.floor(s / 86400);
  var h = Math.floor((s % 86400) / 3600);
  var m = Math.floor((s % 3600) / 60);
  if (d > 0) return d + 'g ' + h + 'h';
  if (h > 0) return h + 'h ' + m + 'm';
  return m + 'm ' + (s % 60) + 's';
}

function trimObj(o, max) {
  var keys = Object.keys(o);
  for (var i = 0; i < keys.length - max; i++) delete o[keys[i]];
}

function isMint(s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) return false;
  for (var i = 0; i < s.length; i++) {
    if (B58.indexOf(s.charAt(i)) < 0) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Stato (persistenza su state.json)
// ---------------------------------------------------------------------------

function freshState() {
  var t = Date.now();
  return {
    runId: String(t) + '-' + Math.random().toString(36).slice(2, 8),
    startedAt: t,
    startEquity: CFG.startEquity,
    cash: CFG.startEquity,
    peakEquity: CFG.startEquity,
    positions: [],
    closed: [],
    wins: 0,
    losses: 0,
    consecutiveLosses: 0,
    paused: false,
    pauseReason: '',
    scanned: 0,
    filtered: 0,
    rugBlocks: 0,
    seen: {},
    used: {},
    reasons: {},
    lastBackup: t,
    tgOffset: 0
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      var saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (saved && typeof saved === 'object' && Array.isArray(saved.positions)) {
        var base = freshState();
        var keys = Object.keys(saved);
        for (var i = 0; i < keys.length; i++) base[keys[i]] = saved[keys[i]];
        log('stato caricato da ' + STATE_FILE);
        return base;
      }
    }
  } catch (e) {
    log('errore lettura stato (' + e.message + '), parto da zero');
  }
  return freshState();
}

function saveState() {
  if (!state) return;
  try {
    if (state.closed.length > 300) state.closed = state.closed.slice(state.closed.length - 300);
    trimObj(state.seen, 3000);
    trimObj(state.used, 1000);
    trimObj(state.reasons, 800);
    var tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) {
    if (Date.now() - lastSaveErr > 600000) {
      lastSaveErr = Date.now();
      log('errore salvataggio stato: ' + e.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Rete: fetch con timeout
// ---------------------------------------------------------------------------

async function fetchJson(url, options, timeoutMs) {
  var opts = {};
  if (options) {
    var ks = Object.keys(options);
    for (var i = 0; i < ks.length; i++) opts[ks[i]] = options[ks[i]];
  }
  var ctl = new AbortController();
  opts.signal = ctl.signal;
  var timer = setTimeout(function () { ctl.abort(); }, timeoutMs || 10000);
  try {
    var res = await fetch(url, opts);
    if (!res.ok) {
      var body = '';
      try { body = String(await res.text()).slice(0, 200); } catch (x) { body = ''; }
      var err = new Error('HTTP ' + res.status);
      err.status = res.status;
      err.body = body;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------

function tgReady() {
  return TOKEN.length > 0 && CHAT_ID.length > 0;
}

async function tgPost(url, bodyObj, timeoutMs) {
  return fetchJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  }, timeoutMs);
}

async function tgSendNow(chatId, text) {
  var body = {
    chat_id: chatId,
    text: String(text).slice(0, 3900),
    parse_mode: 'HTML',
    disable_web_page_preview: true
  };
  for (var attempt = 0; attempt < 2; attempt++) {
    try {
      await tgPost('https://api.telegram.org/bot' + TOKEN + '/sendMessage', body, 15000);
      return;
    } catch (e) {
      if (e.status === 429 && attempt === 0) await sleep(3000);
      else throw e;
    }
  }
}

function tgSend(text) {
  if (!tgReady()) return;
  tgChain = tgChain
    .then(function () { return tgSendNow(CHAT_ID, text); })
    .catch(function (e) { log('errore invio telegram: ' + e.message + (e.body ? ' ' + e.body : '')); });
}

async function tgGetUpdates(offset, timeoutSec) {
  var data = await tgPost('https://api.telegram.org/bot' + TOKEN + '/getUpdates', {
    offset: offset,
    timeout: timeoutSec,
    allowed_updates: ['message']
  }, (timeoutSec + 15) * 1000);
  return data && Array.isArray(data.result) ? data.result : [];
}

async function sendBackup(caption) {
  if (!tgReady()) return false;
  if (typeof FormData === 'undefined' || typeof Blob === 'undefined') {
    log('FormData o Blob non disponibili: backup non inviato');
    return false;
  }
  var stamp = new Date().toISOString().split(':').join('-').split('.')[0];
  var form = new FormData();
  form.append('chat_id', CHAT_ID);
  form.append('caption', caption);
  form.append('document', new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }), 'gemini-bot-state-' + stamp + '.json');
  await fetchJson('https://api.telegram.org/bot' + TOKEN + '/sendDocument', { method: 'POST', body: form }, 30000);
  return true;
}

// ---------------------------------------------------------------------------
// DexScreener: scoperta token e coppie
// ---------------------------------------------------------------------------

function pairRank(p) {
  var id = String(p.dexId || '').toLowerCase();
  var liq = p.liquidity ? num(p.liquidity.usd) : 0;
  return (has(DEX_OK, id) ? 1000000000000 : 0) + liq;
}

// Restituisce una mappa mint -> miglior coppia. I token in portafoglio
// vengono sempre inclusi per aggiornare i prezzi.
async function fetchPairs(extraMints) {
  var results = await Promise.allSettled([
    fetchJson('https://api.dexscreener.com/token-profiles/latest/v1', null, 10000),
    fetchJson('https://api.dexscreener.com/token-boosts/latest/v1', null, 10000),
    fetchJson('https://api.dexscreener.com/token-boosts/top/v1', null, 10000)
  ]);
  var okCount = 0;
  var all = [];
  var want = {};
  function add(mint) {
    if (isMint(mint) && !has(want, mint)) {
      want[mint] = 1;
      all.push(mint);
    }
  }
  for (var e = 0; e < extraMints.length; e++) add(extraMints[e]);
  for (var r = 0; r < results.length; r++) {
    if (results[r].status !== 'fulfilled') continue;
    okCount++;
    var list = results[r].value;
    if (!Array.isArray(list)) continue;
    for (var j = 0; j < list.length; j++) {
      var it = list[j];
      if (it && it.chainId === 'solana') add(it.tokenAddress);
    }
  }
  if (okCount === 0) throw new Error('DexScreener non raggiungibile');
  all = all.slice(0, 90);
  var best = {};
  for (var c = 0; c < all.length; c += 30) {
    var mints = all.slice(c, c + 30).join(',');
    var data = await fetchJson('https://api.dexscreener.com/latest/dex/tokens/' + mints, null, 12000);
    var pairs = data && Array.isArray(data.pairs) ? data.pairs : [];
    for (var k = 0; k < pairs.length; k++) {
      var p = pairs[k];
      if (!p || p.chainId !== 'solana' || !p.baseToken) continue;
      var addr = p.baseToken.address;
      if (!has(want, addr)) continue;
      if (!has(best, addr) || pairRank(p) > pairRank(best[addr])) best[addr] = p;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Metriche e filtri (solo campi realmente forniti da DexScreener)
// ---------------------------------------------------------------------------

function pairMetrics(p, now) {
  var tx = (p.txns && p.txns.m5) ? p.txns.m5 : {};
  var buys = num(tx.buys);
  var sells = num(tx.sells);
  var n = buys + sells;
  var v5 = p.volume ? num(p.volume.m5) : 0;
  var v1 = p.volume ? num(p.volume.h1) : 0;
  var dexId = String(p.dexId || '').toLowerCase();
  var created = num(p.pairCreatedAt);
  return {
    mint: p.baseToken.address,
    ticker: '$' + String(p.baseToken.symbol || 'UNK').toUpperCase().slice(0, 20),
    dexId: dexId,
    dex: has(DEX_LABEL, dexId) ? DEX_LABEL[dexId] : (dexId || 'DEX'),
    ageH: created > 0 ? (now - created) / 3600000 : null,
    liq: p.liquidity ? num(p.liquidity.usd) : 0,
    v5: v5,
    v1: v1,
    buys: buys,
    sells: sells,
    tx: n,
    buyRatio: n > 0 ? buys / n : 0,
    ch1: p.priceChange ? num(p.priceChange.h1) : 0,
    price: num(p.priceUsd),
    fdv: num(p.fdv) || num(p.marketCap),
    spike: v1 > 0 ? v5 / (v1 / 12) : 0
  };
}

function scoreOf(m, nSignals) {
  return nSignals * 100 + Math.min(m.liq, 200000) / 2000 + Math.min(m.v5, 50000) / 1000 + m.buyRatio * 10;
}

function evaluate(m) {
  function no(code, reason) {
    return { ok: false, code: code, reason: reason };
  }
  if (!has(DEX_OK, m.dexId)) return no('DEX', 'DEX ' + (m.dexId || '?') + ' non supportato (solo Raydium, Pump.fun, PumpSwap, Meteora)');
  if (!(m.price > 0)) return no('PRICE', 'Prezzo USD mancante o non valido');
  if (m.ageH !== null && m.ageH > CFG.maxAgeH) return no('AGE', 'Eta ' + m.ageH.toFixed(1) + 'h > ' + CFG.maxAgeH + 'h');
  if (m.liq < CFG.minLiq) return no('LIQ', 'Liquidita ' + fmtK(m.liq) + ' < ' + fmtK(CFG.minLiq));
  if (m.v5 < CFG.minVol5m) return no('VOL', 'Volume 5m ' + fmtK(m.v5) + ' < ' + fmtK(CFG.minVol5m));
  if (!(m.buyRatio > CFG.minBuyRatio)) {
    return no('BUY', 'Buy ratio ' + pct(m.buyRatio) + ' <= ' + pct(CFG.minBuyRatio) + ' (' + m.buys + 'B/' + m.sells + 'S in 5m)');
  }
  if (m.ch1 >= CFG.maxCh1) return no('CHASE', 'Variazione 1h +' + m.ch1.toFixed(0) + '% >= +' + CFG.maxCh1 + '% (anti-chase)');
  var sig = [];
  if (m.spike >= 2) sig.push('VolSpike ' + m.spike.toFixed(1) + 'x');
  if (m.buyRatio > 0.7) sig.push('BuyRatio ' + pct(m.buyRatio));
  if (m.tx >= 30) sig.push('TxnFlow ' + m.tx + '/5m');
  if (m.ch1 > 10) sig.push('1hMomentum +' + m.ch1.toFixed(0) + '%');
  if (sig.length < CFG.minSignals) {
    return no('SIGNAL', 'Nessun segnale scanner: spike ' + m.spike.toFixed(1) + 'x < 2x, buy ' + pct(m.buyRatio) +
      ' <= 70%, tx ' + m.tx + ' < 30, 1h ' + m.ch1.toFixed(0) + '% <= 10%');
  }
  return { ok: true, signals: sig, score: scoreOf(m, sig.length) };
}

// ---------------------------------------------------------------------------
// Rug check: API RugCheck.xyz, con fallback su liquidita e liquidita/FDV
// ---------------------------------------------------------------------------

function fallbackRug(m, why) {
  var ratio = m.fdv > 0 ? m.liq / m.fdv : null;
  var tag = 'RugCheck non disponibile (' + why + ') - fallback metriche';
  if (m.liq < CFG.fbMinLiq) {
    return { pass: false, src: 'Fallback', reason: 'RUG CHECK FAIL - ' + tag + ': liquidita ' + fmtK(m.liq) + ' < ' + fmtK(CFG.fbMinLiq) };
  }
  if (ratio !== null && ratio < CFG.fbMinLiqFdv) {
    return { pass: false, src: 'Fallback', reason: 'RUG CHECK FAIL - ' + tag + ': liq/FDV ' + (ratio * 100).toFixed(2) + '% < ' + (CFG.fbMinLiqFdv * 100).toFixed(0) + '%' };
  }
  return {
    pass: true,
    src: 'Fallback',
    reason: tag + ' OK: liq ' + fmtK(m.liq) + ', liq/FDV ' + (ratio === null ? 'n/d' : (ratio * 100).toFixed(1) + '%')
  };
}

async function checkRug(m) {
  var mint = m.mint;
  var hit = rugCache[mint];
  if (hit && Date.now() - hit.t < 600000) return hit.res;
  var why = 'API in pausa dopo errore';
  if (Date.now() >= rugBlockedUntil) {
    try {
      var rep = await fetchJson('https://api.rugcheck.xyz/v1/tokens/' + mint + '/report/summary', null, 7000);
      var risks = rep && Array.isArray(rep.risks) ? rep.risks : [];
      var danger = [];
      for (var i = 0; i < risks.length; i++) {
        if (risks[i] && String(risks[i].level).toLowerCase() === 'danger') danger.push(String(risks[i].name || 'danger'));
      }
      var score = 'n/d';
      if (rep && rep.score_normalised !== undefined && rep.score_normalised !== null) score = rep.score_normalised;
      else if (rep && rep.score !== undefined && rep.score !== null) score = rep.score;
      var res;
      if (danger.length > 0) {
        res = {
          pass: false,
          src: 'RugCheck',
          reason: 'RUG CHECK FAIL (RugCheck score ' + score + '): ' + danger.slice(0, 3).join(', ') + (danger.length > 3 ? ' +' + (danger.length - 3) : '')
        };
      } else {
        res = { pass: true, src: 'RugCheck', reason: 'RugCheck PASS (score ' + score + ', ' + risks.length + ' flag non critici)' };
      }
      rugCache[mint] = { t: Date.now(), res: res };
      trimObj(rugCache, 300);
      return res;
    } catch (e) {
      why = e.name === 'AbortError' ? 'timeout' : (e.message || 'rete');
      if (e.status !== 404) rugBlockedUntil = Date.now() + 120000;
    }
  }
  return fallbackRug(m, why);
}

// ---------------------------------------------------------------------------
// Trading simulato: equity, sizer, entrate e uscite
// ---------------------------------------------------------------------------

function totalEquity() {
  var v = state.cash;
  for (var i = 0; i < state.positions.length; i++) {
    v += state.positions[i].tokens * state.positions[i].currentPrice;
  }
  return round2(v);
}

function pendingTranche2() {
  var s = 0;
  for (var i = 0; i < state.positions.length; i++) {
    if (state.positions[i].tranche2Pending) s += state.positions[i].tranche2Usd;
  }
  return s;
}

function findPosition(mint) {
  for (var i = 0; i < state.positions.length; i++) {
    if (state.positions[i].mint === mint) return state.positions[i];
  }
  return null;
}

// Scarto con motivo esatto; lo stesso motivo sulla stessa coppia non si ripete
function discard(key, ticker, code, reason, isRug) {
  if (state.reasons[key] === code) return;
  state.reasons[key] = code;
  trimObj(state.reasons, 800);
  state.filtered++;
  if (isRug) state.rugBlocks++;
  log('FILTERED ' + ticker + ' [' + code + '] ' + reason);
}

function openPosition(cand, rug) {
  var m = cand.m;
  var alloc = CFG.sizePct;
  if (state.consecutiveLosses >= 2) alloc = alloc / 2;
  var free = round2(state.cash - pendingTranche2());
  var target = round2(Math.min(free, totalEquity() * alloc));
  if (target < CFG.minTradeUsd) {
    discard(cand.key, m.ticker, 'CASH', 'Cassa libera ' + money(free) + ' insufficiente (minimo ' + money(CFG.minTradeUsd) + ')', false);
    return false;
  }
  var slip = 0.004 + Math.random() * 0.018;
  var t1 = round2(target * 0.5);
  var t2 = round2(target - t1);
  var fill = m.price * (1 + slip);
  state.cash = round2(state.cash - t1);
  var pos = {
    id: 'p' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    mint: m.mint,
    ticker: m.ticker,
    dex: m.dex,
    openedAt: Date.now(),
    entryPrice: fill,
    currentPrice: fill,
    highPrice: fill,
    plannedUsd: target,
    investedUsd: t1,
    tranche2Usd: t2,
    tranche2Pending: t2 > 0,
    tokens: t1 / fill,
    tokensBought: t1 / fill,
    realizedUsd: 0,
    tp1: false,
    tp2: false,
    signals: cand.a.signals
  };
  state.positions.push(pos);
  state.used[m.mint] = Date.now();
  trimObj(state.used, 1000);
  log('ENTER ' + m.ticker + ' ' + money(t1) + ' di ' + money(target) + ' @ ' + priceFmt(fill));
  tgSend('<b>ENTER</b> ' + esc(m.ticker) + ' (' + esc(m.dex) + ')' + NL +
    'Split 1/2: ' + money(t1) + ' di ' + money(target) + ' (' + pct(alloc) + ' equity) @ ' + priceFmt(fill) +
    ' [slip ' + (slip * 100).toFixed(2) + '%]' + NL +
    'Liq ' + fmtK(m.liq) + ' | Vol5m ' + fmtK(m.v5) + ' | Buy ' + pct(m.buyRatio) + ' | 1h ' + (m.ch1 >= 0 ? '+' : '') + m.ch1.toFixed(0) + '%' + NL +
    'Segnali: ' + esc(cand.a.signals.join(', ')) + NL +
    esc(rug.reason) + NL +
    'Equity ' + money(totalEquity()) + ' | Cassa ' + money(state.cash) + NL +
    '<code>' + esc(m.mint) + '</code>');
  return true;
}

function fillTranche2(pos) {
  pos.tranche2Pending = false;
  if (state.cash < pos.tranche2Usd) {
    pos.plannedUsd = round2(pos.plannedUsd - pos.tranche2Usd);
    return;
  }
  var slip = 0.003 + Math.random() * 0.015;
  var fill = pos.currentPrice * (1 + slip);
  var bought = pos.tranche2Usd / fill;
  state.cash = round2(state.cash - pos.tranche2Usd);
  pos.tokens += bought;
  pos.tokensBought += bought;
  pos.investedUsd = round2(pos.investedUsd + pos.tranche2Usd);
  log('ENTER ' + pos.ticker + ' split 2/2 ' + money(pos.tranche2Usd) + ' @ ' + priceFmt(fill));
  tgSend('<b>ENTER</b> ' + esc(pos.ticker) + ' - split 2/2' + NL +
    money(pos.tranche2Usd) + ' @ ' + priceFmt(fill) + ' [slip ' + (slip * 100).toFixed(2) + '%]' + NL +
    'Posizione completa: ' + money(pos.plannedUsd) + ' | Equity ' + money(totalEquity()) + ' | Cassa ' + money(state.cash));
}

function partialSell(pos, frac, label) {
  var sell = Math.min(pos.tokens, pos.tokensBought * frac);
  if (!(sell > 0)) return;
  var proceeds = round2(sell * pos.currentPrice);
  pos.tokens -= sell;
  pos.realizedUsd = round2(pos.realizedUsd + proceeds);
  state.cash = round2(state.cash + proceeds);
  var mult = pos.currentPrice / pos.entryPrice;
  log('TP ' + pos.ticker + ' ' + label + ' incasso ' + money(proceeds));
  tgSend('<b>TP</b> ' + esc(pos.ticker) + ' - ' + esc(label) + NL +
    'Venduto ' + (frac * 100).toFixed(0) + '% della posizione per ' + money(proceeds) + ' @ ' + priceFmt(pos.currentPrice) +
    ' (' + mult.toFixed(2) + 'x)' + NL +
    'Residuo ' + (pos.tokens / pos.tokensBought * 100).toFixed(0) + '% | Equity ' + money(totalEquity()));
}

function closePosition(pos, reason) {
  var idx = state.positions.indexOf(pos);
  if (idx === -1) return;
  state.positions.splice(idx, 1);
  var proceeds = round2(pos.tokens * pos.currentPrice);
  state.cash = round2(state.cash + proceeds);
  var returned = round2(pos.realizedUsd + proceeds);
  var invested = round2(pos.investedUsd);
  var net = round2(returned - invested);
  var pnlPct = invested > 0 ? net / invested * 100 : 0;
  if (net >= 0) {
    state.wins++;
    state.consecutiveLosses = 0;
  } else {
    state.losses++;
    state.consecutiveLosses++;
  }
  state.closed.push({ ticker: pos.ticker, mint: pos.mint, net: net, pnlPct: round2(pnlPct), invested: invested, reason: reason, at: Date.now() });
  var eq = totalEquity();
  if (eq > state.peakEquity) state.peakEquity = eq;
  log('EXIT ' + pos.ticker + ' ' + reason + ' netto ' + smoney(net));
  tgSend('<b>EXIT</b> ' + esc(pos.ticker) + ' - ' + esc(reason) + NL +
    'Netto ' + smoney(net) + ' (' + (pnlPct >= 0 ? '+' : '') + pnlPct.toFixed(1) + '%) @ ' + priceFmt(pos.currentPrice) + NL +
    'Incassato ' + money(returned) + ' su ' + money(invested) + ' investiti' + NL +
    'Equity ' + money(eq) + ' | Cassa ' + money(state.cash) + ' | Chiusi ' + (state.wins + state.losses) +
    ' (' + state.wins + 'W/' + state.losses + 'L)');
}

function managePositions(prices) {
  var now = Date.now();
  var list = state.positions.slice();
  for (var i = 0; i < list.length; i++) {
    var pos = list[i];
    var px = prices[pos.mint];
    if (px > 0) {
      pos.currentPrice = px;
      if (px > pos.highPrice) pos.highPrice = px;
    }
    if (pos.tranche2Pending && now - pos.openedAt >= CFG.tranche2DelayMs) fillTranche2(pos);
    var mult = pos.currentPrice / pos.entryPrice;
    if (mult <= CFG.hardStopMult) {
      closePosition(pos, 'HARD STOP (-12%)');
      continue;
    }
    if (pos.tp1 && pos.tp2 && pos.currentPrice <= pos.highPrice * CFG.trailMult) {
      closePosition(pos, 'TRAILING STOP (-25% dal picco)');
      continue;
    }
    var acted = false;
    if (mult >= CFG.tp1Mult && !pos.tp1) {
      partialSell(pos, CFG.tp1Frac, 'TP 2x (40%)');
      pos.tp1 = true;
      acted = true;
    }
    if (mult >= CFG.tp2Mult && !pos.tp2) {
      partialSell(pos, CFG.tp2Frac, 'TP 4x (30%)');
      pos.tp2 = true;
      acted = true;
    }
    if (!acted && now - pos.openedAt >= CFG.timeStopMs) closePosition(pos, 'TIME STOP (25m)');
  }
}

function checkDrawdown() {
  var eq = totalEquity();
  if (eq > state.peakEquity) state.peakEquity = eq;
  var dd = state.peakEquity > 0 ? (eq - state.peakEquity) / state.peakEquity * 100 : 0;
  if (dd <= -CFG.ddStopPct && !state.paused) {
    state.paused = true;
    state.pauseReason = 'Drawdown ' + dd.toFixed(1) + '% dal picco ' + money(state.peakEquity) + ' (limite -' + CFG.ddStopPct + '%)';
    log('STOP DRAWDOWN: ' + state.pauseReason);
    tgSend('<b>STOP DRAWDOWN</b>' + NL + esc(state.pauseReason) + NL +
      'Nuovi ingressi in pausa fino a /reset. Le posizioni aperte restano gestite (TP e stop).');
  }
}

// ---------------------------------------------------------------------------
// Scansione e ciclo principale
// ---------------------------------------------------------------------------

async function scan(pairs, runId) {
  var now = Date.now();
  var cands = [];
  var mints = Object.keys(pairs);
  for (var i = 0; i < mints.length; i++) {
    var mint = mints[i];
    if (findPosition(mint)) continue;
    var p = pairs[mint];
    var key = isMint(p.pairAddress) ? p.pairAddress : mint;
    var m = pairMetrics(p, now);
    if (!has(state.seen, key)) {
      state.seen[key] = 1;
      state.scanned++;
    }
    var a = evaluate(m);
    if (!a.ok) {
      discard(key, m.ticker, a.code, a.reason, false);
      continue;
    }
    cands.push({ key: key, m: m, a: a });
  }
  trimObj(state.seen, 3000);
  cands.sort(function (x, y) { return y.a.score - x.a.score; });
  if (state.positions.length >= CFG.maxPositions) {
    for (var s = 0; s < cands.length && s < 3; s++) {
      discard(cands[s].key, cands[s].m.ticker, 'SLOTS', 'Segnali [' + cands[s].a.signals.join(', ') + '] OK ma slot pieni (' +
        CFG.maxPositions + '/' + CFG.maxPositions + ')', false);
    }
    return cands.length;
  }
  for (var c = 0; c < cands.length; c++) {
    if (state.positions.length >= CFG.maxPositions) break;
    var cand = cands[c];
    if (has(state.used, cand.m.mint)) {
      discard(cand.key, cand.m.ticker, 'USED', 'Gia tradato in questa sessione (nessun re-entry)', false);
      continue;
    }
    var rug = await checkRug(cand.m);
    if (state.runId !== runId) return cands.length;
    if (!rug.pass) {
      discard(cand.key, cand.m.ticker, 'RUG', rug.reason, true);
      continue;
    }
    openPosition(cand, rug);
  }
  return cands.length;
}

async function cycle() {
  var runId = state.runId;
  var held = [];
  for (var i = 0; i < state.positions.length; i++) held.push(state.positions[i].mint);
  var pairs = await fetchPairs(held);
  if (state.runId !== runId) return;
  var prices = {};
  var mints = Object.keys(pairs);
  for (var j = 0; j < mints.length; j++) {
    var px = num(pairs[mints[j]].priceUsd);
    if (px > 0) prices[mints[j]] = px;
  }
  managePositions(prices);
  checkDrawdown();
  var cands = 0;
  if (!state.paused) cands = await scan(pairs, runId);
  if (state.runId !== runId) return;
  checkDrawdown();
  lastCycle = { at: Date.now(), tokens: mints.length, cands: cands };
  cycleCount++;
  if (cycleCount % 4 === 1) {
    log('ciclo ok: token ' + mints.length + ', candidati ' + cands + ', posizioni ' + state.positions.length + ', equity ' + money(totalEquity()));
  }
  saveState();
}

async function scanLoop() {
  while (true) {
    var t0 = Date.now();
    try {
      await cycle();
      failStreak = 0;
    } catch (e) {
      failStreak++;
      log('errore ciclo (' + failStreak + '): ' + e.message);
      if (failStreak === 20) {
        tgSend('<b>ATTENZIONE</b> 20 cicli consecutivi falliti: ' + esc(e.message));
      }
      try {
        // anche senza dati nuovi applica i time stop alle posizioni aperte
        managePositions({});
        saveState();
      } catch (x) {
        log('errore gestione posizioni: ' + x.message);
      }
    }
    await sleep(Math.max(1000, CFG.scanMs - (Date.now() - t0)));
  }
}

// ---------------------------------------------------------------------------
// Comandi Telegram
// ---------------------------------------------------------------------------

function helpText() {
  return '<b>Gemini Bot</b> - paper trading Solana 24/7' + NL +
    'Comandi:' + NL +
    '/status - stato, equity e posizioni aperte' + NL +
    '/backup - invia il file di stato (state.json)' + NL +
    '/reset - azzera tutto e riparte da ' + money(CFG.startEquity) + ' (invia prima un backup)';
}

function statusText() {
  var now = Date.now();
  var eq = totalEquity();
  var pnl = round2(eq - state.startEquity);
  var pnlPct = state.startEquity > 0 ? pnl / state.startEquity * 100 : 0;
  var dd = state.peakEquity > 0 ? Math.min(0, (eq - state.peakEquity) / state.peakEquity * 100) : 0;
  var closedN = state.wins + state.losses;
  var wr = closedN > 0 ? (state.wins / closedN * 100).toFixed(0) : '0';
  var lines = [];
  lines.push('<b>STATUS</b> ' + (state.paused ? 'IN PAUSA (' + esc(state.pauseReason) + ')' : 'ATTIVO'));
  lines.push('Equity: <b>' + money(eq) + '</b> (' + smoney(pnl) + ', ' + (pnlPct >= 0 ? '+' : '') + pnlPct.toFixed(1) + '%)');
  lines.push('Cassa: ' + money(state.cash) + ' | Picco: ' + money(state.peakEquity) + ' | Drawdown: ' + dd.toFixed(1) + '%');
  lines.push('Posizioni aperte: ' + state.positions.length + '/' + CFG.maxPositions);
  for (var i = 0; i < state.positions.length; i++) {
    var p = state.positions[i];
    var live = p.realizedUsd + p.tokens * p.currentPrice - p.investedUsd;
    lines.push(' - ' + esc(p.ticker) + ' ' + (p.currentPrice / p.entryPrice).toFixed(2) + 'x, PnL ' + smoney(live) + ', aperta da ' + fmtDur(now - p.openedAt));
  }
  lines.push('Trade chiusi: ' + closedN + ' (' + state.wins + 'W / ' + state.losses + 'L, ' + wr + '%) | Loss consecutive: ' + state.consecutiveLosses);
  lines.push('Scansionati: ' + state.scanned + ' | Scartati: ' + state.filtered + ' | Rug bloccati: ' + state.rugBlocks);
  lines.push('Ultimo ciclo: ' + (lastCycle.at ? fmtDur(now - lastCycle.at) + ' fa' : 'mai') + ' | Uptime: ' + fmtDur(now - bootAt));
  return lines.join(NL);
}

async function handleUpdate(u) {
  var msg = u && u.message;
  if (!msg || !msg.chat || typeof msg.text !== 'string') return;
  var chatId = String(msg.chat.id);
  var cmd = msg.text.trim().split(' ')[0].split('@')[0].toLowerCase();
  if (cmd.charAt(0) !== '/') return;
  if (CHAT_ID.length === 0) {
    if (cmd === '/start') {
      await tgSendNow(chatId, 'TELEGRAM_CHAT_ID non configurato. Il chat id di questa chat e: <code>' + esc(chatId) + '</code>' + NL +
        'Impostalo come variabile ambiente e riavvia il bot.');
    }
    return;
  }
  if (chatId !== CHAT_ID) {
    log('messaggio ignorato da chat non autorizzata');
    return;
  }
  if (cmd === '/start') {
    tgSend(helpText());
  } else if (cmd === '/status') {
    tgSend(statusText());
  } else if (cmd === '/backup') {
    try {
      await sendBackup('Backup manuale - equity ' + money(totalEquity()));
    } catch (e) {
      tgSend('Backup fallito: ' + esc(e.message));
    }
  } else if (cmd === '/reset') {
    try {
      await sendBackup('Backup automatico prima del reset');
    } catch (e) {
      log('backup pre-reset fallito: ' + e.message);
    }
    state = freshState();
    state.tgOffset = tgOffset;
    rugCache = {};
    rugBlockedUntil = 0;
    saveState();
    log('RESET eseguito da Telegram');
    tgSend('<b>RESET</b> eseguito. Equity ' + money(state.cash) + ', nessuna posizione aperta, contatori azzerati.');
  } else {
    tgSend('Comando non riconosciuto. Usa /start per la lista dei comandi.');
  }
}

async function skipBacklog() {
  if (tgOffset > 0) return;
  try {
    var list = await tgGetUpdates(-1, 0);
    if (list.length > 0) {
      tgOffset = list[list.length - 1].update_id + 1;
      state.tgOffset = tgOffset;
      saveState();
      log('messaggi Telegram arretrati ignorati (offset ' + tgOffset + ')');
    }
  } catch (e) {
    log('errore skipBacklog: ' + e.message);
  }
}

async function tgLoop() {
  if (!TOKEN) return;
  await skipBacklog();
  while (true) {
    try {
      var list = await tgGetUpdates(tgOffset, 25);
      for (var i = 0; i < list.length; i++) {
        var u = list[i];
        tgOffset = u.update_id + 1;
        state.tgOffset = tgOffset;
        try {
          await handleUpdate(u);
        } catch (e) {
          log('errore comando telegram: ' + e.message);
        }
      }
      if (list.length > 0) saveState();
    } catch (e) {
      log('errore getUpdates: ' + e.message + (e.body ? ' ' + e.body : ''));
      await sleep(e.status === 401 ? 60000 : 5000);
    }
  }
}

async function checkBackup() {
  if (!tgReady() || !state) return;
  if (Date.now() - num(state.lastBackup) < CFG.backupMs) return;
  state.lastBackup = Date.now();
  saveState();
  try {
    await sendBackup('Backup automatico (6h) - equity ' + money(totalEquity()));
  } catch (e) {
    log('errore backup automatico: ' + e.message);
    state.lastBackup = Date.now() - CFG.backupMs + 10 * 60 * 1000;
  }
}

// ---------------------------------------------------------------------------
// Server HTTP (health check) e avvio
// ---------------------------------------------------------------------------

function startServer() {
  var server = http.createServer(function (req, res) {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
  });
  server.on('error', function (e) {
    log('errore server http: ' + e.message);
    process.exit(1);
  });
  server.listen(PORT, '0.0.0.0', function () {
    log('server HTTP in ascolto sulla porta ' + PORT);
  });
  return server;
}

function shutdown(signal) {
  log('ricevuto ' + signal + ', salvo lo stato e chiudo');
  saveState();
  process.exit(0);
}

function main() {
  if (typeof fetch !== 'function') {
    console.error('Serve Node.js 18 o superiore (fetch nativo non disponibile).');
    process.exit(1);
  }
  state = loadState();
  tgOffset = num(state.tgOffset);
  startServer();
  process.on('SIGTERM', function () { shutdown('SIGTERM'); });
  process.on('SIGINT', function () { shutdown('SIGINT'); });
  process.on('unhandledRejection', function (r) {
    log('unhandledRejection: ' + (r && r.message ? r.message : String(r)));
  });
  process.on('uncaughtException', function (e) {
    log('uncaughtException: ' + e.message);
  });
  log('Gemini Bot avviato. Equity ' + money(totalEquity()) + ', posizioni aperte ' + state.positions.length);
  if (tgReady()) {
    tgSend('<b>Gemini Bot avviato</b>' + NL + 'Equity ' + money(totalEquity()) + ' | posizioni aperte ' + state.positions.length + NL +
      'Comandi: /status /backup /reset');
  } else {
    log('ATTENZIONE: TELEGRAM_TOKEN o TELEGRAM_CHAT_ID mancanti, notifiche e comandi disattivati');
  }
  setInterval(checkBackup, 60 * 1000);
  tgLoop();
  scanLoop();
}

if (require.main === module) {
  main();
} else {
  module.exports = {
    cycle: cycle,
    handleUpdate: handleUpdate,
    managePositions: managePositions,
    freshState: freshState,
    getState: function () { return state; },
    setState: function (s) { state = s; },
    startServer: startServer,
    CFG: CFG
  };
}
