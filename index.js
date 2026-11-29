
```javascript
'use strict';

// ============================================================================
// GEMINI BOT - Server Cloud 24/7 & Motore di Paper Trading su Solana
// Node.js 18 o superiore, zero dipendenze esterne: solo http, fs, path e fetch nativo.
//
// Variabili ambiente:
//   TELEGRAM_TOKEN     token del bot Telegram
//   TELEGRAM_CHAT_ID   chat autorizzata (notifiche e comandi)
//   PORT               porta HTTP (default 8000)
//   STATE_FILE         opzionale, default ./state.json
//   SCAN_MS            opzionale, intervallo scansione nuovi token in ms (default 15000)
//   PRICE_CHECK_MS     opzionale, intervallo controllo prezzi posizioni aperte (default 5000)
//
// Avvio: node index.js
// ============================================================================

var fs = require('fs');
var http = require('http');
var path = require('path');

var TOKEN = String(process.env.TELEGRAM_TOKEN || '').trim();
var CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || '').trim();
var PORT = parseInt(process.env.PORT || '8000', 10);
if (!(PORT > 0)) PORT = 8000;
var STATE_FILE = process.env.STATE_FILE || './state.json';
var INDEX_HTML_FILE = path.join(__dirname, 'index.html');

var CFG = {
  startEquity: 10.0,
  scanMs: parseInt(process.env.SCAN_MS || '15000', 10) || 15000,
  priceCheckMs: parseInt(process.env.PRICE_CHECK_MS || '5000', 10) || 5000,
  // filtri universo & anti-falling-knife
  maxAgeH: 24,
  minLiq: 10000,
  minVol5m: 2000,
  minBuyRatio: 0.68,
  maxCh1: 300,
  minSignals: 2,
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
var scanRunning = false;
var priceCheckRunning = false;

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

function formatTimeIt(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch (e) {
    var d = new Date(ts || Date.now());
    return String(d.getHours()).padStart(2, '0') + ':' +
      String(d.getMinutes()).padStart(2, '0') + ':' +
      String(d.getSeconds()).padStart(2, '0');
  }
}

// ---------------------------------------------------------------------------
// Stato (persistenza su state.json + log strutturati)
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
    logs: [],
    equityHistory: [{ at: t, time: formatTimeIt(t), equity: CFG.startEquity }],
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

function pushEventLog(type, ticker, reason, details) {
  if (!state) return;
  if (!Array.isArray(state.logs)) state.logs = [];
  var now = Date.now();
  state.logs.unshift({
    id: now + '-' + Math.random().toString(36).slice(2, 6),
    at: now,
    time: formatTimeIt(now),
    type: String(type || 'SYSTEM'),
    ticker: String(ticker || 'BOT'),
    reason: String(reason || ''),
    details: details ? String(details) : ''
  });
  if (state.logs.length > 50) {
    state.logs.length = 50;
  }
}

function recordEquityPoint() {
  if (!state) return;
  if (!Array.isArray(state.equityHistory)) state.equityHistory = [];
  var eq = totalEquity();
  var now = Date.now();
  var last = state.equityHistory[state.equityHistory.length - 1];
  if (!last || now - num(last.at) >= 30000 || Math.abs(num(last.equity) - eq) >= 0.01) {
    state.equityHistory.push({
      at: now,
      time: formatTimeIt(now),
      equity: eq
    });
    if (state.equityHistory.length > 180) {
      state.equityHistory = state.equityHistory.slice(state.equityHistory.length - 180);
    }
  }
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      var saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (saved && typeof saved === 'object' && Array.isArray(saved.positions)) {
        var base = freshState();
        var keys = Object.keys(saved);
        for (var i = 0; i < keys.length; i++) base[keys[i]] = saved[keys[i]];
        if (!Array.isArray(base.logs)) base.logs = [];
        if (base.logs.length > 50) base.logs.length = 50;
        if (!Array.isArray(base.equityHistory) || base.equityHistory.length === 0) {
          base.equityHistory = [{ at: Date.now(), time: formatTimeIt(Date.now()), equity: round2(base.cash) }];
        }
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
    if (Array.isArray(state.logs) && state.logs.length > 50) state.logs.length = 50;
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
// DexScreener: scoperta token, coppie e prezzi posizioni aperte
// ---------------------------------------------------------------------------

function pairRank(p) {
  var id = String(p.dexId || '').toLowerCase();
  var liq = p.liquidity ? num(p.liquidity.usd) : 0;
  return (has(DEX_OK, id) ? 1000000000000 : 0) + liq;
}

async function fetchPairsByMints(mintsList) {
  var best = {};
  var clean = [];
  var seenMint = {};
  for (var i = 0; i < mintsList.length; i++) {
    var m = mintsList[i];
    if (isMint(m) && !has(seenMint, m)) {
      seenMint[m] = 1;
      clean.push(m);
    }
  }
  for (var c = 0; c < clean.length; c += 30) {
    var batch = clean.slice(c, c + 30).join(',');
    var data = await fetchJson('https://api.dexscreener.com/latest/dex/tokens/' + batch, null, 10000);
    var pairs = data && Array.isArray(data.pairs) ? data.pairs : [];
    for (var k = 0; k < pairs.length; k++) {
      var p = pairs[k];
      if (!p || p.chainId !== 'solana' || !p.baseToken) continue;
      var addr = p.baseToken.address;
      if (!has(seenMint, addr)) continue;
      if (!has(best, addr) || pairRank(p) > pairRank(best[addr])) best[addr] = p;
    }
  }
  return best;
}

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
  return await fetchPairsByMints(all);
}

// ---------------------------------------------------------------------------
// Metriche e filtri (anti-falling-knife + minBuyRatio 0.68 + minSignals 2)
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
  if (!(m.buyRatio >= CFG.minBuyRatio)) {
    return no('BUY', 'Buy ratio ' + pct(m.buyRatio) + ' < ' + pct(CFG.minBuyRatio) + ' (' + m.buys + 'B/' + m.sells + 'S in 5m)');
  }
  if (!(m.ch1 > 0)) {
    return no('KNIFE', 'Anti-falling-knife: variazione 1h ' + m.ch1.toFixed(1) + '% <= 0%');
  }
  if (m.ch1 >= CFG.maxCh1) {
    return no('CHASE', 'Variazione 1h +' + m.ch1.toFixed(0) + '% >= +' + CFG.maxCh1 + '% (anti-chase)');
  }

  var sig = [];
  if (m.spike >= 2) sig.push('VolSpike ' + m.spike.toFixed(1) + 'x');
  if (m.buyRatio > 0.70) sig.push('BuyRatio ' + pct(m.buyRatio));
  if (m.tx >= 30) sig.push('TxnFlow ' + m.tx + '/5m');
  if (m.ch1 > 10) sig.push('1hMomentum +' + m.ch1.toFixed(0) + '%');

  if (sig.length < CFG.minSignals) {
    return no('SIGNAL', 'Segnali insufficienti (' + sig.length + '/' + CFG.minSignals + '): [' + (sig.join(', ') || 'nessuno') + ']');
  }
  return { ok: true, signals: sig, score: scoreOf(m, sig.length) };
}

// ---------------------------------------------------------------------------
// RugCheck FAIL-CLOSED: nessun ingresso al buio se RugCheck fallisce o e in pausa
// ---------------------------------------------------------------------------

async function checkRug(m) {
  var mint = m.mint;
  var hit = rugCache[mint];
  if (hit && Date.now() - hit.t < 600000) return hit.res;

  if (Date.now() < rugBlockedUntil) {
    return {
      pass: false,
      src: 'RugCheck',
      reason: 'RUG CHECK SKIP (fail-closed): API RugCheck temporaneamente in pausa dopo errore'
    };
  }

  try {
    var rep = await fetchJson('https://api.rugcheck.xyz/v1/tokens/' + mint + '/report/summary', null, 7000);
    var risks = rep && Array.isArray(rep.risks) ? rep.risks : [];
    var danger = [];
    for (var i = 0; i < risks.length; i++) {
      if (risks[i] && String(risks[i].level).toLowerCase() === 'danger') {
        danger.push(String(risks[i].name || 'danger'));
      }
    }
    var score = 'n/d';
    if (rep && rep.score_normalised !== undefined && rep.score_normalised !== null) score = rep.score_normalised;
    else if (rep && rep.score !== undefined && rep.score !== null) score = rep.score;

    var res;
    if (danger.length > 0) {
      res = {
        pass: false,
        src: 'RugCheck',
        reason: 'RUG CHECK FAIL (score ' + score + '): ' + danger.slice(0, 3).join(', ') + (danger.length > 3 ? ' +' + (danger.length - 3) : '')
      };
    } else {
      res = {
        pass: true,
        src: 'RugCheck',
        reason: 'RugCheck PASS (score ' + score + ', ' + risks.length + ' flag non critici)'
      };
    }
    rugCache[mint] = { t: Date.now(), res: res };
    trimObj(rugCache, 300);
    return res;
  } catch (e) {
    var why = e.name === 'AbortError' ? 'timeout' : (e.message || 'errore rete');
    if (e.status !== 404) rugBlockedUntil = Date.now() + 60000;
    return {
      pass: false,
      src: 'RugCheck',
      reason: 'RUG CHECK SKIP (fail-closed): errore verifica API (' + why + ')'
    };
  }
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

function discard(key, ticker, code, reason, isRug) {
  if (state.reasons[key] === code) return;
  state.reasons[key] = code;
  trimObj(state.reasons, 800);
  state.filtered++;
  if (isRug) state.rugBlocks++;
  log('FILTERED ' + ticker + ' [' + code + '] ' + reason);
  pushEventLog('FILTERED', ticker, '[' + code + '] ' + reason);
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

  var summaryReason = 'Split 1/2: ' + money(t1) + ' di ' + money(target) + ' (' + pct(alloc) + ' equity) @ ' + priceFmt(fill) + ' [slip ' + (slip * 100).toFixed(2) + '%]';
  var detailsStr = 'DEX: ' + m.dex + ' | Liq ' + fmtK(m.liq) + ' | Vol5m ' + fmtK(m.v5) + ' | Buy ' + pct(m.buyRatio) + ' | 1h +' + m.ch1.toFixed(0) + '% | ' + cand.a.signals.join(', ') + ' | ' + rug.reason;

  log('ENTER ' + m.ticker + ' ' + money(t1) + ' di ' + money(target) + ' @ ' + priceFmt(fill));
  pushEventLog('ENTER', m.ticker, summaryReason, detailsStr);

  tgSend('<b>ENTER</b> ' + esc(m.ticker) + ' (' + esc(m.dex) + ')' + NL +
    summaryReason + NL +
    'Liq ' + fmtK(m.liq) + ' | Vol5m ' + fmtK(m.v5) + ' | Buy ' + pct(m.buyRatio) + ' | 1h +' + m.ch1.toFixed(0) + '%' + NL +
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

  var reasonStr = 'Split 2/2: ' + money(pos.tranche2Usd) + ' @ ' + priceFmt(fill) + ' [slip ' + (slip * 100).toFixed(2) + '%]';
  log('ENTER ' + pos.ticker + ' split 2/2 ' + money(pos.tranche2Usd) + ' @ ' + priceFmt(fill));
  pushEventLog('ENTER', pos.ticker, reasonStr, 'Posizione completa: ' + money(pos.plannedUsd) + ' | Equity ' + money(totalEquity()));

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

  var reasonStr = label + ': venduto ' + (frac * 100).toFixed(0) + '% per ' + money(proceeds) + ' @ ' + priceFmt(pos.currentPrice) + ' (' + mult.toFixed(2) + 'x)';
  log('TP ' + pos.ticker + ' ' + label + ' incasso ' + money(proceeds));
  pushEventLog('EXIT', pos.ticker, reasonStr, 'Equity: ' + money(totalEquity()));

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
  state.closed.push({
    ticker: pos.ticker,
    mint: pos.mint,
    net: net,
    pnlPct: round2(pnlPct),
    invested: invested,
    reason: reason,
    at: Date.now()
  });
  var eq = totalEquity();
  if (eq > state.peakEquity) state.peakEquity = eq;

  var logReason = reason + ': Netto ' + smoney(net) + ' (' + (pnlPct >= 0 ? '+' : '') + pnlPct.toFixed(1) + '%) @ ' + priceFmt(pos.currentPrice);
  var logDetails = 'Incassato ' + money(returned) + ' su ' + money(invested) + ' investiti | Equity: ' + money(eq);
  log('EXIT ' + pos.ticker + ' ' + reason + ' netto ' + smoney(net));
  pushEventLog('EXIT', pos.ticker, logReason, logDetails);
  recordEquityPoint();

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
    pushEventLog('SYSTEM', 'EQUITY_GUARD', 'STOP DRAWDOWN: ' + state.pauseReason);
    tgSend('<b>STOP DRAWDOWN</b>' + NL + esc(state.pauseReason) + NL +
      'Nuovi ingressi in pausa fino a /reset. Le posizioni aperte restano gestite (TP e stop).');
  }
}

// ---------------------------------------------------------------------------
// Controllo rapido prezzi posizioni aperte (ogni 5000 ms)
// ---------------------------------------------------------------------------

async function checkOpenPositionsFast() {
  if (!state || state.positions.length === 0) return;
  var runId = state.runId;
  var held = [];
  for (var i = 0; i < state.positions.length; i++) {
    held.push(state.positions[i].mint);
  }
  var pairs = await fetchPairsByMints(held);
  if (state.runId !== runId) return;
  var prices = {};
  var mints = Object.keys(pairs);
  for (var j = 0; j < mints.length; j++) {
    var px = num(pairs[mints[j]].priceUsd);
    if (px > 0) prices[mints[j]] = px;
  }
  managePositions(prices);
  checkDrawdown();
  recordEquityPoint();
  saveState();
}

async function priceWatchLoop() {
  while (true) {
    var t0 = Date.now();
    if (!priceCheckRunning && state && state.positions.length > 0) {
      priceCheckRunning = true;
      try {
        await checkOpenPositionsFast();
      } catch (e) {
        try {
          managePositions({});
          saveState();
        } catch (x) {
          log('errore fast price check: ' + x.message);
        }
      } finally {
        priceCheckRunning = false;
      }
    }
    await sleep(Math.max(1000, CFG.priceCheckMs - (Date.now() - t0)));
  }
}

// ---------------------------------------------------------------------------
// Scansione nuovi token (ogni 15000 ms)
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
  recordEquityPoint();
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
    if (!scanRunning) {
      scanRunning = true;
      try {
        await cycle();
        failStreak = 0;
      } catch (e) {
        failStreak++;
        log('errore ciclo (' + failStreak + '): ' + e.message);
        if (failStreak === 20) {
          pushEventLog('SYSTEM', 'SCANNER', '20 cicli consecutivi falliti: ' + e.message);
          tgSend('<b>ATTENZIONE</b> 20 cicli consecutivi falliti: ' + esc(e.message));
        }
        try {
          managePositions({});
          saveState();
        } catch (x) {
          log('errore gestione posizioni: ' + x.message);
        }
      } finally {
        scanRunning = false;
      }
    }
    await sleep(Math.max(1000, CFG.scanMs - (Date.now() - t0)));
  }
}

// ---------------------------------------------------------------------------
// Comandi Telegram & Reset
// ---------------------------------------------------------------------------

function performReset(sourceLabel) {
  var prevOffset = tgOffset;
  state = freshState();
  state.tgOffset = prevOffset;
  rugCache = {};
  rugBlockedUntil = 0;
  pushEventLog('SYSTEM', 'GEMINI_BOT', 'Reset sessione (' + sourceLabel + ') — Equity iniziale ' + money(state.cash));
  saveState();
  log('RESET eseguito da ' + sourceLabel);
}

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
    performReset('Telegram');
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
// API Payload & Server HTTP (Dashboard PWA + API + Healthcheck)
// ---------------------------------------------------------------------------

function buildPublicState() {
  var eq = totalEquity();
  return {
    ok: true,
    serverTime: Date.now(),
    bootAt: bootAt,
    lastCycle: lastCycle,
    config: {
      scanMs: CFG.scanMs,
      priceCheckMs: CFG.priceCheckMs,
      minBuyRatio: CFG.minBuyRatio,
      minSignals: CFG.minSignals,
      maxPositions: CFG.maxPositions,
      ddStopPct: CFG.ddStopPct
    },
    equity: eq,
    cash: round2(state.cash),
    peakEquity: round2(state.peakEquity),
    startEquity: round2(state.startEquity),
    positions: state.positions,
    closed: state.closed,
    wins: state.wins,
    losses: state.losses,
    consecutiveLosses: state.consecutiveLosses,
    scanned: state.scanned,
    filtered: state.filtered,
    rugBlocks: state.rugBlocks,
    paused: Boolean(state.paused),
    pauseReason: state.pauseReason || '',
    equityHistory: Array.isArray(state.equityHistory) ? state.equityHistory : [],
    logs: Array.isArray(state.logs) ? state.logs.slice(0, 50) : []
  };
}

function sendJson(res, statusCode, obj) {
  var body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function startServer() {
  var server = http.createServer(function (req, res) {
    var rawUrl = String(req.url || '/');
    var pathname = rawUrl.split('?')[0];
    var method = String(req.method || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('OK');
      return;
    }

    if (method === 'GET' && pathname === '/manifest.json') {
      var iconSvg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'%3E%3Crect width='512' height='512' rx='112' fill='%230b0f19'/%3E%3Crect x='24' y='24' width='464' height='464' rx='96' fill='none' stroke='%2310b981' stroke-width='16'/%3E%3Ctext x='50%25' y='55%25' dominant-baseline='middle' text-anchor='middle' fill='%2334d399' font-family='monospace' font-weight='bold' font-size='210'%3EGB%3C/text%3E%3C/svg%3E";
      sendJson(res, 200, {
        name: 'Gemini Bot',
        short_name: 'Gemini Bot',
        description: 'Solana 24/7 Autonomous Paper Trading Terminal',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#0b0f19',
        background_color: '#0b0f19',
        icons: [
          { src: iconSvg, sizes: '192x192', type: 'image/svg+xml', purpose: 'any maskable' },
          { src: iconSvg, sizes: '512x512', type: 'image/svg+xml', purpose: 'any maskable' }
        ]
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/state') {
      sendJson(res, 200, buildPublicState());
      return;
    }

    if (method === 'POST' && pathname === '/api/reset') {
      performReset('Web Dashboard');
      if (tgReady()) {
        tgSend('<b>RESET</b> eseguito dalla Web Dashboard. Equity ' + money(state.cash) + ', contatori azzerati.');
      }
      sendJson(res, 200, { ok: true, message: 'Sessione resettata', state: buildPublicState() });
      return;
    }

    if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      fs.readFile(INDEX_HTML_FILE, 'utf8', function (err, html) {
        if (err) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Errore lettura index.html: ' + err.message);
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        res.end(html);
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  server.on('error', function (e) {
    log('errore server http: ' + e.message);
    process.exit(1);
  });

  server.listen(PORT, '0.0.0.0', function () {
    log('server HTTP + PWA + API in ascolto sulla porta ' + PORT);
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
  pushEventLog('SYSTEM', 'SERVER_BOOT', 'Gemini Bot 24/7 avviato su Railway — Equity ' + money(totalEquity()));
  recordEquityPoint();
  saveState();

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
  priceWatchLoop();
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
```

---

### 2. `index.html` (Dashboard PWA 100% Sincronizzata col Server)

```html:Gemini Bot PWA Dashboard:index.html
<!DOCTYPE html>
<html lang="it" class="dark">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>Gemini Bot — Solana 24/7 Cloud Terminal</title>

    <!-- PWA Meta Tags -->
    <link rel="manifest" href="/manifest.json" />
    <meta name="theme-color" content="#0b0f19" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="Gemini Bot" />
    <link rel="apple-touch-icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'%3E%3Crect width='512' height='512' rx='112' fill='%230b0f19'/%3E%3Crect x='24' y='24' width='464' height='464' rx='96' fill='none' stroke='%2310b981' stroke-width='16'/%3E%3Ctext x='50%25' y='55%25' dominant-baseline='middle' text-anchor='middle' fill='%2334d399' font-family='monospace' font-weight='bold' font-size='210'%3EGB%3C/text%3E%3C/svg%3E" />

    <script src="https://cdn.tailwindcss.com"></script>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet" />
    <script>
        tailwind.config = {
            darkMode: 'class',
            theme: {
                extend: {
                    fontFamily: {
                        sans: ['Inter', 'system-ui', 'sans-serif'],
                        mono: ['JetBrains Mono', 'monospace'],
                    }
                }
            }
        };
    </script>
    <style>
        * {
            box-sizing: border-box;
        }
        body {
            background-color: #0b0f19;
            color: #e2e8f0;
            font-family: 'Inter', system-ui, sans-serif;
            overflow-x: hidden;
        }
        .font-mono {
            font-family: 'JetBrains Mono', monospace;
        }
        .panel-glow {
            box-shadow: 0 0 0 1px rgba(30, 41, 59, 0.9), 0 12px 30px -12px rgba(0, 0, 0, 0.75);
        }
        .custom-scrollbar::-webkit-scrollbar {
            width: 6px;
            height: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
            background: rgba(15, 23, 42, 0.6);
            border-radius: 9999px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
            background: rgba(71, 85, 105, 0.7);
            border-radius: 9999px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
            background: rgba(100, 116, 139, 0.9);
        }
        @keyframes pulseDot {
            0%, 100% { opacity: 1; transform: scale(1); }
            50% { opacity: 0.45; transform: scale(0.85); }
        }
        .animate-pulse-dot {
            animation: pulseDot 1.6s ease-in-out infinite;
        }
        canvas#equity-canvas {
            display: block;
            width: 100%;
            height: 100%;
        }
    </style>
</head>
<body class="min-h-screen bg-[#0b0f19] text-slate-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
    <!-- Top Terminal Header Bar -->
    <header class="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0b0f19]/95 backdrop-blur-md">
        <div class="mx-auto max-w-[1440px] px-3 sm:px-6 py-3">
            <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <!-- Brand & Live Cloud Status -->
                <div class="flex flex-wrap items-center justify-between sm:justify-start gap-3">
                    <div class="flex items-center gap-2.5">
                        <div class="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500/20 via-cyan-500/20 to-violet-500/20 border border-emerald-500/30 text-emerald-400 font-mono font-bold text-sm">
                            GB
                        </div>
                        <div>
                            <div class="flex items-center gap-2">
                                <h1 class="text-sm sm:text-base font-bold tracking-tight text-white">GEMINI BOT</h1>
                                <span class="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                                    RAILWAY CLOUD 24/7
                                </span>
                            </div>
                            <p class="text-[11px] text-slate-400">Raydium • Pump.fun • PumpSwap • Meteora • Server-Synced PWA</p>
                        </div>
                    </div>

                    <div class="flex items-center gap-2 rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-1.5">
                        <span id="status-indicator" class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse-dot"></span>
                        <span id="sim-status-text" class="text-xs font-mono font-semibold text-emerald-400 uppercase tracking-wider">SYNCING...</span>
                    </div>
                </div>

                <!-- Server Telemetry & Controls -->
                <div class="flex flex-wrap items-center gap-2 sm:gap-2.5">
                    <div class="flex items-center gap-1.5 rounded-xl bg-slate-900/95 border border-slate-800 px-3 py-1.5 font-mono text-xs">
                        <span class="text-[10px] text-slate-400">UPTIME:</span>
                        <span id="server-uptime" class="font-bold text-white">--</span>
                    </div>

                    <div class="flex items-center gap-1.5 rounded-xl bg-slate-900/95 border border-slate-800 px-3 py-1.5 font-mono text-xs">
                        <span class="text-[10px] text-slate-400">ULTIMO CICLO:</span>
                        <span id="last-cycle-age" class="font-bold text-cyan-300">--</span>
                    </div>

                    <div class="flex items-center gap-1.5 rounded-xl bg-slate-900/95 border border-cyan-500/30 px-2.5 py-1.5 font-mono text-xs">
                        <span class="text-cyan-300">SYNC: <strong id="sync-countdown">5s</strong></span>
                        <button
                            type="button"
                            onclick="fetchServerState(true)"
                            class="rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/30 px-2 py-0.5 text-cyan-200 font-semibold transition cursor-pointer"
                        >
                            Aggiorna
                        </button>
                    </div>

                    <button
                        type="button"
                        onclick="resetServerSession()"
                        title="Reset Sessione sul Server"
                        class="rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 px-2.5 py-1.5 font-mono text-xs font-semibold text-rose-300 hover:text-rose-100 transition cursor-pointer"
                    >
                        ↻ Reset Server
                    </button>
                </div>
            </div>
        </div>
    </header>

    <!-- Main Content Container -->
    <main class="mx-auto max-w-[1440px] px-3 sm:px-6 py-4 sm:py-6 space-y-5">
        <!-- Drawdown / Connection Alert Banner -->
        <div id="alert-banner" class="hidden rounded-2xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs sm:text-sm text-rose-200 font-mono flex items-center justify-between gap-3">
            <span id="alert-banner-text"></span>
            <button type="button" onclick="dismissAlertBanner()" class="rounded-lg bg-rose-500/20 px-2.5 py-1 text-xs text-rose-100 hover:bg-rose-500/30 cursor-pointer">
                Chiudi
            </button>
        </div>

        <!-- Top KPI Summary Cards -->
        <section class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
            <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 sm:p-4 panel-glow">
                <div class="text-[11px] font-mono uppercase tracking-wider text-slate-400">Total Equity</div>
                <div id="kpi-equity" class="mt-1 font-mono text-lg sm:text-2xl font-bold text-white">$10.00</div>
                <div id="kpi-pnl" class="mt-1 font-mono text-xs text-slate-400">+$0.00 (0.0%)</div>
            </div>

            <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 sm:p-4 panel-glow">
                <div class="text-[11px] font-mono uppercase tracking-wider text-slate-400">Available Cash</div>
                <div id="kpi-cash" class="mt-1 font-mono text-lg sm:text-2xl font-bold text-cyan-300">$10.00</div>
                <div id="kpi-peak" class="mt-1 font-mono text-xs text-slate-400">Peak: $10.00</div>
            </div>

            <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 sm:p-4 panel-glow">
                <div class="text-[11px] font-mono uppercase tracking-wider text-slate-400">Closed Trades</div>
                <div id="kpi-trades" class="mt-1 font-mono text-lg sm:text-2xl font-bold text-white">0</div>
                <div id="kpi-winrate" class="mt-1 font-mono text-xs text-slate-400">0W / 0L (0%)</div>
            </div>

            <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 sm:p-4 panel-glow">
                <div class="text-[11px] font-mono uppercase tracking-wider text-slate-400">Open Positions</div>
                <div id="kpi-open-slots" class="mt-1 font-mono text-lg sm:text-2xl font-bold text-amber-300">0 / 2</div>
                <div id="kpi-sizing-rule" class="mt-1 font-mono text-xs text-slate-400">Size: 30% Eq</div>
            </div>

            <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 sm:p-4 panel-glow">
                <div class="text-[11px] font-mono uppercase tracking-wider text-slate-400">Universe Scanned</div>
                <div id="kpi-scanned" class="mt-1 font-mono text-lg sm:text-2xl font-bold text-violet-300">0</div>
                <div id="kpi-filtered" class="mt-1 font-mono text-xs text-slate-400">Filtered: 0 • Rugs: 0</div>
            </div>

            <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 sm:p-4 panel-glow">
                <div class="text-[11px] font-mono uppercase tracking-wider text-slate-400">Drawdown Guard</div>
                <div id="kpi-drawdown" class="mt-1 font-mono text-lg sm:text-2xl font-bold text-emerald-400">0.0%</div>
                <div class="mt-1 font-mono text-xs text-slate-400">Max Limit: -30.0%</div>
            </div>
        </section>

        <!-- 6-Agent Pipeline Cards -->
        <section>
            <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <h2 class="text-xs font-mono uppercase tracking-wider text-slate-400">Server Agent Pipeline (6 Agents)</h2>
                <span class="text-[11px] font-mono text-slate-500">Gate: &ge;2 Signals + BuyRatio &ge;68% + 1h &gt;0% + RugCheck Fail-Closed</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                <!-- Agent 1: Scanner -->
                <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 panel-glow">
                    <div class="flex items-center justify-between">
                        <span class="font-mono text-xs font-bold text-cyan-300">1. SCANNER</span>
                        <span class="rounded-full bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] text-cyan-300">15s POLL</span>
                    </div>
                    <p id="agent-status-scanner" class="mt-2 font-mono text-xs text-slate-200 min-h-[2.25rem]">Sincronizzazione...</p>
                    <p class="mt-1.5 text-[11px] text-slate-400 leading-snug">BuyRatio &ge;68%, 1h &gt;0% (anti-knife), &ge;2 segnali DexScreener.</p>
                </div>

                <!-- Agent 2: Rug Check -->
                <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 panel-glow">
                    <div class="flex items-center justify-between">
                        <span class="font-mono text-xs font-bold text-emerald-300">2. RUG CHECK</span>
                        <span class="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">FAIL-CLOSED</span>
                    </div>
                    <p id="agent-status-rug" class="mt-2 font-mono text-xs text-slate-200 min-h-[2.25rem]">Verifica RugCheck.xyz</p>
                    <p class="mt-1.5 text-[11px] text-slate-400 leading-snug">Zero fallback ciechi: se API in errore o timeout, scarta sempre.</p>
                </div>

                <!-- Agent 3: Sizer -->
                <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 panel-glow">
                    <div class="flex items-center justify-between">
                        <span class="font-mono text-xs font-bold text-amber-300">3. SIZER</span>
                        <span class="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-300">30% EQ</span>
                    </div>
                    <p id="agent-status-sizer" class="mt-2 font-mono text-xs text-slate-200 min-h-[2.25rem]">Compounding attivo</p>
                    <p class="mt-1.5 text-[11px] text-slate-400 leading-snug">Max 2 posizioni; dimezza size a 15% dopo 2 loss consecutive.</p>
                </div>

                <!-- Agent 4: Executor -->
                <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 panel-glow">
                    <div class="flex items-center justify-between">
                        <span class="font-mono text-xs font-bold text-violet-300">4. EXECUTOR</span>
                        <span class="rounded-full bg-violet-500/15 px-2 py-0.5 font-mono text-[10px] text-violet-300">5s WATCH</span>
                    </div>
                    <p id="agent-status-executor" class="mt-2 font-mono text-xs text-slate-200 min-h-[2.25rem]">Watchdog prezzi 5s</p>
                    <p class="mt-1.5 text-[11px] text-slate-400 leading-snug">Split 2 parti, TP 40%@2x / 30%@4x / trail -25%, Hard Stop -12%, 25m.</p>
                </div>

                <!-- Agent 5: Logger -->
                <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 panel-glow">
                    <div class="flex items-center justify-between">
                        <span class="font-mono text-xs font-bold text-sky-300">5. LOGGER</span>
                        <span class="rounded-full bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] text-sky-300">STATE.JSON</span>
                    </div>
                    <p id="agent-status-logger" class="mt-2 font-mono text-xs text-slate-200 min-h-[2.25rem]">Ultimi 50 eventi salvati</p>
                    <p class="mt-1.5 text-[11px] text-slate-400 leading-snug">Persistenza atomica su state.json + notifiche Telegram real-time.</p>
                </div>

                <!-- Agent 6: Equity -->
                <div class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-3.5 panel-glow">
                    <div class="flex items-center justify-between">
                        <span class="font-mono text-xs font-bold text-fuchsia-300">6. EQUITY</span>
                        <span class="rounded-full bg-fuchsia-500/15 px-2 py-0.5 font-mono text-[10px] text-fuchsia-300">DD -30%</span>
                    </div>
                    <p id="agent-status-equity" class="mt-2 font-mono text-xs text-slate-200 min-h-[2.25rem]">Curva server live</p>
                    <p class="mt-1.5 text-[11px] text-slate-400 leading-snug">Stop automatico nuovi ingressi se drawdown &le; -30% dal picco.</p>
                </div>
            </div>
        </section>

        <!-- Equity Chart + Active Positions Split -->
        <section class="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <!-- Live Equity Curve -->
            <div class="xl:col-span-7 rounded-2xl bg-[#0d1321] border border-slate-800/90 p-4 sm:p-5 panel-glow flex flex-col">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                        <h2 class="text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-white">SERVER EQUITY CURVE (24/7)</h2>
                        <p class="text-[11px] text-slate-400">Progressione reale dell'equity salvata sul backend Railway</p>
                    </div>
                    <div id="chart-badge" class="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1 font-mono text-xs text-emerald-400">
                        Start: $10.00
                    </div>
                </div>
                <div class="relative w-full h-56 sm:h-64 rounded-xl bg-[#070b14] border border-slate-800/80 overflow-hidden">
                    <canvas id="equity-canvas"></canvas>
                </div>
            </div>

            <!-- Active Positions Book -->
            <div class="xl:col-span-5 rounded-2xl bg-[#0d1321] border border-slate-800/90 p-4 sm:p-5 panel-glow flex flex-col">
                <div class="flex items-center justify-between mb-3">
                    <div>
                        <h2 class="text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-white">POSIZIONI APERTE</h2>
                        <p class="text-[11px] text-slate-400">Controllo prezzi ogni 5s • Hard Stop -12% &amp; Ladder TP</p>
                    </div>
                    <span id="positions-count-badge" class="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1 font-mono text-xs text-amber-300">
                        0 / 2 Open
                    </span>
                </div>
                <div id="active-positions-list" class="flex-1 space-y-3 overflow-y-auto max-h-64 custom-scrollbar pr-0.5">
                    <div class="flex h-48 items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-center p-4">
                        <div>
                            <p class="font-mono text-xs text-slate-400">Nessuna posizione aperta sul server</p>
                            <p class="mt-1 text-[11px] text-slate-500">In attesa di candidati idonei (BuyRatio &ge;68%, 1h &gt;0%, RugCheck PASS)</p>
                        </div>
                    </div>
                </div>
            </div>
        </section>

        <!-- Recent Closed Trades -->
        <section id="closed-trades-section" class="hidden rounded-2xl bg-[#0d1321] border border-slate-800/90 p-4 sm:p-5 panel-glow">
            <div class="flex items-center justify-between mb-3">
                <div>
                    <h2 class="text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-white">ULTIMI TRADE CHIUSI</h2>
                    <p class="text-[11px] text-slate-400">Storico delle chiusure recenti registrate dal bot</p>
                </div>
                <span id="closed-summary-badge" class="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1 font-mono text-xs text-slate-300">
                    0 chiusi
                </span>
            </div>
            <div id="closed-trades-grid" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3"></div>
        </section>

        <!-- Full Audit Logger (Last 50 events from /api/state) -->
        <section class="rounded-2xl bg-[#0d1321] border border-slate-800/90 p-4 sm:p-5 panel-glow">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3.5">
                <div>
                    <h2 class="text-xs sm:text-sm font-mono font-bold uppercase tracking-wider text-white">SERVER DECISION &amp; FILTER LOG (ULTIMI 50 EVENTI)</h2>
                    <p class="text-[11px] text-slate-400">Log sincronizzato da /api/state — ENTER, EXIT, FILTERED e SYSTEM</p>
                </div>

                <div class="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                    <button id="filter-ALL" type="button" onclick="setLogFilter('ALL')" class="rounded-lg bg-slate-700 text-white px-2.5 py-1 font-semibold cursor-pointer">ALL</button>
                    <button id="filter-ENTER" type="button" onclick="setLogFilter('ENTER')" class="rounded-lg bg-slate-900 text-slate-400 hover:text-emerald-300 px-2.5 py-1 cursor-pointer">ENTER</button>
                    <button id="filter-EXIT" type="button" onclick="setLogFilter('EXIT')" class="rounded-lg bg-slate-900 text-slate-400 hover:text-cyan-300 px-2.5 py-1 cursor-pointer">EXIT</button>
                    <button id="filter-FILTERED" type="button" onclick="setLogFilter('FILTERED')" class="rounded-lg bg-slate-900 text-slate-400 hover:text-amber-300 px-2.5 py-1 cursor-pointer">FILTERED</button>
                    <button id="filter-SYSTEM" type="button" onclick="setLogFilter('SYSTEM')" class="rounded-lg bg-slate-900 text-slate-400 hover:text-violet-300 px-2.5 py-1 cursor-pointer">SYSTEM</button>
                </div>
            </div>

            <div id="log-container" class="space-y-1.5 max-h-[440px] overflow-y-auto custom-scrollbar pr-1 font-mono text-xs">
                <div class="py-8 text-center text-slate-500">Connessione a /api/state in corso...</div>
            </div>
        </section>
    </main>

    <script>
        'use strict';

        let serverData = null;
        let logFilter = 'ALL';
        let syncSecondsLeft = 5;
        let isFetching = false;

        function formatMoney(num) {
            const safe = Number.isFinite(Number(num)) ? Number(num) : 0;
            const sign = safe < 0 ? '-' : '';
            return `${sign}$${Math.abs(safe).toFixed(2)}`;
        }

        function formatSignedMoney(num) {
            const safe = Number.isFinite(Number(num)) ? Number(num) : 0;
            const sign = safe >= 0 ? '+' : '-';
            return `${sign}$${Math.abs(safe).toFixed(2)}`;
        }

        function formatPrice(price) {
            const p = Number(price);
            if (!Number.isFinite(p) || p <= 0) return '$0.000000';
            if (p < 0.00001) return `$${p.toFixed(8)}`;
            if (p < 0.01) return `$${p.toFixed(6)}`;
            return `$${p.toFixed(4)}`;
        }

        function formatDuration(ms) {
            const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
            const d = Math.floor(totalSec / 86400);
            const h = Math.floor((totalSec % 86400) / 3600);
            const m = Math.floor((totalSec % 3600) / 60);
            const s = totalSec % 60;
            if (d > 0) return `${d}g ${h}h ${m}m`;
            if (h > 0) return `${h}h ${m}m`;
            return `${m}m ${s}s`;
        }

        function escapeHtml(str) {
            return String(str ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        function showAlertBanner(message) {
            const banner = document.getElementById('alert-banner');
            const textEl = document.getElementById('alert-banner-text');
            if (banner && textEl) {
                textEl.textContent = message;
                banner.classList.remove('hidden');
            }
        }

        function dismissAlertBanner() {
            const banner = document.getElementById('alert-banner');
            if (banner) banner.classList.add('hidden');
        }

        function setLogFilter(filterName) {
            logFilter = filterName;
            ['ALL', 'ENTER', 'EXIT', 'FILTERED', 'SYSTEM'].forEach(f => {
                const btn = document.getElementById(`filter-${f}`);
                if (!btn) return;
                btn.className = f === filterName
                    ? 'rounded-lg bg-slate-700 text-white px-2.5 py-1 font-semibold cursor-pointer'
                    : 'rounded-lg bg-slate-900 text-slate-400 hover:text-white px-2.5 py-1 cursor-pointer';
            });
            renderLogs();
        }

        async function fetchServerState(manual = false) {
            if (isFetching) return;
            isFetching = true;
            if (manual) syncSecondsLeft = 5;

            try {
                const res = await fetch('/api/state', { cache: 'no-store' });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                serverData = data;
                renderDashboard();
            } catch (err) {
                const statusText = document.getElementById('sim-status-text');
                const statusDot = document.getElementById('status-indicator');
                if (statusText) {
                    statusText.textContent = 'OFFLINE / RETRY';
                    statusText.className = 'text-xs font-mono font-semibold text-rose-400 uppercase tracking-wider';
                }
                if (statusDot) {
                    statusDot.className = 'w-2.5 h-2.5 rounded-full bg-rose-400 animate-pulse-dot';
                }
                showAlertBanner(`Errore connessione al backend (/api/state): ${err.message}`);
            } finally {
                isFetching = false;
            }
        }

        async function resetServerSession() {
            const confirmed = window.confirm('Vuoi davvero resettare la sessione sul server Railway e ripartire da $10.00?');
            if (!confirmed) return;

            try {
                const res = await fetch('/api/reset', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' }
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const payload = await res.json();
                if (payload && payload.state) {
                    serverData = payload.state;
                    dismissAlertBanner();
                    renderDashboard();
                } else {
                    await fetchServerState(true);
                }
            } catch (err) {
                showAlertBanner(`Errore durante /api/reset: ${err.message}`);
            }
        }

        function renderDashboard() {
            if (!serverData) return;
            const d = serverData;
            const now = Number(d.serverTime) || Date.now();

            const startEq = Number(d.startEquity) || 10.0;
            const eq = Number(d.equity) || 0;
            const cash = Number(d.cash) || 0;
            const peak = Number(d.peakEquity) || startEq;
            const pnl = +(eq - startEq).toFixed(2);
            const pnlPct = startEq > 0 ? (pnl / startEq) * 100 : 0;
            const ddPct = peak > 0 ? Math.min(0, ((eq - peak) / peak) * 100) : 0;

            const wins = Number(d.wins) || 0;
            const losses = Number(d.losses) || 0;
            const totalClosed = wins + losses;
            const winRate = totalClosed > 0 ? ((wins / totalClosed) * 100).toFixed(0) : '0';

            const positions = Array.isArray(d.positions) ? d.positions : [];
            const maxPos = d.config?.maxPositions || 2;

            // Header status & telemetry
            const statusText = document.getElementById('sim-status-text');
            const statusDot = document.getElementById('status-indicator');
            if (d.paused) {
                statusText.textContent = 'IN PAUSA (DD)';
                statusText.className = 'text-xs font-mono font-semibold text-rose-400 uppercase tracking-wider';
                statusDot.className = 'w-2.5 h-2.5 rounded-full bg-rose-400 animate-pulse-dot';
                showAlertBanner(`Bot in pausa per Drawdown Guard: ${d.pauseReason}`);
            } else {
                statusText.textContent = '24/7 ONLINE';
                statusText.className = 'text-xs font-mono font-semibold text-emerald-400 uppercase tracking-wider';
                statusDot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse-dot';
            }

            document.getElementById('server-uptime').textContent = d.bootAt ? formatDuration(now - d.bootAt) : '--';
            document.getElementById('last-cycle-age').textContent = d.lastCycle?.at
                ? `${formatDuration(now - d.lastCycle.at)} fa (${d.lastCycle.tokens || 0} tok)`
                : 'avvio...';

            // KPI Cards
            document.getElementById('kpi-equity').textContent = formatMoney(eq);
            const pnlEl = document.getElementById('kpi-pnl');
            pnlEl.textContent = `${formatSignedMoney(pnl)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%)`;
            pnlEl.className = `mt-1 font-mono text-xs ${pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;

            document.getElementById('kpi-cash').textContent = formatMoney(cash);
            document.getElementById('kpi-peak').textContent = `Peak: ${formatMoney(peak)}`;

            document.getElementById('kpi-trades').textContent = String(totalClosed);
            document.getElementById('kpi-winrate').textContent = `${wins}W / ${losses}L (${winRate}%)`;

            document.getElementById('kpi-open-slots').textContent = `${positions.length} / ${maxPos}`;
            document.getElementById('positions-count-badge').textContent = `${positions.length} / ${maxPos} Open`;
            document.getElementById('kpi-sizing-rule').textContent = (Number(d.consecutiveLosses) || 0) >= 2
                ? 'HALVED (15% / 2L)'
                : 'Size: 30% Eq';

            document.getElementById('kpi-scanned').textContent = String(d.scanned || 0);
            document.getElementById('kpi-filtered').textContent = `Filtered: ${d.filtered || 0} • Rugs: ${d.rugBlocks || 0}`;

            const ddEl = document.getElementById('kpi-drawdown');
            ddEl.textContent = `${ddPct.toFixed(1)}%`;
            ddEl.className = `mt-1 font-mono text-lg sm:text-2xl font-bold ${ddPct <= -20 ? 'text-rose-400' : 'text-emerald-400'}`;

            document.getElementById('chart-badge').textContent = `Start: ${formatMoney(startEq)} • Now: ${formatMoney(eq)}`;

            // Agent dynamic statuses
            document.getElementById('agent-status-scanner').textContent = d.lastCycle?.at
                ? `Ultimo scan: ${d.lastCycle.tokens || 0} token, ${d.lastCycle.cands || 0} candidati`
                : 'In attesa primo ciclo...';
            document.getElementById('agent-status-rug').textContent = `Rug/Skip bloccati: ${d.rugBlocks || 0} (Fail-Closed)`;
            document.getElementById('agent-status-sizer').textContent = (Number(d.consecutiveLosses) || 0) >= 2
                ? `Size ridotta 15% (${d.consecutiveLosses} loss seq)`
                : `Size attiva 30% (${formatMoney(eq * 0.3)})`;
            document.getElementById('agent-status-executor').textContent = positions.length > 0
                ? `${positions.length} posizioni monitorate ogni 5s`
                : 'Book vuoto — pronto a eseguire';
            document.getElementById('agent-status-logger').textContent = `${(d.logs || []).length} eventi recenti in memoria`;
            document.getElementById('agent-status-equity').textContent = `Equity ${formatMoney(eq)} | DD ${ddPct.toFixed(1)}%`;

            renderActivePositions(positions, now);
            renderClosedTrades(d.closed || []);
            renderLogs();
            drawEquityChart(d.equityHistory || [], startEq, eq);
        }

        function renderActivePositions(positions, now) {
            const listEl = document.getElementById('active-positions-list');
            if (!listEl) return;

            if (!positions.length) {
                listEl.innerHTML = `
                    <div class="flex h-48 items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-center p-4">
                        <div>
                            <p class="font-mono text-xs text-slate-400">Nessuna posizione aperta sul server</p>
                            <p class="mt-1 text-[11px] text-slate-500">In attesa di candidati idonei (BuyRatio &ge;68%, 1h &gt;0%, RugCheck PASS)</p>
                        </div>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = positions.map(pos => {
                const currentVal = (Number(pos.tokens) || 0) * (Number(pos.currentPrice) || 0);
                const livePnl = (Number(pos.realizedUsd) || 0) + currentVal - (Number(pos.investedUsd) || 0);
                const mult = (Number(pos.entryPrice) || 0) > 0 ? Number(pos.currentPrice) / Number(pos.entryPrice) : 1;
                const pnlPct = (mult - 1) * 100;
                const ageStr = pos.openedAt ? formatDuration(now - Number(pos.openedAt)) : '--';

                return `
                    <div class="rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 space-y-2">
                        <div class="flex items-center justify-between">
                            <div class="flex items-center gap-2">
                                <span class="font-mono text-sm font-bold text-white">${escapeHtml(pos.ticker)}</span>
                                <span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">${escapeHtml(pos.dex)}</span>
                                <span class="font-mono text-[10px] text-slate-400">${ageStr}</span>
                            </div>
                            <span class="font-mono text-xs font-bold ${livePnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
                                ${formatSignedMoney(livePnl)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%)
                            </span>
                        </div>
                        <div class="grid grid-cols-3 gap-2 font-mono text-[11px] text-slate-300">
                            <div>Entry: <span class="text-white">${formatPrice(pos.entryPrice)}</span></div>
                            <div>Mark: <span class="text-white">${formatPrice(pos.currentPrice)}</span></div>
                            <div>Mult: <span class="text-amber-300">${mult.toFixed(2)}x</span></div>
                        </div>
                        <div class="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-800/80">
                            <span>Inv: ${formatMoney(pos.investedUsd)} / ${formatMoney(pos.plannedUsd)}</span>
                            <span>TP1(2x): ${pos.tp1 ? '✓' : '•'} • TP2(4x): ${pos.tp2 ? '✓' : '•'}</span>
                            <span>Stop -12% / 25m</span>
                        </div>
                    </div>
                `;
            }).join('');
        }

        function renderClosedTrades(closedList) {
            const sec = document.getElementById('closed-trades-section');
            const grid = document.getElementById('closed-trades-grid');
            const badge = document.getElementById('closed-summary-badge');
            if (!sec || !grid || !badge) return;

            if (!Array.isArray(closedList) || closedList.length === 0) {
                sec.classList.add('hidden');
                return;
            }

            sec.classList.remove('hidden');
            badge.textContent = `${closedList.length} chiusi`;
            const recent = closedList.slice(-8).reverse();

            grid.innerHTML = recent.map(t => {
                const net = Number(t.net) || 0;
                const pnlPct = Number(t.pnlPct) || 0;
                return `
                    <div class="rounded-xl bg-slate-950/75 border border-slate-800 p-3 flex flex-col justify-between gap-1.5">
                        <div class="flex items-center justify-between">
                            <span class="font-mono text-xs font-bold text-white">${escapeHtml(t.ticker)}</span>
                            <span class="font-mono text-xs font-bold ${net >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
                                ${formatSignedMoney(net)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%)
                            </span>
                        </div>
                        <div class="font-mono text-[10px] text-slate-400 truncate">${escapeHtml(t.reason)}</div>
                    </div>
                `;
            }).join('');
        }

        function renderLogs() {
            const container = document.getElementById('log-container');
            if (!container) return;

            const logs = Array.isArray(serverData?.logs) ? serverData.logs : [];
            const filtered = logFilter === 'ALL'
                ? logs
                : logs.filter(item => item.type === logFilter);

            if (!filtered.length) {
                container.innerHTML = `<div class="py-8 text-center text-slate-500">Nessun log trovato per il filtro "${escapeHtml(logFilter)}".</div>`;
                return;
            }

            container.innerHTML = filtered.slice(0, 50).map(item => {
                let badgeClass = 'bg-slate-800 text-slate-300 border-slate-700';
                if (item.type === 'ENTER') badgeClass = 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
                else if (item.type === 'EXIT') badgeClass = 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
                else if (item.type === 'FILTERED') badgeClass = 'bg-amber-500/15 text-amber-300 border-amber-500/30';
                else if (item.type === 'SYSTEM') badgeClass = 'bg-violet-500/15 text-violet-300 border-violet-500/30';

                return `
                    <div class="rounded-lg bg-slate-950/65 border border-slate-800/70 px-3 py-2 flex flex-col sm:flex-row sm:items-start gap-1.5 sm:gap-2.5">
                        <div class="flex items-center gap-2 shrink-0">
                            <span class="text-slate-500">[${escapeHtml(item.time)}]</span>
                            <span class="rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badgeClass}">${escapeHtml(item.type)}</span>
                            <span class="font-bold text-white">${escapeHtml(item.ticker)}</span>
                        </div>
                        <div class="min-w-0 flex-1">
                            <div class="text-slate-200 break-words">${escapeHtml(item.reason)}</div>
                            ${item.details ? `<div class="text-[11px] text-slate-400 mt-0.5 break-words">${escapeHtml(item.details)}</div>` : ''}
                        </div>
                    </div>
                `;
            }).join('');
        }

        function drawEquityChart(history, startEq, currentEq) {
            const canvas = document.getElementById('equity-canvas');
            if (!canvas || !canvas.parentElement) return;

            const rect = canvas.parentElement.getBoundingClientRect();
            const width = Math.max(240, Math.floor(rect.width));
            const height = Math.max(160, Math.floor(rect.height));
            const dpr = window.devicePixelRatio || 1;

            if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
                canvas.width = width * dpr;
                canvas.height = height * dpr;
            }

            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.clearRect(0, 0, width, height);

            const pts = Array.isArray(history) && history.length > 1
                ? history
                : [{ time: 'Start', equity: startEq }, { time: 'Now', equity: currentEq }];

            const values = pts.map(p => Number(p.equity) || startEq);
            values.push(startEq);
            let minVal = Math.min(...values);
            let maxVal = Math.max(...values);
            if (Math.abs(maxVal - minVal) < 0.25) {
                minVal -= 0.5;
                maxVal += 0.5;
            }

            const padTop = 20;
            const padBottom = 26;
            const padLeft = 56;
            const padRight = 16;
            const plotW = Math.max(20, width - padLeft - padRight);
            const plotH = Math.max(20, height - padTop - padBottom);

            ctx.strokeStyle = 'rgba(30, 41, 59, 0.7)';
            ctx.lineWidth = 1;
            ctx.font = "10px 'JetBrains Mono', monospace";
            ctx.fillStyle = '#64748b';
            ctx.textAlign = 'right';

            for (let i = 0; i <= 4; i++) {
                const ratio = i / 4;
                const y = padTop + plotH * (1 - ratio);
                const val = minVal + (maxVal - minVal) * ratio;
                ctx.beginPath();
                ctx.moveTo(padLeft, y);
                ctx.lineTo(width - padRight, y);
                ctx.stroke();
                ctx.fillText(`$${val.toFixed(2)}`, padLeft - 8, y + 3);
            }

            const baseY = padTop + plotH * (1 - (startEq - minVal) / (maxVal - minVal));
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
            ctx.beginPath();
            ctx.moveTo(padLeft, baseY);
            ctx.lineTo(width - padRight, baseY);
            ctx.stroke();
            ctx.restore();

            const coords = pts.map((pt, idx) => {
                const x = padLeft + (pts.length === 1 ? plotW / 2 : (idx / (pts.length - 1)) * plotW);
                const y = padTop + plotH * (1 - ((Number(pt.equity) || startEq) - minVal) / (maxVal - minVal));
                return { x, y };
            });

            const isPositive = currentEq >= startEq;
            const strokeColor = isPositive ? '#34d399' : '#fb7185';
            const fillColor = isPositive ? 'rgba(52, 211, 153, 0.14)' : 'rgba(251, 113, 133, 0.14)';

            ctx.beginPath();
            coords.forEach((c, i) => {
                if (i === 0) ctx.moveTo(c.x, c.y);
                else ctx.lineTo(c.x, c.y);
            });
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = 2.2;
            ctx.stroke();

            ctx.lineTo(coords[coords.length - 1].x, padTop + plotH);
            ctx.lineTo(coords[0].x, padTop + plotH);
            ctx.closePath();
            ctx.fillStyle = fillColor;
            ctx.fill();

            ctx.fillStyle = '#64748b';
            ctx.textAlign = 'left';
            ctx.fillText(String(pts[0].time || ''), padLeft, height - 8);
            ctx.textAlign = 'right';
            ctx.fillText(String(pts[pts.length - 1].time || ''), width - padRight, height - 8);

            ctx.restore();
        }

        // Loop sincronizzazione ogni 5 secondi con /api/state
        function startSyncLoop() {
            fetchServerState(true);
            setInterval(() => {
                syncSecondsLeft -= 1;
                if (syncSecondsLeft <= 0) {
                    syncSecondsLeft = 5;
                    fetchServerState(false);
                }
                const cdEl = document.getElementById('sync-countdown');
                if (cdEl) cdEl.textContent = `${syncSecondsLeft}s`;
            }, 1000);
        }

        window.addEventListener('resize', () => {
            if (serverData) {
                drawEquityChart(serverData.equityHistory || [], Number(serverData.startEquity) || 10, Number(serverData.equity) || 10);
            }
        });

        if (document.readyState === 'loading') {
            window.addEventListener('DOMContentLoaded', startSyncLoop);
        } else {
            startSyncLoop();
        }
    </script>
</body>
</html>
```

---

### Riepilogo delle modifiche implementate

1. **Server App + API + PWA (`index.js`):**
   - `GET /` e `GET /index.html` servono direttamente la dashboard HTML dalla root del progetto.
   - `GET /manifest.json` serve un manifest PWA completo (`"display": "standalone"`, `"theme_color": "#0b0f19"`, `"background_color": "#0b0f19"`, `"name": "Gemini Bot"`).
   - `GET /api/state` espone con header CORS tutti i metriche richieste (`equity`, `cash`, `peakEquity`, `startEquity`, `positions`, `closed`, `wins`, `losses`, `consecutiveLosses`, `scanned`, `filtered`, `rugBlocks`, `paused`, `pauseReason`, `lastCycle`, `bootAt`, `equityHistory` e gli ultimi `50` `logs` persistiti in `state.json`).
   - `POST /api/reset` consente il reset remoto della sessione dalla web app (oltre a `/reset` su Telegram).
2. **Sicurezza & Filtri (`index.js`):**
   - **RugCheck Fail-Closed:** `fallbackRug` è stato rimosso; qualsiasi errore HTTP, timeout o pausa API restituisce `{ pass: false }` (`SKIP`) bloccando l'ingresso.
   - **Anti-Falling-Knife:** `minBuyRatio: 0.68`, `minSignals: 2` e controllo esplicito `m.ch1 > 0`.
   - **Watchdog Prezzi 5s:** Aggiunto `priceWatchLoop` dedicato ogni `5000` ms per monitorare i prezzi delle posizioni aperte e far scattare tempestivamente l'Hard Stop `-12%` e i Take Profit, separato dallo `scanLoop` da `15000` ms.
3. **Frontend PWA Pure Sync (`index.html`):**
   - Rimosse tutte le simulazioni locali e chiamate dirette a DexScreener/RugCheck dal browser: interroga esclusivamente `GET /api/state` ogni `5` secondi ed è installabile su iOS/Android come Web App standalone.
```